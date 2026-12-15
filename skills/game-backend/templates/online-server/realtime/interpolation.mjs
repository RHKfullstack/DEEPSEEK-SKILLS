/**
 * Owns snapshot sequencing and entity interpolation for server-owned remote state.
 *
 * Remote players and enemies are rendered INTERPOLATION_DELAY_MS behind the newest snapshot
 * timestamp, linearly interpolated between the two snapshots bracketing the render time.
 */

import { INTERPOLATION_DELAY_MS, SNAPSHOT_INTERVAL_MS, isFiniteNumber } from "./protocol.mjs";

const BUFFER_WINDOW_MS = 2000;

function indexEntities(list, keyName) {
  const map = new Map();
  if (!Array.isArray(list)) return map;
  for (const entity of list) {
    if (!entity || typeof entity.id !== "string") continue;
    if (!isFiniteNumber(entity.x) || !isFiniteNumber(entity.y)) continue;
    map.set(entity.id, { ...entity, [keyName]: entity[keyName] });
  }
  return map;
}

export class SnapshotInterpolator {
  constructor({ nowFn = () => 0 } = {}) {
    this.nowFn = nowFn;
    this.snapshots = [];
    this.lastSeq = 0;
    this.lastAccepted = null;
    this.metrics = {
      accepted: 0,
      staleIgnored: 0,
      invalidIgnored: 0,
      interpolatedSamples: 0,
      clampedSamples: 0,
    };
  }

  /**
   * Adds a snapshot only when its sequence is newer than the last accepted one. Unreliable state
   * has no retransmit: duplicates, stale reordering and malformed frames are discarded.
   */
  add(snapshot, receivedAtLocalMs = this.nowFn()) {
    if (!snapshot || snapshot.type !== "snapshot" || !Number.isInteger(snapshot.seq) || snapshot.seq <= 0 || !isFiniteNumber(snapshot.t)) {
      this.metrics.invalidIgnored += 1;
      return { accepted: false, reason: "invalid_snapshot" };
    }
    if (snapshot.seq <= this.lastSeq) {
      this.metrics.staleIgnored += 1;
      return { accepted: false, reason: "stale_sequence" };
    }
    this.lastSeq = snapshot.seq;
    const entry = {
      seq: snapshot.seq,
      t: snapshot.t,
      tick: snapshot.tick,
      receivedAt: receivedAtLocalMs,
      players: indexEntities(snapshot.players, "id"),
      enemies: indexEntities(snapshot.enemies, "id"),
    };
    this.snapshots.push(entry);
    const cutoff = entry.t - BUFFER_WINDOW_MS;
    while (this.snapshots.length > 2 && this.snapshots[0].t < cutoff) this.snapshots.shift();
    this.lastAccepted = entry;
    this.metrics.accepted += 1;
    return { accepted: true };
  }

  /** Render server time: newest snapshot time minus interpolation delay, advancing locally. */
  renderServerTimeMs(nowLocalMs = this.nowFn()) {
    if (!this.lastAccepted) return null;
    const elapsed = Math.max(0, Math.min(nowLocalMs - this.lastAccepted.receivedAt, SNAPSHOT_INTERVAL_MS));
    return this.lastAccepted.t - INTERPOLATION_DELAY_MS + elapsed;
  }

  bracket(targetTimeMs) {
    if (this.snapshots.length === 0) return null;
    if (this.snapshots.length === 1) return { older: this.snapshots[0], newer: this.snapshots[0] };
    if (targetTimeMs <= this.snapshots[0].t) return { older: this.snapshots[0], newer: this.snapshots[0] };
    const last = this.snapshots[this.snapshots.length - 1];
    if (targetTimeMs >= last.t) return { older: last, newer: last };
    for (let index = 0; index < this.snapshots.length - 1; index += 1) {
      const older = this.snapshots[index];
      const newer = this.snapshots[index + 1];
      if (targetTimeMs >= older.t && targetTimeMs <= newer.t) return { older, newer };
    }
    return { older: last, newer: last };
  }

  /**
   * Samples a server-owned entity at targetTimeMs by linear interpolation between bracketing
   * snapshots. HP/alive flags take the newer snapshot; positions never extrapolate.
   */
  sampleEntity(kind, id, targetTimeMs) {
    const bracket = this.bracket(targetTimeMs);
    if (!bracket) return null;
    const { older, newer } = bracket;
    const olderEntity = older[kind].get(id);
    const newerEntity = newer[kind].get(id);
    const from = olderEntity ?? newerEntity;
    const to = newerEntity ?? olderEntity;
    if (!from || !to) return null;
    const span = newer.t - older.t;
    const alpha = span > 0 ? Math.max(0, Math.min(1, (targetTimeMs - older.t) / span)) : 1;
    if (alpha > 0 && alpha < 1) this.metrics.interpolatedSamples += 1;
    else this.metrics.clampedSamples += 1;
    const sampled = {
      id,
      x: from.x + (to.x - from.x) * alpha,
      y: from.y + (to.y - from.y) * alpha,
      alpha,
      interpolated: alpha > 0 && alpha < 1,
      sourceSeqOlder: older.seq,
      sourceSeqNewer: newer.seq,
    };
    for (const key of Object.keys(to)) {
      if (key === "x" || key === "y") continue;
      sampled[key] = to[key];
    }
    return sampled;
  }

  sampleAt(kind, id, nowLocalMs = this.nowFn()) {
    const renderTime = this.renderServerTimeMs(nowLocalMs);
    if (renderTime === null) return null;
    return this.sampleEntity(kind, id, renderTime);
  }
}
