---
name: game-design
description: "Use when designing or reviewing game mechanics, when building a game from an engine template, when balancing loot or progression, when adding multiplayer to a single-player design, or when the ask is \"build a game\" and the design must pass a gate instead of the engine's default template."
---

# Game Design

An engine template is a prototype with a title screen. Unity's starter scene, Godot's template
project, RPG Maker's default project, a tutorial's "player moves and jumps" — all of them are a demo
of the engine, not a design. A player does not buy the engine; they buy the loop, the curve and the
economy, and those exist only when they are written down as data a gate can read.

This skill produces one artifact and refuses it until it holds together. `design/game-design.json`
records the decisions, `design/balance.csv` records the numbers, a playtest capture proves the slice,
and `scripts/check-design.ps1` returns the verdict. A paragraph about the game is not an input to any
of them.

## The family — who owns what

| Skill | Owns | Boundary that keeps this skill honest |
|---|---|---|
| `game-design` (this) | loop, pillars, systems as rules, progression curve, economy and loot, balance numbers, offline/online decision and per-system ownership, content pipeline, the slice | writes `design/game-design.json` and `design/balance.csv` |
| `game-client-2d` | 2D input, animation, tilemaps, camera, pixel-perfect | how the slice is drawn, not what it proves |
| `game-client-3d` | draw calls, triangles, materials, LOD, physics layers | how the slice is drawn, not what it proves |
| `game-netcode` | the protocol matrix: tick rate, prediction, reconciliation, lag compensation | this skill decides the mode and who owns each system; the wire protocol is theirs |
| `game-backend` | accounts, persistence, inventory and currency ledgers, sharding | this skill says the server owns currency; the ledger and storage are theirs |
| `game-quality-gate` | frame-time percentiles, memory ceiling, the measurement method | this skill sets session length; the frame budget is theirs |
| `game-assets` | licence record, credits, the asset pipeline | mechanics are studied and reimplemented; the licence record is theirs |
| `game-art-pipeline` | the art bible, every character, enemy, boss, NPC, prop and world layer, the content inventory | this pack names the systems and content counts; the pictures and scenes are theirs |
| `game-engine-web` | a browser game on Phaser 4: scenes, world motion, battle beats, the runtime gate | this pack decides what the slice proves; the build that proves it is theirs |
| `game-genre-idle-rpg` | idle and auto-battler RPG systems: a tested core, the game data, the save, screens, an economy simulation | this pack names the loop and the content counts; the core, the numbers it runs and the simulation that tunes them are theirs |
| `casino-game-math` | RTP, paytable certification, volatility simulation | a casino title's numbers go there; this pack never carries RTP |

Load this skill first when the ask is "build a game". It decides what the game is before a scene
exists. When two skills could fire, this table decides. A game the player will see also loads
`game-art-pipeline` (the art and the scenes) and, for a browser game, `game-engine-web` (the build)
in the same turn: a design pack with no art is a validated document, and a build with no art is the
placeholder game.

## What ships

| Artifact | Holds | Refused when |
|---|---|---|
| `design/game-design.json` | every decision below | missing, a placeholder, or internally inconsistent (E01–E28) |
| `design/balance.csv` | `metric,unit,target,measured,delta_pct`, one line per metric | the header is anything else (E15) |
| `design/captures/<slice>.<png\|mp4>` | the played slice, recorded | declared but absent on disk (E24) |
| `design/design-review.md` | the human half, copied from `templates/design-review.md` | never read by the gate; the reviewer signs it |

Start from `templates/game-design.template.json` and `templates/balance.template.csv`. Both are
refused as shipped (E04, E15) — a template is a shape to fill, not a design. `templates/game-design.schema.json`
is the same contract for an editor; the checker is authoritative where they differ.

## Run the gate

Run from the project root, resolving the script against this skill's base directory:

```powershell
$gate = Join-Path '<skill base>' 'scripts/check-design.ps1'
powershell -NoProfile -ExecutionPolicy Bypass -File $gate -Root .
powershell -NoProfile -ExecutionPolicy Bypass -File $gate -Root . -Strict
powershell -NoProfile -ExecutionPolicy Bypass -File (Join-Path '<skill base>' 'scripts/run-fixtures.ps1')
```

