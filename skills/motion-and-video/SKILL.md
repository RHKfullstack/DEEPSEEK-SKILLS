---
name: motion-and-video
description: Use when a page needs a transition, an icon must animate, or someone asks for a video, GIF or demo clip. Ships a media gate that counts frames, measures A/V sync, loudness and faststart on the real file, and a motion gate that refuses a 600 ms transition with no reduced-motion block.
---

# Motion and Video

A deliverable in this domain is three artifacts: **the thing** (a stylesheet or component change, or a
rendered media file), **the spec** that declares what it should be, and **gate output with exit 0**.
A paragraph that explains how to make the video is not a deliverable. A recipe that was copied and not
run is not a deliverable. "It looks smooth" is not a deliverable.

Two failure modes this skill exists for: the animation that animates a layout property and janks, and
the model that says "here is how you would make a video" without producing a file.

## Rule 0 - the default is banned

The generic answer - "use a 200ms ease-out transform transition" or "run ffmpeg with xfade" - is
banned unless it arrives with:

1. the spec (`templates/motion-spec.json` or `templates/media-spec.json`) filled with no `TODO`;
2. the artifact the spec describes, at a path you can probe;
3. the gate's real output pasted, with its exit code.

If any of the three is missing, the work is not done. If the artifact cannot be produced, label it
`UNAVAILABLE`, give the exact command that would produce it, and stop.

## Phase 0 - Which medium is this actually?

| What the owner wants | What to build | Not this |
|---|---|---|
| A page or component feels alive | CSS transition / WAAPI on `transform` and `opacity` | a `<video>` of the UI |
| An icon reacts to a press | motion in the icon's own parts - `icon-design` owns the icon | a GIF of the icon |
| A short demo of a flow | screen capture: Playwright for a DOM interaction, `ffmpeg -f gdigrab` for everything else | 40 hand-placed frames |
| A shareable clip, GIF or reel | `ffmpeg` from frames or a recording | a screen recording of a screen recording |
| A title card, lower third, caption | `ffmpeg` overlay/drawtext, or an SVG rendered by the browser | a slide deck export |
| A looping illustration | SVG + WAAPI, or a sprite sheet | a 4 MB GIF |
| A product ad, promo or "how to use" film | **`ad-video-engineering`** - it owns the anchor table, the 35-assertion gate and owner sign-off | the generic video bar in this skill |

Decide this before writing anything, and write the decision in `templates/deliverable.md` (rows 1-2).
Building a CSS animation when the owner asked for a video is the most common wasted effort here.

**EVIDENCE: `templates/deliverable.md` rows 1-2 completed, with every rejected medium named.**

## Phase 1 - UI motion that does not jank

The scale is `120/200/320` (micro, standard, enter/exit). `creative-designer` owns that scale; the line
here mirrors it, and the run's `motion-spec.json` is the operative list the gate checks.

- **Animate `transform` and `opacity` only.** Width, height, top, left, margin and padding force layout
  on every frame. That is the difference between smooth and "laggy on a real phone".
- **Durations:** 120 ms micro (hover, press, focus), 200 ms standard (expand, open), 320 ms enter/exit
  (modal, drawer, route). Nothing over 400 ms unless it is a deliberate scene change. When the duration
  must be computed (spring, physics), declare it in `allowed_durations_ms` with a one-line reason in the
  deliverable - the gate checks what the CSS actually uses. No formula is asserted here without a
  derivation that ships with it.
- **Easing:** ease-out entering (`cubic-bezier(0, 0, .2, 1)`), ease-in leaving
  (`cubic-bezier(.4, 0, 1, 1)`). Linear reads as mechanical.
- **Exit is faster than enter** - leaving should not feel like waiting.
- **One moving element per view.** Name it in the deliverable and show one mid-motion screenshot. This
  is human judgement; the screenshot is what makes the claim reviewable.
- **Stagger 30-60 ms** when a list enters, and cap the total under ~500 ms regardless of item count.
- **Reduced motion is a correctness requirement.** `@media (prefers-reduced-motion: reduce)` must remove
  travel: either `transition: none; animation: none;` or an opacity-only cross-fade. The gate reads the
  block and accepts those two forms only.
- **Never animate on scroll without a reason**, and never hijack scroll.
- **Reserve the space.** An animation that reflows the page around it is worse than no animation.

Write the motion to a stylesheet the gate can read, then run:

```powershell
python <skill-base>/scripts/motion_video_gate.py motion --spec motion-spec.json
```

