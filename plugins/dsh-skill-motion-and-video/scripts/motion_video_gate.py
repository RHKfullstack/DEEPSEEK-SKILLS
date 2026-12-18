#!/usr/bin/env python3
"""motion-and-video gate: prove a rendered media file, or a UI motion stylesheet.

Exit codes
    0  every check passed
    1  at least one check failed (the deliverable is not done)
    2  cannot run: bad spec, missing input, or ffmpeg/ffprobe not found

Usage
    python scripts/motion_video_gate.py media  --spec <media-spec.json> [--frames-dir <dir>] [--json]
    python scripts/motion_video_gate.py motion --spec <motion-spec.json> [--json]

The spec formats are documented by templates/media-spec.json and templates/motion-spec.json.
Relative paths in a spec resolve against the spec file's directory, then against the spec's
"base" directory when it is present.
"""

from __future__ import annotations

import argparse
import json
import os
import re
import shutil
import subprocess
import sys
from pathlib import Path

CONTAINERS = ("mp4", "webm", "gif")
TIMES = re.compile(r"^-?\d*\.?\d+(?:ms|s)$", re.I)
TIME_VALUE = re.compile(r"(-?\d*\.?\d+)(ms|s)\b", re.I)
PLACEHOLDER = re.compile(r"(TODO|TBD|FIXME|CHANGEME|FILL[_-]?ME|unknown)", re.I)
# The owner's words ask for a model: 3D, Blender, a model, a turntable. Such a video films the model that passed.
ASKS_MODEL = re.compile(r"(?<![a-z0-9])3\s*-?\s*d(?![a-z0-9])|blender|\bmodel|\bmodelo|turntable", re.I)
TIMING_FN = re.compile(r"(?:cubic-bezier|steps|linear)\([^)]*\)", re.I)


class SpecError(Exception):
    pass


class Gate:
    def __init__(self) -> None:
        self.rows: list[dict[str, object]] = []
        self.meta: dict[str, object] = {}

    def check(self, name: str, ok: bool, detail: str = "") -> bool:
        self.rows.append({"check": name, "pass": bool(ok), "detail": detail})
        return bool(ok)

    def fail(self, name: str, detail: str) -> None:
        self.check(name, False, detail)

    @property
    def failures(self) -> list[dict[str, object]]:
        return [r for r in self.rows if not r["pass"]]

    def emit(self, as_json: bool) -> int:
        failed = self.failures
        if as_json:
            payload = {
                "gate": GATE_VERSION,
                "pass": not failed,
                "checks": self.rows,
                "failed": len(failed),
                "total": len(self.rows),
                "meta": self.meta,
            }
            print(json.dumps(payload, indent=2))
        else:
            width = max([len(str(r["check"])) for r in self.rows] + [5])
            for row in self.rows:
                state = "PASS" if row["pass"] else "FAIL"
                line = f"{state}  {str(row['check']).ljust(width)}  {row['detail']}"
                print(line.rstrip())
            if failed:
                print(f"\nGATE: FAIL  {len(failed)}/{len(self.rows)} checks failed")
            else:
                print(f"\nGATE: PASS  {len(self.rows)}/{len(self.rows)} checks passed")
        return 0 if not failed else 1


GATE_VERSION = "1.0.0"


# --------------------------------------------------------------------------- common

def die(message: str, code: int = 2) -> None:
    print(f"ERROR  {message}")
    sys.exit(code)


def walk_strings(node: object, path: str = "") -> list[tuple[str, str]]:
    out: list[tuple[str, str]] = []
    if isinstance(node, dict):
        for key, value in node.items():
            if str(key).startswith("_"):
                continue
            child = f"{path}.{key}" if path else str(key)
            out.extend(walk_strings(value, child))
    elif isinstance(node, list):
        for index, value in enumerate(node):
            out.extend(walk_strings(value, f"{path}[{index}]"))
    elif isinstance(node, str):
        out.append((path, node))
    return out


def load_spec(path: str, expected_kind: str) -> tuple[Path, dict, Path]:
    spec_path = Path(path)
    if not spec_path.is_file():
        die(f"spec not found: {spec_path}")
    try:
        raw = spec_path.read_text(encoding="utf-8-sig")
        spec = json.loads(raw)
    except (OSError, json.JSONDecodeError) as exc:
        die(f"spec is not valid JSON: {exc}")
    if not isinstance(spec, dict):
        die("spec must be a JSON object")
    kind = spec.get("kind")
    if kind != expected_kind:
        die(f'spec kind is {kind!r}, expected {expected_kind!r}')
    base = spec.get("base", ".")
    if not isinstance(base, str):
        die("spec.base must be a string")
    base_dir = (spec_path.parent / base).resolve()
    return spec_path, spec, base_dir


