#!/usr/bin/env python3
"""Owns turning one generated image into a game-ready PNG: key out the flat background, trim, resize.

Usage:
  python key_sprite.py RAW OUT [--key auto|#RRGGBB] [--tolerance 70] [--soft 45]
                       [--height PX | --width PX] [--pad 4] [--no-key] [--report FILE]

Exit codes:
  0 written            2 usage or unreadable input
  3 the background is not one flat colour (regenerate with the art bible's key colour)
  4 keying left almost nothing, or removed almost nothing (wrong key colour or subject touches the edge)
"""
import argparse
import json
import sys
from collections import deque

try:
    from PIL import Image, ImageChops, ImageFilter
except ImportError:  # pragma: no cover - environment check
    print("key_sprite: Pillow is required: python -m pip install Pillow", file=sys.stderr)
    sys.exit(2)

MAX_WORK_SIDE = 1536          # generated images are downscaled to this before keying
BORDER_RING_PX = 3            # border ring sampled to find the key colour
MIN_BORDER_FLATNESS = 0.6     # share of the border ring that must match the key
HOLE_FACTOR = 0.5             # an interior patch of pixels this close to the key may be a hole
HOLE_CORE = 22                # ...and is one only when most of it is the key itself, not a petal of nearly that colour
HOLE_CORE_SHARE = 0.3
HOLE_MIN_PX = 10
MIN_VISIBLE = 0.05            # below this share of visible pixels the subject was erased
MAX_VISIBLE = 0.97            # above this nothing was keyed
EDGE_BAND_PX = 5              # width of the band where the soft matte and despill apply
KEY_CHANNEL_HIGH = 128        # a key channel at or above this is one the spill is made of


def parse_hex(value):
    value = value.lstrip("#")
    if len(value) != 6:
        raise ValueError("colour must be #RRGGBB")
    return tuple(int(value[i:i + 2], 16) for i in (0, 2, 4))


def border_pixels(img):
    w, h = img.size
    px = img.load()
    out = []
    for ring in range(BORDER_RING_PX):
        for x in range(w):
            out.append(px[x, ring])
            out.append(px[x, h - 1 - ring])
        for y in range(h):
            out.append(px[ring, y])
            out.append(px[w - 1 - ring, y])
    return out


