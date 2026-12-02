---
name: ad-video-engineering
description: Direct and produce a production app-demo / product ad video end to end - a word-timed neural voice-over, cursor choreography anchored to the voice, Screen-Studio-style capture and composition (designed cursor, click ripples, anticipatory auto-zoom), gap-free assembly under the A/V sync law, boxless captions, loudness-normalized audio, and the frame-level verification gate. Use when someone asks for a promo, demo, ad, tutorial or "how to use" video of an app or website, when the video must look professionally directed instead of a raw screen recording, when words and picture must land together, and when "just record the screen" would ship mediocrity. Built and proven across ten production rounds on a real released ad (v1-v10).
---

# Ad Video Engineering

**A video is a file produced by a pipeline, and every defect in it is a pipeline defect.** Ten rounds of a real production ad produced ten failure classes; each one is now a law in this skill. The two laws above all others:

1. **The A/V sync law**: the picture must be edited against the voice, and the edit must be *asserted* - rendered video frames must equal duration x fps in BOTH streams, counted independently. Never trust container duration. A container can say 87.6 s while the video stream holds 85.7 s of frames; every action then lands up to 1.9 s before its word and the whole ad reads broken even though every check "passed".
2. **The choreography law**: every cursor action lands ON the voice-over word that describes it. The anchor table (word -> action -> shot) IS the edit specification. If an action happens "around" its line instead of on its word, the ad feels broken no matter how pretty the frames are.

## Phase 0 - The pipeline at a glance

```
script (word-timed VO)  ->  anchor table  ->  clean captures (+ input-timeline logs)
       ->  compositor (cursor/ripples/camera)  ->  gap-free assembly (asserted)
       ->  captions + mix  ->  verification gate  ->  deliver (+ .srt + poster)
```

Every phase has a gate. Do not start the next phase until the current one's gate passes.

## Phase 1 - Script and voice-over

- Write the script as **display lines** (what captions show) and **TTS text** (what is spoken). Brand names get phonetic TTS spellings ("Cuetra" -> "Cue-tra", "npm" -> "N P M"); the display text keeps the real spelling. Mark each line's word timings as the contract for editing.
- Neural TTS only. Windows SAPI voices (David/Zira) are robotic - rejected. edge-tts neural voices (e.g. en-US-AndrewMultilingualNeural) work; render per line, +0 to +4% rate, trim to ~40 ms padding, normalize each line to about -16 LUFS.
- Collect **word boundaries** from the TTS engine (edge-tts WordBoundary events) and correct the decoder delay (~46 ms for MP3 intermediates). Compound tokens ("6,646", "cuetra.com", "$14.50.") are single display tokens spanning their spoken words - captions need this.
- Gate: every WAV ffprobes clean (48 kHz), every line has word timings, total speech fits the target duration with 0.4-0.6 s inter-line gaps.
- TTS service quirks: it may refuse 48 kHz output (render at 24 kHz source, upsample after) and drop connections (retry with backoff).

## Phase 2 - The anchor table

Before any capture, write the table: for every VO line, the action that must be on screen when its key word is spoken. Example rows: "Go" -> cursor starts to the address bar; "Hover" -> first icon strike; "free" -> download click; "fourteen fifty" -> price zoom peak; "Start" -> end card entry. The table is the edit specification - assembly is the act of making the picture keep these appointments. Micro speed-ramps (setpts) may snap the picture to the voice; the voice never moves for the picture.

## Phase 3 - Clean capture

- **No real cursor in pixels**: ffmpeg gdigrab `-draw_mouse 0` (and the equivalent on any other grabber). The cursor is a designed overlay, added in the compositor - never the OS pointer.
- **Log the input timeline at capture time** (pointer positions >= 60 Hz, clicks, keys, with timestamps). This data cannot be recovered from pixels later. If a driver moves the mouse in steps, record every step.
- **Capture big**: the source resolution sets zoom headroom. A 2560x1440 guest/desktop capture holds a 1.5x zoom crisp at 1080p output; 862p does not.
- **VFR captures are normal** (browser/VM timers): normalize with `fps=60` before any per-frame filter, or zoompan will misbehave.
- Captures are immutable: never edit an existing take to "improve" it - re-shoot. (A take is minutes; a hidden defect in an edited take is an audit finding.)

## Phase 4 - The compositor (Screen-Studio standard)

Compose per frame over the capture: **designed cursor** (large, ~44 px, white with dark outline; arrow/hand/I-beam variants by context; press animation ~0.85 scale for 80-120 ms), **click ripples** (a quiet expanding ring on every click), and the **camera**: an anticipatory auto-zoom that eases toward each upcoming click (zoom begins ~0.3-0.5 s BEFORE the click, ease-out), holds ~0.6-1 s, then eases back out to wide between actions. One camera track per take - no snap-to-wide at cuts, no pumping.

Laws: zoom depth serves legibility (up to ~1.5 on a 1440p source; deeper only where text demands and the source holds); every zoom is an eased move (smoothstep), never linear; the subject is centered at every zoom peak; static holds get subtle motion (a slow push 1.0 -> 1.05) or freezedetect will flag them.

Implementation notes that saved hours: ffmpeg `perspective` (eval=frame) after a lanczos upscale gives sub-pixel smooth camera moves where `zoompan` jitters; `concat -> xfade` in one graph fails on ffmpeg 8.1 ("Error reinitializing filters") - render segments first, then crossfade; parallel ffmpeg workers exhaust the commit limit on big machines - cap `-threads` and run workers sequentially; skip torn repaint frames inside captures (detect via frame differencing, drop the torn one).

