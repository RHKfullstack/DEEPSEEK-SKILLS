#!/usr/bin/env node
/**
 * Owns the opt-in authoritative realtime gateway. This process is separate from the HTTPS idle API:
 * server/start.mjs never imports it. It runs a 60 Hz fixed-step simulation, sends unreliable
 * sequenced snapshots at 20 Hz over an RFC 6455 WebSocket and delivers reliable ordered events
 * with sequence numbers, acknowledgements and retransmission until acknowledged.
 */

import http from "node:http";
import { performance } from "node:perf_hooks";
import { pathToFileURL } from "node:url";
import {
  BANDWIDTH_BUDGET_KBPS,
  EVENT_RETRY_MS,
  MAX_MESSAGE_BYTES,
  PROTOCOL_VERSION,
  SERVER_DEFAULTS,
  SNAPSHOT_EVERY_TICKS,
  TICK_MS,
  TICK_RATE_HZ,
  isPlainObject,
  isPositiveInteger,
  validateClientEventMessage,
  validateCosmeticMessage,
  validateEventAckMessage,
  validateHelloMessage,
  validatePingMessage,
} from "./protocol.mjs";
import { AuthoritativeSimulation } from "./simulation.mjs";
import { attachWebSocketServer } from "./transport.mjs";

const MAX_CONNECTIONS = 16;
const SESSION_RETENTION_TICKS = TICK_RATE_HZ * 30;
const COSMETIC_COOLDOWN_TICKS = 6;
const COSMETIC_SHED_TICKS = 30;

/**
 * Starts the authoritative realtime gateway on host:port. Binding defaults to 127.0.0.1 and is
 * intentionally opt-in; it exposes /healthz and the /ws realtime endpoint only.
 */
