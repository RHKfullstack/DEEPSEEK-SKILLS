---
name: game-netcode
description: Use when adding multiplayer, when players report rubber-banding or hits that did not register, or when the client is trusted with damage, loot or currency. Ships a machine-checked authority table; a client-owned reward path fails even when marked cosmetic.
---

# Game Netcode

The network is a design constraint, not a feature added after the gameplay works. This skill does
not accept a design until it records, per system, **who is authoritative, how the client
reconciles, what tolerance is allowed, and which line of code enforces it** - because the day a
system becomes authoritative is the day it has to be rebuilt.

**The load-bearing artifact is `net/authority.csv`.** Every phase below either fills one of the
three artifacts or checks them. A paragraph of netcode prose is not an answer here: the gate reads
three files.

## The gate

Resolve `<skill-base>` to the directory the skill loader reports for `game-netcode`, then run this
from the game project root:

```powershell
node "<skill-base>/scripts/check-netcode.mjs" --root .
```

Exit `0` = the design is recorded and internally consistent. Exit `1` = violations, each printed
with a rule id. Exit `2` = usage error. Start from the three files in `<skill-base>/templates/`:
every enforcement cell is `TODO` and the gate refuses `TODO`, so the template fails until a human
fills it from this game's code. `<skill-base>/fixtures/pass/` is a complete valid example, and
`<skill-base>/templates/README.md` is the column-by-column fill guide.

What the gate does **not** prove: that the cited line enforces the rule (read it), that the drill
log is genuine (read it), or that the tick rate suits the genre (it requires a number and a written
justification). Those three readings are the Definition of Done.

## Phase 1 - Authority, per system

No "the server" in general. There is a table: `net/authority.csv`, one row per system, header
fixed, `notes` the only free column.

| Column | Values | What it decides |
|---|---|---|
| `system` | lowercase snake_case id | one row per system, stable across revisions |
| `owner` | `server` / `client` / `predicted` / `relayed` | who is authoritative. There is no default |
| `reward` | `yes` / `no` | can a player gain something by lying about this? |
| `reconcile` | `none` / `interpolate` / `rollback` / `snap` | how the client resolves its copy against the authoritative one |
| `tolerance_ms` | whole milliseconds | drift accepted before a correction is visible; `0` = none |
| `reject_rule` | `reject` / `clamp` / `rollback` / `ignore` | what the server does with a rejected client action |
| `evidence` | `<repo-relative path>:<line>` | the code that enforces this row |

Refused by the gate, and the reason:

- **A system with no owner** (A2, A3). "It is handled" is not an owner. One of the four, per row.
- **A prediction with no reconciliation** (A8). `owner=predicted` requires `reconcile=rollback`;
  prediction without rewind diverges permanently.
- **A client-trusted damage, loot or currency path** (A5, A7). `reward=yes` requires
  `owner=server`; and a client-owned row whose name is a reward path is refused even when the row
  declares `reward=no`, because the name is evidence independent of the claim.
- **A reward path whose rejected action is ignored** (A6). `ignore` is only for cosmetics.
- **Evidence that does not resolve** (A13). The file must exist and the line must be inside it.
  This is the rule that makes the template unusable as an answer: a table copied without opening
  the game's code cannot produce a resolving locator for nine systems.

Anything the player can gain by lying about is server-owned. Anything that only affects their own
screen can stay `client` or `relayed`. Chat and presence are `relayed` here; their persistence and
moderation are `game-backend`'s.

**EVIDENCE: `net/authority.csv` - `node "<skill-base>/scripts/check-netcode.mjs" --root .` exits
0 on rules A1-A14.**

## Phase 2 - The numbers

`net/netconfig.json`. Every number carries a unit and a reason; the gate cross-checks them against
each other because each pair below fails together:

