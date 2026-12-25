---
name: ad-video-engineering
description: "Use when someone asks for a promo, demo, ad, tutorial or \"how to use\" video of an app or website, when the video must look professionally directed instead of a raw screen recording, when words and picture must land together, and when \"just record the screen\" would ship mediocrity."
---

# Ad Video Engineering

A video is a file produced by a pipeline, and every defect in it is a pipeline defect. Nothing
here is a style guide: every rule below is paired with the artifact or command that proves it,
and `scripts/gate.ps1` is the gate that fails when it is not true.

## The two laws

1. **A/V sync.** The video stream's *counted* frame count equals round(duration x fps), and the
   audio stream's duration is within 0.05 s of the video stream's duration. Never trust container
   duration, and never say "frames in both streams" - audio has no frames.
2. **Choreography.** Every cursor action lands on the word that describes it, measured as a frame
   at `word_start - 0.2 s` without the state and at `word_start + 0.2 s` with it. A visual guess
   is not a measurement.

## Phase 0 - Layout and tools

```
work/<run>/
  CONCEPT.md      the creative contract (Phase 1)
  voice/          per-line audio + timings.json
  anchors.csv     the edit specification (Phase 2), frozen by hash
  capture/        clean takes + input timeline logs
  comp/           per-frame PNG sequence
  segments/       rendered shots
  out/            film.mp4, film.srt, poster.png
  verify/         gate output, anchor frames, OCR text
```

Probe before planning: `ffmpeg -version`, `ffprobe -version`,
`python -c "import PIL; print(PIL.__version__)"`, `python -c "import edge_tts; print('ok')"`.
Anything missing takes the Phase 9 route - not an improvisation.

## Shipped scripts - use them, do not rewrite them

All four live beside this file under `scripts/`. They are the difference between a rule and a
result; the reference film below was produced with them unchanged.

| Script | Does | Verified |
|---|---|---|
| `timings.py` | per-line `.vtt` -> `timings.json` (words, delay applied once) | 2 lines / 6 words, +46 ms |
| `compose.py` | capture -> eased camera, designed cursor, click ripples -> encoded shot, no PNG on disk | 360 frames in 29 s |
| `captions.py` | `timings.json` -> `.ass` karaoke + `.srt`; the face and both colours are required token inputs; `--check` proves identical text | PASS 36 chars |
| `gate.ps1` | 35 assertions, non-zero exit | PASSED, exit 0 |

Reference run (2026-12-10, this machine): 2560x1440 capture, 1920x1080 out, 6.0 s, 360 frames,
-14.06 LUFS, 2 anchors with measured frame deltas 91.4 and 39.3 -> **GATE PASSED, exit 0**.

## Phase 1 - CONCEPT.md, before any audio

One sentence per slot. A missing slot stops the run here.

| Slot | Rule |
|---|---|
| product | the exact name as it appears on screen |
| audience | who this is for, in one phrase |
| one_promise | the single sentence the film exists to prove |
| differentiator | something a competitor's screen recording could not show |
| proof | the visible artifact that proves the promise: a real number, a real result, a real state change |
| cta | the exact end-card words and the URL |
| tone | two adjectives, no more |
| banned_claims | claims the product cannot back up |

**The substitution test**, run on every caption line and every VO line: *if the sentence would
still be true, word for word, about a different product, delete it.* At least one line must be
impossible to write without having used this product.

**Banned lines** - the gate greps for these: `Welcome to`, `Let's get started`, `Let's dive in`,
`As you can see`, `And that's it`, `Click here`, `In this video`, `Powerful`, `Seamless`,
`Revolutionary`, `Game-changer`.

**The end card is mandatory**: product name, the CONCEPT.md CTA line, the URL, held long enough
to read on mute. A film that ends on the last frame of the app is not shipped.

Gate: `CONCEPT.md` exists with all 8 slots filled and no banned line in `cta`.