export async function startRealtimeGateway({
  host = "127.0.0.1",
  port = 0,
  bandwidthBudgetKbps = BANDWIDTH_BUDGET_KBPS,
  maxCatchUpTicks = 5,
  autoTick = true,
} = {}) {
  const sim = new AuthoritativeSimulation();
  const sessions = new Map();
  const resumeIndex = new Map();
  let snapshotSeq = 0;
  let cosmeticShedUntilTick = 0;
  let timer = null;
  let closed = false;
  let nextTickAt = performance.now();

  const stats = {
    startedAt: new Date().toISOString(),
    ticksSimulated: 0,
    tickOverruns: 0,
    connectionsTotal: 0,
    connectionsActive: 0,
    disconnects: 0,
    reconnects: 0,
    playersSpawned: 0,
    snapshotsSent: 0,
    framesSent: 0,
    bytesSentTotal: 0,
    serverEventFrames: 0,
    serverEventsSent: 0,
    serverEventResends: 0,
    serverEventsAcked: 0,
    rewardsEmitted: 0,
    eventsAccepted: 0,
    eventsRejectedGameplay: 0,
    eventsRejectedMalformed: 0,
    eventsDuplicate: 0,
    eventsOutOfOrder: 0,
    invalidMessages: 0,
    rejectedFrames: 0,
    cosmeticRequests: 0,
    cosmeticsRelayed: 0,
    cosmeticsRejectedRate: 0,
    cosmeticsDroppedForOverrun: 0,
    bandwidthThrottledCosmetics: 0,
  };

  function sendRaw(connection, object) {
    const text = JSON.stringify(object);
    const bytes = Buffer.byteLength(text, "utf8");
    if (connection.open) connection.send(text);
    return bytes;
  }

  function sendReject(connection, code, extra = {}) {
    stats.rejectedFrames += 1;
    sendRaw(connection, { type: "reject", code, ...extra });
  }

  function accountBytes(player, bytes) {
    const nowMs = sim.timeMs;
    if (player.bytesWindowStartMs === undefined) {
      player.bytesWindowStartMs = nowMs;
      player.bytesInWindow = 0;
    }
    const elapsed = nowMs - player.bytesWindowStartMs;
    if (elapsed >= 1000) {
      // Complete observation window: bits per millisecond equals kbit/s.
      const windowKbps = (player.bytesInWindow * 8) / elapsed;
      player.bandwidthPeakKbps = Math.max(player.bandwidthPeakKbps ?? 0, windowKbps);
      player.bytesWindowStartMs = nowMs;
      player.bytesInWindow = 0;
    }
    player.bytesInWindow += bytes;
    player.bytesTotal = (player.bytesTotal ?? 0) + bytes;
  }

  function overBandwidthBudget(player) {
    const elapsed = sim.timeMs - (player.bytesWindowStartMs ?? sim.timeMs);
    if (elapsed < 250) return false;
    return ((player.bytesInWindow ?? 0) * 8) / elapsed > bandwidthBudgetKbps;
  }

  function sendToPlayer(player, object) {
    const connection = player.connection;
    if (!connection || !connection.open) return 0;
    const text = JSON.stringify(object);
    const bytes = Buffer.byteLength(text, "utf8");
    connection.send(text);
    stats.framesSent += 1;
    stats.bytesSentTotal += bytes;
    accountBytes(player, bytes);
    return bytes;
  }

  function resetSequencesForResume(player) {
    player.inputQueue = [];
    player.lastQueuedInputSeq = 0;
    player.lastAppliedInputSeq = 0;
    player.lastProcessedClientEventSeq = 0;
    player.nextServerEventSeq = 1;
    player.lastAckedServerEventSeq = 0;
    player.pendingEvents = [];
    player.lastServerEventsSentAtMs = undefined;
    player.cosmeticCooldownUntilTick = 0;
  }

  /** Queues one reliable ordered event for every connected player. */
  function emitToAll(event) {
    for (const player of sim.players.values()) {
      if (player.connected) sim.queueServerEvent(player, event);
    }
  }

  /** Queues one reliable ordered event for a single player (for example a reward grant). */
  function emitToPlayer(player, event) {
    if (player.connected) sim.queueServerEvent(player, event);
  }

  /**
   * Sends all unacknowledged server events to a player; events that were sent before without an
   * acknowledgement are retransmitted, and the client deduplicates them by sequence number.
   */
  function flushServerEvents(player) {
    if (!player.connected || player.pendingEvents.length === 0) return;
    const hasFresh = player.pendingEvents.some((event) => event.sentCount === 0);
    const due = hasFresh || sim.timeMs - (player.lastServerEventsSentAtMs ?? -1e9) >= EVENT_RETRY_MS;
    if (!due) return;
    const events = player.pendingEvents.map((event) => {
      if (event.sentCount > 0) stats.serverEventResends += 1;
      event.sentCount += 1;
      return event;
    });
    player.lastServerEventsSentAtMs = sim.timeMs;
    const bytes = sendToPlayer(player, { type: "events", events });
    if (bytes > 0) {
      stats.serverEventFrames += 1;
      stats.serverEventsSent += events.length;
    }
  }

  /** Sends one unreliable sequenced snapshot per joined player, then flushes reliable events. */
  function broadcastSnapshots() {
    snapshotSeq += 1;
    for (const session of sessions.values()) {
      if (!session.joined || !session.player) continue;
      const snapshot = sim.snapshotFor(session.player, snapshotSeq);
      sendToPlayer(session.player, snapshot);
      stats.snapshotsSent += 1;
    }
    for (const session of sessions.values()) {
      if (session.joined && session.player) flushServerEvents(session.player);
    }
  }

  function applyEventMessage(session, message) {
    const player = session.player;
    const connection = session.connection;
    if (!isPositiveInteger(message.seq)) {
      stats.invalidMessages += 1;
      sendReject(connection, "event_bad_seq");
      return;
    }
    if (message.seq <= player.lastProcessedClientEventSeq) {
      stats.eventsDuplicate += 1;
      sendRaw(connection, { type: "eventAck", seq: player.lastProcessedClientEventSeq });
      return;
    }
    if (message.seq !== player.lastProcessedClientEventSeq + 1) {
      stats.eventsOutOfOrder += 1;
      sendRaw(connection, { type: "eventAck", seq: player.lastProcessedClientEventSeq });
      return;
    }

    const check = validateClientEventMessage(message);
    player.lastProcessedClientEventSeq = message.seq;
    sendRaw(connection, { type: "eventAck", seq: message.seq });
    if (!check.ok) {
      stats.eventsRejectedMalformed += 1;
      sendReject(connection, check.code, { seq: message.seq });
      return;
    }
    const result = sim.applyFire(player, message);
    if (!result.accepted) {
      stats.eventsRejectedGameplay += 1;
      sendReject(connection, result.code, { seq: message.seq });
      return;
    }
    stats.eventsAccepted += 1;
    if (result.hit) {
      for (const event of result.events) emitToAll(event);
      if (result.reward) {
        stats.rewardsEmitted += 1;
        emitToPlayer(player, { kind: "reward_granted", ...result.reward });
      }
    }
  }

  function applyHello(session, message) {
    const check = validateHelloMessage(message);
    if (!check.ok) {
      stats.invalidMessages += 1;
      sendReject(session.connection, check.code);
      return;
    }
    if (session.joined) {
      sendReject(session.connection, "already_joined");
      return;
    }
    let player = message.resumeToken ? resumeIndex.get(message.resumeToken) : undefined;
    let resumed = false;
    if (player) {
      // Reconnect with a resume token restores the same character state and resyncs sequences.
      resumed = true;
      if (player.connection && player.connection !== session.connection) {
        const previousSession = sessions.get(player.connection);
        if (previousSession) previousSession.player = null;
        player.connection.close(4001, "session_resumed");
      }
      resetSequencesForResume(player);
      stats.reconnects += 1;
    } else {
      player = sim.spawnPlayer(message.name ?? "player");
      resumeIndex.set(player.resumeToken, player);
      stats.playersSpawned += 1;
    }
    session.player = player;
    session.joined = true;
    player.connection = session.connection;
    player.connected = true;
    player.disconnectedAtTick = null;
    sendRaw(session.connection, {
      type: "welcome",
      protocolVersion: PROTOCOL_VERSION,
      playerId: player.id,
      resumeToken: player.resumeToken,
      resumed,
      config: SERVER_DEFAULTS,
      tick: sim.tick,
      serverTimeMs: sim.timeMs,
      snapshotSeq,
    });
  }

  function applyCosmeticMessage(session, message) {
    stats.cosmeticRequests += 1;
    const player = session.player;
    const check = validateCosmeticMessage(message);
    if (!check.ok) {
      stats.invalidMessages += 1;
      sendReject(session.connection, check.code);
      return;
    }
    if (sim.tick < player.cosmeticCooldownUntilTick) {
      stats.cosmeticsRejectedRate += 1;
      sendReject(session.connection, "cosmetic_rate_limited");
      return;
    }
    if (sim.tick < cosmeticShedUntilTick) {
      stats.cosmeticsDroppedForOverrun += 1;
      return;
    }
    player.cosmeticCooldownUntilTick = sim.tick + COSMETIC_COOLDOWN_TICKS;
    const text = message.text.replace(/[\u0000-\u001f\u007f]/g, " ").slice(0, 120);
    for (const other of sim.players.values()) {
      if (other.id === player.id || !other.connected) continue;
      if (overBandwidthBudget(other)) {
        stats.bandwidthThrottledCosmetics += 1;
        continue;
      }
      sendToPlayer(other, { type: "cosmetic", from: player.id, text });
    }
    stats.cosmeticsRelayed += 1;
  }

  function handleMessage(session, text, isBinary) {
    if (isBinary) {
      stats.invalidMessages += 1;
      sendReject(session.connection, "binary_not_supported");
      return;
    }
    let message;
    try {
      message = JSON.parse(text);
    } catch {
      stats.invalidMessages += 1;
      sendReject(session.connection, "invalid_json");
      return;
    }
    if (!isPlainObject(message) || typeof message.type !== "string") {
      stats.invalidMessages += 1;
      sendReject(session.connection, "invalid_message");
      return;
    }
    if (message.type === "hello") {
      applyHello(session, message);
      return;
    }
    if (!session.joined || !session.player) {
      stats.invalidMessages += 1;
      sendReject(session.connection, "not_joined");
      return;
    }
    const player = session.player;
    switch (message.type) {
      case "input": {
        const result = sim.receiveInput(player, message);
        if (result.rejected) sendReject(session.connection, result.code, { seq: message.seq });
        return;
      }
      case "event": {
        applyEventMessage(session, message);
        return;
      }
      case "eventAck": {
        if (!validateEventAckMessage(message)) {
          stats.invalidMessages += 1;
          sendReject(session.connection, "event_ack_invalid");
          return;
        }
        sim.ackServerEvents(player, message.seq);
        stats.serverEventsAcked += 1;
        return;
      }
      case "ping": {
        if (!validatePingMessage(message)) {
          stats.invalidMessages += 1;
          sendReject(session.connection, "ping_invalid");
          return;
        }
        sendRaw(session.connection, {
          type: "pong",
          id: message.id,
          t0: message.t0,
          serverTimeMs: sim.timeMs,
          tick: sim.tick,
        });
        return;
      }
      case "cosmetic": {
        applyCosmeticMessage(session, message);
        return;
      }
      default: {
        stats.invalidMessages += 1;
        sendReject(session.connection, "unknown_message_type");
      }
    }
  }

  function detachSession(session) {
    if (session.closed) return;
    session.closed = true;
    const player = session.player;
    if (player && player.connection === session.connection) {
      player.connection = null;
      player.connected = false;
      player.disconnectedAtTick = sim.tick;
      player.inputQueue = [];
    }
    sessions.delete(session.connection);
    stats.connectionsActive = sessions.size;
  }

  function handleConnection(connection, request) {
    if (sessions.size >= MAX_CONNECTIONS) {
      connection.close(1013, "gateway_busy");
      return;
    }
    stats.connectionsTotal += 1;
    const session = {
      connection,
      player: null,
      joined: false,
      closed: false,
      remoteAddress: request.socket.remoteAddress ?? "unknown",
    };
    sessions.set(connection, session);
    stats.connectionsActive = sessions.size;
    connection.on("message", (data, isBinary) => handleMessage(session, data, isBinary));
    connection.on("error", () => {});
    connection.on("close", () => {
      if (session.joined) stats.disconnects += 1;
      detachSession(session);
    });
    connection.on("pong", () => {});
  }

  /** Drops stale disconnected sessions after a bounded retention window. */
  function expireDisconnectedPlayers() {
    for (const [playerId, player] of sim.players) {
      if (player.connected || player.disconnectedAtTick === null) continue;
      if (sim.tick - player.disconnectedAtTick > SESSION_RETENTION_TICKS) {
        sim.players.delete(playerId);
        resumeIndex.delete(player.resumeToken);
      }
    }
  }

  /**
   * Fixed-step tick loop. Catch-up is bounded; if the server falls behind it sheds cosmetic relays
   * first and resynchronises the timer, never duplicating or fabricating gameplay input.
   */
  function runTick() {
    if (closed) return;
    const now = performance.now();
    let processed = 0;
    while (now >= nextTickAt && processed < maxCatchUpTicks) {
      sim.step();
      stats.ticksSimulated += 1;
      processed += 1;
      nextTickAt += TICK_MS;
      if (sim.tick % SNAPSHOT_EVERY_TICKS === 0) broadcastSnapshots();
    }
    if (now >= nextTickAt) {
      stats.tickOverruns += 1;
      cosmeticShedUntilTick = sim.tick + COSMETIC_SHED_TICKS;
      nextTickAt = now + TICK_MS;
    }
    if (sim.tick % TICK_RATE_HZ === 0) expireDisconnectedPlayers();
    timer = setTimeout(runTick, Math.max(0, nextTickAt - performance.now()));
  }

  const httpServer = http.createServer((request, response) => {
    let pathname = "/";
    try {
      pathname = new URL(request.url ?? "/", "http://localhost").pathname;
    } catch {
      pathname = "/";
    }
    if (request.method === "GET" && pathname === "/healthz") {
      const body = JSON.stringify({
        ok: true,
        service: "realtime-gateway",
        protocolVersion: PROTOCOL_VERSION,
        tick: sim.tick,
        tickRateHz: TICK_RATE_HZ,
        snapshotHz: SERVER_DEFAULTS.snapshotHz,
        connectedPlayers: [...sim.players.values()].filter((player) => player.connected).length,
        bandwidthBudgetKbps,
      });
      response.writeHead(200, { "content-type": "application/json", "content-length": Buffer.byteLength(body) });
      response.end(body);
      return;
    }
    const notFound = JSON.stringify({ error: "not_found" });
    response.writeHead(404, { "content-type": "application/json", "content-length": Buffer.byteLength(notFound) });
    response.end(notFound);
  });
  const detachUpgrade = attachWebSocketServer(httpServer, {
    path: "/ws",
    onConnection: handleConnection,
    maxPayload: MAX_MESSAGE_BYTES,
  });

  await new Promise((resolve, reject) => {
    httpServer.once("error", reject);
    httpServer.listen(port, host, () => {
      httpServer.off("error", reject);
      resolve();
    });
  });
  const address = httpServer.address();
  const actualPort = typeof address === "object" && address ? address.port : port;
  const baseUrl = `http://${host}:${actualPort}`;
  const wsUrl = `ws://${host}:${actualPort}/ws`;

  if (autoTick) {
    nextTickAt = performance.now() + TICK_MS;
    timer = setTimeout(runTick, TICK_MS);
  }

  function getStats() {
    return {
      ...stats,
      tick: sim.tick,
      simTimeMs: sim.timeMs,
      snapshotSeq,
      connectionsActive: sessions.size,
      simulation: { ...sim.stats, enemyHp: sim.enemy.hp, enemyAlive: sim.enemy.alive, enemyKills: sim.stats.kills },
      players: [...sim.players.values()].map((player) => ({
        id: player.id,
        name: player.name,
        connected: player.connected,
        x: player.x,
        y: player.y,
        gold: player.gold,
        score: player.score,
        hp: player.hp,
        bytesTotal: player.bytesTotal ?? 0,
        bandwidthPeakKbps: player.bandwidthPeakKbps ?? 0,
        pendingServerEvents: player.pendingEvents.length,
        nextServerEventSeq: player.nextServerEventSeq,
        lastAckedServerEventSeq: player.lastAckedServerEventSeq,
        lastAppliedInputSeq: player.lastAppliedInputSeq,
        lastProcessedClientEventSeq: player.lastProcessedClientEventSeq,
      })),
    };
  }

  async function close() {
    if (closed) return;
    closed = true;
    if (timer) clearTimeout(timer);
    detachUpgrade();
    for (const session of [...sessions.values()]) {
      try {
        session.connection.close(1001, "gateway_shutdown");
      } catch {
        // The socket may already be closed.
      }
      detachSession(session);
    }
    await new Promise((resolve) => httpServer.close(() => resolve()));
  }

  return { host, port: actualPort, baseUrl, wsUrl, sim, stats, getStats, close };
}