Exit **0** passes, **1** refuses (errors, or warnings under `-Strict`), **2** is a usage error.
`-PackPath` (alias `-Pack`) overrides `design/game-design.json`. The fixture suite asserts the exact
exit code, error count and error-code set per fixture, so a check that stops firing fails the suite
even when a fixture still exits non-zero for another reason. **Done means exit 0** — not "the design
looks complete".

## Phase 0 — The one-paragraph game, as fields

Write the five sentences once, then put each where the gate reads it. A sentence with no field does
not exist:

| Sentence | Field |
|---|---|
| the verb the player does most | `loop.verb` (one word; the gate refuses a verb that never appears in a step action) |
| the loop: verb → reward → spend → stronger → verb | `loop.steps[]`, `resources[]` (Phase 1) |
| the session and what it leaves behind | `game.sessionMinutes`, `loop.sessionGain` |
| the failure and the recovery | `loop.failureCost`, `loop.recovery` |
| the fantasy | `loop.fantasy` |

`game.title`, `game.genre`, `game.engine` (engine and major version), `game.platforms[]`,
`game.engineTemplate` and `schemaVersion` (`1.0`; the gate reads 1.x) complete the section. Five
sentences that do not close into a loop mean the game is not designed yet; no amount of content fixes
it.

**EVIDENCE:** `design/game-design.json` section `game` and section `loop` — `powershell -File scripts/check-design.ps1 -Root .` (E05, E06, E07).

## The engine's defaults, decided

An unexamined default is the difference between a game and a reskin, so every inherited surface gets
a row in `defaults[]`: the scene flow, the title screen, pause, save, settings, the HUD, the input
map, the camera. Each row states one decision:

- `replaced` — the build no longer shows the engine's version; `replacement` says what the player
  gets instead.
- `kept` — the default survives; `why` is required and the row is reported as warning W02.
- `absent` — the surface does not exist in this game.

`game.engineTemplate` must be `false`; `true` is E06, because a declared template is not a design. A
pack whose every row is `kept` is the engine's project with a title screen and is refused (E25). The
shipped template file is refused as shipped (E04) — the fastest way to satisfy this phase is to
write the decisions, not to copy a skeleton.

**EVIDENCE:** `design/game-design.json` section `defaults` — the gate command above (E06, E25, W02).

## Phase 1 — The loop closes

Declare `resources[]` (each an `id` and a `kind`), then `loop.steps[]` — at least two, each with
`action`, `reward[]`, `spend[]` and `stronger`. The closure test is mechanical and has no exemption:

- every reward token and every spend token resolves to a declared resource;
- every declared resource is produced by at least one step **and** spent by at least one step;
- the verb appears in at least one step's action.

A resource that is produced but never spent is a reward with no decision behind it — the loop ends
when the content ends. A resource that is spent but never produced is a cheat. **Do not add a
resource to satisfy the gate**: if the reward has nowhere to go, the design is wrong (see Stop
conditions).

**EVIDENCE:** `design/game-design.json` section `resources` and section `loop.steps` — the gate command (E07).

## Phase 2 — Pillars with a reference and a probe

One to three pillars, never more. Each pillar names `name`, `referenceGame`, `whatIsMatched` and a
`probe` — the observable test that would fail if the pillar were not met. `referenceUrl` is optional
but its absence is warning W01: a pillar without a source is a memory.

| Field | What it must say |
|---|---|
| `name` | what the game must do well, in one line |
| `referenceGame` | a named shipped game; this game cannot be its own reference (E08) |
| `whatIsMatched` | the specific mechanic, timing or feedback being matched — not "its vibe" |
| `probe` | how a stranger could fail the pillar, so the claim is falsifiable |

Copy the mechanics, never the assets. Mechanics are studied and reimplemented; art, audio, code and
names are not yours unless licensed, and the record of that lives in `game-assets`.

**EVIDENCE:** `design/game-design.json` section `pillars` — the gate command (E08, W01).

## Phase 3 — Systems, written as ids and rules

Each system gets an `id`, a `kind`, and `rules[]` — the rules, not the content. A rule says what
resolves, in what order, against what:

