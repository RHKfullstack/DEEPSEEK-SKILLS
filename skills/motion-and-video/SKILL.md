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

## Phases 2 and 3 - The tools and the ffmpeg recipes

**Read `references/ffmpeg.md` before any ffmpeg command.** It lists the tools this machine really has and tested recipes. Two
traps: `convert` on Windows is a disk tool, not ImageMagick, and `drawtext` without `fontfile` crashes ffmpeg here.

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

## Sink retention

`frames/`, `palette.png` and `sheet.png` are written under `.work/<YYYY-MM-DD>-<slug>/tmp/`. The rendered output is copied into the project tree, or its run is pinned with an empty `.keep` file in the run directory. `.work/character/<id>/character-report.json` is fixed gate state, not a dated run, and the successor sweep never touches it.

## Sources

`references/sources.md`.
