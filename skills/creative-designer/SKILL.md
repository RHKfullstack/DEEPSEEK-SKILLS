---
name: creative-designer
description: Use when the ask is to design, art-direct or critique visual work outside the browser - print, PDF, slides, social, desktop or mobile screens. Ships a design record gate that reads real PNG bytes, computes WCAG contrast and effective print dpi, and exits 1 on a copied template.
---

# Creative Designer

Design is a decision system, not a decoration pass. This skill is that method for every medium
except the browser page: print and PDF, slides, social graphics, desktop and mobile apps, packaging,
signage, and anything else whose constraints the four questions define.

It exists to stop one failure: a plausible paragraph plus a pretty-ish render reported as "designed".
So the method produces a machine-checked record, real exports, and a gate that fails when a decision
is missing.

## What this skill owns - and what it points at

| Ground | Owner | What this skill does instead |
|---|---|---|
| A web page or web app | `ui-design`, plus `senior-frontend-engineering` for implementation | hands over the brand, type and colour decisions as tokens; never re-derives web layout |
| An icon set (three or more icons that must read as one family) | `icon-design` | only checks that the chosen family sits consistently inside the artifact |
| A diagram, wireframe or flow | `diagram-and-wireframe` | - |
| Video, GIF, motion pipeline | `motion-and-video` | composes the frames; export mechanics belong there |
| Every other visual medium | this skill | - |

**Cross-medium rule.** The system is decided once, in `design-record.json.system`, and every artifact
in the family reads it. A second artifact that re-picks its own scale, accent or radius is a defect.

**Paths.** Every script and template referenced here resolves against the skill's base directory,
which the loader reports.

## The four artifacts

1. **`design-record.json`** - start by copying `templates/design-record.json`. It is the single
   source of truth: brief, references, system, concept, constraints, outputs, critique, hand-off and
   decisions. Every null in the template is a decision you have not made yet.
2. **The real exports** - the files named in `outputs[].file`. The render is the artifact. Source
   without an export is not done, and an export whose pixels disagree with its declared canvas is a
   failed decision, not a rounding error.
3. **`DESIGN-BRIEF.md`** - rendered by `node scripts/render-brief.mjs <record> --out DESIGN-BRIEF.md`.
   Never hand-write it: it is a view of the record and it refuses to render while the gate fails.
4. **`gate-report.txt`** - the checker's stdout, saved. The reply carries the same block from
   `templates/gate-report.md`.

**Where they live.** The deliverable path the owner named is the deliverable. If they named none, the
run sink `.work/<YYYY-MM-DD>-<slug>/out/design/`, with the gate output under `logs/`. A record that
exists only in the chat is not an artifact.

**Write the record before you compose.** If the brief, references and system only appear after the
render, they are a description of what you made, not a decision that drove it.

## The method - eight steps, each one writes a field

| Step | The decision | Field | Refused when |
|---|---|---|---|
| 1 Brief | Whose problem, one job, what lands in three seconds, what action, how success is measured | `brief.*` | two primary jobs: stop condition S1 |
| 2 Reference | 1-3 real artifacts; name what you borrow (grid, rhythm, hierarchy) and what you do not (brand, palette) | `references[]` | no reference, or "looks premium" as the borrow |
| 3 System | Type scale, spacing, colour roles, radius, elevation, motion, fonts | `system.*` | a value used by the artifact that is not in the declared scale |
| 4 Concept | One concept statement, one surface language, one signature decision, one rejected alternative | `concept.*` | the outline-card default, or a signature decision that is a style adjective |
| 5 Compose and export | Order by size, weight, colour, space; export at the real size | `outputs[]` | source only, or exported pixels that disagree with the canvas |
| 6 Critique | Run the eleven-item rubric against the export, not your memory | `critique.*` | an item with no file or countable observation behind it |
| 7 Gate | `node scripts/check-design-record.mjs <record>` | exit 0 | any failing check |
| 8 Hand-off | Export settings, colour profile, bleed, embedded fonts, files, brief | `handoff.*` | `handoff.files` disagreeing with `outputs[]` |

Judging an artifact someone else made is in scope: put the proof renders they supplied into
`outputs[]` and judge those files. The gate then checks the record around the review, and
`critique.ranAgainst` must name one of them.

