# SET-REPORT — <set name>

Copy this file into the run sink (` .work/<date>-<slug>/out/SET-REPORT.md`) and fill every row.
A row left as `TODO` means the work is not finished; an honest `unverified` is acceptable, a blank is not.
The checker does not read this file — the owner does.

## 1. What ships

| Item | Value |
|---|---|
| Set name | TODO |
| What it is for | TODO |
| Shipping sizes | TODO (16 is mandatory) |
| Surface colours it was seen on | TODO (light / dark / both) |
| Total icons | TODO |

## 2. The system this set declares

Quote the values from `icon-set.json`; do not restate them from memory.

| Parameter | Declared value | Why this value |
|---|---|---|
| grid size / live inset | TODO | TODO |
| snap unit | TODO | TODO |
| stroke width / tolerance | TODO | TODO |
| mono stroke width | TODO | TODO |
| corner radius family | TODO | TODO |
| ink coverage ratio | TODO | TODO |

## 3. Provenance

| Icon (or "all") | Kind | Library / owner | Version | Licence | URL or file |
|---|---|---|---|---|---|
| TODO | drawn-here / library / brand | TODO | TODO | TODO | TODO |

One family only. If any icon is `library`, the whole set is that library's set — a set that mixes a
library with hand-drawn icons is the mixed-family defect and the checker fails it.

## 4. Treatments

| Treatment | Paint contract | Derived from `source.svg`? |
|---|---|---|
| outline | stroke currentColor, fill none | yes / no |
| solid | closed geometry filled, open geometry stroked, evenodd where a hole is punched | yes / no |
| duotone | solid tint pass at 10-40% opacity behind the outline | yes / no |
| mono | outline at the heavier mono stroke width, single colour | yes / no |

Any `no` is a redrawn treatment: fix `source.svg` and rebuild, do not ship it.

## 5. Render evidence

| Item | Value |
|---|---|
| Renderer and version | TODO (`chrome --version`, `magick -version`, …) |
| Exact command used | TODO |
| Where the PNGs are | TODO |
| Renders present for every icon × treatment × shipping size | TODO (yes/no) |
| Observed 16px result | TODO (what you saw, not what you hope) |
| Contact sheet path | TODO |
| Contact sheet screenshot path | TODO |

## 6. Motion

| Icon | Motion | Parts | Trigger | Duration | Stagger | Pivot | What the object does |
|---|---|---|---|---|---|---|---|
| TODO | swing/thump/pop/rise/shake/draw | TODO | hover/press/mount/none | TODO ms | TODO ms | x,y | TODO |

Reduced motion renders the final pose for every row. If an icon has no motion, say so and why.

## 7. Gate result

```
$ node scripts/check-icon-set.mjs <set-dir> --sheet <sheet>
<exit code and the last lines of real output>
```

Accepted failures, if any — each needs a reason, not a shrug:

| Rule | What it said | Why it was accepted | Who accepted it |
|---|---|---|---|
| TODO | TODO | TODO | TODO |

## 8. Not verified by the gate

The checker proves geometry, paint, derivation, parts, motion fields, render presence and coverage.
It cannot see these, so they are a person's call — record what was actually looked at:

- Optical centre: which icons were nudged, and against which reference shape.
- Beauty and semantic fit at 16px: what was rejected and redrawn.
- Motion feel: whether the choreography reads as the object, seen running, not from the spec.
- Accessibility beyond `prefers-reduced-motion`: contrast against the real surface tokens.

TODO: one line per item above, or `unverified` with the reason.

## 9. Open questions

TODO: anything that needs an owner decision. A question left here is better than a guess shipped.
