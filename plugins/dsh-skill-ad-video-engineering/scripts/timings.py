"""timings.py - turn edge-tts subtitle output into the single timing source.

edge-tts writes one WebVTT cue per word boundary:

    WEBVTT
    00:00:00.100 --> 00:00:00.450
    Hello

This script reads every .vtt (or .srt) in a folder, one file per VO line, and emits
timings.json. Every later phase - captions, anchor checks, the gate - reads that file
and nothing else.

Usage:
    python timings.py --subs voice --out voice/timings.json
    python timings.py --subs voice --out voice/timings.json --delay-ms 46

The delay is added once, here. If the decoder outputs audio later than the subtitle
timestamp, the word is HEARD at start_s + delay, so the corrected start is
start + delay. Record the measured value; do not hardcode it in other scripts.
"""

import argparse
import json
import os
import re
import sys

TS = re.compile(r"(\d{2}):(\d{2}):(\d{2})[.,](\d{3})")


def parse_ts(text):
    m = TS.search(text)
    if not m:
        return None
    h, mi, s, ms = (int(x) for x in m.groups())
    return h * 3600 + mi * 60 + s + ms / 1000.0


def parse_cues(path):
    raw = open(path, encoding="utf-8-sig").read()
    blocks = re.split(r"\r?\n\r?\n+", raw.strip())
    cues = []
    for block in blocks:
        lines = [l for l in block.splitlines() if l.strip() != ""]
        if not lines:
            continue
        arrow = None
        text_start = 0
        for i, line in enumerate(lines):
            if "-->" in line:
                arrow = line
                text_start = i + 1
                break
        if arrow is None:
            continue
        left, right = arrow.split("-->")
        start = parse_ts(left)
        end = parse_ts(right)
        text = " ".join(lines[text_start:]).strip()
        text = re.sub(r"<[^>]+>", "", text).strip()
        if start is None or end is None or text == "":
            continue
        cues.append({"word": text, "start_s": round(start, 3), "end_s": round(end, 3)})
    cues.sort(key=lambda c: c["start_s"])
    return cues


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--subs", required=True, help="folder of per-line .vtt/.srt, or one file")
    ap.add_argument("--out", required=True)
    ap.add_argument("--delay-ms", type=float, default=0.0)
    ap.add_argument("--min-words", type=int, default=1)
    args = ap.parse_args()

    files = []
    if os.path.isdir(args.subs):
        for name in sorted(os.listdir(args.subs)):
            if name.lower().endswith((".vtt", ".srt")):
                files.append(os.path.join(args.subs, name))
    elif os.path.isfile(args.subs):
        files = [args.subs]
    if not files:
        print("FAIL no .vtt/.srt found under %s" % args.subs, file=sys.stderr)
        return 1

    delay = args.delay_ms / 1000.0
    lines = []
    total = 0
    for path in files:
        line_id = os.path.splitext(os.path.basename(path))[0]
        cues = parse_cues(path)
        if len(cues) < args.min_words:
            print("FAIL %s has no usable word cues" % path, file=sys.stderr)
            return 1
        for c in cues:
            c["start_s"] = round(c["start_s"] + delay, 3)
            c["end_s"] = round(c["end_s"] + delay, 3)
        lines.append(
            {
                "line_id": line_id,
                "media": line_id + ".mp3",
                "start_s": cues[0]["start_s"],
                "end_s": cues[-1]["end_s"],
                "words": cues,
            }
        )
        total += len(cues)

    payload = {
        "generated_by": "timings.py",
        "decoder_delay_ms": args.delay_ms,
        "line_count": len(lines),
        "word_count": total,
        "lines": lines,
    }
    out_dir = os.path.dirname(os.path.abspath(args.out))
    if out_dir:
        os.makedirs(out_dir, exist_ok=True)
    with open(args.out, "w", encoding="utf-8") as fh:
        json.dump(payload, fh, indent=2, ensure_ascii=False)
        fh.write("\n")
    print("timings.json: %d lines, %d words, delay %+.0f ms -> %s" % (len(lines), total, args.delay_ms, args.out))
    return 0


if __name__ == "__main__":
    sys.exit(main())
