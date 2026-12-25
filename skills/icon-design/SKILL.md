---
name: icon-design
description: Use when a product needs its own icons, when emoji or a mixed library stands in for an icon system, when icons look muddy at 16px, or when a set needs outline/solid/duotone/mono variants. Build one 24px family and prove it with the bundled gate - exit 0 or it does not ship.
---

# Icon Design

An icon is a drawing constrained to a grid. A set is one drawing system applied many times — and the
usual failure is not an ugly icon but a family that is not a family: three stroke weights, two corner
radii, merged paths that cannot animate, and a solid variant redrawn by hand.

**A set is finished when `node scripts/check-icon-set.mjs <set-dir>` exits `0` on the final directory.**
That is the whole acceptance rule. A design note, a chat summary or a paragraph saying the audit passed
is not an artifact; the exit code is.

The gate proves what SVG can prove — grid, stroke, snap, live area, radius, paint, part names,
treatment derivation, motion fields, render presence and ink balance. It cannot see beauty, optical
centring or semantic fit, so those are looked at on a contact sheet and recorded as a person's
judgement in the report. Never let a checker's silence pass for a design decision.

## 1. The artifacts — what exists when the work is done

```
<set-dir>/
  icon-set.json                     the set's constitution: grid, stroke, radius, treatments, icons, provenance
  motion.json                       one entry per animated icon; absent only if nothing animates
  icons/<name>/source.svg           the single drawing — the only file an agent authors by hand
  icons/<name>/outline.svg          derived, never edited
  icons/<name>/solid.svg            derived
  icons/<name>/duotone.svg          derived
  icons/<name>/mono.svg             derived
  renders/<name>.<treatment>@16.png rendered at the shipping sizes
  renders/<name>.<treatment>@24.png
```

Plus, outside the set directory (the run sink — `organizer` owns placement):

| Artifact | Template / producer | What it is for |
|---|---|---|
| `out/contact-sheet.html` | `scripts/build-contact-sheet.mjs` | every icon × treatment × 16/24/48 on light and dark — the only place the family is actually seen |
| `out/SET-REPORT.md` | `templates/SET-REPORT.md` | the filled report: declarations, provenance, render command, gate output, unverified items |

`icon-set.json` is the constitution because the checker enforces **declarations, not house taste**:
24 and 1.5 are this skill's defaults, not laws of the universe. A team that draws at 20px with a 2px
stroke declares that, and the same gate holds them to it.

## 2. Run the gate

```powershell
$set = "path\to\icon-set"
$sink = ".work\2026-12-10-bell-icons"     # the run sink, never the repository tree

# 1. derive the four treatments from each source drawing
node scripts/build-treatments.mjs $set

# 2. render at the shipping sizes (renderer detection is section 8)
#    e.g. chrome --headless=new --force-device-scale-factor=1 --default-background-color=00000000 `
#         --window-size=16,16 --screenshot="$set\renders\bell.outline@16.png" "file:///$set/icons/bell/outline.svg"

# 3. the sheet a person looks at
node scripts/build-contact-sheet.mjs $set --out "$sink\out\contact-sheet.html"