## Phase 2 - anchors.csv, the edit specification

Written and frozen **before** capture.

```
line_id,word,word_start_s,word_end_s,action,shot_id,cursor_x,cursor_y,expected_state,expected_frame
```

- at least one anchor per VO line;
- no two consecutive anchors share the same `action`;
- `expected_state` is checkable by looking at one frame ("address bar contains demo.local"), never
  an adverb ("near the bar");
- anchors are derived from CONCEPT.md, never copied from an example.

Freeze it:

```powershell
(Get-FileHash anchors.csv -Algorithm SHA256).Hash.ToLower() + "  anchors.csv" | Set-Content anchors.csv.sha256
```

An edit after capture invalidates every take.

Gate: schema matches, at least one row per VO line, `.sha256` matches.

## Phase 3 - Capture

The capture route, VM setup, cursor hiding and the input-timeline logger are owned by
`windows-vm-studio` - load it and follow its Phase 5. This skill adds only the contract:
`-draw_mouse 0` with no exception, the timeline log at >= 60 Hz, source >= 2560x1440, `fps=60`
normalisation before any per-frame filter, and re-shoot instead of editing a take (max 2 takes
per shot, then report the blocker).

If the route cannot hide the cursor (Playwright video, host-side grabber) the run is still
possible: the real pointer stays in pixels, and the compositor draws the designed cursor only
where the pointer is hidden. State which route produced the take.

Gate: every take has a sidecar timeline log and a recorded resolution; otherwise re-shoot.

## Phase 4 - Compositor

Default implementation: **Python 3.14 + Pillow 12.3**, one PNG per frame, drawn in this order:
background -> window shadow -> ripple -> cursor. The camera is applied to the source frame before
the overlays.

```powershell
python scripts/compose.py --capture capture/take-01.mp4 --timeline capture/timeline.json `
  --anchors anchors.csv --out segments/shot-01.mp4 --width 1920 --height 1080 --fps 60
```

`compose.py` decodes the capture, draws the camera/cursor/ripple per frame and pipes straight
into the encoder, so no frame sequence ever hits disk (`--dump-frames <dir>` if you want it).
`--frames N` limits the shot length. If Pillow is missing, `ffmpeg overlay` with a per-anchor
enable expression is the fallback - there is no third option, because the raw capture is not an ad.

Laws: eased camera (smoothstep), zoom starts 0.3-0.5 s before a click and is centred at the peak,
one camera track per take, static holds carry a slow push so `freezedetect` stays at 0,
`perspective` (eval=frame) after a lanczos upscale for sub-pixel moves - never `zoompan`.

**Design the cursor and the caption treatment from the product's own palette and type.** The same
44 px white cursor for every client is the default this skill exists to prevent; if the treatment
would look identical on a different product, it has not been designed.

Gate: `comp/frames` count equals source frames; a sampled frame at each anchor shows its
`expected_state`.

## Phase 5 - Voice-over

```powershell
python -m edge_tts --voice en-US-AndrewMultilingualNeural --rate=+2% --write-media voice/l01.mp3 --write-subtitles voice/l01.vtt
```

- `edge-tts` is a Python module here, not a command on PATH - invoke it with `python -m`.
- Windows SAPI voices are rejected.
- Normalise the **whole VO**, not each line: `loudnorm` on a sub-3 s clip is dominated by gating.
  Measure with `ebur128` and apply one gain per line.
- Parse the `.vtt` into `timings.json` with the shipped script, once the delay is measured:

```powershell
python scripts/timings.py --subs voice --out voice/timings.json --delay-ms 46
```

  Every later phase reads `timings.json` and nothing else. The 46 ms figure is MP3 arithmetic,
  not a constant: render a known word, measure the offset once, and record the measured value.

Gate: every line has word timings; total speech fits the CONCEPT.md target duration; the VO sits
within 0.5 LU of -16 LUFS integrated.

## Phase 6 - Assembly

- Segments tile exactly; assert `sum(segment) == total` with a one-frame tolerance, not float equality.
- Crossfade: render segments first, then `xfade`. A single `concat -> xfade` graph fails on ffmpeg
  8.1 with a timebase mismatch; `settb`/`fps` normalisation on both branches is the fix if one
  graph is required.
- Mux: `-c:v libx264 -profile:v high -pix_fmt yuv420p -c:a aac -ar 48000 -ac 2 -movflags +faststart`.

Gate: re-run the frame-count assertion on the assembled file.

## Phase 7 - Captions from one source

`timings.json` is the only source. The shipped script emits both outputs from it, so they cannot
drift. The face and the ink are the project's tokens - the same `tokens.css` `ui-design` writes:
`--font-display` for the face, `--text` for the fill and `--bg` for the outline. The script has no
default face and no default white; given no values it exits 1 and names the missing flag.

```powershell
# tokens.css from the product's source tree (ui-design writes it next to the entry point)
$css        = Get-Content -LiteralPath tokens.css -Raw
$fontFamily = [regex]::Match($css, '--font-display:\s*("[^"]+"|[^;,]+)').Groups[1].Value.Trim().Trim('"')
$ink        = [regex]::Match($css, '--text:\s*(#[0-9A-Fa-f]{6})').Groups[1].Value
$outline    = [regex]::Match($css, '--bg:\s*(#[0-9A-Fa-f]{6})').Groups[1].Value
python scripts/captions.py --timings voice/timings.json --ass out/film.ass --srt out/film.srt `
  --font $fontFamily --ink $ink --outline $outline
python scripts/captions.py --ass out/film.ass --srt out/film.srt --check
```

