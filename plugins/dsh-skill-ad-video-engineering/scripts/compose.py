"""compose.py - the compositor this skill requires: capture -> designed cursor, click
ripples and an anticipatory eased camera -> encoded shot.

No intermediate PNG sequence: the capture is decoded by ffmpeg, each frame is composed in
Pillow, and the result is piped straight into the encoder. Frames never touch disk unless
--dump-frames is given.

Usage:
    python compose.py --capture capture/take-01.mp4 --timeline capture/timeline.json \
        --anchors anchors.csv --out segments/shot-01.mp4 --width 1920 --height 1080 --fps 60

    python compose.py ... --dump-frames comp/frames     # writes PNGs instead of encoding

anchors.csv columns used here: word,word_start_s,action,cursor_x,cursor_y
timeline.json: {"events":[{"t":0.5,"type":"move","x":1200,"y":300},
                          {"t":1.2,"type":"click","x":1200,"y":300}]}
Coordinates are in OUTPUT pixels (never source pixels).
"""

import argparse
import csv
import json
import math
import os
import subprocess
import sys

from PIL import Image, ImageDraw

OVERSCAN = 1.6  # source is decoded larger than the output so a 1.5x zoom stays sharp


def find_tool(name):
    from shutil import which

    hit = which(name)
    if hit:
        return hit
    base = os.path.join(os.environ.get("LOCALAPPDATA", ""), "Microsoft", "WinGet", "Packages")
    if os.path.isdir(base):
        for root, _dirs, files in os.walk(base):
            if name + ".exe" in files and "ffmpeg" in root.lower():
                return os.path.join(root, name + ".exe")
    return None


def smoothstep(t):
    t = max(0.0, min(1.0, t))
    return t * t * (3 - 2 * t)


def lerp(a, b, t):
    return a + (b - a) * t


class ZoomTrack:
    """Keyframed zoom: [(t, zoom, cx, cy)], interpolated with smoothstep."""

    def __init__(self, keys):
        self.keys = sorted(keys, key=lambda k: k[0])

    def at(self, t):
        ks = self.keys
        if t <= ks[0][0]:
            return ks[0][1], ks[0][2], ks[0][3]
        if t >= ks[-1][0]:
            return ks[-1][1], ks[-1][2], ks[-1][3]
        for i in range(len(ks) - 1):
            t0, z0, x0, y0 = ks[i]
            t1, z1, x1, y1 = ks[i + 1]
            if t0 <= t <= t1:
                f = smoothstep((t - t0) / max(1e-6, t1 - t0))
                return lerp(z0, z1, f), lerp(x0, x1, f), lerp(y0, y1, f)
        return ks[-1][1], ks[-1][2], ks[-1][3]


def load_anchors(path):
    if not path or not os.path.isfile(path):
        return []
    out = []
    with open(path, encoding="utf-8-sig", newline="") as fh:
        for row in csv.DictReader(fh):
            try:
                out.append(
                    {
                        "t": float(row["word_start_s"]),
                        "action": (row.get("action") or "").strip().lower(),
                        "x": float(row.get("cursor_x") or 0),
                        "y": float(row.get("cursor_y") or 0),
                    }
                )
            except (KeyError, ValueError):
                continue
    return sorted(out, key=lambda a: a["t"])


def load_timeline(path):
    if not path or not os.path.isfile(path):
        return []
    data = json.load(open(path, encoding="utf-8-sig"))
    events = data.get("events", data if isinstance(data, list) else [])
    out = []
    for e in events:
        try:
            out.append({"t": float(e["t"]), "type": e.get("type", "move"), "x": float(e["x"]), "y": float(e["y"])})
        except (KeyError, ValueError):
            continue
    return sorted(out, key=lambda e: e["t"])


def cursor_at(events, t, fallback):
    if not events:
        return fallback, 1.0
    prev = events[0]
    for e in events:
        if e["t"] > t:
            if e is events[0]:
                return (e["x"], e["y"]), 1.0
            span = max(1e-6, e["t"] - prev["t"])
            f = smoothstep((t - prev["t"]) / span)
            return (lerp(prev["x"], e["x"], f), lerp(prev["y"], e["y"], f)), 1.0
        prev = e
    return (prev["x"], prev["y"]), 1.0


def draw_cursor(frame, pos, size, press):
    overlay = Image.new("RGBA", frame.size, (0, 0, 0, 0))
    d = ImageDraw.Draw(overlay)
    scale = 0.85 if press else 1.0
    s = size * scale
    x, y = pos
    arrow = [
        (x, y),
        (x, y + s),
        (x + s * 0.26, y + s * 0.78),
        (x + s * 0.46, y + s * 1.12),
        (x + s * 0.60, y + s * 1.04),
        (x + s * 0.40, y + s * 0.70),
        (x + s * 0.66, y + s * 0.66),
    ]
    d.polygon(arrow, fill=(255, 255, 255, 255), outline=(20, 20, 20, 255))
    d.line(arrow + [arrow[0]], fill=(20, 20, 20, 255), width=max(2, int(s * 0.09)))
    return Image.alpha_composite(frame, overlay)


def draw_ripple(frame, pos, age):
    overlay = Image.new("RGBA", frame.size, (0, 0, 0, 0))
    d = ImageDraw.Draw(overlay)
    radius = 12 + 64 * (age / 0.35)
    alpha = int(170 * max(0.0, 1.0 - age / 0.35))
    x, y = pos
    d.ellipse([x - radius, y - radius, x + radius, y + radius], outline=(255, 255, 255, alpha), width=3)
    d.ellipse([x - radius * 0.45, y - radius * 0.45, x + radius * 0.45, y + radius * 0.45], outline=(255, 255, 255, int(alpha * 0.6)), width=2)
    return Image.alpha_composite(frame, overlay)


