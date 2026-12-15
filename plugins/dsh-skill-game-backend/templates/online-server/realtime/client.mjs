/**
 * Owns the browser-compatible realtime client: prediction input at 60 Hz, rollback reconciliation,
 * interpolation of server-owned entities, reliable ordered event delivery and acknowledgement.
 *
 * Uses the standard global WebSocket (available in browsers and Node 24), so it has no packages.
 */

import {
  EVENT_RETRY_MS,
  PING_INTERVAL_MS,
  PROTOCOL_VERSION,
  TICK_MS,
  isFiniteNumber,
} from "./protocol.mjs";
import { PredictionController } from "./prediction.mjs";
import { SnapshotInterpolator } from "./interpolation.mjs";

function percentile(sorted, fraction) {
  if (sorted.length === 0) return 0;
  const index = Math.min(sorted.length - 1, Math.max(0, Math.ceil(sorted.length * fraction) - 1));
  return sorted[index];
}

export class RealtimeClient {
  constructor({
    url,
    name = "player",
    resumeToken = undefined,
    WebSocketImpl = globalThis.WebSocket,
    now = () => performance.now(),
    inputProvider = null,
    onEvent = null,
    onCosmetic = null,
    onClose = null,
  } = {}) {
    this.url = url;
    this.name = name;
    this.resumeToken = resumeToken;
    this.WebSocketImpl = WebSocketImpl;
    this.now = now;
    this.inputProvider = inputProvider;
    this.onEvent = onEvent;
    this.onCosmetic = onCosmetic;
    this.onClose = onClose;

    this.ws = null;
    this.welcomed = false;
    this.welcome = null;
    this.playerId = null;
    this.serverConfig = null;
    this.lastSnapshot = null;
    this.lastSnapshotReceivedAt = null;
    this.currentMove = { moveX: 0, moveY: 0 };
    this.inputTickCount = 0;
    this.running = false;
    this.inputTimer = null;

    this.prediction = new PredictionController();
    this.interpolator = new SnapshotInterpolator({ nowFn: this.now });

    this.pendingEvents = [];
    this.nextEventSeq = 1;
    this.lastAckedClientEventSeq = 0;
    this.lastEventSendAt = -Infinity;
    this.lastServerEventSeq = 0;
    this.serverEventLog = [];
    this.rewardLog = [];
    this.cosmeticLog = [];
    this.goldGrantedSeen = 0;
    this.scoreGrantedSeen = 0;
    this.goldDisplay = 0;
    this.scoreDisplay = 0;

    this.pingId = 0;
    this.lastPingAt = -Infinity;
    this.pendingPings = new Map();
    this.rttSamples = [];

    this.metrics = {
      welcomes: 0,
      socketErrors: 0,
      socketCloses: 0,
      invalidWireMessages: 0,
      snapshotsReceived: 0,
      snapshotsAccepted: 0,
      snapshotsStaleIgnored: 0,
      inputsSent: 0,
      inputFramesSent: 0,
      clientEventsQueued: 0,
      eventFramesSent: 0,
      eventResends: 0,
      eventAcksReceived: 0,
      serverEventFramesReceived: 0,
      serverEventsApplied: 0,
      serverEventDuplicatesIgnored: 0,
      serverEventAcksSent: 0,
      rewardsApplied: 0,
      hitEventsSeen: 0,
      killEventsSeen: 0,
      cosmeticsReceived: 0,
      rejectsReceived: 0,
      unknownMessages: 0,
      pingSamples: 0,
      pingSumMs: 0,
      pingMaxMs: 0,
      rejectCodes: {},
    };

    this._welcomeWaiters = [];
    this._snapshotWaiters = [];
  }

  get readyForInput() {
    return this.welcomed && this.lastSnapshot !== null;
  }

  connect() {
    return new Promise((resolve, reject) => {
      let settled = false;
      const timeout = setTimeout(() => {
        if (!settled) {
          settled = true;
          reject(new Error("realtime client welcome timeout"));
        }
      }, 8000);
      this._welcomeWaiters.push({
        resolve: () => {
          clearTimeout(timeout);
          if (!settled) {
            settled = true;
            resolve(this.welcome);
          }
        },
        reject: (error) => {
          clearTimeout(timeout);
          if (!settled) {
            settled = true;
            reject(error);
          }
        },
      });
      try {
        this.ws = new this.WebSocketImpl(this.url);
      } catch (error) {
        reject(error);
        return;
      }
      this.ws.addEventListener("open", () => {
        this._sendRaw({ type: "hello", name: this.name, ...(this.resumeToken ? { resumeToken: this.resumeToken } : {}) });
      });
      this.ws.addEventListener("message", (event) => this.handleWireMessage(event.data));
      this.ws.addEventListener("error", () => {
        this.metrics.socketErrors += 1;
        for (const waiter of this._welcomeWaiters.splice(0)) waiter.reject(new Error("realtime websocket error"));
      });
      this.ws.addEventListener("close", (event) => {
        this.welcomed = false;
        this.metrics.socketCloses += 1;
        for (const waiter of this._welcomeWaiters.splice(0)) waiter.reject(new Error("realtime websocket closed"));
        this.onClose?.(event);
      });
    });
  }