The gate parses the CSS you name and checks: every animated property (`transition`, `transition-property`,
`@keyframes`) is in `allowed_properties`; no `transition` silently defaults to `all`; every duration is
in `allowed_durations_ms`; the declared enter and exit values are present; the reduce block removes
travel; and for Tailwind projects the declared `duration-*` classes are on the same scale.

**The gate cannot see** whether the motion means anything, whether one element really moves, or what
the screen looks like mid-animation. Those are the screenshot and the deliverable record.

**EVIDENCE: `motion-spec.json`, gate output `GATE: PASS` with exit 0, and the mid-motion screenshot path.**

## Phase 2 - The tools, verified on this machine 2026-12-10

**A tool that is not on this list is not available - do not claim it.**

| Need | Tool | State here |
|---|---|---|
| mp4 / webm / GIF from frames or a clip | `ffmpeg` | **present, 8.1** (`Gyan.FFmpeg ...\ffmpeg-8.1-full_build\bin\ffmpeg.exe`) |
| probe, count frames, measure loudness, black/freeze, frame stats | `ffprobe` + `ffmpeg filters` | **present** (same build) |
| cut, concat, trim, scale, crossfade, caption, overlay | `ffmpeg` | present |
| contact sheet, thumbnail, frame extraction | `ffmpeg -vf tile`, `-frames:v 1` | present |
| raster compose, text on an image, image diff | Pillow | **present, 12.3.0** (`python -c "import PIL"`) |
| simple SVG -> PNG | ImageMagick | **present, 7.1.2-36**. Its `svg` delegate points at `rsvg-convert`, which is **absent**, so it falls back to the internal MSVG renderer: fine for simple geometry and text, unreliable for CSS and webfonts |
| design-accurate SVG -> PNG | Playwright (open the SVG, screenshot) | **present in this harness** |
| SVG optimise | `svgo` | **absent**; `npx --yes svgo` works and is a download, so say so |
| Inkscape | `inkscape` | **absent** (`winget install Inkscape.Inkscape`) |
| programmatic video in React | `remotion` | **absent**: not resolvable from this workspace. The CLI is reachable only as `npm exec --yes --package=@remotion/cli -- remotion --version`, and a render needs its own Chrome Headless Shell download - do not propose it as ready |
| screen interaction recording | Playwright video/screencast | present in this harness |

**The Windows trap:** `convert` on this machine is `%WINDIR%\system32\convert.exe` - the NTFS
volume-conversion tool, not ImageMagick. Running it on a PNG does nothing useful and can be destructive.
Use `magick`, or Pillow, or the browser.

### Detect first, install only what is missing

One pass answers it, and the printed version is both the detection and the proof:

```powershell
foreach ($t in @('ffmpeg','ffprobe','magick','inkscape','svgo')) {
  $c = Get-Command $t -ErrorAction SilentlyContinue
  if ($c) {
    "PRESENT $t -> $($c.Source)"
    if ($t -like 'ff*') { & $t -version 2>&1 | Select-Object -First 1 }
    else                { & $t --version 2>&1 | Select-Object -First 1 }
  } else { "MISSING $t" }
}
python -c "import PIL; print('PRESENT Pillow', PIL.__version__)" 2>$null
if ($LASTEXITCODE -ne 0) { "MISSING Pillow" }
```

- Present means done - use it, never reinstall it.
- Install only the `MISSING` lines, then re-run the same command to prove the install landed.
- Put the found/missing list in the report; the next session should not rescan the machine.

| Tool | Install | Verify |
|---|---|---|
| ImageMagick | `winget install --id ImageMagick.ImageMagick --accept-package-agreements --accept-source-agreements` | `magick -version` |
| Inkscape | `winget install --id Inkscape.Inkscape --accept-package-agreements --accept-source-agreements` | `inkscape --version` |
| svgo | `npm install -g svgo` | `svgo --version` |
| ffmpeg, if missing | `winget install --id Gyan.FFmpeg --accept-package-agreements --accept-source-agreements` | `ffmpeg -version` |

A refused install is a result: quote the error, label the step `UNAVAILABLE`, and give the owner the
command. Never claim a tool from memory - the version command is the only proof.

**EVIDENCE: the detection block's real output, and `Get-Command` for every tool the plan uses.**

## Phase 3 - The ffmpeg recipes

