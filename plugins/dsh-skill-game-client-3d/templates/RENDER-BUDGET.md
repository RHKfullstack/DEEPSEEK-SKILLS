# RENDER BUDGET - fill this in, or the slice is not done

Copy to `render/RENDER-BUDGET.md` in the project. The numbers in section 1 are **copied from
`render/profile.json`** and must match it - `scripts/check-render-profile.ps1` validates the JSON, this
sheet is the readable version of the same numbers. Two places, one source: if they disagree, the JSON
wins and this file is stale.

Sections 2 and 3 are the part **no script can check**. That is not a licence to skip them - it is why
they are written down as decisions with a name against them.

---

## 1. The counters

One row per counter. Every cell filled. `limit` and `measured` come from the JSON, not from memory.

| Counter | Limit | Measured | Headroom | Basis for the limit |
|---|---|---|---|---|
| Draw calls | | | | |
| Triangles | | | | |
| Texture memory (MB) | | | | |
| Shadow-casting lights | | | | |

Target: `<hardware>` at `<width>x<height>`, **`<packaged build>`**, counters from `<counterSource>`.

> Frame time is **not** in this table. It is owned by `game-quality-gate` Phase 1, which defines the
> percentiles and the capture. Do not add a millisecond row here - this sheet allocates the frame, it
> does not set the threshold. The checker fails a profile that carries a frame-time field, and it fails
> one that does not carry `frameGateRef`.

---

## 2. Decisions the checker cannot make

Each row needs a person and a date. "Yes" alone is not a decision.

| # | Decision | Recorded answer | Who / when |
|---|---|---|---|
| 2.1 | Lighting strategy: `baked`, `realtime` or `hybrid` - and which content is on which side | | |
| 2.2 | Shadow cascades: count, split distances, and what is excluded from casting | | |
| 2.3 | Shared materials: how many exist, one per surface type - and the count of unique materials vs unique meshes | | |
| 2.4 | Post-processing stack: passes in order, and each pass's cost as read from the capture | | |
| 2.5 | Collider type per **dynamic** object class - box, capsule, convex hull; where a mesh collider was used and why it is static | | |
| 2.6 | Streaming (open world or large scene only): cell size, load radius, memory ceiling per cell | | |
| 2.7 | Material/lighting look: does the chosen split produce the intended art direction? Answer with the reference frame it was compared against | | |
| 2.8 | Fog and sky: density and purpose. If the far plane is hidden behind fog, say so here and name the distance | | |

Row 2.7 is the honest one: a script cannot tell whether the lighting looks right. A person compares it
to a frame. If the answer is "we think it looks fine", the decision is not made.

Row 2.5 is where the LOD and physics budgets meet: a triangle-mesh collider on a moving body is a
performance **and** stability defect, and it is invisible in the JSON because the JSON records layers,
not colliders.

---

## 3. Verification the JSON cannot carry

Tick each, with the command or capture that proves it.

- [ ] `scripts/check-render-profile.ps1 -Path render/profile.json` exits **0** - paste the `SUMMARY` line.
- [ ] `target.counterSource` names a tool, and the capture is stored as a build artifact.
- [ ] The occlusion number is a **before/after pair from the same camera**, not one reading.
- [ ] The LOD coverage percentages were read from the screen, not typed from the design doc.
- [ ] Every chain reduces triangles at every level - a level that does not decimate is a copy.
- [ ] The collision matrix has at least one **absent** edge that a player would notice, and someone can
      say which one. A complete matrix is one default layer wearing names.
- [ ] `units.importScale` is 1, or `importScaleNote` explains the exception. No node scaling anywhere:
      grep the scene files for non-unit node scale.
- [ ] Camera near/far are the values in the profile, and `nearPlaneJustification` is filled if near < 0.05.
- [ ] The slice was measured on the **packaged** build. `target.build` says `packaged`, and you were
      there when it was packaged.

---

## 4. What this sheet is not

- Not a second frame-time threshold. See the note under section 1.
- Not the asset licence record - that is `game-assets` `assets/CREDITS.md`.
- Not the 2D pipeline - sprites, tilemaps, pixel-perfect and input buffering are `game-client-2d`.
- Not the CI gate - the harness that runs this on every build is `game-quality-gate`.
