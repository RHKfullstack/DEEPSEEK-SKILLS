"""captions.py - one timing source, two caption outputs, identical text.

timings.json -> captions.ass (karaoke, burned in) + film.srt (sidecar).
Both are generated here so they cannot drift. --check proves the text is identical.

Usage:
    python captions.py --timings voice/timings.json --ass out/film.ass --srt out/film.srt --width 1920 --height 1080
    python captions.py --ass out/film.ass --srt out/film.srt --check
"""

import argparse
import json
import re
import sys

MAX_CHARS = {16: 54, 9: 40, 1: 30}


def ass_time(t):
    if t < 0:
        t = 0.0
    h = int(t // 3600)
    m = int((t % 3600) // 60)
    s = t % 60
    cs = int(round((s - int(s)) * 100))
    if cs >= 100:
        cs = 99
    return "%d:%02d:%02d.%02d" % (h, m, int(s), cs)


def srt_time(t):
    if t < 0:
        t = 0.0
    h = int(t // 3600)
    m = int((t % 3600) // 60)
    s = t % 60
    ms = int(round((s - int(s)) * 1000))
    if ms >= 1000:
        ms = 999
    return "%02d:%02d:%02d,%03d" % (h, m, int(s), ms)


def chunk(words, limit):
    """Split a line into caption chunks at word boundaries, never below two words."""
    out, cur, size = [], [], 0
    for w in words:
        add = len(w["word"]) + (1 if cur else 0)
        if size + add > limit and len(cur) >= 2:
            out.append(cur)
            cur, size = [w], len(w["word"])
        else:
            cur.append(w)
            size += add
    if cur:
        if out and len(cur) == 1:
            out[-1].extend(cur)
        else:
            out.append(cur)
    return out


def build_ass(lines, width, height, limit):
    header = """[Script Info]
ScriptType: v4.00+
PlayResX: {w}
PlayResY: {h}
WrapStyle: 2
ScaledBorderAndShadow: yes

[V4+ Styles]
Format: Name, Fontname, Fontsize, PrimaryColour, OutlineColour, BackColour, Bold, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding
Style: Caption,Segoe UI,{fs},&H00FFFFFF,&H00101010,&H80000000,0,1,2.6,1.2,2,120,120,90,1

[Events]
Format: Layer, Start, End, Style, Name, MarginL, MarginR, Text
""".format(w=width, h=height, fs=max(28, int(height * 0.05)))

    events, plain = [], []
    for line in lines:
        for group in chunk(line["words"], limit):
            start = group[0]["start_s"]
            end = group[-1]["end_s"]
            parts = []
            for w in group:
                dur = max(0.05, w["end_s"] - w["start_s"])
                parts.append("{\\k%d}%s" % (int(round(dur * 100)), w["word"]))
            text = " ".join(parts)
            events.append(
                "Dialogue: 0,%s,%s,Caption,,0,0,0,,%s" % (ass_time(start), ass_time(end), text)
            )
            plain.append((start, end, " ".join(w["word"] for w in group)))
    return header + "\n".join(events) + "\n", plain


def build_srt(plain):
    blocks = []
    for i, (start, end, text) in enumerate(plain, 1):
        blocks.append("%d\n%s --> %s\n%s\n" % (i, srt_time(start), srt_time(end), text))
    return "\n".join(blocks)


def strip_ass(text):
    return re.sub(r"\{[^}]*\}", "", text)


def read_srt_text(path):
    raw = open(path, encoding="utf-8-sig").read()
    out = []
    for block in re.split(r"\r?\n\r?\n+", raw.strip()):
        lines = [l for l in block.splitlines() if l.strip()]
        if len(lines) >= 3:
            out.append(" ".join(lines[2:]).strip())
    return " ".join(out)


def read_ass_text(path):
    raw = open(path, encoding="utf-8-sig").read()
    out = []
    for line in raw.splitlines():
        if line.startswith("Dialogue:"):
            fields = line.split(",", 9)
            if len(fields) == 10:
                out.append(strip_ass(fields[9]).replace("\\N", " ").strip())
    return " ".join(out)


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--timings")
    ap.add_argument("--ass")
    ap.add_argument("--srt")
    ap.add_argument("--width", type=int, default=1920)
    ap.add_argument("--height", type=int, default=1080)
    ap.add_argument("--aspect", default="16:9", choices=["16:9", "9:16", "1:1"])
    ap.add_argument("--check", action="store_true")
    args = ap.parse_args()

    if args.check:
        if not args.ass or not args.srt:
            print("FAIL --check needs --ass and --srt", file=sys.stderr)
            return 1
        a = read_ass_text(args.ass)
        s = read_srt_text(args.srt)
        if a == s:
            print("PASS captions text identical (%d chars)" % len(a))
            return 0
        print("FAIL captions differ: ass=%d chars, srt=%d chars" % (len(a), len(s)), file=sys.stderr)
        return 1

    if not args.timings or not args.ass or not args.srt:
        print("FAIL need --timings, --ass and --srt", file=sys.stderr)
        return 1

    timings = json.load(open(args.timings, encoding="utf-8-sig"))
    limit = MAX_CHARS[int(args.aspect.split(":")[0]) if args.aspect != "1:1" else 1]
    ass_body, plain = build_ass(timings["lines"], args.width, args.height, limit)

    import os

    for path in (args.ass, args.srt):
        d = os.path.dirname(os.path.abspath(path))
        if d:
            os.makedirs(d, exist_ok=True)
    open(args.ass, "w", encoding="utf-8").write(ass_body)
    open(args.srt, "w", encoding="utf-8").write(build_srt(plain))
    print("captions: %d cues -> %s + %s" % (len(plain), args.ass, args.srt))
    return 0


if __name__ == "__main__":
    sys.exit(main())
