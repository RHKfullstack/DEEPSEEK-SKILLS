# Opt-in authoritative realtime gateway

This directory is a separate, copyable realtime sample for the online-server template. The existing
HTTPS idle/economy API (`server/start.mjs`) never imports it; start it explicitly when a game needs a
ticking realtime channel.

## Run it

```powershell
# from templates/online-server
node realtime/server.mjs --host 127.0.0.1 --port 8787
# -> realtime gateway listening on ws://127.0.0.1:8787/ws (opt-in; separate from HTTPS API)
# HTTP health: GET http://127.0.0.1:8787/healthz

# real impairment drill (starts its own gateway + loopback relay, writes measured log)
node realtime/drill.mjs --duration-s 30 --latency-ms 150 --loss-pct 2 --seed 20261215 --peers 2 --log net/drill.log --json <sink>/out/part-e/drill-result.json

# tests (no packages needed, Node 24; Node expands the glob itself)
node --test "tests/realtime/*.test.mjs"
node --test --test-reporter=tap "tests/realtime/*.test.mjs"
```

No npm dependencies. The server transport is a small RFC 6455 implementation over `node:http`
upgrade; clients use the standard global `WebSocket` (Node 24 or a browser).

## Files

| File | Responsibility |
|---|---|
| `protocol.mjs` | Wire schema, strict validators and all tuning constants (the single source that `net/netconfig.json` and tests must match). |
| `movement.mjs` | Shared deterministic movement step and arena clamp used by server simulation and client prediction replay. |
| `simulation.mjs` | Authoritative 60 Hz arena: input queue (max one input per tick, queue capped at 8), speed/diagonal clamp, enemy patrol and tick history, tick-based fire cooldown, bounded lag-compensation rewind (`0..200 ms`), hit test, server damage/hp and exactly-once kill reward by kill id. |
| `transport.mjs` | Dependency-free WebSocket server: handshake, masked client frames, fragmentation, ping/pong, close, max payload (8192 bytes). |
| `server.mjs` | Gateway: `/healthz`, `/ws`, hello/resume, input consumption, ordered reliable event exchange, cosmetic relay with tick rate limit and overrun shedding, bandwidth accounting, bounded catch-up fixed tick loop. |
| `prediction.mjs` | Client `PredictionController`: immediate local prediction, rollback to snapshot `ack`, replay of pending inputs, three correction bands (blend <= 0.25 units, tolerance <= 0.6 units = 100 ms at 6 units/s, partial blend <= 1.0, hard snap above 1.0), decaying visual offset. |
| `interpolation.mjs` | Client `SnapshotInterpolator`: rejects stale/invalid snapshot sequences, renders remote players and enemies linearly between snapshots `100 ms` behind newest server time without extrapolation. |
| `client.mjs` | `RealtimeClient`: 60 Hz input loop, prediction/interpolation, reliable client event queue with retry (`250 ms`), ordered server event apply/ack/dedupe, ping RTT, rejection counters and metrics. |
| `impairment.mjs` | Loopback WebSocket relay used by the drill/tests: adds one-way delay (`latencyMs / 2`) and drops loss-eligible data frames with seeded PRNG; reports real counts per direction/type. Honest scope: application-frame impairment, not kernel netem/UDP. |
| `drill.mjs` | Runs the real gateway, relay and peers for the requested duration, drains queues, evaluates criteria from measured output only, writes `net/drill.log` and optional JSON summary. Fails (exit 1) if any criterion fails. |
| `net-policy.mjs` | `REALTIME_AUTHORITY_POLICY` and `REALTIME_FAILURE_POLICY` rows. Concatenating them after the HTTP policies in `server/net-policy.mjs` makes `scripts/export-net.mjs` regenerate the appended rows in `net/authority.csv` / `net/failures.csv` byte-for-byte (covered by `gate-contract.test.mjs`). |
| `index.mjs` | Public exports. |

## Wire protocol summary (JSON text frames)

Client -> server:

- `hello {name?, resumeToken?}` -> `welcome {protocolVersion, playerId, resumeToken, resumed, config, tick, serverTimeMs, snapshotSeq}`.
- `input {seq, moveX, moveY}` (unreliable, one movement step per tick; extra fields rejected).
- `event {seq, kind:"fire", aimX, aimY, viewTimeMs}` (reliable ordered; only fire kind, no damage/hp/reward fields).
- `eventAck {seq}` acknowledges server events up to `seq`.
- `ping {id, t0}` -> `pong {id, t0, serverTimeMs, tick}`.
- `cosmetic {text}` relayed to other players at most once per 6 ticks; dropped first on overrun.

Server -> client:

- `snapshot {seq, tick, t, ack, you:{x,y,hp,gold,score}, players:[{id,x,y}], enemies:[{id,x,y,hp,alive}]}` at 20 Hz per player. `ack` is the last input sequence applied for that player.
- `events {events:[{seq, kind, ...}]}` unacknowledged reliable events; resent every 250 ms of simulation time while pending.
- `eventAck {seq}` acknowledges client events up to the last contiguous processed sequence.
- `reject {code, seq?}` for invalid/forged frames or rate limits.

