#!/usr/bin/env python3
"""Regenerate the gate fixtures: three passing cases and five failing cases.

The fixtures are not committed media. This script writes the spec/cs files and renders the
small MP4s with ffmpeg, so the proof in DEFECTS.md can be reproduced on any machine that has
ffmpeg and the gate.

Usage
    python scripts/make_fixtures.py --out <dir> [--ffmpeg <path>]

Exit codes
    0  every fixture was generated
    2  ffmpeg not found, or a render failed
"""

from __future__ import annotations

import argparse
import json
import shutil
import subprocess
import sys
from pathlib import Path


def ffmpeg_path(override: str) -> str | None:
    if override:
        return override if Path(override).is_file() else None
    return shutil.which("ffmpeg")


def render(ffmpeg: str, args: list[str], label: str) -> bool:
    command = [ffmpeg, "-y", "-v", "error"] + args
    print(f"RENDER {label}: {' '.join(command)}")
    result = subprocess.run(command, capture_output=True, text=True, encoding="utf-8", errors="replace")
    if result.returncode != 0:
        print(f"  FAILED exit {result.returncode}")
        print((result.stdout or "") + (result.stderr or ""))
        return False
    print("  ok")
    return True


BASE_MEDIA_SPEC = {
    "kind": "media",
    "base": ".",
    "container": "mp4",
    "video_codec": "h264",
    "pix_fmt": "yuv420p",
    "width": 320,
    "height": 240,
    "aspect": "4:3",
    "fps": 30,
    "duration_s": 2.0,
    "duration_tolerance_s": 0.2,
    "audio": {"present": False},
    "av_sync_tolerance_s": 0.1,
    "faststart": True,
    "max_bytes": 2000000,
    "max_black_s": 0.2,
    "max_frozen_s": None,
    "sample_frames_s": [0.0, 1.0, 1.9],
    "min_frame_contrast": 16,
    "request": "Fixture only: a two-second test clip of a moving bar",
    "characters": [],
}

BASE_MOTION_SPEC = {
    "kind": "motion",
    "base": ".",
    "allowed_properties": ["transform", "opacity"],
    "allowed_durations_ms": [120, 200, 320],
    "enter_ms": 320,
    "exit_ms": 120,
    "reduced_motion": True,
    "tailwind_classes": [],
}

PASS_CSS = """/* dock panel: transform and opacity only */
.dock {
  transition: transform 320ms cubic-bezier(0, 0, .2, 1),
              opacity 320ms cubic-bezier(0, 0, .2, 1);
}
.dock--leaving {
  transition: transform 120ms cubic-bezier(.4, 0, 1, 1),
              opacity 120ms cubic-bezier(.4, 0, 1, 1);
}
@keyframes dock-pop {
  from { transform: scale(.98); opacity: .6; }
  to   { transform: scale(1); opacity: 1; }
}
.dock--pop { animation: dock-pop 200ms ease-out; }

@media (prefers-reduced-motion: reduce) {
  .dock, .dock--leaving, .dock--pop {
    transition: none;
    animation: none;
  }
}
"""

FAIL_PROPERTY_CSS = """/* one layout property and one layout keyframe slip in */
.dock {
  transition: transform 320ms cubic-bezier(0, 0, .2, 1),
              opacity 320ms cubic-bezier(0, 0, .2, 1);
}
.dock--leaving { transition: transform 120ms cubic-bezier(.4, 0, 1, 1); }
.dock--grow { transition: height 200ms ease-out; }
@keyframes slide-left {
  from { left: 0; }
  to   { left: 40px; }
}

@media (prefers-reduced-motion: reduce) {
  .dock, .dock--leaving, .dock--grow { transition: none; animation: none; }
}
"""

FAIL_DURATION_CSS = """/* 600ms is off the 120/200/320 scale, and the reduce block is missing */
.dock { transition: transform 320ms ease-out; }
.dock--leaving { transition: transform 120ms ease-in; }
.dock--slow { transition: transform 600ms ease; }
"""


def write_json(path: Path, payload: dict) -> None:
    path.write_text(json.dumps(payload, indent=2) + "\n", encoding="utf-8")
    print(f"SPEC   {path.name}")


