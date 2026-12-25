---
name: game-client-2d
description: Use when implementing 2D movement, animation, tilemaps, camera or input in a game, or when a 2D prototype must become a shipped client. Seven checked JSON artifacts - frame budget, state machine, atlas, camera, input map, buffer proof, tilemap - and a gate that refuses default work.
---

# Game Client 2D

A 2D client feels good or bad in the first three seconds, and that feel is made of decisions that can
be written down as data: **input buffering, animation commitment, camera response, collision honesty,
and the pixel grid.** Everything else is content.

This skill owns those decisions in 2D. It does not own the frame-time threshold (that is
`game-quality-gate` Phase 1), the asset pipeline (that is `game-assets`), the physics tick rate or the
3D budgets (that is `game-client-3d`), or which mechanics the game has (that is `game-design`).

The deliverable is **seven JSON artifacts under one client dir plus a filled review checklist**, and a
gate script that refuses them when they are incomplete, mutually inconsistent, or still carrying a
`TODO`. The gate cannot tell you the game feels good, that the art reads, or that the frame actually
fits. It can tell you that the decisions exist as data and agree with each other, which is the part
that reviews consistently miss.

## Stop conditions — do not guess past any of these

1. **No frame budget from the owner.** `game-quality-gate` Phase 1 owns the frame-time threshold and
   the measurement method; Phase 2 owns the capture. If no capture exists for this build and
   platform, stop and say so. Never invent a total, an allocation percentage, or a memory ceiling.
2. **The art and the grid disagree.** A tileset at a tile size the design did not choose, or sprite
   dimensions that are not multiples of the pixel grid, is a stop. Return the numbers, do not scale
   assets in the scene.
3. **Pixel art on a display with no integer factor.** If the platform matrix has a resolution that
   cannot be reached from the internal resolution by a whole number, stop and get a product decision
   (letterbox, integer scale with UI at native, or drop pixel art). Do not ship a fractional scale.
4. **A combat action with no frame data.** If startup/active/recovery are not decided, stop at that
   action. A guessed frame count is worse than an undeclared one: the gate refuses both, but only the
   second is honest.
5. **A clip that does not exist in the atlas.** Stop. Silent fallback to `idle` hides a missing asset
   for the whole project.
6. **Two artifacts disagree.** The checklist row says 11 frames, the JSON says 9. Stop and reconcile
   in the JSON. Prose never wins over an artifact.
7. **The buffered input cannot be replayed.** No recorded input log, no frame numbers, no proof.
   A paragraph about buffering is not the artifact.
8. **You were asked for 3D, or for the asset/import pipeline.** Wrong skill. Hand it to
   `game-client-3d` or `game-assets` and say which.

## When the seven artifacts are due

In a browser game (`game-engine-web`), the slice is built and proven first: the art inventory passes
`game-art-pipeline`'s gate and the build passes `check-runtime.mjs`. The seven artifacts below are
due before the first **release candidate**, measured on that working build — not before the first
scene exists. Writing frame budgets for a game that does not run yet is the paperwork that leaves no
room for the game. In an engine project (Godot, Unity) they are due as soon as movement, animation
or input code is written, as before.

## 0 — The artifact set

Artifact root = whatever `-ClientDir` points at; convention is `client/` in the repo. Templates ship
beside this file in `templates/client/`; every one is deliberately full of `TODO` markers, and the gate
refuses them as-is (proven fixture: `templates/fixtures/neg4-template-as-is`).

| Artifact | Decides | Gate group |
|---|---|---|
| `frame-budget.json` | the owner's total, the stage split, the measured value per stage | F |
| `anim/state-machine.json` | states, transitions, exit conditions, action frame data | S |
| `render/atlas.json` | internal resolution, integer factor, pages, regions, material breaks | T |
| `render/camera.json` | deadzone, bounded look-ahead, smoothing model, bounds, sort | M |
| `input/input-map.json` | actions, classes, bindings, buffer windows, scan roots | I |
| `input/buffer-proof.json` | one buffered press as a frame sequence, with the replay it came from | B |
| `tilemap/map-meta.json` | tile grid, layer kinds, collision source, shapes, streaming | L |

Two more artifacts are required and are text, not JSON: the replay log that `buffer-proof.json` cites,
and the filled `templates/review/feel-checklist.md`.

## 1 — Frame budget: allocate the owner's number, do not set it

