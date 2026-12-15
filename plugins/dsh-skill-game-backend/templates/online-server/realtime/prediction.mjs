/**
 * Owns client-side movement prediction and rollback reconciliation.
 *
 * The local player predicts each input immediately. When an authoritative snapshot arrives, the
 * controller rewinds to the acknowledged server position and replays every unacknowledged input.
 * Corrections are smoothed inside the tolerance/blend bands and snapped only above the threshold.
 */

import {
  CORRECTION_BLEND_UNITS,
  CORRECTION_SNAP_THRESHOLD_UNITS,
  MAX_SPEED_UNITS_PER_SEC,
  MOVEMENT_TOLERANCE_MS,
  TICK_MS,
} from "./protocol.mjs";
import { distance2D, stepPlayerMovement } from "./movement.mjs";

const ZERO_ERROR_EPSILON = 0.0005;
const FAST_BLEND_DECAY_PER_SEC = 30;
const TOLERANCE_DECAY_PER_SEC = 10;

export class PredictionController {
  constructor({ startX = 0, startY = 0 } = {}) {
    this.predicted = { x: startX, y: startY };
    this.serverPos = { x: startX, y: startY };
    this.visualOffset = { x: 0, y: 0 };
    this.visualDecayPerSec = TOLERANCE_DECAY_PER_SEC;
    this.pendingInputs = [];
    this.nextInputSeq = 1;
    this.lastAckSeq = 0;
    this.hasAuthoritative = false;
    this.toleranceUnits = (MAX_SPEED_UNITS_PER_SEC * MOVEMENT_TOLERANCE_MS) / 1000;
    this.metrics = {
      inputsPredicted: 0,
      lastAckSeq: 0,
      reconcileEvents: 0,
      blendedCorrections: 0,
      fullySmoothedCorrections: 0,
      toleranceSmoothedCorrections: 0,
      partialBlends: 0,
      snapEvents: 0,
      maxDesyncUnits: 0,
      desyncSumUnits: 0,
      staleSnapshotsIgnored: 0,
      lastErrorUnits: 0,
    };
  }

  /** Applies one local input immediately and keeps it pending until the server acknowledges it. */
  applyLocalInput(moveX, moveY) {
    const seq = this.nextInputSeq;
    this.nextInputSeq += 1;
    const input = { seq, moveX, moveY };
    this.predicted = stepPlayerMovement(this.predicted, moveX, moveY, TICK_MS / 1000);
    this.pendingInputs.push(input);
    this.metrics.inputsPredicted += 1;
    return input;
  }

  /**
   * Reconciles one authoritative snapshot. Older snapshot sequences are discarded; pending inputs
   * are replayed from the server's acknowledged position at the fixed 60 Hz tick step.
   */
  reconcile(snapshot) {
    if (this.hasAuthoritative && snapshot.seq <= this.lastSnapshotSeq) {
      this.metrics.staleSnapshotsIgnored += 1;
      return { stale: true, error: 0, snapped: false, blended: false };
    }
    this.lastSnapshotSeq = snapshot.seq;
    const wasAuthoritative = this.hasAuthoritative;
    this.hasAuthoritative = true;
    this.lastAckSeq = Math.max(this.lastAckSeq, snapshot.ack);
    this.metrics.lastAckSeq = this.lastAckSeq;

    const oldPredicted = wasAuthoritative
      ? { x: this.predicted.x, y: this.predicted.y }
      : { x: snapshot.you.x, y: snapshot.you.y };
    this.pendingInputs = this.pendingInputs.filter((input) => input.seq > snapshot.ack);

    let replayed = { x: snapshot.you.x, y: snapshot.you.y };
    for (const input of this.pendingInputs) {
      replayed = stepPlayerMovement(replayed, input.moveX, input.moveY, TICK_MS / 1000);
    }
    this.serverPos = { x: snapshot.you.x, y: snapshot.you.y };
    const error = distance2D(oldPredicted, replayed);
    const result = { stale: false, error, snapped: false, blended: false, replayed };

    if (error > ZERO_ERROR_EPSILON) {
      this.metrics.reconcileEvents += 1;
      this.metrics.desyncSumUnits += error;
      this.metrics.maxDesyncUnits = Math.max(this.metrics.maxDesyncUnits, error);
      this.metrics.lastErrorUnits = error;

      if (error <= CORRECTION_BLEND_UNITS) {
        this.metrics.blendedCorrections += 1;
        this.metrics.fullySmoothedCorrections += 1;
        this.visualDecayPerSec = FAST_BLEND_DECAY_PER_SEC;
        this.visualOffset.x += oldPredicted.x - replayed.x;
        this.visualOffset.y += oldPredicted.y - replayed.y;
        result.blended = true;
      } else if (error <= this.toleranceUnits) {
        this.metrics.blendedCorrections += 1;
        this.metrics.toleranceSmoothedCorrections += 1;
        this.visualDecayPerSec = TOLERANCE_DECAY_PER_SEC;
        this.visualOffset.x += oldPredicted.x - replayed.x;
        this.visualOffset.y += oldPredicted.y - replayed.y;
        result.blended = true;
      } else if (error <= CORRECTION_SNAP_THRESHOLD_UNITS) {
        this.metrics.blendedCorrections += 1;
        this.metrics.partialBlends += 1;
        this.visualDecayPerSec = TOLERANCE_DECAY_PER_SEC;
        this.visualOffset.x += (oldPredicted.x - replayed.x) * 0.5;
        this.visualOffset.y += (oldPredicted.y - replayed.y) * 0.5;
        result.blended = true;
      } else {
        this.metrics.snapEvents += 1;
        this.visualOffset = { x: 0, y: 0 };
        result.snapped = true;
      }
    }
    this.predicted = replayed;
    return result;
  }

  /** Decays the visual smoothing offset; the logical predicted position is already reconciled. */
  tickVisual(dtSec) {
    if (this.visualOffset.x === 0 && this.visualOffset.y === 0) return;
    const factor = Math.exp(-this.visualDecayPerSec * dtSec);
    this.visualOffset.x *= factor;
    this.visualOffset.y *= factor;
    if (Math.abs(this.visualOffset.x) < 0.0001) this.visualOffset.x = 0;
    if (Math.abs(this.visualOffset.y) < 0.0001) this.visualOffset.y = 0;
  }

  renderPosition() {
    return {
      x: this.predicted.x + this.visualOffset.x,
      y: this.predicted.y + this.visualOffset.y,
    };
  }

  /** Final logical divergence against a server snapshot once all inputs are acknowledged. */
  divergenceFrom(snapshot) {
    return distance2D(this.predicted, { x: snapshot.you.x, y: snapshot.you.y });
  }
}