# 4. the gate
node scripts/check-icon-set.mjs $set --sheet "$sink\out\contact-sheet.html"
```

Exit `0` = every checked rule holds. Exit `1` = at least one rule failed, one line per failure. Exit `2` =
the command line could not be read (unknown flag, or the set directory does not exist). `--no-shots`
skips the render rules while iterating on geometry; **a run with `--no-shots` is never the acceptance
run.** `--json` prints the same report for a CI step. `--mode library` switches to the
library-baseline rules in section 7.

## 3. What the checker enforces

Manifest (`icon-set.json`) — the set must declare itself before anything is drawn:

| Rule | Meaning | The fix |
|---|---|---|
| M01 | manifest parses, `schema: "icon-set/1"` | read the template, keep the shape |
| M02 | no `TODO` / `unknown` / empty value anywhere | make the decision or stop — a placeholder is not a decision |
| M03 | `grid.size` 16–64, `liveInset` < size/4, `snap` ∈ {0.25, 0.5, 1}, viewBox equals the grid | one grid per set |
| M04 | icon names unique, kebab-case, directory and declared parts exist, `animates` is explicit | name the parts you drew |
| M05 | provenance is `drawn-here`, one `library` (+version+licence+url) or `brand` (+owner+licence); no mixed family | one family, recorded |
| M06 | exactly the four treatments, `16` among the shipping sizes, `render.coverageRatio` declared | decide what ships |
| M07 | `stroke.width` > 0, `monoWidth` ≥ width, `tolerance` ≤ 0.5, round cap and join | one pen |
| M08 | `radius.values` is the whole radius vocabulary | one radius family |

Drawing (every `source.svg` and every derived file):

| Rule | Meaning | The fix |
|---|---|---|
| S01 | `<svg>` root, no BOM, no contradictions of the grid | rewrite the header |
| S02 | no `<image>`, `<text>`, `<script>`, `<style>`, `<mask>`, `<filter>`, external `<use>` | an icon is geometry; emoji and raster belong elsewhere |
| S03 | every `fill`/`stroke` is `none`, `currentColor` or `var(--token)`; no hard-coded colour, no `style` colour | paint comes from the text colour |
| S04 | effective `stroke-width` within `tolerance` of the declaration (mono uses `monoWidth`) | one pen weight across the set |
| S05 | round cap and join wherever a stroke exists | inherit them from the root |
| S06 | every coordinate on the `snap` grid; path endpoints count, curve control points do not | half-pixel coordinates |
| S07 | every coordinate inside the live area | draw inside 20×20 on a 24 canvas |
| S08 | every `rx`/`ry` in the radius family | one radius |
| S09 | every drawing element inside `<g id="part">`; declared parts == drawn parts; 2–8 parts when animated | anatomy, not one merged path |
| S10 | ids unique per file | no duplicate parts |
| S11 | every `<path>` carries `data-shape` ∈ arc/polyline/closed/freehand; `freehand` also needs `data-why` ≥ 20 chars | the primitive rule, made checkable |

Treatments:

| Rule | Meaning | The fix |
|---|---|---|
| T01 | all four treatment files exist | `build-treatments.mjs` |
| T02 | each treatment's part geometry is **identical** to `source.svg` | a treatment is paint, not a second drawing |
| T03 | duotone has exactly one tint pass per closed part: the closed footprint, `currentColor`, 10–40% opacity | tint behind the ink |
| T04 | solid fills every closed shape; a multi-subpath solid path uses `fill-rule="evenodd"` | the hole must be a hole |
| T05 | outline/duotone/mono roots are `fill="none" stroke="currentColor"` | no filled outline |
| T06 | no undeclared `fifth.svg` in an icon directory | four treatments or the set has two systems |

Motion, renders, sheet:

| Rule | Meaning | The fix |
|---|---|---|
| MO1 | `motion.json` present when any icon animates | motion is authored, not implied |
| MO2 | `durationMs` 240–420; `staggerMs` 30–60 with 2+ animated parts, `0` otherwise | fast enough to feel, slow enough to read |
| MO3 | `motion` ∈ swing/thump/pop/rise/shake/draw; `trigger` ∈ hover/press/mount/none; `reducedMotion` exactly `final-pose` | no ambient wiggling |
| MO4 | every animated part exists in the declared parts and in `source.svg` | animate anatomy you actually drew |
| MO5 | `because` says what the object does, ≥ 20 characters, unique per icon | copied motion reads as decoration |
| MO6 | no two icons share the same `motion` + parts pair | the stock wiggle, caught |
| MO7 | `pivot` `x,y` on the snap grid inside the live area for swing and pop | rotate around a real joint |
| R01 | a PNG exists for every icon × treatment × shipping size, at exactly that size | an icon not seen at 16px is not designed |
| R02 | ink covers 2–60% of the canvas | below is a ghost, above is a blob |
| R03 | outline ink at 24px varies by no more than `render.coverageRatio` across the set | one icon must not shout |
| H01 | the contact sheet shows every icon × treatment × 16/24/48 × light/dark | the sheet is where the family is judged |

The numbers above are **this skill's design rules**, not external standards: 240ms is the floor at
which a two-part stagger reads as choreography, 420ms the ceiling before a hover feels laggy; 2–60% ink
is a sanity band so a render rule cannot be satisfied by a blank image; `coverageRatio` is declared per
set because a dense 12-icon set tolerates more variance than a sparse 4-icon one. If a set needs a
different band, change the rule in this file and the checker together — never in one place only.

## 4. The grid and the drawing discipline

- **Canvas `24 × 24`**, artboard and viewBox both `0 0 24 24` (or the declared grid — one per set).
- **Live area `20 × 20`**, a 2px margin: an icon that runs to the viewBox edge looks larger than its
  neighbours. Lucide publishes a 1px safe zone; 2px is this system's stricter choice, and the checker
  enforces whichever the manifest declares.
- **Stroke `1.5` at 24px** here. This is a **deliberate departure** from Lucide's published 2px
  (verified 2026-12-10) and from most of Material's set — say which standard the set belongs to instead
  of citing one and drawing another.
- **Snap to `0.5`.** Stated as a convention of this design system: half-pixel coordinates make a 1.5px
  stroke land the same way at 1× and 2×. The often-repeated causal claim ("an integer coordinate blurs
  at 24 and again at 16") is **unverified** — see section 10 — so the rule stands on consistency, not
  on that explanation.
- **One radius family** (`1` for joins, `2` for boxes, or whatever the set declares).
- **Six primitives, or a named exception.** `<line>`, `<circle>`, `<rect rx>`, arc paths (`A`),
  `<polyline>`, closed paths (`M…Z`). Every `<path>` states its class in `data-shape`
  (`arc`, `polyline`, `closed`, `freehand`); a `freehand` bezier chain is allowed only when the shape
  needs it (leaf, flame, wave) and must carry `data-why` — a sentence naming why no primitive fits.
  S11 enforces both, so "the curve came out wrong" becomes a visible exception instead of a silent one.
- **Minimum feature `2px`**: a shape smaller than that turns to mush at 16. Measure the drawn extent,
  not the intended look.
- **Optical centre, not geometric.** A triangle and a circle on the same centre do not look centred.
  Nudge, then look at the row again — the checker cannot score this, the contact sheet can.
- **Redraw below 20px; never scale.** A 16px icon is a separate drawing with thicker relative strokes.
  If `16` is in `sizes`, somebody must have looked at a real 16px render (R01).

## 5. Named parts — decided before anyone asks for motion

Each icon is built from **2–8 named parts that describe the object's anatomy**, not one merged path:

```
bell   → body, clapper        rocket → body, window, fins, flame
gift   → box, lid, ribbon, bow   search → ring, handle
```

Every part is `<g id="…">`; one part carries the visual weight the eye reads first. Merging a bell into
one path is a decision that its clapper never moves — make that decision deliberately, and record it in
the manifest (`parts`) so the next agent inherits it. An icon declared `animates: true` with fewer than
two parts fails S09.

## 6. The four treatments are paint over one geometry

| Treatment | Paint contract | Watch out |
|---|---|---|
| **outline** | stroke `currentColor`, `fill="none"` | the default; check it first at 16 |
| **solid** | closed geometry filled `currentColor`, open geometry stroked, `fill-rule="evenodd"` where a hole is punched | negative space carries the detail — a hole drawn as a second colour is not a hole |
| **duotone** | a tint pass of the *closed* footprint at 10–40% opacity behind the outline | two colours max; the tint must survive dark mode |
| **mono** | the outline at the heavier `monoWidth`, single colour | for favicons, print and 16px; no opacity layers |

All four are **derived** from `icons/<name>/source.svg` by `scripts/build-treatments.mjs`, and T02 fails
the set if any treatment's geometry differs from the source. That single rule is what stops the most
common defect in this domain: a solid variant redrawn separately that slowly drifts away from the
outline.

When the filled read is wrong — a ring drawn as `<circle>` becomes a disc — **fix the source**: express
the ring as an annulus path, rebuild, re-check. Never patch the derived file; the next rebuild discards
it, and T02 fails it in the meantime.

## 7. Provenance and licences

| What you have | The lane | What must exist on disk |
|---|---|---|
| Clean vector output | draw it: one icon at a time, on the grid, checking each | `source.svg` per icon, `drawn-here` provenance |
| Primitives but no curves | draw with `rect rx`, `circle`, `line`, `polyline`, `A` arcs; mark freehand exceptions | same, plus the `data-shape` classification |
| No usable vector output | **one licensed library** — Lucide, Tabler, Phosphor, Heroicons, Iconoir — never a mixture | the M05 fields: library name, version, licence, url; run `--mode library` |
| A product that already ships its own set | use its package or CLI, respect its free/paid split, never redraw and re-ship | the package reference in the report |
| A set supplied by a client | `client-code-intake` owns provenance and warranty; no licence, no work | the intake record |

A library baseline is checked in `--mode library`, which enforces exactly what is yours to answer for:
the manifest, one library (name, version, licence, url), unique kebab-case names, the shipping sizes,
and the animating flag. It does **not** apply the geometry, treatment or render rules — the vendored
art's geometry is the library's, and pretending to police it would be a green check that proves nothing.
It says so in its output. In `--mode drawn`, mixing even one library icon into a hand-drawn set is the
mixed-family defect (M05).

## 8. Rendering: detect first, never assume

```powershell
foreach ($t in @('magick','inkscape','rsvg-convert','chrome')) {
  $c = Get-Command $t -ErrorAction SilentlyContinue
  if ($c) { "PRESENT $t -> $($c.Source)" } else { "MISSING $t" }
}
& magick -version | Select-Object -First 1
& "$env:ProgramFiles\Google\Chrome\Application\chrome.exe" --version
```

Verified on this host (2026-12-10): Google Chrome 158.0.8127.108 and Edge are present, ImageMagick
7.1.2-36 Q16-HDRI is present, Inkscape / `rsvg-convert` / svgo are **not** installed. `magick`
rasterises SVG (`exit 0`, 16×16 PNG produced), but its `svg:` delegate is `rsvg-convert`, which is
missing, so it falls back to its **internal MSVG renderer** — usable for a look, lower fidelity than a
browser. Prefer a browser for the render the gate consumes:

```powershell
$chrome = "$env:ProgramFiles\Google\Chrome\Application\chrome.exe"
& $chrome --headless=new --disable-gpu --hide-scrollbars --force-device-scale-factor=1 `
  --default-background-color=00000000 --window-size=16,16 `
  --screenshot="$set\renders\bell.outline@16.png" "file:///$set/icons/bell/outline.svg"