## Phase 5 - Gap-free assembly (the assertion)

- Concatenate segments so they tile exactly: sum(segment durations) == total duration, no gaps, no overlaps. **Assert it**: rendered frame count (ffprobe `-count_frames`) == round(duration x fps) in the video stream, AND audio stream duration == video stream duration within 0.05 s. A pipeline that ignores per-segment absolute offsets will produce a container whose duration is right while the video stream runs short - the v9 killer.
- Every VO anchor verified on frames after assembly (see Phase 8), not assumed from the plan.
- Mux with `-movflags +faststart`; H.264 high profile, yuv420p, even dimensions; audio AAC 48 kHz stereo.

## Phase 6 - Audio

- Buses: VO, SFX (clicks, keys, whooshes - synthesized or licensed), and **the product's real sounds** (if the product makes sounds, they belong in the ad - e.g. an icon library whose icons each have a tone: render the real tones and place one on every hover/click shown).
- SFX timing follows the measured action frames, not the plan's intended times (captures drift; measure where the keystroke/click actually landed by frame differencing).
- Music only if the owner asks; otherwise voice + real sounds read cleaner for tutorials.
- Master: -14 LUFS integrated, true peak <= -1.0 dBTP (ffmpeg loudnorm, two-pass with measured values). Verify with `ffmpeg -af loudnorm=print_format=json` and quote input_i / input_tp.
- **The model cannot hear.** Audio verification is timing-based (events at measured times, silence windows where only VO gaps exist, loudness numbers) plus an explicit owner-listen gate before release. Never claim the mix "sounds good".

## Phase 7 - Captions

Boxless style: white text, thin dark outline (~2.5-3) plus a soft translucent shadow, NO background box; karaoke word-highlight driven by the real word timings. Chunks are short (max ~54 chars 16:9, ~40 chars 9:16), break at sentence ends, never orphan one or two words, never held across a cut. Ship burned-in captions (muted autoplay) AND a .srt with identical content. Verify readability over the brightest and darkest scenes in both formats.

## Phase 8 - The verification gate

1. ffprobe BOTH streams: video codec/size/fps and **counted frames**; audio codec/sample rate/channels; duration <= target; assert video frames == duration x fps and audio duration within 0.05 s of video.
2. loudnorm measured values within spec; true peak <= -1.0.
3. `blackdetect d=0.2` = 0 events; `freezedetect d=2.5` = 0 events (declared slow holds must carry camera motion so they pass honestly).
4. Vision frame sweep (~1-2 s steps) + dense frames at every anchor: cursor variant correct, ripples on clicks, zoom eases, typed URLs visible, outputs complete, captions synced and unobstructive, no keys/tokens/real user paths anywhere (generic fixture paths only).
5. Deliverables per format: mp4 (faststart) + .srt + poster (a good frame, not frame 0), named `<product>-<descriptor>-<date>-<format>.mp4`. Never overwrite a tracked hero asset - new names only.
6. **Independent audit by a non-author** (frame-level, with the anchor table), blocking findings fixed before release.

## Anti-default table

| Default | The law |
|---|---|
| Trusting container duration | Count both streams; assert frames == duration x fps |
| Actions "around" the voice | Anchor table; actions land ON the word (<= 0.2 s) |
| Real OS cursor on screen | `-draw_mouse 0` + designed cursor overlay |
| Input timing guessed in post | Log the input timeline at capture time |
| Editing an existing take | Re-shoot - takes are minutes |
| Chaotic "everything plays" moments | Orderly runs: one element, one beat, one sound |
| Static holds | Subtle camera push; freezedetect must stay at 0 |
| zoompan for camera moves | perspective (eval=frame) after lanczos upscale |
| Music by default | The product's real sounds first; music only if asked |
| SAPI / robotic TTS | Neural TTS with word boundaries; -16 LUFS lines |
| 48 kHz direct from TTS | Render 24 kHz source, upsample after |
| "It passed" without frames | Vision sweep + anchor frames, every time |
| Overwriting a tracked hero asset | New names; the old film is the site's property |

## Definition of done

- Both streams asserted in sync; loudness in spec; black/freezeroom 0.
- Every VO anchor verified ON frames; caption readability verified in both formats over light and dark scenes.
- An independent non-author audit recorded blocking 0.
- The owner-listen gate run (or explicitly left open, stated).
- Deliverables named, hashed, and placed; .srt and poster shipped.

## Sources

- Screen Studio animation model (eased cursor/zoom, motion blur): https://screen.studio/guide/animations
- Cursor & auto-zoom recipes (ease every move 0.4-0.9 s, ring on click, zoom before the click): https://github.com/varghq/skills/blob/55ac28d4b4f336f9235df38d1d7aa639e4bec942/varg-video-edit-library/references/cursors.md
- Per-frame composition order (background -> shadow -> window -> ripple -> cursor): https://github.com/langwatch/langwatch/blob/9312bda5375dd6631570cc336cd047b202ced78c/docs/scripts/video/polish-recording.mjs
- Capture-time input logging (events cannot be recovered from pixels): https://github.com/sickn33/agentic-awesome-skills/blob/12c0d66d4b4f336f9235df38d1d7aa639e4bec942/skills/screenstudio-alt/SKILL.md
- Provenance: ten production rounds of a real released ad (v1-v10), including one shipped A/V sync defect caught by a frame-count audit; every law above traces to a specific round.