Copy these, run them, and quote the real invocation. The probe and crossfade recipes were run on
ffmpeg 8.1 here on 2026-12-10, the parameterised caption recipe on 2026-12-11; the others are
standard invocations and are not claimed as verified - run one before relying on it.

```powershell
# probe first, always: duration, counted frames, fps, size, codecs, stream durations
ffprobe -v error -count_frames -show_entries "format=duration,size:stream=codec_type,codec_name,width,height,avg_frame_rate,duration,nb_read_frames" -of default=noprint_wrappers=1 "$in"

# PNG sequence -> mp4 (H.264, web-safe, even dimensions required)
ffmpeg -y -framerate 30 -i "frame-%04d.png" -c:v libx264 -pix_fmt yuv420p -crf 18 -movflags +faststart "$out.mp4"

# trim
ffmpeg -y -ss 00:00:02.5 -to 00:00:08 -i "$in" -c:v libx264 -crf 18 -c:a aac "$out.mp4"

# crossfade two clips: video AND audio. xfade alone never touches audio; -map "[v]" alone ships a mute clip.
# Both inputs need audio, and clip A must be at least offset+duration long (here 6s for offset 4.5 + 1.5).
ffmpeg -y -i a.mp4 -i b.mp4 -filter_complex "[0:v][1:v]xfade=transition=fade:duration=1.5:offset=4.5[v];[0:a][1:a]acrossfade=d=1.5:c1=tri:c2=tri[a]" -map "[v]" -map "[a]" -c:v libx264 -crf 18 -pix_fmt yuv420p -c:a aac -b:a 128k "$out.mp4"

# scale to 1080p, keep aspect, even numbers
ffmpeg -y -i "$in" -vf "scale=-2:1080" -c:v libx264 -crf 20 -pix_fmt yuv420p "$out.mp4"

# a caption that fades in over 1.0-1.4s and out over 4.0-4.4s, in the project's own face and ink.
# The face and the ink are tokens, not literals: --font-display is the face, --text the fill and
# --bg the outline, read from the same tokens.css ui-design writes. No font name and no "white"
# appears here, so a rebrand re-renders the video without editing this recipe.
$css        = Get-Content -LiteralPath design/tokens.css -Raw
$fontFamily = [regex]::Match($css, '--font-display:\s*("[^"]+"|[^;,]+)').Groups[1].Value.Trim().Trim('"')
$ink        = [regex]::Match($css, '--text:\s*(#[0-9A-Fa-f]{6})').Groups[1].Value
$outline    = [regex]::Match($css, '--bg:\s*(#[0-9A-Fa-f]{6})').Groups[1].Value
if (-not ($fontFamily -and $ink -and $outline)) { throw 'tokens.css has no --font-display, --text or --bg' }

# fontfile is NOT optional: this build has no fontconfig default and drawtext without it crashes
# ffmpeg with an access violation (0xC0000005) instead of failing. Resolve the token family to its
# real file through the Windows font registry, then escape the drive colon for the filtergraph.
$familyKey = $fontFamily -replace '\s*\((TrueType|OpenType)\)$', ''
$fontFile  = $null
foreach ($hive in @(
    @{ Key = 'HKLM:\SOFTWARE\Microsoft\Windows NT\CurrentVersion\Fonts'; Dir = "$env:WINDIR\Fonts" },
    @{ Key = 'HKCU:\SOFTWARE\Microsoft\Windows NT\CurrentVersion\Fonts'; Dir = "$env:LOCALAPPDATA\Microsoft\Windows\Fonts" })) {
  if (-not (Test-Path $hive.Key)) { continue }
  $hit = (Get-ItemProperty $hive.Key).PSObject.Properties |
    Where-Object { ($_.Name -replace '\s*\((TrueType|OpenType)\)$', '') -eq $familyKey } |
    Select-Object -First 1
  if ($hit) { $fontFile = [IO.Path]::Combine($hive.Dir, [IO.Path]::GetFileName($hit.Value)); break }
}
if (-not $fontFile -or -not (Test-Path -LiteralPath $fontFile)) {
  throw "font '$fontFamily' is not installed for this user - install it and re-run"
}
$fontPath = ($fontFile -replace '\\', '/') -replace ':', '\:'
$fill     = $ink -replace '^#', '0x'
$edge     = $outline -replace '^#', '0x'
ffmpeg -y -i "$in" -vf "drawtext=fontfile='$fontPath':text='Sample':fontsize=48:fontcolor=${fill}:bordercolor=${edge}:borderw=2:x=(w-text_w)/2:y=h-140:alpha='if(lt(t,1),0,if(lt(t,1.4),(t-1)/0.4,if(lt(t,4),1,if(lt(t,4.4),(4.4-t)/0.4,0))))'" "$out.mp4"

# high-quality GIF: palette first, then map it (the two-pass is not optional)
ffmpeg -y -i "$in" -vf "fps=15,scale=640:-1:flags=lanczos,palettegen" palette.png
ffmpeg -y -i "$in" -i palette.png -lavfi "fps=15,scale=640:-1:flags=lanczos[x];[x][1:v]paletteuse" "$out.gif"

# contact sheet: one frame every 2s, 4 columns
ffmpeg -y -i "$in" -vf "fps=0.5,scale=320:-1,tile=4x3" sheet.png

# record the screen on Windows (gdigrab), 30fps, capped at 20s
ffmpeg -y -f gdigrab -framerate 30 -i desktop -t 20 -c:v libx264 -crf 20 -pix_fmt yuv420p "$out.mp4"
```