  waitForFirstSnapshot(timeoutMs = 5000) {
    if (this.lastSnapshot) return Promise.resolve(this.lastSnapshot);
    return new Promise((resolve, reject) => {
      const timeout = setTimeout(() => reject(new Error("first snapshot timeout")), timeoutMs);
      this._snapshotWaiters.push({
        resolve: (snapshot) => {
          clearTimeout(timeout);
          resolve(snapshot);
        },
      });
    });
  }

  _sendRaw(object) {
    if (!this.ws || this.ws.readyState !== 1) return false;
    try {
      this.ws.send(JSON.stringify(object));
      return true;
    } catch {
      return false;
    }
  }

  _sendRawText(text) {
    if (!this.ws || this.ws.readyState !== 1) return false;
    this.ws.send(text);
    return true;
  }

  /** Sends an arbitrary raw frame (used by tests to inject malformed or forged client frames). */
  sendRawForTest(text) {
    return this._sendRawText(text);
  }

  handleWireMessage(data) {
    let text;
    if (typeof data === "string") text = data;
    else if (data instanceof ArrayBuffer) text = Buffer.from(data).toString("utf8");
    else text = String(data);
    let message;
    try {
      message = JSON.parse(text);
    } catch {
      this.metrics.invalidWireMessages += 1;
      return;
    }
    this.handleMessage(message);
  }

  handleMessage(message) {
    if (!message || typeof message !== "object" || typeof message.type !== "string") {
      this.metrics.invalidWireMessages += 1;
      return;
    }
    switch (message.type) {
      case "welcome": {
        this.welcome = message;
        this.welcomed = true;
        this.playerId = message.playerId;
        this.resumeToken = message.resumeToken ?? this.resumeToken;
        this.serverConfig = message.config ?? null;
        this.metrics.welcomes += 1;
        if (message.protocolVersion !== PROTOCOL_VERSION) this.metrics.protocolMismatch = true;
        for (const waiter of this._welcomeWaiters.splice(0)) waiter.resolve();
        return;
      }
      case "snapshot": {
        this.metrics.snapshotsReceived += 1;
        const receivedAt = this.now();
        const added = this.interpolator.add(message, receivedAt);
        if (!added.accepted) {
          this.metrics.snapshotsStaleIgnored += 1;
          return;
        }
        this.metrics.snapshotsAccepted += 1;
        this.prediction.reconcile(message);
        this.lastSnapshot = message;
        this.lastSnapshotReceivedAt = receivedAt;
        this.goldDisplay = message.you.gold;
        this.scoreDisplay = message.you.score;
        for (const waiter of this._snapshotWaiters.splice(0)) waiter.resolve(message);
        return;
      }
      case "events": {
        this.metrics.serverEventFramesReceived += 1;
        const events = Array.isArray(message.events) ? [...message.events].sort((a, b) => a.seq - b.seq) : [];
        let advanced = false;
        for (const event of events) {
          if (!event || !Number.isInteger(event.seq)) continue;
          if (event.seq <= this.lastServerEventSeq) {
            this.metrics.serverEventDuplicatesIgnored += 1;
            continue;
          }
          if (event.seq !== this.lastServerEventSeq + 1) break;
          this.applyServerEvent(event);
          this.lastServerEventSeq = event.seq;
          advanced = true;
        }
        if (events.length > 0 && (advanced || this.lastServerEventSeq > 0)) {
          if (this._sendRaw({ type: "eventAck", seq: this.lastServerEventSeq })) this.metrics.serverEventAcksSent += 1;
        }
        return;
      }
      case "eventAck": {
        if (!Number.isInteger(message.seq)) return;
        this.metrics.eventAcksReceived += 1;
        this.lastAckedClientEventSeq = Math.max(this.lastAckedClientEventSeq, message.seq);
        this.pendingEvents = this.pendingEvents.filter((event) => event.seq > this.lastAckedClientEventSeq);
        return;
      }
      case "pong": {
        const sentAt = this.pendingPings.get(message.id);
        if (sentAt === undefined) return;
        this.pendingPings.delete(message.id);
        const rtt = Math.max(0, this.now() - sentAt);
        this.rttSamples.push(rtt);
        this.metrics.pingSamples += 1;
        this.metrics.pingSumMs += rtt;
        this.metrics.pingMaxMs = Math.max(this.metrics.pingMaxMs, rtt);
        return;
      }
      case "cosmetic": {
        this.metrics.cosmeticsReceived += 1;
        this.cosmeticLog.push({ from: message.from, text: message.text });
        if (this.cosmeticLog.length > 50) this.cosmeticLog.shift();
        this.onCosmetic?.(message);
        return;
      }
      case "reject": {
        this.metrics.rejectsReceived += 1;
        const code = String(message.code ?? "unknown");
        this.metrics.rejectCodes[code] = (this.metrics.rejectCodes[code] ?? 0) + 1;
        return;
      }
      default: {
        this.metrics.unknownMessages += 1;
      }
    }
  }