- `target.total_ms` is **quoted** from the owner, and `target.threshold_source.owner` must be
  `game-quality-gate` with a `ref` that resolves to a real file in the repo. The gate checks the owner
  name and the path's existence (`F04`); a `TODO` or a made-up owner fails.
- `total_ms` must fit inside one frame at the declared `fps` (`F03`) — arithmetic, not a threshold.
- The client's contribution is the **split**: `update`, `physics`, `render_submit`, `audio`, `gc`,
  `other`. Every stage carries an allocated `ms` **and** a `measured_ms` (`F07`, `F08`). "Measured, not
  assumed" is a field, not a promise.
- Allocated ≤ total and measured ≤ total (`F09`, `F10`). A split that sums over the frame is a split
  that does not exist.
- `build.packaged` must be `true`, with `build.id`, `build.commit` and `build.hardware` named (`F01`).
  An editor measurement is not shipped performance — that rule is the owner's, quoted, not restated.
- There is no second threshold in this file. This skill has no opinion about fps; it has an opinion
  about whether the split is honest and measured.

## 2 — Input: the buffer is a frame sequence

1. **One poll per frame** into a state snapshot (`I01`: `poll.mode == "per_frame"` and `poll.location`
   resolves to the file that does it). Gameplay reads the snapshot; never the raw device.
2. **Actions, not keys**, each classified `edge`, `axis` or `hold`, each with at least one named
   binding (`I03`), and `rebindable: true` (`I02`).
3. **Every edge action declares a buffer window greater than zero** (`I04`). An unbuffered edge action
   is the "drops one jump in five" bug, and the gate names the action.
4. **The buffered press is proven as frames, not adjectives** (`B01`–`B05`):
   - `press_frame < land_frame` — the press happened before the player was grounded;
   - `activate_frame >= land_frame` — the action fired at or after landing;
   - both gaps within `ceil(buffer_ms / frame_ms)` — inside the declared window;
   - `frame_ms` agrees with `frame-budget.json`'s fps — one build, one rate;
   - `replay` names a recorded log that exists.
5. **Coyote time** is the same mechanism against a different boundary. If the game claims it, the
   transition that consumes it is in `state-machine.json` with a written exit condition. There is no
   blessed window length in this skill: declare yours and prove it the same way.
6. **Release buffering** for charge/hold mechanics: `release_buffer_ms` is a declared integer. Zero is
   a legitimate, recorded decision — silence is not (`I03`).

## 3 — Animation: a state machine is data, not a paragraph

`anim/state-machine.json` is the only home for states, transitions and frame data. One artifact, one
truth — a markdown table beside it is a second truth and will drift.

- **It is a graph.** `jump → fall` on the apex, `hurt → idle` on the ground, `hurt → die` anywhere.
  A linear `idle → run → jump → fall → land → hurt → die` chain models a list, not a machine.
- **Frames have a unit and a rate** (`S01`): `frame_unit` plus `sample_rate`. A frame number with no
  rate is not a duration and cannot be compared to anything.
- **Every state is reachable, every non-terminal state has an exit, and `terminal` is explicit**
  (`S02`, `S04`, `S05`, `S07`).
- **No state exits only on a clip-end signal** (`S08`). If every outbound transition is `clip_event`,
  the state must declare `timeout_frames ≥ 1`. This is the freeze bug — *a missing clip stops the
  player* — turned into a field the gate can read.
- **Action frame data is windows, not prose** (`S10`–`S13`): `startup` / `active` / `recovery` in
  frames; `hitbox_frames` must fall inside the active window; `hurtbox_frames` and `invuln_frames`
  must fall inside the action; an action with a hitbox must state what it exposes; and
  `cancel.recovery_cancellable` is a required boolean with in-range windows. Cancelling recovery is a
  design decision, so the gate refuses a missing one rather than assuming either answer.
- **Every clip resolves to an atlas region** (`S09`). A state pointing at a clip nobody packed is a
  missing frame at runtime, not a naming preference.

## 4 — Tilemap, collision and streaming

- **The grid is decided once and is checkable**: `tile.size`, `tile.origin`, and `map_origin_px`
  divisible by the tile size on both axes (`L01`). This is the half-tile offset that becomes a rewrite.
- **Layers carry a kind** — `visual`, `collision`, `decoration`, `foreground` (`L02`) — and collision
  names a layer whose kind is `collision` (`L03`). `collision.derived_from` must never name a visual
  layer: collision read off the artwork is the decorative-pixel bug.