def required(spec: dict, key: str, kind: type | tuple[type, ...], where: str = "spec") -> object:
    if key not in spec:
        raise SpecError(f"{where}.{key} is required")
    value = spec[key]
    if not isinstance(value, kind):
        raise SpecError(f"{where}.{key} has the wrong type ({type(value).__name__})")
    return value


def number(spec: dict, key: str, where: str = "spec") -> float:
    value = required(spec, key, (int, float), where)
    return float(value)


def resolve(base_dir: Path, value: str) -> Path:
    candidate = Path(value)
    if candidate.is_absolute():
        return candidate
    return (base_dir / candidate).resolve()


def run(cmd: list[str], timeout: int = 300) -> tuple[int, str]:
    try:
        proc = subprocess.run(
            cmd,
            capture_output=True,
            text=True,
            encoding="utf-8",
            errors="replace",
            timeout=timeout,
        )
    except (OSError, subprocess.TimeoutExpired) as exc:
        return 1, str(exc)
    return proc.returncode, f"{proc.stdout or ''}{proc.stderr or ''}"


def find_tool(name: str, override: str | None) -> str | None:
    if override:
        return override if Path(override).is_file() else None
    found = shutil.which(name)
    if found:
        return found
    root = Path(os.environ.get("LOCALAPPDATA", "")) / "Microsoft" / "WinGet" / "Packages"
    if root.is_dir():
        for candidate in root.glob(f"*ffmpeg*/**/bin/{name}.exe"):
            if candidate.is_file():
                return str(candidate)
    return None


# --------------------------------------------------------------------------- boxes

def top_level_boxes(path: Path) -> list[tuple[str, int, int]]:
    boxes: list[tuple[str, int, int]] = []
    size_file = path.stat().st_size
    with path.open("rb") as handle:
        pos = 0
        while pos + 8 <= size_file:
            handle.seek(pos)
            head = handle.read(16)
            if len(head) < 8:
                break
            size = int.from_bytes(head[0:4], "big")
            kind = head[4:8].decode("latin-1", "replace")
            header = 8
            if size == 1:
                if len(head) < 16:
                    break
                size = int.from_bytes(head[8:16], "big")
                header = 16
            elif size == 0:
                size = size_file - pos
            if size < header:
                break
            boxes.append((kind, pos, size))
            pos += size
    return boxes


# --------------------------------------------------------------------------- media