```

Quote the renderer and its version in the report. If two renderers disagree visibly, the browser is
authoritative — do not average them, and do not ship the one you cannot explain.

## 9. Stop conditions

Stop and report; do not design around it, do not label a guess as unverified and keep going:

1. **No renderer produces a PNG at a shipping size.** R01 cannot pass, and an icon nobody has seen at
   16px does not ship. Install or find a renderer, or stop and report the machine cannot show the set.
2. **A set supplied without a licence** (client, marketplace, a repo with no LICENSE). `client-code-intake`.
3. **Two libraries in one set and nobody to decide.** One family is the product; a mixture is a defect.
4. **An existing product's set must be re-shipped.** Use its package; redrawing it is a licence problem
   and a maintenance trap.
5. **`16` is required but the drawing will not read there.** That is a separate 16px drawing or a
   dropped size — a product decision, not a scaling decision.
6. **A treatment cannot be derived from the source** (a filled read that needs different geometry).
   Redesign the source; do not maintain two drawings.
7. **The declared tolerances cannot be met by the set** (R03 keeps failing). The family genuinely has
   two weights — split the sets or redraw; do not raise the ratio to make the gate green.
8. **A manifest value is unknown** (`TODO`). M02 blocks the set either way; a guessed stroke width is
   worse than a stopped build.

## 10. Unverified, and treated as such

- The causal claim that a 1.5px stroke on an integer coordinate "blurs at 24 and 16". Not reproducible
  as stated; at 1.5px every stroke edge lands on a `.25`/`.75` boundary anyway. The snap rule is kept
  as a declared convention, not as physics.
- "Optical size" measurements quoted to three decimals without a stated method. Measure the ink extent
  and record the measurement, or say `unverified`; a number without a method is decoration.
- Library rules beyond the ones fetched on 2026-12-10 (Lucide). Material Symbols, Apple HIG and Carbon
  are recognisable systems but were **not** fetched in this pass — cite them only after checking them.

## 11. Anti-default — what the gate refuses

| Default | The gate |
|---|---|
| Emoji as icons | S02 rejects `<text>`; a glyph is not geometry |
| Lucide + Heroicons + one brand icon | M05 fails the mixed family |
| Scaling 24px down to 16 | R01 requires a render at the shipping size; a scaled one is still a design nobody looked at |
| Stroke 1, or drifting to 2.5 | S04 against the declared width |
| One merged path per icon | S09 needs 2–8 named parts for anything that animates |
| The same wiggle on every icon | MO6 (shared choreography) and MO5 (shared `because`) |
| A 900ms bouncy animation | MO2's 240–420ms band, MO3's `final-pose` |
| Four styles drawn separately | T02 geometry equality |
| `fill="#000"` | S03; the icon must inherit `currentColor` |
| Copying a marketplace pack | M05 has no `unlicensed` kind — there is no field to hide in |
| "It looks right from source" | R01/R02 need a real 16px PNG; H01 needs the sheet |

## 12. Ownership — what this skill does not own

- `ui-design` — palette, surface tokens, component states, layout, the screenshot loop. An icon set
  receives `currentColor` and tokens; it does not define them, and it does not decide the button.
- `creative-designer` — the cross-medium system when one icon family must live in app, print, slides
  and social at once. Hand the family over when more than one medium is in scope.
- `motion-and-video` — the easing vocabulary, spring solver and the tool chain for showing motion. This
  skill authors per-icon choreography (which part moves, how far, in what order); it does not own the
  general transition rules.
- `game-assets` — sprites, atlases, import pipelines and licence records for art that arrives as files.
- `client-code-intake` — provenance, warranty and indemnity for a client-supplied set.
- `organizer` — where `renders/`, the contact sheet and the report live. Generated artifacts go to the
  run sink, not the repository tree.

## Sink retention

Renders live in `<set-dir>/renders/` in the project tree; pass `--shots <dir>` to the checker when they are elsewhere. `SET-REPORT.md` and the contact sheet are copied into the project tree, or the run is pinned with an empty `.keep` file in the run directory.

## 13. Sources

- [Lucide — icon design guide](https://lucide.dev/guide/design/icon-design-guide) — fetched
  2026-12-10, HTTP 200. 24×24 canvas, ≥1px safe zone, **2px strokes**, round caps and joins, consistent
  radii, ≥2px between elements, visual-weight comparison against `circle`/`square`, pixel-grid design.
  Quoted because this skill departs from it on stroke width and inset: 1.5 and 2px are this system's
  choice, and the citation says so.
- [svgo](https://github.com/svg/svgo) and [Inkscape](https://inkscape.org/) — named here only as tools
  the detection step may find; neither was installed or exercised in this pass.
- The `scripts/` and `fixtures/` in this plugin are the primary evidence: a passing set, three failing
  sets, and a checker whose reported rule IDs correspond one-to-one with section 3 of this file.