**The caption face and the ink are the project's tokens.** The `drawtext` recipe reads
`--font-display`, `--text` and `--bg` from the project's `tokens.css` - the same tokens `ui-design`
writes - never a family name or `white` typed into the recipe. For karaoke `.ass` captions from one
timing source, `ad-video-engineering`'s `captions.py` takes the same three values as `--font`,
`--ink` and `--outline`, and refuses to run without them.

Rules that prevent the usual damage:

- **Even dimensions** for H.264 (`scale=-2:...` keeps them even). An odd height fails the encode with a
  confusing error.
- **`-movflags +faststart`** so the file plays before it finishes downloading. The gate reads the MP4
  box order and fails when `moov` sits after `mdat`.
- **`-crf 18-23`** for H.264; below 18 is wasted bytes for screen content, above 23 shows banding.
- **Audio:** `-c:a aac -b:a 128k`, then *measure* loudness instead of guessing: the gate runs
  `ebur128` and compares integrated loudness and true peak with the spec. For web delivery declare
  `-14 LUFS` as the target and `-1.0 dBTP` as the ceiling unless the destination says otherwise.
- **Never scale up** a recording; re-record at the target size.
- `-ss` before `-i` is input seeking. The trim recipe above is the common form; re-probe the result
  because keyframe seeking can land on the previous frame (untested here).

**EVIDENCE: the exact command, its exit code, and the gate output for the produced file.**

## Phase 4 - The generic video bar

- **The first two seconds show the thing.** No logo intro, no slow fade from black; the product is on
  screen immediately. The gate fails a black interval over the declared `max_black_s` (0.2 s default)
  and the deliverable shows frame 0.
- **Resolution and aspect are declared in the spec** and checked against the file. A 16:9 clip in a 9:16
  slot fails `video.aspect`.
- **Captions** burned in or shipped as `.srt` - every video with speech. Burn-in for social, `.srt` for
  anything the owner will edit. This gate checks the file; a caption that must match a `.srt` word for
  word is `ad-video-engineering`'s check.
- **No audio that autoplays.** One tap to mute. The spec records whether audio exists, and the gate
  fails when the declared audio state and the file disagree.
- **A title for the silent viewer**, since most feeds play muted.
- **End on the state, not on a fade.** The last sampled frame is checked for contrast and shown.
- **Frame count is counted, not inferred** from duration: `nb_read_frames` must match `duration x fps`
  within a small tolerance, so a truncated render is caught even when the container duration looks right.

**EVIDENCE: three frames (0%, midpoint, last) extracted by the gate, and frame 0 shown in the reply.**

## Phase 5 - Prove the file

1. Copy `templates/media-spec.json` beside the output and fill every field from the destination and the
   deliverable decision. A `TODO` or `unknown` value is refused by the gate.
   `characters` lists every character made from a picture that the video shows, with the report
   `check-character.mjs` of `character-from-picture` wrote, the model that was filmed, and the `film.json` that
   its `film.py` wrote. The character is filmed with `film.py` only: the same cel colour, shadow and ink line it
   was judged in. Lighting the model with studio lights and its raw materials makes a plastic or clay figure,
   another character. Frames from `film.py` are laid into the video as they are. A video never
   shows a character before its `CHARACTER PASS`: make the character first, then film that very model.
   `[]` is a claim that no such character is in the video, and the deliverable record says so.
   `request` holds the owner's own words asking for the video, copied as they wrote them. When those words ask
   for a character in 3D, in Blender, as a model or as a turntable, `characters` lists that model: pictures of the
   character, a reference sheet or a scene of reference planes are not the result, and the gate refuses
   `[]` (`character.asked`). Never make the request smaller than the owner's words.