- **Colliders are chosen per entity class** from `aabb`, `capsule`, `circle`, `polygon` (`L04`). A
  collider that is the sprite is a bug generator, and "no shape declared" means the art decided it.
  The physics tick rate and the collision-matrix discipline are owned by `game-client-3d` Phase 5 and
  apply to 2D unchanged — do not restate them here, apply them.
- **One-way platforms and slopes are tile properties** (`L08`), present as arrays even when empty
  (`[]` is a valid answer). A slope special-cased in code is how a project grows two collision systems.
- **Streaming has hysteresis and a memory number**: `load_radius` and a strictly larger `unload_radius`
  (`L05`); `chunks_resident` must equal `(2·load_radius+1)²`; resident memory
  `chunks × mem_kb_per_chunk` must fit `mem_ceiling_kb` (`L06`). That ceiling is the owner's, and
  `ceiling_source` must name `game-quality-gate` with a ref that resolves (`L07`).

## 5 — Camera, pixel-perfect, and the atlas consequence

- **Camera follow is three decisions with units** (`M01`–`M03`): a deadzone in pixels greater than
  zero, a look-ahead with both a maximum in pixels and a time constant, and a named smoothing model
  (`none | lerp | exponential | critically_damped | spring`) carrying its own parameter. "Attach it to
  the player" is none of these.
- **Bounds and accessibility**: `bounds.mode` declared (`M04`); camera shake respects the user's
  reduced-motion setting (`M05`).
- **Pixel-perfect is arithmetic, not a claim**: for `pixel_art: true`, `scale.mode` must be `integer`,
  `target / internal` must be whole on both axes, and `scale.factor` must equal it (`T02`, `T03`). The
  camera must snap to the pixel grid (`M06`). The target display is **declared per build**, never
  hardcoded to one resolution: a second display gets its own target or a stated letterbox policy.
- **The atlas is where batching is decided**: pages carry a material; `material_breaks` must equal the
  number of distinct materials (`T05`) — that is the number the frame submits. Every region must sit
  inside its page and no two may overlap (`T06`, `T07`); an overlapping atlas is one sprite bleeding
  into another at runtime.
- **Sort order is explicit with a tie-break** (`M07`). Y-sort without a rule for two sprites at the
  same y is the flicker bug; layer bands without a tie-break are the same bug with more code.
- Packing, import settings, naming and source/build separation belong to `game-assets` Phase 2–3. This
  skill consumes `atlas.json`; it does not re-teach the pipeline.

