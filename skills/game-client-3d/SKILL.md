---
name: game-client-3d
description: Use when implementing 3D rendering, importing models, lighting or shadows, or debugging 3D frame drops. Ships a render profile gate over draw calls, triangles, texture memory and LOD chains that exits 1 on an unfilled or out-of-budget profile.
---




# Game Client 3D

3D performance is **draw calls, triangles, texture memory, and where the frame actually went** - each
with a number, each from a named counter, each in a file. The engine's default scene - one camera, one
light, one imported model at the wrong scale - hides all four, and the four are what separate a
shippable client from an engine demo.

So the deliverable of this skill is not a paragraph about budgets. It is `render/profile.json`, and a
script that fails when it is wrong.

## Ownership - ship the delta, not the overlap

| The question | Owner | What this skill adds |
|---|---|---|
| Frame time p50/p95/p99, load time, peak memory, build size, the CI harness | **`game-quality-gate` Phase 1** | the GPU-side allocation that meets it: draw calls, triangles, texture memory, shadow casters, per-pass cost |
| Sprites, tilemaps, pixel-perfect, input buffering, 2D camera feel | **`game-client-2d`** | the 3D equivalents only |
| Asset licence, where import settings are committed, texture compression format, audio buses, fonts | **`game-assets`** | what import scale *does* to physics, shadow bias and LOD thresholds |

No millisecond threshold appears in this file. `scripts/check-render-profile.ps1` fails a profile that
carries one (`H1`) and fails one that does not point at the gate (`H2`). The boundary is mechanical,
not a sentence.

## Phase 0 - name the target, or stop

Three facts must exist before any 3D rendering work starts. They are fields in `target`, not
conventions:

1. **`target.hardware`** - the machine class you will measure. "My machine" is not a class.
2. **`target.resolution`** - the framebuffer the counters will mean something at.
3. **`target.build`** = `packaged` - the editor has a debugger attached and different memory.

No target, no profile. See **Stop conditions**.

## Phase 1 - the profile is the deliverable

Copy `templates/render-profile.json` to `render/profile.json` and fill every `TODO`. The template is
deliberately invalid: it fails 18 of the 34 checks, so an unfilled copy cannot pass.

```powershell
powershell -NoProfile -File scripts/check-render-profile.ps1 -Path render/profile.json
```

`0` = the record is complete and consistent. `1` = a check failed, and the `FAIL` line names the field.
`2` = usage, missing file or unparseable JSON.

What ships with this skill, and what each file is for:

| File | Role |
|---|---|
| `templates/render-profile.json` | the skeleton you copy to `render/profile.json`; every `TODO` is a measurement or a decision you owe |
| `templates/RENDER-BUDGET.md` | the human-readable sheet and the checklist you copy to `render/RENDER-BUDGET.md` - sections 2.1-2.8 are the decisions no script can check |
| `scripts/check-render-profile.ps1` | the checker: 34 checks, exit `0` / `1` / `2` |
| `fixtures/pass-profile.json` | a profile that passes, to copy the shape from |
| `fixtures/fail-*.json` | five failing profiles, one per check family - read the `FAIL` line to see what each defect looks like |

Neither template is a formality. The budget sheet's sections 2 and 3 are the decisions and the
verification the checker cannot perform - they are where the look of the scene is actually agreed,
because the checker validates the record and never the render.

34 checks in 10 groups. What each group actually proves:

| Group | Proves |
|---|---|
| `A` | the artifact is a `render-profile/v1` document with no `TODO` / `unknown` left in it |
| `B` | the numbers came from a packaged build, on a named machine, at a stated resolution, from a named counter |
| `C` | every counter is inside its own declared limit, and the limit cites the target rather than a default |
| `D` | the LOD chain decimates and its levels are switched by screen coverage, not by distance |
| `E` | the collision layers are named, the matrix has no dangling edge, and it is not the single default layer wearing names |
| `F` | the unit convention and import scale are stated, and the camera planes are sane |
| `G` | a lighting strategy was chosen, and the shadow-caster list agrees with the budget count |
| `H` | this profile does not restate the frame-time threshold, and it points at the skill that owns it |
| `I` | occlusion culling was measured before and after, and repeated props are actually instanced |
| `J` | the frame is attributed to named passes from the capture |

**What each counter means, because the number is worthless without it.** Draw calls: submitted per
frame from the capture's call list. Triangles: post-culling, at the declared resolution - the same
scene is a different budget at 4K. Texture memory: resident after mips and the import preset's
compression. Shadow casters: lights that *actually* render a shadow map this frame.

**Order-of-magnitude reference - `unverified`, and not a target.** These are the usual shape of a
budget, not a source for one. `budgetBasis` records where the real limit came from, and the checker
rejects a basis that says "default", "industry standard" or "the skill's table".

| Counter | Mobile | Desktop |
|---|---|---|
| Draw calls / frame | hundreds | low thousands |
| Triangles / frame at 1080p | low hundreds of thousands | a few million |
| Texture memory | a few hundred MB | 1-2 GB |
| Real-time shadow-casting lights | 1, or 0 when fully baked | 1-2 |