2. Run:

```powershell
python <skill-base>/scripts/motion_video_gate.py media --spec media-spec.json --frames-dir frames
```

3. Paste the real output and exit code. Exit 0 is `GATE: PASS`; exit 1 is a failed check; exit 2 means
   the spec or the toolchain is broken - fix that before touching the file.
4. Show one frame in the reply (`![frame](frames/frame-0-0.000.png)`). A path the owner has to open is
   not a preview.
5. A failed check is fixed, not argued with. Two failed fix cycles: report the gate output as the
   blocker and stop - do not relabel it done.

What the gate measures, exactly: that every character listed is the model `character-from-picture` passed
(`check-character.mjs --verify`), container, codec, pixel format, resolution, aspect, fps, duration,
counted frames, audio presence/codec/rate/channels, A/V duration and start deltas, `moov` before `mdat`,
integrated loudness and true peak, black intervals, declared frozen intervals, byte ceiling, and the
contrast of the three sampled frames. It does not judge content - that is the deliverable record.

**EVIDENCE: the gate's `GATE: PASS` line with exit 0, and the frame shown.**

## Phase 6 - The deliverable record

Fill `templates/deliverable.md` in the run sink. It forces the medium decision, the spec path, the gate
output, the measured values, the frames, the human-judgement rows, and the `UNAVAILABLE` list. A report
that cannot fill these rows is not a finished deliverable.

**EVIDENCE: the filled `deliverable.md` path.**

## Stop conditions

Stop and report, do not guess, when any of these is true:

1. The destination, aspect or duration has not been decided by the owner, and no existing component or
   slot defines it. Ask one question and stop; do not guess a destination.
2. The request is a product ad, promo, demo film or tutorial - route to `ad-video-engineering` and use
   its 35-assertion gate. This skill's gate is not a substitute for it.
3. The gate exits 2 (broken spec or missing ffmpeg), or exits 1 after two fix cycles.
4. A required tool is absent and its install is refused: label the step `UNAVAILABLE` with the exact
   command. Never describe a file that was not produced.
5. A screen recording would capture credentials, tokens, real customer data or a personal desktop:
   sanitise the fixture or use `windows-vm-studio`, and stop if neither is available.
6. The only "preview" is a path the owner must open: produce a visible frame first.
7. The audio target cannot be met after two `loudnorm` passes: report the measured LUFS, do not claim
   the target.
8. The motion needs an animation runtime that is not installed: do not present an unverified install as
   ready; state the dependency and stop.

## Anti-default table

| Default | What stops it |
|---|---|
| "Here is how you would make a video" with no file | spec + file + gate exit 0, or `UNAVAILABLE` with the command |
| Proposing a tool from a tutorial | `Get-Command` output for every tool used |
| Running `convert` on an image on Windows | that is the NTFS tool; use `magick`, Pillow, or the browser |
| Animating `height`, `width`, `left`, `top`, `margin` | `motion.properties` fails anything outside `allowed_properties` |
| A 600 ms bouncy hover | `motion.durations` fails any duration off the declared scale |
| `transition: all 200ms` or a shorthand with no property | `motion.implicit_all` fails it |
| Ignoring reduced motion | `motion.reduced_motion` requires the reduce block |
| GIF straight from a video without a palette | the two-pass `palettegen`/`paletteuse` recipe |
| An odd-height H.264 encode | `video.even_dimensions` |
| Shipping a mute "crossfade" because xfade ran | `acrossfade` + audio checks in `media` |
| "About -14 LUFS" with no measurement | `audio.loudness` compares measured LUFS and true peak |
| "A few MB" as a size check | `max_bytes` is a declared number |
| Reporting the file done without looking at a frame | `frame[*].contrast` plus the frame shown in the reply |
| A black or frozen render passing on duration alone | `black.intervals`, `frozen.intervals`, frame contrast |

## Definition of done

- The medium was decided and written down, rejected options named.
- The spec exists, has no `TODO`/`unknown`, and matches the artifact.
- The gate ran on the real artifact and printed `GATE: PASS`; the output and exit code are in the report.
- For a file: three frames extracted, frame 0 shown in the reply, loudness measured when the file has
  audio.