def run_media(args: argparse.Namespace) -> int:
    _, spec, base_dir = load_spec(args.spec, "media")
    gate = Gate()
    gate.meta["spec"] = str(Path(args.spec).resolve())

    for key, value in walk_strings(spec):
        if PLACEHOLDER.search(value):
            gate.fail("spec.no_placeholders", f"{key} still contains a placeholder: {value!r}")
            break
    else:
        gate.check("spec.no_placeholders", True, "no TODO/TBD/unknown values")

    try:
        file_value = str(required(spec, "file", str))
        container = str(required(spec, "container", str)).lower()
        if container not in CONTAINERS:
            raise SpecError(f"spec.container must be one of {CONTAINERS}")
        video_codec = str(required(spec, "video_codec", str)).lower()
        width = int(number(spec, "width"))
        height = int(number(spec, "height"))
        aspect = str(required(spec, "aspect", str))
        fps = number(spec, "fps")
        duration_s = number(spec, "duration_s")
        tolerance_s = number(spec, "duration_tolerance_s")
        max_bytes = int(number(spec, "max_bytes"))
        faststart = required(spec, "faststart", bool)
        audio = required(spec, "audio", dict)
        if "present" not in audio or not isinstance(audio["present"], bool):
            raise SpecError("spec.audio.present is required and must be a boolean")
        audio_present = audio["present"]
        if audio_present:
            loudness = audio.get("loudness_lufs")
            if not isinstance(loudness, (int, float)):
                raise SpecError("audio.present is true, so audio.loudness_lufs must be a number")
            loudness_tol = audio.get("tolerance_lu")
            if not isinstance(loudness_tol, (int, float)):
                raise SpecError("audio.present is true, so audio.tolerance_lu must be a number")
        av_tolerance = float(spec.get("av_sync_tolerance_s", 0.1))
        pix_fmt = spec.get("pix_fmt")
        min_contrast = float(spec.get("min_frame_contrast", 16.0))
        max_black = float(spec.get("max_black_s", 0.2))
        max_frozen = spec.get("max_frozen_s")
        if max_frozen is not None and not isinstance(max_frozen, (int, float)):
            raise SpecError("max_frozen_s must be a number or null")
        sample_frames = spec.get("sample_frames_s")
        if sample_frames is None:
            sample_frames = [0.0, round(duration_s / 2, 3), max(0.0, round(duration_s - 1.0 / fps, 3))]
        if not isinstance(sample_frames, list) or len(sample_frames) < 3:
            raise SpecError("sample_frames_s must list at least three times")
        sample_frames = [float(value) for value in sample_frames]
        aspect_match = re.fullmatch(r"(\d+(?:\.\d+)?):(\d+(?:\.\d+)?)", aspect)
        if not aspect_match:
            raise SpecError("aspect must look like 16:9")
        aspect_w, aspect_h = float(aspect_match.group(1)), float(aspect_match.group(2))
        request = spec.get("request")
        if not isinstance(request, str) or not request.strip():
            raise SpecError(
                "request is required: the owner's own words asking for this video, copied as they wrote them, "
                "in their language"
            )
        characters = spec.get("characters")
        if not isinstance(characters, list) or not all(
            isinstance(c, dict) and isinstance(c.get("report"), str) and isinstance(c.get("model"), str) for c in characters
        ):
            raise SpecError(
                'characters is required: every character made from a picture that the video shows, each '
                '{"report": ".work/character/<id>/character-report.json", "model": "<the .blend or .glb filmed>", '
                '"film": "<the film.json film.py wrote>"}, or [] when it shows none'
            )
    except SpecError as exc:
        die(str(exc))

    # Every character in the video is the model character-from-picture passed, never one that only looks close.
    if characters:
        node = find_tool("node", None)
        gate_js = next((p for p in (
            os.environ.get("CHARACTER_GATE", ""),
            str(Path(__file__).resolve().parents[2] / "dsh-skill-character-from-picture" / "scripts" / "check-character.mjs"),
        ) if p and Path(p).is_file()), None)
        if not node or not gate_js:
            die("characters are listed, but node or check-character.mjs (character-from-picture) was not found; set CHARACTER_GATE")
        for index, character in enumerate(characters):
            film = character.get("film")
            if not isinstance(film, str) or not film.strip():
                gate.fail(
                    f"character.{index}.film",
                    "no film: the video shows the character in the look it passed in, filmed with character-from-picture's "
                    "film.py; list the film.json it wrote. A render with other materials or lights is another character",
                )
                continue
            code, output = run([node, gate_js, "--verify", str(resolve(base_dir, character["report"])),
                                "--model", str(resolve(base_dir, character["model"])),
                                "--film", str(resolve(base_dir, film))], timeout=120)
            gate.check(f"character.{index}.passed", code == 0, output.strip().splitlines()[-1] if output.strip() else f"exit {code}")
    elif ASKS_MODEL.search(request):
        gate.fail(
            "character.asked",
            f"the owner asked: {request[:160]!r}. That is a 3D or Blender character: the video films the model that "
            "reached CHARACTER PASS with character-from-picture, listed in characters. Pictures of the character, a "
            "reference sheet or a scene of reference planes are not that result",
        )
    else:
        gate.check("character.none", True, "the spec says the video shows no character made from a picture")

    ffprobe = find_tool("ffprobe", args.ffprobe)
    ffmpeg = find_tool("ffmpeg", args.ffmpeg)
    if not ffprobe or not ffmpeg:
        die("ffmpeg/ffprobe not found. Install: winget install --id Gyan.FFmpeg --source winget")
    gate.meta["ffprobe"] = ffprobe
    gate.meta["ffmpeg"] = ffmpeg

    target = resolve(base_dir, file_value)
    if not target.is_file():
        gate.fail("file.exists", f"not found: {target}")
        return gate.emit(args.json)
    file_bytes = target.stat().st_size
    gate.check("file.exists", True, str(target))
    gate.check(
        "file.size",
        file_bytes <= max_bytes,
        f"{file_bytes} bytes <= {max_bytes}",
    )

    code, output = run([
        ffprobe, "-v", "error", "-count_frames", "-show_format", "-show_streams",
        "-of", "json", str(target),
    ])
    if code != 0:
        gate.fail("probe.reads", output.strip().splitlines()[-1] if output.strip() else "ffprobe failed")
        return gate.emit(args.json)
    gate.check("probe.reads", True, "ffprobe returned JSON")

    try:
        probe = json.loads(output[output.find("{"): output.rfind("}") + 1])
    except json.JSONDecodeError as exc:
        gate.fail("probe.reads", f"could not parse ffprobe output: {exc}")
        return gate.emit(args.json)

    streams = probe.get("streams", [])
    fmt = probe.get("format", {})
    video = next((s for s in streams if s.get("codec_type") == "video"), None)
    audio_stream = next((s for s in streams if s.get("codec_type") == "audio"), None)

    gate.meta["format"] = fmt.get("format_name")
    gate.meta["duration"] = fmt.get("duration")
    gate.meta["size"] = fmt.get("size")

    format_names = str(fmt.get("format_name", "")).lower()
    container_ok = {"mp4": "mp4", "webm": "webm", "gif": "gif"}[container] in format_names
    gate.check("container.matches", container_ok, f"declared {container}, probed {format_names or 'none'}")

    if video is None:
        gate.fail("video.stream", "no video stream in the file")
        return gate.emit(args.json)
    gate.check("video.stream", True, str(video.get("codec_name")))

    gate.check(
        "video.codec", str(video.get("codec_name", "")).lower() == video_codec,
        f"declared {video_codec}, probed {video.get('codec_name')}",
    )
    if pix_fmt:
        gate.check(
            "video.pix_fmt", str(video.get("pix_fmt", "")).lower() == str(pix_fmt).lower(),
            f"declared {pix_fmt}, probed {video.get('pix_fmt')}",
        )
    probe_w, probe_h = int(video.get("width", 0)), int(video.get("height", 0))
    gate.check(
        "video.resolution", (probe_w, probe_h) == (width, height),
        f"declared {width}x{height}, probed {probe_w}x{probe_h}",
    )
    if container == "mp4" and str(video.get("codec_name", "")).lower() in {"h264", "hevc"}:
        gate.check(
            "video.even_dimensions",
            probe_w % 2 == 0 and probe_h % 2 == 0,
            f"{probe_w}x{probe_h} {'even' if probe_w % 2 == 0 and probe_h % 2 == 0 else 'ODD - H.264 needs even dimensions'}",
        )
    declared_ratio = aspect_w / aspect_h
    probed_ratio = (probe_w / probe_h) if probe_h else 0
    ratio_delta = abs(probed_ratio - declared_ratio) / declared_ratio if declared_ratio else 1
    gate.check(
        "video.aspect", ratio_delta <= 0.01,
        f"declared {aspect} ({declared_ratio:.4f}), probed {probe_w}:{probe_h} ({probed_ratio:.4f})",
    )

    try:
        probed_duration = float(fmt.get("duration") or video.get("duration") or 0)
    except (TypeError, ValueError):
        probed_duration = 0.0
    gate.check(
        "duration.matches", abs(probed_duration - duration_s) <= tolerance_s,
        f"declared {duration_s:.3f}s +/-{tolerance_s:.3f}, probed {probed_duration:.3f}s",
    )

    nb_frames = video.get("nb_read_frames")
    counted: int | None = None
    if nb_frames in (None, "N/A"):
        gate.fail("frame.count", "ffprobe could not count frames")
    else:
        counted = int(nb_frames)
        expected = duration_s * fps
        frame_tol = max(2, round(fps * 0.1))
        gate.check(
            "frame.count", abs(counted - expected) <= frame_tol,
            f"counted {counted}, expected {expected:.1f} +/-{frame_tol}",
        )

    if container == "gif" and counted is not None and probed_duration > 0:
        # The GIF muxer stores centisecond timestamps and ffprobe's avg_frame_rate is unreliable
        # for it; the counted frames over the real duration is the measurement that reflects the file.
        probed_fps = counted / probed_duration
        fps_source = "counted frames / duration"
    else:
        rate = str(video.get("avg_frame_rate", "0/0"))
        try:
            num, den = (int(part) for part in rate.split("/"))
            probed_fps = num / den if den else 0.0
        except (ValueError, ZeroDivisionError):
            probed_fps = 0.0
        fps_source = "avg_frame_rate"
    gate.check(
        "video.fps", abs(probed_fps - fps) <= 0.1,
        f"declared {fps:g}, measured {probed_fps:.3f} ({fps_source})",
    )

    if audio_present:
        if audio_stream is None:
            gate.fail("audio.present", "spec declares audio, the file has no audio stream")
        else:
            gate.check("audio.present", True, f"{audio_stream.get('codec_name')} {audio_stream.get('sample_rate')} Hz")
            audio_codec = audio.get("audio_codec")
            if audio_codec:
                gate.check(
                    "audio.codec", str(audio_stream.get("codec_name", "")).lower() == str(audio_codec).lower(),
                    f"declared {audio_codec}, probed {audio_stream.get('codec_name')}",
                )
            sample_rate = audio.get("sample_rate")
            if sample_rate:
                gate.check(
                    "audio.sample_rate", int(audio_stream.get("sample_rate") or 0) == int(sample_rate),
                    f"declared {sample_rate}, probed {audio_stream.get('sample_rate')}",
                )
            channels = audio.get("channels")
            if channels:
                gate.check(
                    "audio.channels", int(audio_stream.get("channels") or 0) == int(channels),
                    f"declared {channels}, probed {audio_stream.get('channels')}",
                )
            try:
                audio_duration = float(audio_stream.get("duration") or probed_duration)
            except (TypeError, ValueError):
                audio_duration = probed_duration
            delta = abs(audio_duration - probed_duration)
            gate.check(
                "av.sync_duration", delta <= av_tolerance,
                f"video {probed_duration:.3f}s, audio {audio_duration:.3f}s, delta {delta:.3f}s <= {av_tolerance:.3f}s",
            )
            try:
                start_delta = abs(
                    float(audio_stream.get("start_time", 0)) - float(video.get("start_time", 0))
                )
            except (TypeError, ValueError):
                start_delta = 0.0
            gate.check(
                "av.sync_start", start_delta <= av_tolerance,
                f"start offset {start_delta:.3f}s <= {av_tolerance:.3f}s",
            )
    else:
        gate.check(
            "audio.present", audio_stream is None,
            "spec declares no audio" + ("" if audio_stream is None else f", but the file has {audio_stream.get('codec_name')}"),
        )

    if container == "mp4" and faststart:
        boxes = top_level_boxes(target)
        kinds = [kind for kind, _, _ in boxes]
        moov = next((offset for kind, offset, _ in boxes if kind == "moov"), None)
        mdat = next((offset for kind, offset, _ in boxes if kind == "mdat"), None)
        ok = moov is not None and mdat is not None and moov < mdat
        detail = f"boxes {kinds}; moov={moov}, mdat={mdat}"
        detail += " (moov before mdat)" if ok else " (moov missing or after mdat - not faststart)"
        gate.check("faststart", ok, detail)
    elif faststart:
        gate.fail("faststart", f"+faststart is not applicable to {container}")
    else:
        gate.check("faststart", True, "not required by the spec")

    if audio_present and audio_stream is not None:
        code, output = run([
            ffmpeg, "-hide_banner", "-nostats", "-nostdin", "-i", str(target),
            "-map", "0:a:0", "-af", "ebur128=peak=true", "-f", "null", "-",
        ])
        loud_values = re.findall(r"I:\s*(-?\d+(?:\.\d+)?)\s+LUFS", output)
        peak_values = re.findall(r"Peak:\s*(-?\d+(?:\.\d+)?)\s+dBFS", output)
        if code != 0 or not loud_values:
            gate.fail("audio.loudness", "ebur128 produced no integrated loudness value")
        else:
            measured = float(loud_values[-1])
            target_lufs = float(audio["loudness_lufs"])
            tolerance_lu = float(audio["tolerance_lu"])
            gate.check(
                "audio.loudness", abs(measured - target_lufs) <= tolerance_lu,
                f"measured {measured:.1f} LUFS, target {target_lufs:.1f} +/-{tolerance_lu:.1f}",
            )
            peak_max = audio.get("true_peak_max_dbtp")
            if peak_max is not None:
                if peak_values:
                    peak = float(peak_values[-1])
                    gate.check(
                        "audio.true_peak", peak <= float(peak_max),
                        f"measured {peak:.1f} dBTP <= {float(peak_max):.1f}",
                    )
                else:
                    gate.fail("audio.true_peak", "ebur128 produced no true-peak value")

    code, output = run([
        ffmpeg, "-hide_banner", "-nostats", "-nostdin", "-i", str(target),
        "-vf", "blackdetect=d=0.1:pix_th=0.10", "-an", "-f", "null", "-",
    ])
    black_values = [float(value) for value in re.findall(r"black_duration:\s*(\d+(?:\.\d+)?)", output)]
    if code != 0 and not black_values:
        gate.fail("black.intervals", "blackdetect could not analyse the file")
    else:
        longest_black = max(black_values) if black_values else 0.0
        gate.check(
            "black.intervals", longest_black <= max_black + 0.05,
            f"longest black {longest_black:.3f}s <= {max_black:.3f}s",
        )

    if max_frozen is not None:
        code, output = run([
            ffmpeg, "-hide_banner", "-nostats", "-nostdin", "-i", str(target),
            "-vf", "freezedetect=n=0.003:d=0.2", "-an", "-f", "null", "-",
        ])
        freezes: list[float] = []
        current_start: float | None = None
        for line in output.splitlines():
            start_match = re.search(r"freeze_start:\s*(\d+(?:\.\d+)?)", line)
            if start_match:
                current_start = float(start_match.group(1))
                continue
            end_match = re.search(r"freeze_end:\s*(\d+(?:\.\d+)?)", line)
            if end_match:
                end = float(end_match.group(1))
                freezes.append(end - (current_start if current_start is not None else 0.0))
                current_start = None
        if current_start is not None:
            # The clip ends while still frozen: the filter never emits freeze_end.
            freezes.append(max(0.0, probed_duration - current_start))
        if code != 0 and not freezes:
            gate.fail("frozen.intervals", "freezedetect could not analyse the file")
        else:
            longest_freeze = max(freezes) if freezes else 0.0
            gate.check(
                "frozen.intervals", longest_freeze <= float(max_frozen) + 0.05,
                f"longest freeze {longest_freeze:.3f}s <= {float(max_frozen):.3f}s",
            )

    frames_dir = Path(args.frames_dir).resolve() if args.frames_dir else None
    if frames_dir:
        frames_dir.mkdir(parents=True, exist_ok=True)
    frame_stats: list[dict[str, object]] = []
    for index, at in enumerate(sample_frames):
        if at < 0 or at > probed_duration + 0.5:
            gate.fail(
                f"frame[{index}].contrast",
                f"{at:.3f}s is outside the file duration {probed_duration:.3f}s",
            )
            continue
        code, output = run([
            ffmpeg, "-hide_banner", "-nostats", "-nostdin", "-ss", f"{at:.3f}", "-i", str(target),
            "-frames:v", "1", "-vf", "signalstats,metadata=print", "-f", "null", "-",
        ])
        stats: dict[str, float] = {}
        for key, value in re.findall(r"lavfi\.signalstats\.(YMIN|YMAX|YAVG)=(\d+(?:\.\d+)?)", output):
            stats[key] = float(value)
        label = f"frame[{index}].contrast"
        if not stats:
            gate.fail(label, f"no signalstats output at {at:.3f}s")
            continue
        contrast = stats.get("YMAX", 0) - stats.get("YMIN", 0)
        avg = stats.get("YAVG", 0)
        ok = contrast >= min_contrast and 16 <= avg <= 235
        gate.check(
            label, ok,
            f"t={at:.3f}s YMIN={stats.get('YMIN')} YMAX={stats.get('YMAX')} YAVG={avg:.1f}; "
            f"contrast {contrast:.0f} >= {min_contrast:.0f} and 16 <= YAVG <= 235",
        )
        frame_stats.append({"at": at, **stats, "png": str(frames_dir / f"frame-{index}-{at:.3f}.png") if frames_dir else None})
        if frames_dir:
            out_png = frames_dir / f"frame-{index}-{at:.3f}.png"
            extract_code, _ = run([
                ffmpeg, "-hide_banner", "-nostats", "-nostdin", "-y", "-ss", f"{at:.3f}",
                "-i", str(target), "-frames:v", "1", str(out_png),
            ])
            if extract_code != 0 or not out_png.is_file():
                gate.fail(f"frame[{index}].extract", f"could not write {out_png}")
    gate.meta["frames"] = frame_stats

    return gate.emit(args.json)