## 6 — The gate

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File <skill-dir>\scripts\check-client-2d.ps1 -ClientDir client
```

Exit `0` = every check passed, `1` = at least one failed (the summary names the IDs), `2` = the client
dir does not exist. `-SourceDir <path>` overrides where the source scan looks; `-NoScan` disables it
and reports `SKIP`, never `PASS`.

**74 checks in nine groups**: `A` artifacts present and tagged · `F` frame budget · `S` state machine ·
`T` atlas and integer scale · `M` camera · `I` input map · `B` buffered-input proof · `L` tilemap and
streaming · `X` source scan.

**`X` is a heuristic scan, and says so.** It looks for raw key constants (`KEY_*`, `KeyCode.*`,
`Input.GetKey*`, `event.keyCode`, `is_key_pressed`, `InputEventKey`) and for logic gated on an
animation-finished signal (`animation_finished`, `IsAnimationFinished`, `on_anim_end`,
`is_playing() == false`, `.*.finished`). It reads the first matching pattern per line, skips
comment-only lines, and can be wrong about a legitimate use — which is why **every hit must be waived
by `file:line` with a reason**, in `input-map.scan.waivers` or `state-machine.scan_waivers` (`X02`,
`X03`). A waiver that matches nothing is also a failure (`X04`): stale waivers hide new hits. The scan
is a prompt to read the line, not proof the line is wrong.

**The gate never measures anything.** Frame time, percentiles, memory and golden screenshots are
`game-quality-gate` Phase 1–4. When a check and a paragraph disagree, the check is right about the
artifact and the paragraph is not an artifact; fix the JSON.

## 7 — Feel review: the part no script checks

Fill `templates/review/feel-checklist.md` (8 rows). Six of the eight rows are cross-checked against the
JSON, so the checklist cannot be fiction: the longest commitment in frames, the buffer window, the
integer-scale display, the worst measured stage, the layer that answers "can the player stand here",
and the equal-`y` tie-break. `UNRESOLVED` is legal only with the name of the person who owns the
decision and the date it is due — and the work stops on that row.

**When an action works but feels weak, flat or weightless**, use `references/game-feel.md`: shake, hit-stop, squash and flash in
three sizes, with code for Godot and the browser.

## Anti-default table — each row names the field that forbids it

| Engine default | The field that makes it impossible |
|---|---|
| raw key checks in gameplay | `input.actions[].class` + `X02` (no unwaived key constant) |
| logic waits on the animation finishing | `transitions[].kind` + a non-clip exit or `timeout_frames` (`S08`) |
| sprite-shaped collider | `tilemap.shapes.<class>` ∈ `aabb|capsule|circle|polygon` (`L04`) |
| camera attached to the player | `camera.follow.deadzone_px` > 0 and bounded look-ahead (`M01`, `M02`) |
| one texture per sprite | `atlas.pages[]` materials vs `material_breaks` (`T05`) |
| sub-pixel movement on pixel art | integer `scale.factor` (`T03`) + `pixel_snap` (`M06`) |
| tiles at whatever size the tileset came with | `tile.size` + `map_origin_px % tile.size == 0` (`L01`) |
| "we buffer input" | `buffer-proof.json` frame arithmetic against a real replay (`B03`–`B05`) |
| "it runs fine on my machine" | `target.threshold_source` → owner, plus `measured_ms` per stage (`F04`, `F08`) |
| a frame budget re-invented in the client | `total_ms ≤ 1000/fps` and the owner ref must resolve (`F03`, `F04`) |
| two documents for the frame data | one artifact: `anim/state-machine.json` (`S01`–`S13`) |

The incident each check exists to catch is written into that check's `FAIL` message in
`scripts/check-client-2d.ps1`, so the rule and its consequence cannot drift apart. There is no second
list here to keep in sync.

## Definition of done

```powershell
# 1. the artifacts pass
powershell -NoProfile -ExecutionPolicy Bypass -File <skill-dir>\scripts\check-client-2d.ps1 -ClientDir client
#    -> exit 0, "CHECKS 74 | PASS 74 | FAIL 0 | SKIP 0"

# 2. the feel checklist is filled, with no UNRESOLVED row on a release candidate
#    templates/review/feel-checklist.md

# 3. the owner's capture is green for this build id
#    game-quality-gate Phase 2 artifact, cited by frame-budget.json target.measurement.artifact
```

A client is done when those three hold and the checklist rows agree with the JSON. The `done / ship`
evidence block itself is `project-quality-chain`; this skill supplies the artifacts it reads.

## Siblings — the delta, and who owns the rest

| Ground | Owner |
|---|---|
| frame-time threshold, percentiles, capture method, memory ceiling, golden screenshots, CI gate | `game-quality-gate` |
| the art itself, characters, enemies, world layers, the content inventory | `game-art-pipeline` |
| a browser build on Phaser 4, scene motion, the runtime content gate | `game-engine-web` |
| asset licensing, import settings, naming, atlas build, audio buses and loudness, fonts | `game-assets` |
| 3D draw calls/triangles, units and import scale, LOD, sky/lighting, physics tick rate, collision matrix | `game-client-3d` |
| mechanics, balance, progression, what the game *is* | `game-design` |
| server authority, tick rate, prediction, reconciliation | `game-netcode` |
| the done/ship evidence block | `project-quality-chain` |

## Sink retention

The replay log and every capture or threshold file an artifact cites are project files under the client directory. A sink capture is copied there before an artifact cites it, because the successor sweep purges a finished run 24 hours after its newest file.

## Sources

Not re-fetched in this revision — treat the URLs as `unverified` here. They were verified live
2026-10-27 by the previous revision, and nothing in this body depends on a number from them.

- [Godot 2D tutorials](https://docs.godotengine.org/en/stable/tutorials/2d/) — canvas, sprites, animation.
- [Godot tilesets](https://docs.godotengine.org/en/stable/tutorials/2d/using_tilesets.html) — tile layers, terrain, collision.
- [Tiled documentation](https://doc.mapeditor.org/) — map authoring and export formats.
- [Aseprite docs](https://www.aseprite.org/docs/) — pixel-art pipeline and sprite sheets.