## The system - defaults, owned by the record

| Decision | Default | Rule |
|---|---|---|
| Type scale | `12 14 16 20 25 31 39 49` (1.25) | a brand scale may replace it; the gate checks membership in what you declare, not the ratio |
| Type ceiling | 4 per screen, slide or social frame; 5 per print page | counted from `outputs[].typeSizesUsed` |
| Spacing | `4 8 12 16 24 32 48 64 96` | every margin, padding and gap is a member |
| Colour roles | `bg surface surface2 border text textMuted accent accentContrast success warning danger` | exactly one accent: the tokens are `accent` and `accentContrast`, nothing else |
| Neutrals | tinted, never pure `#000` / `#fff` | pure white only for print stock, declared `bgIsPaper` |
| Radius | one family, at most three values | mixed radii read as unfinished |
| Elevation | at most three levels, tinted by the background hue | never pure black |
| Motion | `120ms` micro, `200ms` standard, `320ms` enter/exit | ease-out entering, ease-in leaving; over `400ms` only a declared scene change |
| Fonts | two families plus an optional mono | every family licensed and embedded where the medium embeds |
| Contrast | `4.5:1` body, `3:1` large text and UI edges | computed by the gate from your declared pairs (WCAG 2.1 SC 1.4.3 and 1.4.11) |

## Medium router

### Print / PDF

- **300dpi at final size**, computed from pixels against millimetres. Pixels without a physical size
  make no dpi claim at all. The printer's own spec overrides the default via `printerSpecDpi`.
- **3mm bleed** and crop marks for anything trimmed. A screen-only PDF sets `printIntent: false` and
  makes no dpi or bleed claim.