- For UI motion: the stylesheet the gate read, plus a mid-motion screenshot.
- Anything not produced is labelled `UNAVAILABLE` with the command that would produce it.
- The filled `templates/deliverable.md` is in the run sink.

## Failure modes

1. **The CSS answer to a video request** - an animation where a file was wanted.
2. **The tutorial tool** - commands copied for a tool this machine does not have.
3. **The Windows `convert`** - the NTFS tool invoked on a PNG.
4. **The jank** - layout properties animated, fine on a desktop, unusable on a phone.
5. **The black video** - correct duration, no image, never frame-checked.
6. **The mute crossfade** - `xfade` without `acrossfade`, reported as "audio included".
7. **The 40 KB or 200 MB clip** - a broken encode, or no `-crf`/scale/faststart, reported as done.
8. **The hard pop called a fade** - a step-function alpha reported as a fade.
9. **The unmeasured loudness claim** - "-14 LUFS" with no ebur128 output behind it.

## Sibling boundary - what this skill does not own

- **`ad-video-engineering`** owns the product-ad pipeline: `CONCEPT.md`, `anchors.csv`, per-anchor proof,
  the 35-assertion gate, owner `listen`/`look` sign-off, poster and naming. Route an ad there. This
  skill's `media` gate is the generic file bar and may run first, never instead.
- **`ui-design`** owns tokens and layout; **`creative-designer`** owns the universal 120/200/320 scale;
  **`icon-design`** owns motion inside an icon's parts; **`senior-frontend-engineering`** owns the frame
  budget and INP; **`game-client-2d`/`game-client-3d`** own the game loop.
- **`character-from-picture`** owns every character made from the owner's picture: the turnaround sheet,
  the part-by-part build in Blender and its `CHARACTER PASS`. This skill films only a character that
  passed, and its gate refuses one that did not. A video does not start with the character: a clay or
  close-enough model is never filmed as the owner's character.
- **`windows-vm-studio`** owns clean OS capture; **`live-preview-gate`** owns showing a running preview
  to the owner; **`organizer`** owns where the spec, frames and output live (run sink, never the repo
  root); **`project-quality-chain`** owns the final done block; **`senior-work-audit`** owns the
  independent audit.

## The gate itself

- `scripts/motion_video_gate.py` - the two subcommands above. Exit 0 pass, 1 failed check, 2 cannot run.
  Needs Python 3.10+ (this host: 3.14.4). Every `scripts/` and `templates/` path in this file resolves
  against the skill's base directory, which the loader reports.
- `scripts/make_fixtures.py` - regenerates three passing and seven failing fixtures (media faststart,
  black/frozen, loudness/sync, a character never passed, a 3D request with no model, motion property, motion duration/reduced-motion) so the gate can be
  re-proven on any machine with ffmpeg. `--out` is required: point it at the run sink, never the repo
  root.

## Sources

- [MDN - Using CSS animations](https://developer.mozilla.org/en-US/docs/Web/CSS/CSS_animations/Using_CSS_animations) - the property set and compositing guidance behind "transform and opacity only".
- [MDN - `prefers-reduced-motion`](https://developer.mozilla.org/en-US/docs/Web/CSS/@media/prefers-reduced-motion) - the media query and why removing presence, not slowing it, is the fallback.
- [web.dev - Animations and performance](https://web.dev/articles/animations-guide) - which properties trigger layout and paint, and the 60 fps budget.
- [ffmpeg documentation](https://ffmpeg.org/documentation.html) - the filter graph and the command-line options used above.
- [ffmpeg filters](https://ffmpeg.org/ffmpeg-filters.html) - `xfade`, `acrossfade`, `drawtext`, `palettegen`, `blackdetect`, `freezedetect`, `signalstats`, `ebur128`.
- [ffmpeg formats](https://ffmpeg.org/ffmpeg-formats.html) - `-movflags +faststart` and the MP4 muxer.
- Local verification 2026-12-10: `ffmpeg 8.1-full_build` and `ffprobe` at the WinGet Gyan path;
  `magick 7.1.2-36` (SVG delegate `rsvg-convert` missing, MSVG fallback renders simple SVG); Pillow
  12.3.0; `inkscape`, `svgo`, `rsvg-convert` absent; `convert` resolves to `System32\convert.exe`;
  drawtext without `fontfile` exits `0xC0000005`; `xfade` alone produces a video-only stream;
  `ebur128` measured -14.0 LUFS on a `loudnorm` render; the gate's five failing fixtures exit 1.