- combat: hit resolution, damage formula, mitigation, status effects, telegraph window;
- progression: XP source, what a stage grants, the cap and what happens at it;
- economy: every source, every sink, and the file the prices live in;
- loot: one roll per enemy, the table, the pity counter;
- difficulty: the axes that change (accuracy, aggression, resource pressure, pattern complexity).

`systems[]` ids are the keys the authority table later enumerates, so a system with no id cannot be
given an owner (E22). The numbers a rule uses are rows in `design/balance.csv` (Phase 7), not text
inside the rule: one file changes when the game is retuned.

**EVIDENCE:** `design/game-design.json` section `systems` — the gate command (E09).

## Phase 4 — Progression with a curve

A stage is whatever the game calls it — level, rank, tier, unlock. The gate is genre-neutral; the
curve is not optional:

- `progression.curve` is one of `linear`, `quadratic`, `exponential`, `stepped`, `table`, `custom`
  (`custom` requires `curveNote`);
- `stages[]` is ordered `1..N` without gaps, each with `unlockCost > 0`, `minutesToNext > 0`, and a
  `powerValue` that **rises** from stage to stage on **one** `powerMetric` for the whole game;
- `timeToMaxMinutes` equals the sum of `minutesToNext` (E11);
- `cap` is the last stage id, and `atCap` says what still motivates play after it.

"Stronger" is defined by `powerMetric`, so a flat or falling curve is the same enemy for longer.
A pack that changes the metric between stages to make the numbers rise is refused (E10).

**EVIDENCE:** `design/game-design.json` section `progression` — the gate command (E10, E11).

## Phase 5 — Economy and loot

`economy.applies` is a boolean, never an omission. When it is `true`, every currency declares its
sources, its sinks and its tolerance, per hour:

- each currency `id` must also be a `resources[]` id from the loop (E12) — the loop and the economy
  cannot tell different stories;
- sources and sinks are both non-empty, with positive `amountPerHour`; income with no sink is
  inflation the player feels as a broken economy (E12);
- `netTolerancePerHour` is the project's own number; the gate computes income − sink and refuses a
  net outside it (E13).

When `applies` is `false`, `notApplicableReason` is required (E12). "No economy" is a design
decision, not a skipped section.

Loot is a weighted table: `weightTotal` equals the sum of the entry weights, `farmedItem` and
`pity.guarantee` name entries that exist, and `pity.afterAttempts` is a whole number of attempts
(E14). A drop rate multiplied by attempts is the grind stated as time; state it.

**EVIDENCE:** `design/game-design.json` section `economy` — the gate command (E12, E13, E14).

## Phase 6 — Authority: offline or online, decided once

`authority.mode` is `offline` or `online`. In **both** modes every declared system gets exactly one
row in `authority.systems[]` with `owner`, `onDesync` and `onDisconnect` — who owns the state, what
the player sees when it diverges, and what survives a dropped connection (E21, E22).

`authority.channels[]` names the value-bearing channels this game has, from a fixed vocabulary:
`position`, `damage`, `loot`, `currency`. The gate derives which channels are required from what the
pack declares — currency when the economy applies, loot when tables exist, damage when a combat
system exists, position when a movement system exists — and refuses a value with no owner. In
**online** mode every channel must be `server`: never trust a client for position, damage, loot or
currency. In **offline** mode there is no server, so a channel owned by `server` is refused.

This table is the design decision. The protocol numbers — tick rate, prediction window,
reconciliation, lag compensation — are `game-netcode`'s matrix; do not put them in this pack. The
persistence of the state this table declares server-owned is `game-backend`'s. An MMORPG is not a
single-player game with a lobby: the authority model changes every system above, and retrofitting it
after launch rebuilds every system that trusted the client.

**EVIDENCE:** `design/game-design.json` section `authority` — the gate command (E21, E22).

## Phase 7 — Balance numbers in one table

`design/balance.csv` is the only table the team edits. The pack carries the *reason* for each
metric; the CSV carries the numbers:

| In `balance.rows[]` | Meaning |
|---|---|
| `metric` | key matching a CSV line; dots allowed |
| `unit` | must match the CSV line (E17) |
| `formula` | `metric_id = inputs`, where the left side is the metric id with dots as underscores (E27) |
| `source` | a repository file that holds the measured value; the pack itself and the CSV are refused (E20) |
| `tolerancePct` | the project's tolerance; a target without one cannot fail |