The defect this table caused was never the ranges; it was that a range could be copied in as a
target. It cannot now.

## Phase 2 - units and import scale

Fields: `units.metrePerUnit`, `units.importScale`, `units.importScaleNote`, `units.originAtFeet`,
`units.forwardAxis`, `units.cameraNear`, `units.cameraFar`, `units.nearPlaneJustification`.

- **One unit is one metre**, declared once, in the profile. Physics, audio attenuation and root motion
  all assume it. The checker requires `metrePerUnit == 1`.
- **Scale at the importer, never the node.** `importScale` must be `1`, or it needs `importScaleNote`
  saying why not. This is not hygiene: a node scaled x0.01 silently breaks the physics converter,
  shadow bias and every LOD threshold at once, and nothing in the engine complains.
- **Origin at the feet, one forward axis** across every asset. A mixed-axis pack is a bug generator;
  `forwardAxis` is a declared value, not an artist's habit.
- **Camera near/far derived from world size.** Near below 0.05 needs `nearPlaneJustification` - a
  0.01 near plane spends depth precision across the whole scene.

Where the import settings are committed is **`game-assets` Phase 2**, not here.

## Phase 3 - materials and lighting

Fields: `lighting.strategy`, `lighting.shadowCascades`, `lighting.shadowCasters`, `budget.drawCalls`,
`budget.shadowCastingLights`.

- **Shared materials, one per surface type.** A unique material per object is a draw call per object,
  and the counter in group `C` is what catches it. Count unique materials against unique meshes in
  `RENDER-BUDGET.md` 2.3.
- **A strategy, chosen.** `baked`, `realtime`, or `hybrid` with an explicit split of which content is
  on which side. "Add a light and see" now fails `G1`.
- **The shadow-caster list is the budget.** `lighting.shadowCasters` must have exactly as many entries
  as `shadowCastingLights.measured` - `G2`. Two places that disagree are one place that is wrong.
- **Post-processing is passes with a cost**, not a look. Each pass is a `renderPasses` entry with its
  measured `costMs` (Phase 5), not "a bit of bloom".

Whether the lighting suits the art direction is not checkable, and this skill does not pretend
otherwise - it is `RENDER-BUDGET.md` 2.7, with the reference frame it was compared against.

## Phase 4 - LOD and culling

Fields: `lod[].asset`, `lod[].levels[].tris`, `lod[].levels[].screenCoveragePct`,
`culling.occlusion.*`, `culling.instancing[]`.

- **LOD by screen coverage, not by metres.** Each level records what fraction of the screen it covers.
  "Switch at 20 m" is a guess about a camera nobody has placed yet; `screenCoveragePct` is a claim
  about what the player sees, and `D3` requires it to fall monotonically.
- **Every level decimates.** Four levels with identical triangle counts is one asset copied four times
  - `D2`, which is the honest version of "no LOD".