Burn with `-vf ass=out/film.ass`. The `--check` form must print PASS before the gate is run.

Boxless style: the fill is the project's `--text` token and the outline its `--bg` token, outline
2.5-3, soft shadow, no background box. Max ~54 chars at 16:9 and
~40 at 9:16, never orphan a single word, never hold a caption across a cut.

Gate: srt text equals ass text; readability sampled on the brightest and darkest frame under each
caption and computed in `verify/`.

## Phase 8 - The gate

`scripts/gate.ps1` ships with this skill. It exits non-zero when any assertion fails, and its
output must be pasted into the report.

```powershell
powershell -File scripts/gate.ps1 -Video out/film.mp4 -TargetDuration 30 `
  -AnchorsCsv anchors.csv -SrtPath out/film.srt -AssPath out/film.ass `
  -Timings voice/timings.json -Concept CONCEPT.md -Poster out/poster.png `
  -Capture capture/take-01.mp4 -SignoffPath OWNER_SIGNOFF.md
```

35 assertions: input; fps; **counted frames == duration x fps**; audio/video duration delta;
48 kHz stereo; duration target; output resolution; **capture resolution >= 2560x1440**; h264;
yuv420p; High profile; even dimensions; `+faststart`; 0 black; 0 frozen; **-14 LUFS +/-0.5**;
**true peak <= -1.0 dBTP**; anchors schema / rows / range / no-repeat / **frozen hash**;
**every VO line anchored**; **.srt == .ass text**; `.srt` cue timing; **no banned phrase**;
**CONCEPT.md 8 slots**; **CTA clean**; **timings present**; **poster is not frame 0**;
**each anchor shows a visible change across its word** (measured in a 480x270 region around the
anchor); owner `listen` + `look`; hero asset not tracked.

Proven on this machine (2026-12-10, ffmpeg 8.1): the reference film returns **35 PASS, exit 0**;
a 1280x720 film fails resolution; a black clip fails `blackdetect` + `freezedetect`; a repeated
anchor action and an unfrozen table fail; a caption containing `Welcome to` fails; an anchor whose
frame does not change across its word fails with the measured delta printed.

**Known limit, stated so it is not over-trusted:** the anchor check proves a visible change
happened, not that it was the *right* change. Judging the state needs eyes - use the vision frame
sweep, or wire OCR (`-OcrFramesDir`, needs tesseract) for text states.

## Phase 9 - Failure matrix

| Tool or condition | Probe | Fix | Still missing |
|---|---|---|---|
| ffmpeg / ffprobe | `ffmpeg -version` | `winget install --id Gyan.FFmpeg --source winget` | do not start; report UNAVAILABLE |
| Pillow | `python -c "import PIL"` | `python -m pip install pillow` | ffmpeg overlay fallback |
| edge-tts | `python -c "import edge_tts"` | `python -m pip install edge-tts` | **never** SAPI; stop, report UNAVAILABLE |
| TTS endpoint unreachable | one test render | retry with backoff | UNAVAILABLE for the VO; stop |
| cursor cannot be hidden | inspect the route | composite the designed cursor where hidden | state the route in the report |
| capture unusable | watch the take | re-shoot | after 2 takes, report the blocker |

## Phase 10 - Secrets on camera

Before capture: sanitised fixture paths (`<demo-path>`), fake key names, no `.env` on screen.
After assembly: read every anchor frame plus a 1 s sweep, OCR the text, and grep for `sk-`,
`Bearer`, `API_KEY=`, `\Users\<name>\`, `@gmail`. One hit is blocking. The report carries the OCR
output, not a claim.

## Owner gates

`OWNER_SIGNOFF.md` in the run directory:

```
listen: <ISO timestamp> <approved|rejected> <note>
look:   <ISO timestamp> <approved|rejected> <note>
```

Release is blocked without both. If the owner is unavailable the deliverable is labelled
UNAVAILABLE and is not reported as done - there is no "left open, stated" path.

## Release is blocked when

any gate assertion fails; any anchor is missing or the table is unfrozen; any secret hit; either
signoff is absent; the poster is frame 0; the source is under 1440p; captions and `.srt` disagree;
a tracked hero asset would be overwritten; the end card is missing.

## Definition of done

Gate exit 0 with its output pasted; every anchor verified on frames with `offset_ms` recorded;
CONCEPT.md complete with no banned line shipped; captions and `.srt` identical; both signoffs
present; deliverables named `<product>-<descriptor>-<YYYY-MM-DD>-<16x9|9x16|1x1>.mp4`, hashed,
with `.srt` and a poster that is not frame 0.

## Siblings - do not duplicate

- capture route, VM, cursor hiding, input logging -> `windows-vm-studio`
- ffmpeg recipes and the general video bar -> `motion-and-video` (this skill is stricter: burned-in
  **and** `.srt`)
- final independent audit -> `senior-work-audit` + `project-quality-chain`
- artifact placement and hashing -> `organizer`

## Sink retention

The run root is the organizer sink `.work/<YYYY-MM-DD>-<slug>/`, never a bare `work/<run>/`. `comp/`, `segments/`, rejected takes and assembly intermediates are disposable with that run. The film, its `.srt`, the poster, `anchors.csv` with its hash and `OWNER_SIGNOFF.md` live in the project tree, and while a film waits for the owner's signature its run is pinned with an empty `.keep` file in the run directory.

## Sources

- Screen Studio animation model: https://screen.studio/guide/animations
- Cursor and auto-zoom recipes: https://github.com/varghq/skills/blob/55ac28d4b4f336f9235df38d1d7aa639e4bec942/varg-video-edit-library/references/cursors.md
- Per-frame composition order: https://github.com/langwatch/langwatch/blob/9312bda5375dd6631570cc336cd047b202ced78c/docs/scripts/video/polish-recording.mjs
- Capture-time input logging: https://github.com/sickn33/agentic-awesome-skills/blob/main/skills/screenstudio-alt/SKILL.md (the commit-pinned URL in the previous revision returned 404; `main` verified 2026-12-10)
- Provenance: ten production rounds of a released ad (v1-v10).