The CSV header is exactly `metric,unit,target,measured,delta_pct`. `delta_pct` must equal
`(measured - target) / |target| * 100` within 0.5 (E18), and a measured value outside `tolerancePct`
refuses the pack (E19). A metric with a number but no row, or a row with no number, is E16. Numbers
stated as "we will balance later" are exactly the ones that never get balanced.

**EVIDENCE:** `design/game-design.json` section `balance` and `design/balance.csv` — the gate command (E15–E20, E27).

## Phase 8 — Content pipeline arithmetic

Content scales a working loop; it never fixes a broken one. Each content `type` declares
`authoringTool`, `unitBudget`, `minutesPerUnit` and `validation` — the check that rejects a bad unit.
`totalContentMinutes` equals the sum of `unitBudget × minutesPerUnit` (E23). The gate checks the
arithmetic and the fields; whether the team has the hours is the reviewer's row 3.

**EVIDENCE:** `design/game-design.json` section `contentPipeline` — the gate command (E23).

## Phase 9 — The slice before the content

One complete slice — one level, one enemy set, one shop, one save — that a stranger can play for ten
minutes. It proves the loop, the feel and the pipeline before content volume makes a bad loop
expensive.

`slice` records `scope`, `buildCommand`, `capturePath`, `playedBy`, `playedOn` (ISO date, not in the
future), `sessionMinutes`, and at least three `proved[]` entries. The capture must exist on disk; a
declared path with no file is an unevidenced playtest and is refused (E24). A note instead of a
recording is warning W03.

**EVIDENCE:** `design/captures/<slice>.<png|mp4>` and section `slice` of the pack — the gate command (E24).

## Refusal table — what the gate refuses

| Code | Refused when |
|---|---|
| E01 | `design/game-design.json` is missing |
| E02 | the pack is not valid JSON, or its top level is not an object |
| E03 | `schemaVersion` is missing or not `1.x` |
| E04 | any value is a placeholder — `TODO`, `TBD`, `FIXME`, `XXX`, `REPLACE`, `PLACEHOLDER`, `LOREM`, `UNKNOWN`, `N/A`, or `<angle brackets>` |
| E05 | a required string, number, object or array is missing, empty or non-numeric |
| E06 | `game.engineTemplate` is missing or `true` |
| E07 | the loop does not close: fewer than two steps, an empty reward or spend, a token that is not a resource, a resource unspent or unproduced, or a verb missing from every action |
| E08 | pillars: none, more than three, a missing field, this game as its own reference, or a `referenceUrl` that is not http(s) |
| E09 | systems: none, a missing `id`/`kind`, or a system with no rules |
| E10 | progression: unknown `curve`, fewer than two stages, `order` not contiguous, a non-positive cost or duration, a `powerValue` that does not rise, a `powerMetric` that changes between stages, or `cap` that is not the last stage id |
| E11 | `timeToMaxMinutes` is not the sum of `stages[].minutesToNext` |
| E12 | economy: `applies` missing, no currency when it applies, a currency with no source or no sink, a non-positive amount, no positive tolerance, or a currency that is not a loop resource |
| E13 | a currency's net per hour is outside its declared `netTolerancePerHour` |
| E14 | loot: no entries, a non-positive weight, weights that do not sum to `weightTotal`, a `farmedItem` or `pity.guarantee` not in the entries, or `pity.afterAttempts` below 1 or fractional |
| E15 | the balance table is missing, malformed, has the wrong header, has a non-numeric cell, or has no rows |
| E16 | a metric has a number but no row, a row but no number, or a duplicated metric |
| E17 | the CSV unit and the row unit disagree |
| E18 | `delta_pct` is not `(measured - target) / abs(target) * 100` within 0.5 |
| E19 | the measured value is outside `tolerancePct`, or `tolerancePct` is not positive |
| E20 | `source` is missing on disk, is the pack itself, or is the balance table itself |
| E21 | authority: bad `mode` or `owner`, an unknown channel id, an online channel not owned by the server, a declared value with no channel, or an offline channel owned by a server |
| E22 | a declared system has no authority row, a duplicated row, or a row naming a system that does not exist |
| E23 | content pipeline: no types, a zero or negative budget or duration, or a total that is not the sum |
| E24 | slice: a missing field, a capture that is not on disk, a bad or future `playedOn`, a non-positive session, or fewer than three `proved` entries |
| E25 | defaults: none recorded, an invalid decision, `replaced` without a replacement, `kept` without a reason, a duplicated surface, or nothing replaced at all |
| E26 | a duplicated id: resource, system, stage, content type, currency, channel or balance metric |
| E27 | a formula that is not `left = right`, or whose left side is not the metric id with dots as underscores |
| E28 | a path field escapes the project root or is not a valid project-relative path |
| W01 | a pillar has no `referenceUrl` |
| W02 | an engine default is `kept` (reported, not refused, unless `-Strict`) |
| W03 | the slice capture is a note rather than an image or a recording |
| W04 | a balance `source` is a design note rather than a build or measurement artifact |