## Authority (enforced by code, recorded in `net/authority.csv`)

- **Movement** is `predicted` on the client (`rollback`, tolerance `100 ms`). The server still clamps
  every input vector, applies at most one queued input per simulation tick, and is authoritative for
  position. Forged extra fields (`hp`, `x`, `speed`, `dt`, `gold`, ...) reject the whole input.
- **Damage/hit, health, rewards, cooldown** are `server`/`reward=yes`. Fire intents carry only an aim
  point and the client's view time. The server checks tick cooldown (12 ticks = 200 ms), clamps the
  rewind to `0..200 ms`, rewinds the target in its tick history, applies a fixed 25 damage, sets hp
  and grants the kill bounty once per `kill:enemy-1:N` id. Client-sent damage/hp/kill/reward fields
  are rejected, never read.
- **Remote players and enemy** are server-owned and `interpolate`d client-side at 100 ms delay.
- **Cosmetic chat** is `relayed` only; it is rate limited, dropped on overrun, has no gameplay effect,
  and its persistence/moderation belongs to `game-backend`.

## Failure behaviour

- **Packet loss**: state snapshots are sequenced and stale ones dropped; inputs are unreliable (a lost
  input simply skips that tick and is reconciled on the next snapshot); reliable client events and
  server events resend until acknowledged; duplicates are acked/ignored without re-applying damage or
  rewards.
- **High latency**: prediction hides local input delay; lag compensation rewinds targets by the clamped
  observed view lag; corrections inside tolerance use decaying visual offset, not snaps.
- **Desync**: server state wins; client rewinds and replays pending input, logs error magnitude and
  snaps only above `1.0` unit.
- **Disconnect mid-trade**: this gateway performs no trade or wallet commit. A disconnect clears queued
  inputs and retains authoritative server state; value commits stay in the HTTPS backend's single
  SQLite transaction.
- **Reconnect**: `hello` with the same `resumeToken` reattaches the existing player with its server
  position/gold/score and resets sequence windows so fresh snapshots resync cleanly. No fresh
  character is spawned; disconnected sessions expire after 30 s of simulation ticks.
- **Tick overrun**: the tick loop bounds catch-up steps (`maxCatchUpTicks = 5`), sets a 30-tick cosmetic
  shed window, resynchronises the timer and keeps fixed-step gameplay; it never invents inputs.
- **Clock skew**: all gameplay timing uses `sim.timeMs = tick * (1000/60)`. Client `viewTimeMs` only
  feeds the clamped rewind window; no message schema accepts a client wall-clock timestamp.

## Tests

`tests/realtime/` contains:

- `simulation.test.mjs` — speed/diagonal clamp, queue flood, forged input/event fields, tick cooldown,
  hit radius/range/dead target, rewind clamp, kill reward idempotency, snapshot ack contents.
- `prediction.test.mjs` — shared-step prediction, partial-ack replay, blend/tolerance/partial/snap
  bands, stale snapshot ignore, interpolation math/stale handling/no extrapolation.
- `gateway.test.mjs` — real WebSocket handshake/health, two-client movement + interpolation, forged
  frames, cooldown, reliable out-of-order/duplicate/resend-until-ack, speed hack clamp, reconnect
  resume, cosmetic rate limit, end-to-end impairment relay test (150 ms RTT, 2 % loss).
- `gate-contract.test.mjs` — netconfig constants vs code, drill log measured values, CSV rows and
  code locators, reward ownership.

## Honest boundary and pre-launch gaps

- This is a real, runnable template/sample, not a public deployment. It binds loopback by default; TLS
  termination, public host, firewall/rate-limit edge and cross-region latency are not proven here.
- It does not verify game-backend account access tokens at `hello` yet. Integration must validate the
  player's identity there (or at a TLS reverse proxy) before trusting `name`/resume, and must keep
  wallet/inventory persistence in the HTTPS backend's transactional ledger. Rewards here are
  server-authoritative for the realtime session only (gold/score on the player state, not a wallet
  credit).
- Transport is WebSocket over TCP. Unreliable semantics are implemented at the protocol layer
  (monotonic snapshot sequence, no state retransmit, stale discard) and the drill's impairment relay
  drops whole application frames; no UDP transport, NAT traversal, kernel `netem`, packet capture or
  real WAN/mobile loss test is claimed.
- Enemy patrol is deterministic and there is one training enemy and fire action; it is a reference
  gameplay hook to be replaced by real game rules without weakening the server-owned checks.
- The bandwidth accounting uses complete one-second windows for peak logging and only sheds cosmetic
  frames when over budget; it does not delta-compress snapshots yet and does not drop gameplay
  snapshots on budget excess.