  /** Applies one server event in sequence order; duplicates never reach this method. */
  applyServerEvent(event) {
    this.metrics.serverEventsApplied += 1;
    this.serverEventLog.push({ seq: event.seq, kind: event.kind });
    if (this.serverEventLog.length > 1000) this.serverEventLog.shift();
    if (event.kind === "shot_hit") this.metrics.hitEventsSeen += 1;
    else if (event.kind === "enemy_killed") this.metrics.killEventsSeen += 1;
    else if (event.kind === "reward_granted") {
      this.metrics.rewardsApplied += 1;
      this.rewardLog.push({ seq: event.seq, rewardId: event.rewardId, gold: event.gold, score: event.score });
      this.goldGrantedSeen += event.gold ?? 0;
      this.scoreGrantedSeen += event.score ?? 0;
    }
    this.onEvent?.(event);
  }

  setMove(moveX, moveY) {
    this.currentMove = { moveX, moveY };
  }

  /** Advances one 60 Hz local input tick: predict, send input, fade corrections, retry events. */
  tickInput() {
    if (!this.readyForInput) return null;
    const move = this.inputProvider ? this.inputProvider(this.inputTickCount) : this.currentMove;
    this.inputTickCount += 1;
    const input = this.prediction.applyLocalInput(move.moveX, move.moveY);
    if (this._sendRaw({ type: "input", seq: input.seq, moveX: move.moveX, moveY: move.moveY })) {
      this.metrics.inputsSent += 1;
    }
    this.metrics.inputFramesSent += 1;
    this.prediction.tickVisual(TICK_MS / 1000);
    const nowMs = this.now();
    this.retransmitPendingEvents(nowMs);
    if (nowMs - this.lastPingAt >= PING_INTERVAL_MS) this.sendPing(nowMs);
    return input;
  }

  /** Retransmits due reliable events and decays visual smoothing without sending new input. */
  pump(nowMs = this.now()) {
    this.prediction.tickVisual(0);
    return this.retransmitPendingEvents(nowMs);
  }

  startInputLoop() {
    if (this.running) return;
    this.running = true;
    let nextAt = performance.now() + TICK_MS;
    const loop = () => {
      if (!this.running) return;
      this.tickInput();
      const now = performance.now();
      nextAt += TICK_MS;
      if (now > nextAt + 100) nextAt = now + TICK_MS;
      this.inputTimer = setTimeout(loop, Math.max(0, nextAt - performance.now()));
    };
    this.inputTimer = setTimeout(loop, TICK_MS);
  }

  stopInputLoop() {
    this.running = false;
    if (this.inputTimer) clearTimeout(this.inputTimer);
    this.inputTimer = null;
  }

  /** Queues one reliable ordered event and sends every unacknowledged event. */
  sendClientEvent(kind, fields) {
    if (!this.welcomed) return null;
    const seq = this.nextEventSeq;
    this.nextEventSeq += 1;
    const event = { seq, kind, ...fields, sends: 0 };
    this.pendingEvents.push(event);
    this.metrics.clientEventsQueued += 1;
    this.retransmitPendingEvents(this.now());
    return seq;
  }