- **CMYK with a named profile** (`FOGRA39`, `GRACoL`, the printer's ICC) for print; an RGB preview
  approved on screen is not a colour match. Converting at export is a decision, recorded in `handoff`.
- **Margins at least 12mm.** Body type has a floor derived from viewing distance - `9-10pt` is the
  common trade floor, not a universal.
- **Fonts embedded.** A PDF that substitutes a font elsewhere is not the artifact you approved.
- **Page furniture**: page numbers, document title, date, version on every multi-page piece.
- **Typography**: real hyphenation, no forced double spaces, no justified text in narrow columns, no
  widow stranded at a column or page top.

### Slides

- **Canvas 1920x1080 (16:9) or 4:3**, decided once for the deck. Design at that size, not at a
  browser width.
- **One idea per slide.** A slide with two ideas is two slides.
- **Text budget** about six lines and under forty words; body `24pt` minimum, titles `40-54pt`.
  These are heuristics, not thresholds - the gate checks the canvas ratio, not the word count.
- **Projector test** at 50% zoom, which approximates a lit room. That is the
  `thumbnail-legibility` item with the test named in the evidence.
- **Two fonts maximum**, one grid, the same title position on every slide.
- **No dense tables.** If the audience must read it, it belongs in the handout.

### Graphics / social

- **Presets** `1080x1080`, `1080x1920`, `1080x1350`, `1200x630`, `1920x1080`. A newer slot names its
  platform spec in `platformSpec`; the gate will not accept a guessed size.
- **One focal point, three elements maximum** - checked from `frame.elements`.
- **Platform chrome**: keep the message inside the outer 5% and clear of the story UI at the bottom.
  Those numbers move; verify the current spec and record the value rather than trusting this line.
- **Readable at 30%**, because that is the thumbnail the feed shows.
- **Contrast against the platform background**, not only against your own frame.

### Desktop app - Electron, Tauri, native window

Building and packaging the app is `desktop-build` (the Electron shell, native dialogs, the `--exe` gate);
these rules are the look.

- **Window controls are the OS's job.** macOS traffic lights sit left, Windows caption buttons right;
  pad for both or use the native titlebar. Never redraw OS controls that do not behave like the OS.
- **Drag regions**: `-webkit-app-region: drag` on the bar, `no-drag` on every button, input and menu
  inside it. A control that cannot be clicked because the bar drags it is a defect.
- **Minimum window** 800x600 and 1280x800; test both, and at 125% and 150% scaling. The record's
  `constraints.testedAt` carries one screenshot per condition.
- **Native dialogs** for open, save and confirm. An HTML file input in a desktop app is a tell.
- **A real application menu** with accelerators (`Cmd` on macOS, `Ctrl` elsewhere) and every action
  reachable by keyboard.
- **System theme** from the OS, not a manual toggle that ignores it.
- **Offline and update states** are designed surfaces, not error dialogs.

### Mobile app - React Native, Flutter, native

- **Touch targets** `44pt` iOS and `48dp` Android. Guideline values - measure them on the device.
- **Safe areas** from the platform's own insets, not hardcoded padding. Content under the notch or the
  home indicator is a defect.
- **Platform navigation**: iOS push and back-swipe, Android hardware or gesture back. One screen
  design cannot ignore both.
- **Sheets over modals** for secondary actions; full-screen modals only for first-run flows.
- **Primary actions in the bottom third.** The top-right corner is the hardest place to reach.
- **Keyboard**: the on-screen keyboard covers the lower half; inputs must scroll above it.
- **Slow, offline and retry** are designs, not spinners. `constraints.testedAt` names the state tested.

### Any medium not listed

Answer the four questions in `constraints`, with `basis: "four-questions"`:

1. **Physical size** - the real dimensions, including the dieline or the ad slot.
2. **Viewing distance** - arm's length, desk, across a room, printed page.
3. **Input method** - touch, mouse, keyboard, none.
4. **Output fidelity** - colour-managed, compressed, projected, printed.

Every rule in this router is a consequence of those four. Packaging, signage, a watch face, a video
title card: derive the constraint set, write the four answers down, and the gate refuses the record if
any of them is missing.

## The gate

    node scripts/check-design-record.mjs <record.json> [--json] [--quiet]
    node scripts/check-design-record.mjs --rubric

Exit codes: `0` pass - `1` fail - `2` blocked by a stop condition - `3` usage or IO error.

**What it proves.** Required fields present and no placeholder text; one accent; tinted neutrals; a
surface distinct from the background unless the language is `no-container`; every type size, spacing
value and radius a member of the declared scales; type ceilings; font count and the licensing flag;
contrast computed from the declared pairs; exported pixels equal to the declared canvas; effective
print dpi computed from millimetres; social presets and slide ratio; every judgement item answered with an
existing file or a countable observation; internal consistency (`ranAgainst` is one of the outputs,
`handoff.files` equals the outputs, at least three decisions each with rejected options).

**What it cannot prove.** Whether the focal point is the right one, whether the hierarchy reads, whether
the alignment is optically true, whether the export survives the medium, whether a font licence actually
exists (the record asserts it), whether the export was built from this system or described backwards
from it, and whether anyone will want it. That is the rubric - answered by the designer, checked by a
human. A pass is not a verdict on taste, and this skill never claims one.

**Iterate, do not negotiate.** Fix the smallest failing thing and re-run. Never edit the record to
weaken a decision just to reach exit 0: the JSON is the decision, not the target. If a threshold is
genuinely wrong for the medium, change the declared value and say why in `decisions`.

The gate ships with its own proof: `scripts/fixtures/pass-postcard.json` exits `0`;
`scripts/fixtures/fail-default-output.json` and `scripts/fixtures/fail-wrong-canvas.json` exit `1`;
`scripts/fixtures/fail-blocked.json` exits `2`. The fixtures prove the checker; they are not design
templates.

## The judgement rubric

| Item | What must be true | Required for | N/A allowed |
|---|---|---|---|
| `focal-point` | One focal point; hierarchy reads at a squint | every medium | - |
| `thumbnail-legibility` | Legible at 30% scale (across the room for print and slides) | every medium | - |
| `surface-language-applied` | The named surface language is visible on every container; no outline-card default | every medium | - |
| `signature-decision-visible` | Cover the logo and the artifact is still identifiable | every medium | - |
| `optical-alignment` | Optical alignment; no box-edge misalignment, no stranded space | every medium | - |
| `density` | No under-three-information card, no nested containers | every medium | social |
| `edge-content` | Empty, long, zero and error content designed | desktop, mobile | print, pdf, slides, social, other |
| `real-content` | Real content - no lorem ipsum, no placeholder names | every medium | - |
| `medium-affordances` | OS window controls, native dialogs, touch targets, safe areas | desktop, mobile | print, pdf, slides, social, other |
| `platform-vs-product-controls` | Platform owns the surface where it owns it; never a browser alert/confirm/prompt | desktop, mobile | print, pdf, slides, social, other |
| `export-fidelity` | The export is the artifact: fonts embedded, colour space, bleed, page box | print, pdf, slides | social, desktop, mobile, other |

**Evidence rule.** Every item carries at least one of: a path to a real file, or a countable
observation with a number attached (`14 text blocks, 0 placeholders`; `4.8px at 30% scale`; `3mm
bleed`). "Looks clean", "modern feel" and "reads well" are not evidence and the gate rejects them.
A failed item is fixed or recorded as an accepted fail with a reason - and the reason survives into the
report.

## Stop conditions

Stop, set `status: "blocked"`, name the condition in `stopConditionsHit` and `blockedReason`, and
report the work as blocked - never as done.

1. **S1 - two primary jobs.** Split into two records; the owner picks which ships first. Do not
   average them into one message.
2. **S2 - a brand asset is missing.** No logo, brand colour or master file supplied: do not invent
   one, and do not sample a colour from a screenshot.
3. **S3 - the font is unlicensed or not embeddable.** Never substitute silently; the artifact changes.
4. **S4 - the real output cannot be produced.** No exporter, no deck engine, no device, no printer:
   do not claim a render you did not produce. A different medium requires the owner's agreement.
5. **S5 - physical dimensions or dieline unknown.** Packaging, signage and ad slots are not guessed.
6. **S6 - print colour management unavailable.** Show an RGB preview labelled as a preview, make no
   colour-match claim, and block the print sign-off.
7. **S7 - the platform spec is unknown.** A new slot or a changed preset: get the spec sheet, put it
   in `platformSpec`, and do not guess the size.
8. **S8 - a rubric failure changes the brief.** If the fix moves the primary job, stop and re-brief;
   do not silently redesign the message.
9. **S9 - the gate cannot run.** Missing runtime, unreadable record: report the work unverified. No
   one claims a pass they did not see.

## Kill the default

| The default an unassisted model ships | Caught by |
|---|---|
| White card + 1px neutral border + one radius on every object | `concept.outlineCardDefault` fails; surface must differ from bg |
| Pure `#fff` background and pure `#000` text | gate: tinted neutral rule |
| Three fonts, two accents | gate: font ceiling and accent token check |
| Five type sizes on a social post | gate: type ceiling, per output |
| 13px and 18px spacing that "looked right" | gate: scale membership |
| A gradient as the entire surface language | `surface-language-applied` and `signature-decision-visible` |
| Emoji standing in for icons | handed to `icon-design` for the set; here `signature-decision-visible` checks the chosen family sits consistently |
| "Lorem ipsum" or a placeholder name | placeholder scan plus `real-content` |
| "Looks clean" as the verdict | evidence rule: a file or a countable observation |
| `alert` / `confirm` in a desktop app | `platform-vs-product-controls` |
| A source file with no export | `outputs[].file` must exist and match its canvas |

## Definition of done

- [ ] `design-record.json` passes: `node scripts/check-design-record.mjs <record>` exits `0`.
- [ ] Every declared export exists at its declared dimensions; print exports compute to the required
      effective dpi.
- [ ] All eleven applicable judgement items are answered with a file or a countable observation; every
      accepted fail carries a reason.
- [ ] `DESIGN-BRIEF.md` was rendered from the record, not written by hand.
- [ ] `gate-report.txt` holds the real stdout and the reply carries the same block.
- [ ] `handoff.files` lists exactly the delivered files, and the system values are reusable by the
      next artifact in the family.
- [ ] No stop condition was hit. If one was, the record says `blocked` and the reply says blocked.

## Numbers that are not facts

Titlebar offsets, story safe zones, feed crops, platform presets and body-point minimums are
version-dependent. This skill states them as starting points. Measure the target build, read the
platform's current spec sheet, or record the value as `unverified` in the record's notes - do not
present a remembered number as a measurement, and do not let the gate's default stand in for a client
spec you never received.

## Sink retention

The design record, its exports and `DESIGN-BRIEF.md` are read by the next artifact in the family, so they are copied into the project tree before the run ends. A copy left in the sink keeps its run only while an empty `.keep` file sits in the run directory.