def main() -> int:
    parser = argparse.ArgumentParser(description="generate motion-and-video gate fixtures")
    parser.add_argument("--out", required=True, help="directory for the generated specs and MP4s")
    parser.add_argument("--ffmpeg", default="")
    args = parser.parse_args()

    ffmpeg = ffmpeg_path(args.ffmpeg)
    if not ffmpeg:
        print("ERROR  ffmpeg not found. Install: winget install --id Gyan.FFmpeg --source winget")
        return 2

    out = Path(args.out).resolve()
    out.mkdir(parents=True, exist_ok=True)

    video_base = ["-f", "lavfi", "-i", "testsrc2=size=320x240:rate=30:duration=2"]
    encode = ["-c:v", "libx264", "-pix_fmt", "yuv420p"]

    fixtures = [
        ("pass.mp4", video_base + encode + ["-movflags", "+faststart"]),
        (
            "pass-av.mp4",
            video_base
            + ["-f", "lavfi", "-i", "sine=frequency=440:duration=2"]
            + ["-af", "loudnorm=I=-14:TP=-1.5:LRA=7", "-ar", "48000", "-ac", "2"]
            + encode
            + ["-c:a", "aac", "-b:a", "128k", "-movflags", "+faststart"],
        ),
        ("fail-faststart.mp4", video_base + encode),
        (
            "fail-black.mp4",
            ["-f", "lavfi", "-i", "color=c=black:size=320x240:rate=30:duration=2"]
            + encode
            + ["-movflags", "+faststart"],
        ),
        (
            "fail-audio.mp4",
            video_base
            + ["-f", "lavfi", "-i", "sine=frequency=440:duration=1.2"]
            + ["-ar", "48000", "-ac", "2"]
            + encode
            + ["-c:a", "aac", "-b:a", "128k", "-movflags", "+faststart"],
        ),
    ]
    for name, options in fixtures:
        if not render(ffmpeg, options + [str(out / name)], name):
            return 2

    pass_spec = dict(BASE_MEDIA_SPEC, file="pass.mp4")
    write_json(out / "media-pass.json", pass_spec)
    write_json(out / "media-fail-faststart.json", dict(BASE_MEDIA_SPEC, file="fail-faststart.mp4"))
    # A character the video shows that character-from-picture never passed: its report is missing.
    write_json(
        out / "media-fail-character.json",
        dict(BASE_MEDIA_SPEC, file="pass.mp4", characters=[{"report": "no-such-report.json", "model": "pass.mp4", "film": "no-such-film.json"}]),
    )
    # The owner asked for their character in 3D in Blender, and the video lists no model: pictures only.
    write_json(
        out / "media-fail-asked.json",
        dict(BASE_MEDIA_SPEC, file="pass.mp4", request="Fixture only: make the character in 3D in Blender and show the result in a video"),
    )
    write_json(
        out / "media-fail-black.json",
        dict(BASE_MEDIA_SPEC, file="fail-black.mp4", max_frozen_s=0.5),
    )

    av_spec = dict(
        BASE_MEDIA_SPEC,
        file="pass-av.mp4",
        audio={
            "present": True,
            "audio_codec": "aac",
            "sample_rate": 48000,
            "channels": 2,
            "loudness_lufs": -14.0,
            "tolerance_lu": 1.0,
            "true_peak_max_dbtp": -1.0,
        },
    )
    write_json(out / "media-pass-av.json", av_spec)
    write_json(out / "media-fail-audio.json", dict(av_spec, file="fail-audio.mp4"))

    for name, body in (
        ("motion-pass.css", PASS_CSS),
        ("motion-fail-property.css", FAIL_PROPERTY_CSS),
        ("motion-fail-duration.css", FAIL_DURATION_CSS),
    ):
        (out / name).write_text(body, encoding="utf-8")
        print(f"CSS    {name}")

    write_json(out / "motion-pass.json", dict(BASE_MOTION_SPEC, files=["motion-pass.css"]))
    write_json(
        out / "motion-fail-property.json",
        dict(BASE_MOTION_SPEC, files=["motion-fail-property.css"]),
    )
    write_json(
        out / "motion-fail-duration.json",
        dict(BASE_MOTION_SPEC, files=["motion-fail-duration.css"]),
    )

    print(f"\nfixtures written to {out}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
