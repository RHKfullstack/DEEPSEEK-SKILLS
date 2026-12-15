/**
 * Owns the realtime gateway's authority and failure policy rows for the game-netcode export.
 *
 * server/net-policy.mjs keeps the HTTPS API rows; these rows describe the opt-in realtime
 * gateway. scripts/export-net.mjs can include both sets by spreading these arrays after the
 * existing HTTP policies, which regenerates the appended rows in net/authority.csv and
 * net/failures.csv byte-for-byte.
 */

export const REALTIME_AUTHORITY_POLICY = Object.freeze([
  {
    system: "realtime_movement", owner: "predicted", reward: "no", reconcile: "rollback", toleranceMs: 100, rejectRule: "clamp",
    file: "realtime/prediction.mjs", marker: "if (error <= CORRECTION_BLEND_UNITS) {",
    notes: "local input is predicted at 60 Hz; tolerance 100 ms equals 0.6 units at 6 units/s; rollback replays pending inputs from the acknowledged snapshot and snaps only above 1.0 units",
  },
  {
    system: "remote_player_position", owner: "server", reward: "no", reconcile: "interpolate", toleranceMs: 0, rejectRule: "clamp",
    file: "realtime/interpolation.mjs", marker: "x: from.x + (to.x - from.x) * alpha,",
    notes: "other players are server-owned snapshot entities rendered inside the 100 ms interpolation window; stale snapshot sequences are discarded",
  },
  {
    system: "enemy_position", owner: "server", reward: "no", reconcile: "interpolate", toleranceMs: 0, rejectRule: "clamp",
    file: "realtime/interpolation.mjs", marker: "x: from.x + (to.x - from.x) * alpha,",
    notes: "server patrol enemy is interpolated for rendering between bracketing snapshots; hit tests use bounded server tick history only",
  },
  {
    system: "damage_hit", owner: "server", reward: "yes", reconcile: "none", toleranceMs: 0, rejectRule: "reject",
    file: "realtime/simulation.mjs", marker: "const hit =",
    notes: "fire events carry only aim point and view time; hit test uses the rewound target, hit radius and range; damage is the server constant 25",
  },
  {
    system: "health_state", owner: "server", reward: "yes", reconcile: "snap", toleranceMs: 0, rejectRule: "reject",
    file: "realtime/simulation.mjs", marker: "this.enemy.hp = Math.max(0, this.enemy.hp - damage);",
    notes: "enemy hp changes only here from server-computed damage; forged hp, damage, kill and reward fields are rejected before applyFire",
  },
  {
    system: "reward_grant", owner: "server", reward: "yes", reconcile: "snap", toleranceMs: 0, rejectRule: "reject",
    file: "realtime/simulation.mjs", marker: "player.gold += KILL_BOUNTY_GOLD;",
    notes: "one kill bounty per kill id after hp reaches zero; gold and score are server-owned and delivered as reliable events; wallet persistence stays in the HTTPS game-backend ledger",
  },
  {
    system: "fire_rate_cooldown", owner: "server", reward: "yes", reconcile: "none", toleranceMs: 0, rejectRule: "reject",
    file: "realtime/simulation.mjs", marker: "if (this.tick < player.cooldownUntilTick) {",
    notes: "cooldown is 12 simulation ticks (200 ms at 60 Hz); client timestamps are not part of the schema and rejected shots deal no damage",
  },
  {
    system: "realtime_chat_emote", owner: "relayed", reward: "no", reconcile: "none", toleranceMs: 0, rejectRule: "ignore",
    file: "realtime/server.mjs", marker: "sendToPlayer(other, { type: \"cosmetic\", from: player.id, text });",
    notes: "cosmetic text relay only, rate limited to 5 per second, dropped first on tick overrun; no gameplay state; moderation stays in game-backend",
  },
]);

export const REALTIME_FAILURE_POLICY = Object.freeze([
  {
    failure: "realtime_packet_loss", file: "realtime/client.mjs", marker: "if (isResend) this.metrics.eventResends += 1;",
    response: "Dropped input frames skip that movement tick; a later snapshot acknowledges a higher seq and the client rewinds and replays pending inputs; stale snapshots are discarded; unacknowledged reliable events resend.",
    notes: "the recorded impairment drill measures input and snapshot drops, blended corrections and client/server event resends in net/drill.log",
  },
  {
    failure: "realtime_high_latency", file: "realtime/prediction.mjs", marker: "for (const input of this.pendingInputs) {",
    response: "The client predicts every input immediately and replays all unacknowledged inputs from the acknowledged snapshot; fire validation rewinds the target by the clamped view lag up to 200 ms.",
    notes: "measured RTT and clamped rewind are recorded in net/drill.log; corrections stay below the snap threshold",
  },
  {
    failure: "realtime_desync", file: "realtime/prediction.mjs", marker: "this.metrics.snapEvents += 1;",
    response: "Server state wins: the client rewinds to the acknowledged position, replays pending input, records the error, blends inside the tolerance band and snaps only above snap_threshold_units.",
    notes: "the recorded max positional desync is in net/drill.log and below the 1.0 unit snap threshold",
  },
  {
    failure: "realtime_disconnect_mid_trade", file: "realtime/server.mjs", marker: "function detachSession(session) {",
    response: "The realtime gateway has no trade or wallet commit; a disconnect discards queued inputs and keeps authoritative server state, while value commits stay in the HTTPS backend single SQLite transaction.",
    notes: "the realtime path never writes the wallet ledger; mid-trade semantics belong to server/database.mjs",
  },
  {
    failure: "realtime_reconnect", file: "realtime/server.mjs", marker: "let player = message.resumeToken ? resumeIndex.get(message.resumeToken) : undefined;",
    response: "A hello carrying the resume token reattaches the same player with its server position, gold and score and resets sequence windows to resync from fresh snapshots.",
    notes: "no new character is spawned; reconnect is covered in tests/realtime/gateway.test.mjs",
  },
  {
    failure: "realtime_tick_overrun", file: "realtime/server.mjs", marker: "if (now >= nextTickAt) {",
    response: "The tick loop bounds catch-up steps, then sheds cosmetic relays first and resynchronises its timer without duplicating or fabricating gameplay input.",
    notes: "cosmetic shed flag set at server.mjs:457; gameplay stays fixed-step",
  },
  {
    failure: "realtime_clock_skew", file: "realtime/simulation.mjs", marker: "const nowMs = this.timeMs;",
    response: "The simulation tick clock is the only gameplay time: fire cooldown uses tick count and viewTimeMs only feeds the clamped 0-200 ms rewind window.",
    notes: "client wall-clock fields are not accepted in any realtime message schema",
  },
]);
