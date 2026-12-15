# Netcode artifacts — scope and measured evidence

These files are checked by the `game-netcode` gate from the `templates/online-server` root:

```powershell
node "<game-netcode skill>/scripts/check-netcode.mjs" --root templates/online-server
# game-netcode gate: PASS (470 checks, 0 violations)
```

## What the two channels are

| Channel | Entry point | Status in this evidence |
|---|---|---|
| HTTPS idle/economy API | `server/start.mjs` | Existing request/response backend. Its 10 authority rows and 7 failure rows are exported from `server/net-policy.mjs`. No tick, prediction or snapshot loop is claimed for it. |
| Opt-in realtime gateway | `realtime/server.mjs` | Separate process on `127.0.0.1` with a 60 Hz authoritative simulation, 20 Hz snapshots, 60 Hz predicted inputs, rollback reconciliation, entity interpolation, bounded lag compensation and reliable ordered events. Appended `realtime_*` rows describe its actual code paths. |

`authority.csv` and `failures.csv` contain the 10 + 7 HTTP rows followed by the 8 + 7 realtime rows.
`server/net-policy.mjs` now spreads the realtime policies from `realtime/net-policy.mjs`, so
`node scripts/export-net.mjs --check` reports `NET EXPORT CURRENT: authority=18 rows, failures=14 rows`
and exits 0. `tests/realtime/gate-contract.test.mjs` keeps the exported CSV bytes identical to policy.

## `net/netconfig.json` — numbers, units and reasons

| Field | Value | Unit / reason |
|---|---|---|
| `genre` | `coop` | Shared-arena PvE sample with two players and one server-controlled training enemy. |
| `tick_rate_hz` | `60` | Hz fixed step, 16.67 ms. Outside the 20-30 Hz coop convention, so `tick_rate_justification` states why: one missed input costs 0.1 world units at 6 units/s, which stays inside the 0.25 unit blend band. |
| `snapshot_hz` | `20` | Hz, one snapshot every 3 simulation ticks (50 ms). Never more than tick rate. |
| `interpolation_delay_ms` | `100` | ms, two snapshot intervals (>= 50 ms and >= one interval). Remote players and the enemy render this far behind newest snapshot time. |
| `rewind_bound_ms` | `200` | ms, >= interpolation delay 100 ms and <= 1000 ms. `simulation.mjs` clamps every lag-compensation rewind to `0..200 ms`. |
| `bandwidth_budget_kbps` | `64` | kbit/s per player. Observed drill mean 47.21 kbit/s, peak rolling one-second window 50.70 kbit/s. Over-budget cosmetic relays are shed; gameplay snapshots are not silently dropped. |
| `transport.state` | `unreliable_sequenced` | Snapshots carry monotonic `seq`; stale or duplicate sequences are discarded and never retransmitted. |
| `transport.events` | `reliable_ordered` | Server events and client fire intents carry sequence numbers and are retransmitted until acknowledged, then applied in order and deduplicated. |
| `correction.blend_units` | `0.25` | World units. Corrections up to this error use the fast visual smoothing decay, never a snap. |
| `correction.snap_threshold_units` | `1.0` | World units. Must exceed observed drill desync 0.153 units; corrections above this hard-snap. |
| `drill.latency_ms` | `150` | ms configured RTT through the impairment relay (75 ms each direction); measured client ping mean 157.57 ms. |
| `drill.loss_pct` | `2` | percent configured frame-loss probability; observed 1.66 % over 5722 eligible frames (95 dropped). |
| `drill.max_desync_units` | `0.153` | World units, the maximum positional error measured by the clients in the recorded run. |
| `drill.log` | `net/drill.log` | Recorded run output from `realtime/drill.mjs`; 30 s, 2 peers, seed 20261215. |

## `net/drill.log` — what the recorded run actually did

Command (from `templates/online-server`):

```powershell
node realtime/drill.mjs --duration-s 30 --latency-ms 150 --loss-pct 2 --seed 20261215 --peers 2 --log net/drill.log --json <run-sink>/out/part-e/drill-result.json
```

The drill starts the real gateway and the real loopback impairment relay, connects two real
WebSocket clients through the relay, predicts movement at 60 Hz and fires at the interpolated enemy.
The relay is **application-frame impairment on loopback** (delays every frame 75 ms each way; drops
2 % of `input`, `snapshot`, `event`, `events` and `eventAck` frames with a seeded PRNG), not kernel
`netem`, UDP or a WAN capture. That limit is printed in the log's first line.

Recorded result (`2026-12-15T00:04:04.891Z` -> `2026-12-15T00:04:34.904Z`, 30.012 s):

- 1818 simulation ticks, 1208 snapshots sent, 0 tick overruns.
- Relay dropped 95 frames of the 5722 entering it (68 client->server: 64 inputs, 2 events and 2 acks;
  27 server->client: 21 snapshots, 2 event frames and 4 acks); observed loss 1.66 %.
- Measured ping RTT mean 157.57 ms, p95 168.70 ms, 232 samples.
- 3541 inputs accepted and applied, 0 rejected, 1 stale ignored; 98 shots accepted (2 extra rejected
  by tick cooldown after a retransmitted fire arrived with the next one), 96 hits, 2 misses, 24 kills,
  24 server rewards; rewind mean/max 200 ms (clamped to bound), 2400 server damage.
- 64 rollback reconciliations, all blended (64 fully smoothed, 0 partial, 0 snaps), max positional
  desync 0.153 units, mean 0.0738 units, below the 1.0 unit snap threshold.
- Reliable path exercised by real loss: 9 client event resends, 18 server event resends, 12 duplicate
  server events ignored by sequence; 264 unique server events all applied and acknowledged.
- Final divergence 0.000000 units, permanent divergence 0, all reliable queues drained.
- Rewards consistent: server granted 24, clients applied 24, gold granted seen 240 = server gold 240 =
  client display 240; score 2400 matches.
- Bandwidth 47.21 kbit/s mean per player, 50.70 kbit/s peak 1 s rolling, budget 64 kbit/s.

Full machine-readable summary is kept in the run sink at `out/part-e/drill-result.json`.

## Honest limits

- WebSocket runs over TCP; the protocol implements unreliable-sequenced state semantics at the
  application layer (monotonic snapshot sequence, stale discard, no state retransmit) and reliable-ordered
  events (sequence, ack, retransmit, dedupe). The loopback relay drops whole protocol frames to exercise
  both paths; it is not a kernel packet-loss or NAT traversal test.
- The gateway is an opt-in template sample. It does not verify game-backend account sessions yet
  (it issues its own resume token), has no TLS termination of its own, and does not persist wallet or
  inventory state. A production launch must verify identity at `hello`/reverse proxy and keep value
  commits in the HTTPS `game-backend` ledger transaction; see the per-row notes and `realtime/README.md`.
- Public hosting, cross-region latency and real mobile/Wi-Fi loss were not measured here.
- `realtime_*` failure rows in `failures.csv` extend the seven HTTP rows; the HTTP rows still describe
  the idle API honestly and are not used to claim realtime behavior.