- **Invariant (this skill's own): level 0 covers at least 50% of the screen.** A hero chain that is
  never drawn large is not a hero chain.
- **Occlusion proven as a pair.** `drawCallsBefore` > `drawCallsAfter` at a *named* point (`I1`). One
  number proves nothing; single-cell scenes cull nothing and still read "enabled".
- **Instancing recorded per prop.** Ten or more copies of one mesh must cost **fewer draws than
  instances**, and at most a small constant bounded by material slots rather than by instance count
  (`I2`). Two hundred trees in two hundred draws is the defect in its natural habitat; two hundred
  trees in five draws is five submeshes and is not the defect.
- **Streaming** - cell size, load radius and memory ceiling - is `RENDER-BUDGET.md` 2.6, and only
  applies to a large or open scene.

## Phase 5 - the pass profile: attribution, not a threshold

Field: `renderPasses[]` - each pass the capture labels, with its measured `costMs`.

This is the answer to "where did the frame go", and it is the one artifact that makes the next
optimisation a decision instead of a hunch. It is **not** a frame-time budget: the total is the number
`game-quality-gate` measures, and a profile carrying `totalMs`, `frameTimeMs` or `fps` fails `H1`.

Read the largest pass first. If it is a shadow pass for a light that never changes, the fix is Phase 3,
not a shader.

## Phase 6 - physics layers and colliders

Fields: `physics.fixedHz`, `physics.layers[].name`, `physics.layers[].collidesWith`,
`physics.raycastBudgetPerFrame`, `physics.maxRaycastDistance`.

- **Fixed timestep, independent of render rate.** `fixedHz` is stated in the profile (`E1`, >= 30).
  "State the rate" used to mean saying it in a chat message, where it was lost.
- **A real matrix.** At least four named layers (`E2`), no duplicate, no self-collision, no name that
  is not declared (`E3`). If every layer collides with every other, that is the single default layer
  wearing names, and it fails `E4` - which is the defect where the projectile hits the player's own
  capsule.
- **A stated raycast ceiling and distance** (`E5`, `E6`), so "budget" stops meaning "we thought about
  it".
- **Collider type per dynamic class** - box, capsule or convex hull, and where a triangle mesh was used
  and why it is static - is `RENDER-BUDGET.md` 2.5. A script cannot see colliders, and a mesh collider
  on a moving body is a CPU spike per contact plus tunnelling.

## Game feel

When a hit, a landing or a pickup feels weak, load `game-client-2d` and use its game feel recipes. They are for 3D too.

## Anti-default table

| Engine default | The shipped answer | Checked by |
|---|---|---|
| "The budget is about a thousand draw calls" | `render/profile.json` with `limit`, `measured`, `budgetBasis` | `C1`, `C2`, `C3` |
| Numbers read in the editor | `target.build` = `packaged` | `B3` |
| A counter with no tool behind it | `target.counterSource` names the tool and panel | `B6` |
| Imported model scaled by the node | `importScale` = 1, or a note saying why | `F2` |
| A material per object | shared materials, draw calls counted | `C2` |
| One light, shadows on everything | `lighting.strategy` + `shadowCasters` matching the budget | `G1`, `G2` |
| No LOD | chain with per-level screen coverage that decimates | `D1`-`D4` |
| "Occlusion is on" | before/after draw calls at a named point | `I1` |
| Non-instanced props | an instancing record with draw calls | `I2` |
| Everything on one collision layer | named layers with a non-complete matrix | `E2`-`E4` |
| Mesh collider on a moving body | primitive collider per dynamic class | `RENDER-BUDGET.md` 2.5 |
| A frame-time target restated in this skill | `frameGateRef` points at `game-quality-gate` Phase 1 | `H1`, `H2` |
| "It runs fine on my machine" | measured on the packaged build, on the named target | `B3`, `B4` |

## Definition of done

Each line has an artifact and the check that proves it. A line with no artifact was deleted, not
restated.

| Done when | Artifact | Proven by |
|---|---|---|
| The profile exists, is complete, and is inside its limits | `render/profile.json` | checker exit `0` |
| Units, import scale, origin, axis, camera planes are declared | `units.*` | `F1`-`F5` |
| A lighting strategy and its shadow casters are recorded | `lighting.*` | `G1`, `G2` |
| Every hero asset has a decimating, coverage-switched chain | `lod[]` | `D1`-`D4` |
| Occlusion and instancing are measured, not asserted | `culling.*` | `I1`, `I2` |
| The frame is attributed to named passes | `renderPasses[]` | `J1` |
| Physics runs fixed with a real collision matrix | `physics.*` | `E1`-`E6` |
| The non-checkable decisions are made and signed | `render/RENDER-BUDGET.md` 2.1-2.8 | a person and a date per row |

## Stop conditions

Stop and report, do not guess and do not fill the gap with a plausible number:

1. **No target hardware named** - there is no budget to write. Nothing downstream is meaningful.
2. **No packaged build available** - every number would be an editor number. Report it and wait.
3. **No counter source** - if you cannot name the tool and panel, you do not have a measurement.
4. **A `measured` value exceeds its `limit`** - that is a finding to report, not a number to adjust.
   Widening the limit to fit the measurement is the failure this whole artifact exists to prevent.
5. **A `budgetBasis` would cite this skill's reference table** - stop. The limit must come from the
   target, the client, or a shipped comparable. If none exists, say so; do not invent a threshold.
6. **A required decision has no owner** - `RENDER-BUDGET.md` 2.7 (does the lighting look right) is a
   person's call. An unsigned row is unfinished work.
7. **The checker fails** - report the failing check ID and the field. Do not describe the profile as
   complete.

## Failure modes

1. **Scaled nodes** - physics, shadow bias and LOD silently wrong, in three systems at once, with no
   error anywhere.
2. **Material per object** - thousands of draw calls at thirty objects on screen.
3. **Unbaked static lighting** - the frame is spent re-rendering shadows that never change.
4. **LOD levels that are copies** - the chain exists, decimates nothing, and passes a glance.
5. **One collision layer, five names** - the projectile hits the player's own capsule.
6. **Mesh colliders on physics bodies** - jitter, tunnelling, and a CPU spike per contact.
7. **A budget table with no provenance** - numbers that were never measured, defended in a meeting.

## Sources

- [Godot 3D tutorials](https://docs.godotengine.org/en/stable/tutorials/3d/) - meshes, materials, lighting.
- [Godot transforms](https://docs.godotengine.org/en/stable/tutorials/3d/using_transforms.html) -
  transform basis and uniform scale. The import-scale, origin and forward-axis conventions here are
  this skill's, not that page's.
- [LearnOpenGL](https://learnopengl.com/) - what the engine is doing underneath.
- [three.js documentation](https://threejs.org/docs/) - the web 3D equivalent; its draw-call and
  geometry counts are of the same order, but a budget for your scene is measured in your scene.
- [RenderDoc](https://renderdoc.org/) - frame capture; the source of `drawCalls`, triangles and
  `renderPasses[].costMs`.
- [Nsight Graphics](https://developer.nvidia.com/nsight-graphics) - GPU-side pass timing on NVIDIA.

Source URLs were last checked 2026-10-27 and were **not** re-fetched for this revision; treat their
liveness as inherited, not re-verified. The budget table above is `unverified` by construction - it
exists to be replaced by `budgetBasis`.