def read_exact(stream, n):
    buf = b""
    while len(buf) < n:
        chunk = stream.read(n - len(buf))
        if not chunk:
            return None
        buf += chunk
    return buf


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--capture", required=True)
    ap.add_argument("--timeline", default="")
    ap.add_argument("--anchors", default="")
    ap.add_argument("--out", default="")
    ap.add_argument("--dump-frames", default="")
    ap.add_argument("--width", type=int, default=1920)
    ap.add_argument("--height", type=int, default=1080)
    ap.add_argument("--fps", type=int, default=60)
    ap.add_argument("--frames", type=int, default=0, help="limit the number of frames")
    ap.add_argument("--cursor-size", type=int, default=44)
    ap.add_argument("--zoom-max", type=float, default=1.4)
    ap.add_argument("--crf", type=int, default=16)
    args = ap.parse_args()

    ffmpeg = find_tool("ffmpeg")
    if not ffmpeg:
        print("FAIL ffmpeg not found. winget install --id Gyan.FFmpeg --source winget", file=sys.stderr)
        return 2
    if not os.path.isfile(args.capture):
        print("FAIL capture not found: %s" % args.capture, file=sys.stderr)
        return 1
    if not args.out and not args.dump_frames:
        print("FAIL give --out (encode) or --dump-frames (PNGs)", file=sys.stderr)
        return 1

    W, H = args.width, args.height
    SW, SH = int(W * OVERSCAN) // 2 * 2, int(H * OVERSCAN) // 2 * 2
    frame_bytes = W * H * 3

    anchors = load_anchors(args.anchors)
    events = load_timeline(args.timeline)

    # camera keys: wide by default, eased push toward every click anchor
    keys = [(0.0, 1.0, W / 2.0, H / 2.0)]
    for a in anchors:
        if a["action"] not in ("click", "press", "tap"):
            continue
        cx = max(0.0, min(float(W), a["x"]))
        cy = max(0.0, min(float(H), a["y"]))
        keys.append((max(0.0, a["t"] - 0.45), 1.0, cx, cy))
        keys.append((max(0.0, a["t"] - 0.05), args.zoom_max, cx, cy))
        keys.append((a["t"] + 0.65, args.zoom_max, cx, cy))
        keys.append((a["t"] + 1.25, 1.0, cx, cy))
    track = ZoomTrack(keys)

    decode = [
        ffmpeg, "-v", "error", "-i", args.capture,
        "-vf", "fps=%d,scale=%d:%d" % (args.fps, SW, SH),
        "-f", "rawvideo", "-pix_fmt", "rgb24", "-",
    ]
    dec = subprocess.Popen(decode, stdout=subprocess.PIPE, stderr=subprocess.PIPE)

    enc = None
    if args.out:
        os.makedirs(os.path.dirname(os.path.abspath(args.out)) or ".", exist_ok=True)
        encode = [
            ffmpeg, "-v", "error", "-y",
            "-f", "rawvideo", "-pix_fmt", "rgb24", "-s", "%dx%d" % (W, H), "-r", str(args.fps), "-i", "-",
            "-c:v", "libx264", "-crf", str(args.crf), "-profile:v", "high", "-pix_fmt", "yuv420p",
            "-movflags", "+faststart", args.out,
        ]
        enc = subprocess.Popen(encode, stdin=subprocess.PIPE, stderr=subprocess.PIPE)
    if args.dump_frames:
        os.makedirs(args.dump_frames, exist_ok=True)

    count = 0
    try:
        while True:
            if args.frames and count >= args.frames:
                break
            buf = read_exact(dec.stdout, SW * SH * 3)
            if buf is None:
                break
            src = Image.frombytes("RGB", (SW, SH), buf)
            t = count / float(args.fps)

            z, cx, cy = track.at(t)
            crop_w = max(2, int(SW / z) // 2 * 2)
            crop_h = max(2, int(SH / z) // 2 * 2)
            left = max(0, min(SW - crop_w, int(cx * OVERSCAN - crop_w / 2)))
            top = max(0, min(SH - crop_h, int(cy * OVERSCAN - crop_h / 2)))
            frame = src.crop((left, top, left + crop_w, top + crop_h)).resize((W, H), Image.LANCZOS).convert("RGBA")

            for a in anchors:
                if a["action"] in ("click", "press", "tap") and 0.0 <= t - a["t"] <= 0.35:
                    frame = draw_ripple(frame, (a["x"], a["y"]), t - a["t"])

            pos, _ = cursor_at(events, t, (W / 2.0, H / 2.0))
            press = any(e["type"] == "click" and 0.0 <= t - e["t"] <= 0.10 for e in events)
            frame = draw_cursor(frame, pos, args.cursor_size, press)

            if enc is not None:
                enc.stdin.write(frame.convert("RGB").tobytes())
            if args.dump_frames:
                frame.convert("RGB").save(os.path.join(args.dump_frames, "frame-%05d.png" % (count + 1)))
            count += 1
    finally:
        dec.stdout.close()
        dec.wait()
        if enc is not None:
            enc.stdin.close()
            enc.wait()

    if enc is not None and enc.returncode != 0:
        print("FAIL encoder exit %d: %s" % (enc.returncode, enc.stderr.read().decode("utf-8", "ignore")[:400]), file=sys.stderr)
        return 1
    print("composed %d frames at %dx%d/%dfps" % (count, W, H, args.fps))
    if args.out:
        print("out: %s" % args.out)
    return 0


if __name__ == "__main__":
    sys.exit(main())