function parseCliArgs(argv) {
  const options = {};
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (arg === "--port") options.port = Number(argv[++index]);
    else if (arg === "--host") options.host = argv[++index];
    else if (arg === "--bandwidth-kbps") options.bandwidthBudgetKbps = Number(argv[++index]);
    else if (arg === "--help") options.help = true;
    else throw new Error(`unknown argument: ${arg}`);
  }
  return options;
}

const isMain = process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href;
if (isMain) {
  let options;
  try {
    options = parseCliArgs(process.argv.slice(2));
  } catch (error) {
    console.error(`realtime gateway: ${error.message}`);
    process.exit(2);
  }
  if (options.help) {
    console.log("usage: node realtime/server.mjs [--host 127.0.0.1] [--port 8787] [--bandwidth-kbps 64]");
    process.exit(0);
  }
  const gateway = await startRealtimeGateway({ host: options.host ?? "127.0.0.1", port: options.port ?? 8787, ...(options.bandwidthBudgetKbps ? { bandwidthBudgetKbps: options.bandwidthBudgetKbps } : {}) });
  console.log(`realtime gateway listening on ${gateway.wsUrl} (opt-in; separate from HTTPS API)`);
  const shutdown = async () => {
    await gateway.close();
    process.exit(0);
  };
  process.on("SIGINT", shutdown);
  process.on("SIGTERM", shutdown);
}