  retransmitPendingEvents(nowMs = this.now()) {
    if (!this.welcomed || this.pendingEvents.length === 0) return 0;
    const hasFresh = this.pendingEvents.some((event) => event.sends === 0);
    const due = hasFresh || nowMs - this.lastEventSendAt >= EVENT_RETRY_MS;
    if (!due) return 0;
    let sent = 0;
    for (const event of this.pendingEvents) {
      const isResend = event.sends > 0;
      const ok = this._sendRaw({
        type: "event",
        seq: event.seq,
        kind: event.kind,
        aimX: event.aimX,
        aimY: event.aimY,
        viewTimeMs: event.viewTimeMs,
      });
      if (!ok) continue;
      if (isResend) this.metrics.eventResends += 1;
      event.sends += 1;
      event.lastSentAt = nowMs;
      this.metrics.eventFramesSent += 1;
      sent += 1;
    }
    this.lastEventSendAt = nowMs;
    return sent;
  }

  sendFireAt(aimX, aimY, viewTimeMs) {
    if (!isFiniteNumber(aimX) || !isFiniteNumber(aimY) || !isFiniteNumber(viewTimeMs)) return null;
    return this.sendClientEvent("fire", { aimX, aimY, viewTimeMs });
  }

  sendCosmetic(text) {
    if (!this.welcomed) return false;
    return this._sendRaw({ type: "cosmetic", text: String(text ?? "") });
  }

  sendPing(nowMs = this.now()) {
    if (!this.welcomed) return null;
    this.pingId += 1;
    const id = this.pingId;
    this.pendingPings.set(id, nowMs);
    this.lastPingAt = nowMs;
    this._sendRaw({ type: "ping", id, t0: nowMs });
    return id;
  }

  /** Aim point and matching render timestamp sampled from the interpolation buffer. */
  getAimAtEnemy(id = "enemy-1") {
    const localNow = this.now();
    const renderTimeMs = this.interpolator.renderServerTimeMs(localNow);
    if (renderTimeMs === null) return null;
    const enemy = this.interpolator.sampleEntity("enemies", id, renderTimeMs);
    if (!enemy) return null;
    return {
      x: enemy.x,
      y: enemy.y,
      viewTimeMs: renderTimeMs,
      alive: enemy.alive,
      hp: enemy.hp,
      interpolated: enemy.interpolated,
    };
  }

  getRenderServerTimeMs() {
    return this.interpolator.renderServerTimeMs(this.now());
  }

  getEnemyRenderPosition(id = "enemy-1") {
    return this.interpolator.sampleAt("enemies", id, this.now());
  }

  getRemotePlayerRenderPosition(id) {
    return this.interpolator.sampleAt("players", id, this.now());
  }

  rttSummary() {
    const sorted = [...this.rttSamples].sort((a, b) => a - b);
    if (sorted.length === 0) return { samples: 0, meanMs: 0, minMs: 0, p95Ms: 0, maxMs: 0, lastMs: 0 };
    const sum = sorted.reduce((total, value) => total + value, 0);
    return {
      samples: sorted.length,
      meanMs: sum / sorted.length,
      minMs: sorted[0],
      p95Ms: percentile(sorted, 0.95),
      maxMs: sorted[sorted.length - 1],
      lastMs: sorted[sorted.length - 1],
    };
  }

  getMetrics() {
    return {
      ...this.metrics,
      playerId: this.playerId,
      welcomed: this.welcomed,
      rejectCodes: { ...this.metrics.rejectCodes },
      pendingInputs: this.prediction.pendingInputs.length,
      pendingEvents: this.pendingEvents.length,
      lastAckedClientEventSeq: this.lastAckedClientEventSeq,
      lastServerEventSeq: this.lastServerEventSeq,
      prediction: { ...this.prediction.metrics },
      interpolation: { ...this.interpolator.metrics },
      rtt: this.rttSummary(),
      rewardsApplied: this.metrics.rewardsApplied,
      rewards: [...this.rewardLog],
      goldGrantedSeen: this.goldGrantedSeen,
      scoreGrantedSeen: this.scoreGrantedSeen,
      goldDisplay: this.goldDisplay,
      scoreDisplay: this.scoreDisplay,
      predictedPosition: { ...this.prediction.predicted },
      renderPosition: this.prediction.renderPosition(),
      serverPosition: { ...this.prediction.serverPos },
      lastSnapshot: this.lastSnapshot,
    };
  }

  close() {
    this.stopInputLoop();
    this.welcomed = false;
    if (this.ws) {
      try {
        this.ws.close(1000, "client_closed");
      } catch {
        // Socket already closed.
      }
    }
  }
}
