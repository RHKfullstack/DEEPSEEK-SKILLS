# Video tools and ffmpeg recipes

Part of the `motion-and-video` skill. `<base>` and every other path mean the same as in its SKILL.md.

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