# --------------------------------------------------------------------------- motion

REDUCED = re.compile(r"@media[^{]*prefers-reduced-motion\s*:\s*reduce[^{]*\{", re.I)
EASING = {
    "ease", "ease-in", "ease-out", "ease-in-out", "linear", "step-start", "step-end",
    "normal", "none", "inherit", "initial", "unset", "revert", "revert-layer",
}
CSS_WIDE = {"inherit", "initial", "unset", "revert", "revert-layer"}
IGNORED_KEYFRAME_PROPS = re.compile(r"^(animation|transition|--)", re.I)


def split_top_level(text: str) -> list[str]:
    parts, depth, current = [], 0, []
    for char in text:
        if char == "(":
            depth += 1
        elif char == ")":
            depth = max(0, depth - 1)
        if char == "," and depth == 0:
            parts.append("".join(current).strip())
            current = []
        else:
            current.append(char)
    tail = "".join(current).strip()
    if tail:
        parts.append(tail)
    return parts


def block_after(text: str, brace_index: int) -> str | None:
    depth = 0
    for index in range(brace_index, len(text)):
        char = text[index]
        if char == "{":
            depth += 1
        elif char == "}":
            depth -= 1
            if depth == 0:
                return text[brace_index + 1: index]
    return None


def time_values(text: str) -> list[float]:
    values: list[float] = []
    for value, unit in TIME_VALUE.findall(text):
        number_value = float(value)
        values.append(number_value if unit.lower() == "ms" else number_value * 1000.0)
    return values