| Field | Constraint | Why it exists |
|---|---|---|
| `genre` | `mmo` / `coop` / `competitive_pvp` | the tick rate is justified against the genre |
| `tick_rate_hz` | > 0 | fixed simulation step, independent of render frame rate |
| `snapshot_hz` | > 0, not above `tick_rate_hz` | you cannot send more snapshots than the simulation produces |
| `interpolation_delay_ms` | at least `1000 / snapshot_hz` | below one snapshot interval the client has no complete pair and must render in the future |
| `rewind_bound_ms` | > 0, <= 1000, not shorter than `interpolation_delay_ms` | a bound shorter than the shooter's own view delay validates against a position they never saw; a bound near a second lets a 1 s-ping player hit where the target no longer is |
| `bandwidth_budget_kbps` | > 0, per player | the delta-compressed payload is sized against it |
| `transport.state` | `unreliable` or `unreliable_sequenced` | reliable-ordered state stalls every entity behind one lost packet |
| `transport.events` | `reliable_ordered` | a lost loot grant is a permanent desync |
| `correction.blend_units` | > 0, below the snap threshold | corrections inside this distance are smoothed |
| `correction.snap_threshold_units` | above the drill's observed desync | otherwise every correction snaps, which is the rubber-banding players report |
| `drill.latency_ms` / `drill.loss_pct` | >= 150 / >= 2 | this skill's drill bar. Localhost is not a drill |
| `drill.max_desync_units` | >= 0, the observed value | the number the snap threshold is checked against |
| `drill.log` | path, file exists, >= 200 bytes | a run that leaves no log did not happen |

The 20-30 Hz (MMO, co-op) and 60-128 Hz (competitive PvP) bands are **this skill's convention, not
a law**. Outside the band the gate accepts the number only with `tick_rate_justification` (at least
40 characters) naming what in this game requires it.

The schema is closed: an unknown key is refused (N13) and no field accepts `TODO` or `unknown`
(N2). A number nothing reads is not a record.

**EVIDENCE: `net/netconfig.json` - `node "<skill-base>/scripts/check-netcode.mjs" --root .` exits
0 on rules N0-N13, including the drill log's existence and size.**

## Phase 3 - Prediction and reconciliation

1. The client applies its input immediately and stores it with a sequence number.
2. The server acknowledges the sequence it processed and sends the authoritative state.
3. The client rewinds to the acknowledged state, replays the unacknowledged inputs, and continues.
4. Correction is smoothed below `blend_units` and snapped above `snap_threshold_units`; a hard snap
   on every packet is the defect.
5. Never predict what you cannot roll back - loot, currency, permanent state. Predict movement and
   feel; confirm rewards.

The row for anything predicted says `reconcile=rollback` and a `tolerance_ms` above `0`. There is
no acceptable row that says "predicted" and nothing else (A8, A9). A design with no predicted row
at all is allowed only with `prediction.exempt_reason` in `net/netconfig.json`, at least 80
characters saying what in this game makes prediction unnecessary (A14) - omission is not an
exemption.

**EVIDENCE: the `predicted` rows in `net/authority.csv` and the drill block in
`net/netconfig.json` - `node "<skill-base>/scripts/check-netcode.mjs" --root .` exits 0 on rules A8,
A9, N11 and N12.**

## Phase 4 - Combat and lag compensation

- Server-side hit validation is the default; "I hit them" is a claim. The row for damage carries
  `owner=server`, `reward=yes`, and the line of the check that rejects a false hit.
- Lag compensation rewinds targets to the shooter's view time, bounded by `rewind_bound_ms`. Below
  the interpolation delay the bound is meaningless; above a second it is an exploit.
- Rate limits - fire rate, ability casts, movement speed - are checked against the simulation tick,
  never the client's timestamp.

**Boundary with `game-backend`.** Idempotency keys, inventory transactionality, two-phase trades and
the currency ledger are `game-backend`'s ground, not this skill's. Here the rule is only the
authority decision: a reward path is server-owned, validated, and cannot be silently ignored. If a
row's evidence would be a database transaction, the owner of that work is `game-backend`.

**EVIDENCE: the damage, loot and currency rows in `net/authority.csv` plus the rewind pair in
`net/netconfig.json` - `node "<skill-base>/scripts/check-netcode.mjs" --root .` exits 0 on rules A5,
A6 and N7.**

## Phase 5 - Failure behaviour

`net/failures.csv`. Every row names the failure, what the design does (at least 20 characters), and
the `path:line` that implements it. All seven are required: `packet_loss`, `high_latency`, `desync`,
`disconnect_mid_trade`, `reconnect`, `tick_overrun`, `clock_skew`.

- Desync: server state wins, both snapshots are logged, and the row cites the correction call.
- Disconnect mid-trade: no partial state. The commit boundary is `game-backend`'s.
- Reconnect: session token plus resync, never a fresh character.
- Tick overrun: degrade by dropping cosmetic updates first, never gameplay state.
- Clock skew: the server timestamp is the only truth for a gameplay decision.

**EVIDENCE: `net/failures.csv` - `node "<skill-base>/scripts/check-netcode.mjs" --root .` exits 0
on rules F1-F4.**

## Stop conditions