def median_colour(pixels):
    chans = list(zip(*pixels))
    return tuple(sorted(c)[len(c) // 2] for c in chans)


def chebyshev_distance_map(rgb, key):
    """Per-pixel max(|dr|,|dg|,|db|) to the key colour, as an 'L' image (C speed)."""
    diff = ImageChops.difference(rgb, Image.new("RGB", rgb.size, key))
    r, g, b = diff.split()
    return ImageChops.lighter(ImageChops.lighter(r, g), b)


def flood_background(dist_bytes, w, h, tolerance):
    """Mark pixels connected to the image border whose distance is within tolerance."""
    bg = bytearray(w * h)
    queue = deque()

    def seed(i):
        if not bg[i] and dist_bytes[i] <= tolerance:
            bg[i] = 1
            queue.append(i)

    for x in range(w):
        seed(x)
        seed((h - 1) * w + x)
    for y in range(h):
        seed(y * w)
        seed(y * w + w - 1)
    while queue:
        i = queue.popleft()
        x = i % w
        if x > 0:
            seed(i - 1)
        if x < w - 1:
            seed(i + 1)
        if i >= w:
            seed(i - w)
        if i < (h - 1) * w:
            seed(i + w)
    return bg


def interior_holes(dist_bytes, bg, w, h, limit):
    """The background seen through the subject (between an arm and the body). Patches that only resemble the key stay."""
    hole = bytearray(w * h)
    seen = bytearray(bg)
    for start in range(w * h):
        if seen[start] or dist_bytes[start] > limit:
            continue
        seen[start] = 1
        patch = [start]
        for i in patch:  # grows while it is walked
            x = i % w
            for j, ok in ((i - 1, x > 0), (i + 1, x < w - 1), (i - w, i >= w), (i + w, i < (h - 1) * w)):
                if ok and not seen[j] and dist_bytes[j] <= limit:
                    seen[j] = 1
                    patch.append(j)
        core = sum(1 for i in patch if dist_bytes[i] <= HOLE_CORE)
        if len(patch) >= HOLE_MIN_PX and core >= HOLE_CORE_SHARE * len(patch):
            for i in patch:
                hole[i] = 1
    return hole


def key_image(rgb, key, tolerance, soft):
    w, h = rgb.size
    dist = chebyshev_distance_map(rgb, key).tobytes()
    bg = flood_background(dist, w, h, tolerance)
    hole = interior_holes(dist, bg, w, h, tolerance * HOLE_FACTOR)
    alpha = bytearray(0 if bg[i] or hole[i] else 255 for i in range(w * h))
    # soft matte and despill only in a narrow band next to the removed background
    mask = Image.frombytes("L", (w, h), bytes(255 if a == 0 else 0 for a in alpha))
    band = mask.filter(ImageFilter.MaxFilter(EDGE_BAND_PX)).tobytes()
    src = rgb.tobytes()
    out = bytearray(w * h * 4)
    kr, kg, kb = key
    high = [c for c in range(3) if key[c] >= KEY_CHANNEL_HIGH]
    low = [c for c in range(3) if key[c] < KEY_CHANNEL_HIGH]
    for i in range(w * h):
        px = [src[3 * i], src[3 * i + 1], src[3 * i + 2]]
        a = alpha[i]
        if a and band[i]:
            d = dist[i]
            if d < tolerance + soft:
                a = max(1, min(255, int(255 * (d - tolerance) / soft))) if d > tolerance else 1
                f = a / 255.0
                px = [max(0, min(255, int((px[c] - (1 - f) * key[c]) / f))) for c in range(3)]
            # despill: pull the channels the key is made of back toward the others
            if high and low:
                spill = min(px[c] for c in high) - max(px[c] for c in low)
                if spill > 0:
                    for c in high:
                        px[c] -= spill
        o = 4 * i
        out[o], out[o + 1], out[o + 2], out[o + 3] = px[0], px[1], px[2], a
    return Image.frombytes("RGBA", (w, h), bytes(out))


def main():
    p = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    p.add_argument("raw")
    p.add_argument("out")
    p.add_argument("--key", default="auto")
    p.add_argument("--tolerance", type=int, default=70)
    p.add_argument("--soft", type=int, default=45)
    size = p.add_mutually_exclusive_group()
    size.add_argument("--height", type=int)
    size.add_argument("--width", type=int)
    p.add_argument("--pad", type=int, default=4)
    p.add_argument("--no-key", action="store_true", help="backgrounds: resize and save as PNG without keying")
    p.add_argument("--report")
    args = p.parse_args()

    try:
        src = Image.open(args.raw)
        src.load()
    except Exception as exc:  # noqa: BLE001 - any decode failure is a usage error
        print(f"key_sprite: cannot read {args.raw}: {exc}", file=sys.stderr)
        return 2
    rgb = src.convert("RGB")
    if max(rgb.size) > MAX_WORK_SIDE:
        scale = MAX_WORK_SIDE / max(rgb.size)
        rgb = rgb.resize((round(rgb.width * scale), round(rgb.height * scale)), Image.LANCZOS)

    report = {"raw": args.raw, "out": args.out, "inputSize": list(src.size)}
    if args.no_key:
        result = rgb.convert("RGBA")
    else:
        ring = border_pixels(rgb)
        key = median_colour(ring) if args.key == "auto" else parse_hex(args.key)
        flat = sum(1 for c in ring if max(abs(c[0] - key[0]), abs(c[1] - key[1]), abs(c[2] - key[2])) <= args.tolerance) / len(ring)
        report.update({"key": "#%02x%02x%02x" % key, "borderFlatness": round(flat, 3)})
        if flat < MIN_BORDER_FLATNESS:
            print(f"key_sprite: only {flat:.0%} of the border matches {report['key']} - the background is not flat; regenerate with the art bible key colour", file=sys.stderr)
            return 3
        result = key_image(rgb, key, args.tolerance, args.soft)
        visible = sum(1 for a in result.getchannel("A").tobytes() if a > 0) / (result.width * result.height)
        report["visibleBeforeTrim"] = round(visible, 3)
        if visible < MIN_VISIBLE or visible > MAX_VISIBLE:
            print(f"key_sprite: {visible:.1%} of pixels remain visible - wrong key colour, or the subject touches the frame", file=sys.stderr)
            return 4
        bbox = result.getchannel("A").getbbox()
        result = result.crop(bbox)
        padded = Image.new("RGBA", (result.width + 2 * args.pad, result.height + 2 * args.pad), (0, 0, 0, 0))
        padded.paste(result, (args.pad, args.pad))
        result = padded

    if args.height:
        result = result.resize((max(1, round(result.width * args.height / result.height)), args.height), Image.LANCZOS)
    elif args.width:
        result = result.resize((args.width, max(1, round(result.height * args.width / result.width))), Image.LANCZOS)
    result.save(args.out, "PNG", optimize=True)
    report["outputSize"] = list(result.size)
    if args.report:
        with open(args.report, "w", encoding="utf-8") as fh:
            json.dump(report, fh, indent=2)
    print(json.dumps(report))
    return 0


if __name__ == "__main__":
    sys.exit(main())