def shorthand_properties(value: str) -> tuple[list[str], bool]:
    """Return (properties, implicit_all). CSS default is `all` when no property is named."""
    properties: list[str] = []
    implicit_all = False
    for part in split_top_level(value):
        stripped = part.strip().lower()
        if stripped in CSS_WIDE or stripped == "none":
            continue
        cleaned = TIMING_FN.sub(" ", part)
        tokens = [token for token in re.split(r"\s+", cleaned.strip()) if token]
        found = False
        for token in tokens:
            if TIMES.match(token) or token.lower() in EASING:
                continue
            if re.fullmatch(r"[A-Za-z-]+", token):
                properties.append(token.lower())
                found = True
        if not found:
            implicit_all = True
    return properties, implicit_all


def run_motion(args: argparse.Namespace) -> int:
    _, spec, base_dir = load_spec(args.spec, "motion")
    gate = Gate()
    gate.meta["spec"] = str(Path(args.spec).resolve())

    for key, value in walk_strings(spec):
        if PLACEHOLDER.search(value):
            gate.fail("spec.no_placeholders", f"{key} still contains a placeholder: {value!r}")
            break
    else:
        gate.check("spec.no_placeholders", True, "no TODO/TBD/unknown values")

    try:
        files = required(spec, "files", list)
        if not files or not all(isinstance(item, str) for item in files):
            raise SpecError("files must be a non-empty list of paths")
        allowed_properties = required(spec, "allowed_properties", list)
        if not allowed_properties or not all(isinstance(item, str) for item in allowed_properties):
            raise SpecError("allowed_properties must be a non-empty list of CSS property names")
        allowed_properties = [item.lower() for item in allowed_properties]
        allowed_durations = required(spec, "allowed_durations_ms", list)
        if not allowed_durations or not all(isinstance(item, (int, float)) for item in allowed_durations):
            raise SpecError("allowed_durations_ms must be a non-empty list of numbers")
        allowed_durations = [float(item) for item in allowed_durations]
        enter_ms = number(spec, "enter_ms")
        exit_ms = number(spec, "exit_ms")
        reduced_required = required(spec, "reduced_motion", bool)
        if enter_ms not in allowed_durations or exit_ms not in allowed_durations:
            raise SpecError("enter_ms and exit_ms must both appear in allowed_durations_ms")
        reduced_files = spec.get("reduced_motion_files", files)
        if not isinstance(reduced_files, list) or not reduced_files:
            raise SpecError("reduced_motion_files must be a non-empty list when present")
        tailwind = spec.get("tailwind_classes", [])
        if not isinstance(tailwind, list):
            raise SpecError("tailwind_classes must be a list of class names when present")
    except SpecError as exc:
        die(str(exc))

    sources: list[tuple[Path, str]] = []
    missing: list[str] = []
    wrong_type: list[str] = []
    unreadable: list[str] = []
    for value in files:
        path = resolve(base_dir, value)
        if not path.is_file():
            missing.append(str(path))
            continue
        if path.suffix.lower() != ".css":
            wrong_type.append(str(path))
            continue
        try:
            text = path.read_text(encoding="utf-8-sig")
        except OSError as exc:
            unreadable.append(f"{path}: {exc}")
            continue
        sources.append((path, re.sub(r"/\*.*?\*/", "", text, flags=re.S)))
    gate.check("file.exists", not missing, "; ".join(missing) if missing else f"{len(sources)} css file(s)")
    gate.check("file.css", not wrong_type, "; ".join(wrong_type) if wrong_type else "all inputs are .css")
    gate.check("file.reads", not unreadable, "; ".join(unreadable) if unreadable else "all inputs readable")
    if not sources:
        return gate.emit(args.json)

    properties: list[tuple[str, str]] = []
    implicit_all: list[str] = []
    durations: list[tuple[float, str]] = []

    for path, text in sources:
        for match in re.finditer(r"(?<!-)\btransition-property\s*:\s*([^;{}]+)", text, re.I):
            for part in split_top_level(match.group(1)):
                name = part.strip().lower()
                if name in CSS_WIDE or name == "none":
                    continue
                properties.append((name, f"{path.name}: transition-property"))
        for match in re.finditer(r"(?<!-)\btransition\s*:\s*([^;{}]+)", text, re.I):
            found, all_flag = shorthand_properties(match.group(1))
            properties.extend((name, f"{path.name}: transition") for name in found)
            if all_flag:
                implicit_all.append(f"{path.name}: transition")
            durations.extend((value, f"{path.name}: transition") for value in time_values(match.group(1)))
        for match in re.finditer(r"(?<!-)\btransition-duration\s*:\s*([^;{}]+)", text, re.I):
            durations.extend((value, f"{path.name}: transition-duration") for value in time_values(match.group(1)))
        for match in re.finditer(r"(?<!-)\banimation\s*:\s*([^;{}]+)", text, re.I):
            durations.extend((value, f"{path.name}: animation") for value in time_values(match.group(1)))
        for match in re.finditer(r"(?<!-)\banimation-duration\s*:\s*([^;{}]+)", text, re.I):
            durations.extend((value, f"{path.name}: animation-duration") for value in time_values(match.group(1)))
        for match in re.finditer(r"@keyframes\s+([A-Za-z0-9_-]+)\s*\{", text):
            block = block_after(text, match.end() - 1)
            if block is None:
                continue
            name = match.group(1)
            body = re.sub(r"(?:from|to|-?\d+(?:\.\d+)?%)\s*\{", "{", block)
            for decl in re.finditer(r"([A-Za-z-]+)\s*:", body):
                prop = decl.group(1).lower()
                if IGNORED_KEYFRAME_PROPS.match(prop):
                    continue
                properties.append((prop, f"{path.name}: @keyframes {name}"))

    for name, source in properties:
        gate.check(
            "motion.properties", name in allowed_properties,
            f"{name} ({source}) {'allowed' if name in allowed_properties else 'is not in allowed_properties'}",
        )
    if implicit_all:
        gate.fail(
            "motion.implicit_all",
            "transition without a property name animates all properties: " + "; ".join(implicit_all),
        )
    else:
        gate.check("motion.implicit_all", True, "every transition names its property")

    for value, source in durations:
        if value == 0:
            continue
        gate.check(
            "motion.durations", value in allowed_durations,
            f"{value:g}ms ({source}) {'in' if value in allowed_durations else 'not in'} allowed_durations_ms",
        )
    seen = {round(value, 3) for value, _ in durations}
    gate.check(
        "motion.enter_exit",
        round(enter_ms, 3) in seen and round(exit_ms, 3) in seen,
        f"enter {enter_ms:g}ms {'found' if round(enter_ms, 3) in seen else 'MISSING'}, "
        f"exit {exit_ms:g}ms {'found' if round(exit_ms, 3) in seen else 'MISSING'}",
    )

    if reduced_required:
        for value in reduced_files:
            path = resolve(base_dir, value)
            text = next((body for known, body in sources if known == path), None)
            if text is None:
                if path.is_file():
                    text = re.sub(r"/\*.*?\*/", "", path.read_text(encoding="utf-8-sig"), flags=re.S)
                else:
                    gate.fail("motion.reduced_motion", f"file not found: {path}")
                    continue
            match = REDUCED.search(text)
            if not match:
                gate.fail("motion.reduced_motion", f"{path.name} has no @media (prefers-reduced-motion: reduce)")
                continue
            block = block_after(text, match.end() - 1) or ""
            has_none = re.search(r"(?:animation|transition)\s*:\s*none", block, re.I)
            has_short = re.search(r"(?:animation|transition)-duration\s*:\s*0*\.?01ms", block, re.I)
            opacity_only = bool(
                re.search(r"transition\s*:\s*[^;{}]*\bopacity\b", block, re.I)
                and not re.search(r"\btransform\b", block, re.I)
            )
            gate.check(
                "motion.reduced_motion", bool(has_none or has_short or opacity_only),
                f"{path.name} removes travel inside the reduce block"
                if (has_none or has_short or opacity_only)
                else f"{path.name} reduce block does not set animation/transition to none or an opacity-only cross-fade",
            )
    else:
        gate.fail(
            "motion.reduced_motion",
            "reduced_motion must be true; a missing reduce path is a correctness defect, not a preference",
        )

    for class_name in tailwind:
        if not isinstance(class_name, str):
            gate.fail("motion.tailwind", f"tailwind_classes contains a non-string: {class_name!r}")
            continue
        if class_name == "transition-all":
            gate.fail("motion.tailwind", "transition-all animates layout properties; use transition-transform/transition-opacity")
            continue
        duration = re.fullmatch(r"duration-(\d+)", class_name)
        if duration:
            value = float(duration.group(1))
            gate.check(
                "motion.tailwind", value in allowed_durations,
                f"{class_name} {'in' if value in allowed_durations else 'not in'} allowed_durations_ms",
            )
        elif class_name.startswith("duration-["):
            gate.fail("motion.tailwind", f"{class_name} is an arbitrary duration the gate cannot verify")

    return gate.emit(args.json)


# --------------------------------------------------------------------------- cli

def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="motion-and-video gate")
    sub = parser.add_subparsers(dest="command", required=True)

    media = sub.add_parser("media", help="check a rendered file against its declared spec")
    media.add_argument("--spec", required=True)
    media.add_argument("--frames-dir", default="")
    media.add_argument("--json", action="store_true")
    media.add_argument("--ffmpeg", default="")
    media.add_argument("--ffprobe", default="")
    media.set_defaults(func=run_media)

    motion = sub.add_parser("motion", help="check a UI motion stylesheet")
    motion.add_argument("--spec", required=True)
    motion.add_argument("--json", action="store_true")
    motion.set_defaults(func=run_motion)

    args = parser.parse_args(argv)
    return args.func(args)


if __name__ == "__main__":
    sys.exit(main())
