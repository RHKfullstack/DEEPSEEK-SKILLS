# game-netcode artifacts - schemas and the command

Copy these three files into `net/` in the game project, then fill every `TODO` from that game's
own code and decisions. The template is deliberately unusable as an answer: every enforcement
cell says `TODO`, and the checker refuses `TODO`.

## Run the gate

```powershell
node "<skill-base>/scripts/check-netcode.mjs" --root .
```

`<skill-base>` is the directory the skill loader reports for `game-netcode`. Exit `0` = pass,
`1` = violations (each printed with its rule id), `2` = usage error. A passing, fully filled
example lives in `fixtures/pass/` beside `scripts/`.

## net/authority.csv

One row per system. The header is fixed; `notes` is the only free column.

| Column | Values | Meaning |
|---|---|---|
| `system` | lowercase snake_case id | stable name for the system |
| `owner` | `server` / `client` / `predicted` / `relayed` | who is authoritative. There is no default |
| `reward` | `yes` / `no` | can a player gain something by lying about it? |
| `reconcile` | `none` / `interpolate` / `rollback` / `snap` | how the client resolves its copy against the authoritative one |
| `tolerance_ms` | whole number of milliseconds | drift accepted before a correction is visible; `0` = none |
| `reject_rule` | `reject` / `clamp` / `rollback` / `ignore` | what the server does with a rejected client action |
| `evidence` | `<repo-relative path>:<line>` | the code that enforces this row |
| `notes` | free text | why this owner, in one line. Quote the cell if it contains a comma |

Refused outright: `owner` `client` (or missing) on a reward-bearing system; `owner=predicted`
without `reconcile=rollback`; `owner=predicted` with `tolerance_ms` of `0` or `TODO`; an
`evidence` locator that does not exist or points past the end of the file.

## net/netconfig.json

| Key | Unit | Constraint the checker enforces |
|---|---|---|
| `genre` | - | `mmo` / `coop` / `competitive_pvp` |
| `tick_rate_hz` | Hz | > 0; outside the genre convention (20-30 for mmo/coop, 60-128 for competitive_pvp) needs `tick_rate_justification` >= 40 chars |
| `snapshot_hz` | Hz | > 0 and not above `tick_rate_hz` |
| `interpolation_delay_ms` | ms | at least one snapshot interval (`1000 / snapshot_hz`) |
| `rewind_bound_ms` | ms | > 0, <= 1000, and not shorter than `interpolation_delay_ms` |
| `bandwidth_budget_kbps` | kbit/s per player | > 0 |
| `transport.state` | - | `unreliable` or `unreliable_sequenced` |
| `transport.events` | - | `reliable_ordered` |
| `correction.blend_units` | world units | > 0 and below `snap_threshold_units` |
| `correction.snap_threshold_units` | world units | above the drill's observed `max_desync_units` |
| `drill.latency_ms` | ms RTT | >= 150 |
| `drill.loss_pct` | percent | >= 2 |
| `drill.max_desync_units` | world units | >= 0; the divergence actually observed |
| `drill.log` | path | must exist and be at least 200 bytes |
| `prediction.exempt_reason` | text | required (>= 80 chars) only when no row has `owner=predicted` |

The schema is closed: an unknown top-level key is refused (N13), and no string field accepts
`TODO`, `unknown` or `TBD` (N2). `tick_rate_justification` and `prediction.exempt_reason` are the
only fields allowed to be empty.

## net/failures.csv

Header: `failure,response,code_path,notes`. All seven ids below are required, each with a
`response` of at least 20 characters and a `code_path` that resolves:

`packet_loss`, `high_latency`, `desync`, `disconnect_mid_trade`, `reconnect`, `tick_overrun`,
`clock_skew`.