## Stop conditions

Stop and fix the design. Do not widen a number, add a resource or mark a surface `kept` to get past
the gate:

1. **The loop will not close** (E07). Do not invent a resource to consume the reward; find the
   decision the reward was supposed to buy. If there is none, the loop is the content and the game
   ends when the content does.
2. **A measured value misses its tolerance** (E19). Fix the game or the target. Raising
   `tolerancePct` until it passes is the same act as removing the row — and the reviewer sees the
   number that was widened.
3. **A number has no file that produces it** (E20). Stop and go and measure, or move the value into
   a config file. Do not copy a competitor's number into `source` and assert it.
4. **An online value channel is not server-owned** (E21). Stop. There is no "trusted client" and no
   "we will secure it later"; change the mode to offline or move the value.
5. **An engine default has no replacement and no reason** (E25). Stop. "Kept because it is there" is
   how the template ships.
6. **Nobody has played the slice** (E24). Stop. Do not write `proved[]` from the design document; a
   playtest writes it.
7. **A reference game cannot be studied** — no access, no time, no build. Drop the pillar or change
   the reference. Do not write `whatIsMatched` from memory.
8. **The content budget exceeds the schedule** (E23). Cut scope, never the slice. Do not raise
   `unitBudget` to fit the calendar.

## Definition of done

- `powershell -File scripts/check-design.ps1 -Root .` exits **0**.
- For a release candidate, it also exits 0 with `-Strict` (no kept defaults, no note captures, no
  design-note numbers).
- `design/balance.csv` holds every tunable with a target, a measured value, a delta and a tolerance,
  and every row's `source` exists.
- `design/captures/` holds the slice capture named in the pack, played on the recorded date by the
  recorded person.
- `design/design-review.md` is filled and signed — the part the gate cannot check.
- No placeholder from E04 survives anywhere in the pack.

## What the gate cannot decide

Whether the loop is fun. Whether the art reads. Whether the reference game was studied honestly
rather than described from memory. Whether `playedBy` is a real person who really played. Those are
the reviewer's rows in `templates/design-review.md`; a pack that passes the gate and has no signed
review is a validated document, not a validated game.

## Sources — verified live 2026-12-10

- [Godot documentation](https://docs.godotengine.org/en/stable/) — engine reference for 2D/3D implementation.
- [Game Programming Patterns](https://gameprogrammingpatterns.com/) — the canonical patterns (component, state, update, spatial partition).
- [Game Developer (GDC) articles](https://www.gamedeveloper.com/) — postmortems and design analyses.
- [Red Blob Games](https://www.redblobgames.com/) — interactive explanations of pathfinding, hex grids and procedural maps.
- [Gaffer On Games](https://gafferongames.com/) — networked physics, snapshots, prediction and reconciliation.
- [Kenney assets](https://kenney.nl/assets) — CC0 asset packs. [OpenGameArt](https://opengameart.org/) — mixed licences: each asset states its own, so check the row (`game-assets` owns the record).
- [OpenRCT2](https://github.com/OpenRCT2/OpenRCT2) — a clean-room reimplementation, as the model for a legitimate rebuild.

**Rule:** verify a source before citing it. Every URL above was re-checked with an HTTP HEAD request
on 2026-12-10 and returned 200. No threshold, fee, statistic or engine claim in this skill is
invented: every number in the pack is the project's own, and the gate refuses a missing value rather
than supplying one.