Stop and report instead of writing a number or a row you cannot source:

1. **No server boundary.** Single-player or local co-op with no shared reward state: this skill does
   not apply - say so and use `game-design`.
2. **The engine cannot roll back.** No fixed-step simulation, no state history, no rewind: report the
   constraint and the rebuild decision. Do not write `reconcile=rollback` for code that cannot.
3. **A value is fixed by the platform.** Console certification, a fixed tick, an engine ceiling: record
   the platform as the source in `notes` and do not pretend it was measured.
4. **A number would have to be invented.** No drill result, no packet capture, no budget: leave the
   field `TODO` and report the gate as failing. A guessed tolerance is the defect this gate exists for.
5. **A row cannot point at code.** The system is not implemented yet: leave the row out and say which
   systems are undesigned. Do not cite a file that does not exist.
6. **The owner wants a reward path client-owned.** Refuse the row and say why: A5 is the one rule that
   cannot be waived by preference.

## Definition of done

- `node "<skill-base>/scripts/check-netcode.mjs" --root .` exits `0`.
- The reviewer has read the cited line of every `reward=yes` row and every `predicted` row - the gate
  proves the line exists, not that it enforces.
- The reviewer has read `net/drill.log`: 150 ms and 2% loss, and no permanent divergence.
- Every number in `net/netconfig.json` has a unit, and every out-of-band number has its justification.
- Accounts, sessions, persistence and the currency ledger are pointed at `game-backend`, and no row
  claims that territory.

## Anti-default: the check that catches each one

| Default | Refused by | What to write instead |
|---|---|---|
| Client-authoritative movement | A8, A9 | `owner=predicted`, `reconcile=rollback`, a tolerance |
| Hit = the client says so | A5, A6 | `owner=server`, `reward=yes`, `reject_rule=reject`, the rejecting line |
| Client-side loot or purchase | A5, A7 | server roll and server spend, with their evidence lines |
| A table with no owner for a system | A2, A3 | one of the four owners per row |
| "It works on localhost" | N12 | a drill at 150 ms / 2% loss with a log on disk |
| Reliable-ordered state | N9 | `unreliable_sequenced` state, `reliable_ordered` events |
| Snap on every correction | N10, N11 | a blend band, and a snap threshold above the observed desync |
| Interpolation delay of 0 | N5 | at least one snapshot interval |
| A nice paragraph about netcode | A13 | nine rows whose evidence resolves to this game's code |

## Failure modes

1. **Trusting the client for anything that can be gained** - caught by A5 and A7, not by review.
2. **Prediction with no reconciliation** - A8; the divergence is permanent and shows as rubber-banding.
3. **A correction that always snaps** - N10 and N11; the player feels the network in their hands.
4. **Unbounded or undersized rewind** - N7; shots validate against a position nobody saw.
5. **Interpolation delay below one snapshot interval** - N5; the client renders in the future.
6. **A drill that was never run** - N12; the log must exist and be at least 200 bytes.
7. **A design that cites a file which does not exist** - A13, F4.

## Siblings - what this skill does not own

- `game-design` - whether the game is online at all, and the loop the network serves.
- `game-backend` - accounts, sessions, persistence, inventory and currency transactionality, dupe
  prevention, matchmaking, world sharding. Point there; do not restate it here.
- `senior-app-security` - server authentication, authorisation and transport security.
- `senior-threat-model` - trust boundaries when the design introduces a new one.
- `organizer` - where artifacts live. `net/` belongs in the game project tree, not in a scratch run.

## Sink retention

`drill.log` lives under `net/` in the project, never only under `.work/`: the successor sweep purges a finished run 24 hours after its newest file.

## Sources

Inherited from revision 1.0.0 (verified live 2026-10-27); not re-fetched for 1.1.0.

- [Gaffer On Games - Networked Physics (2004)](https://gafferongames.com/post/networked_physics_2004/) - the original predict/reconcile write-up.
- [Gaffer On Games - Snapshot Interpolation](https://gafferongames.com/post/snapshot_interpolation/) - rendering between snapshots.
- [Gaffer On Games - Networked Physics in VR](https://gafferongames.com/post/networked_physics_in_virtual_reality/) - the modern version of the same loop.
- [Godot high-level multiplayer](https://docs.godotengine.org/en/stable/tutorials/networking/high_level_multiplayer.html) - the engine layer under this design.
- [yojimbo](https://github.com/mas-bandwidth/yojimbo) - a reference reliable-ordered plus unreliable-unordered UDP client/server library.
