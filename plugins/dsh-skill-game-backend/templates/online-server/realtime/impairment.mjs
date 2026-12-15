/**
 * Owns the local loopback impairment relay used by the realtime drill and tests.
 *
 * The relay terminates the client WebSocket, adds one-way latency (latencyMs / 2 each direction)
 * and drops whole protocol data frames with a seeded PRNG to exercise the unreliable state path and
 * the reliable event retransmission path. Only data frames listed in DROP_TYPES are loss-eligible;
 * handshake, ping/pong, rejects and close stay connected. This is application-frame impairment on
 * loopback, not a kernel netem capture, and the drill reports it as such.
 */

import http from "node:http";
import { performance } from "node:perf_hooks";
import { attachWebSocketServer } from "./transport.mjs";

export const DROP_TYPES = Object.freeze(["input", "snapshot", "event", "events", "eventAck"]);

export function mulberry32(seed) {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * Starts an impairment relay in front of upstreamWsUrl. Clients connect to relay.wsUrl.
 */
export async function startImpairmentRelay({
  upstreamWsUrl,
  host = "127.0.0.1",
  port = 0,
  latencyMs = 150,
  lossPct = 2,
  seed = 20261215,
  WebSocketImpl = globalThis.WebSocket,
} = {}) {
  const oneWayDelayMs = latencyMs / 2;
  const random = mulberry32(seed);
  const timers = new Set();
  const clientConnections = new Set();
  const upstreams = new Set();
  let closed = false;
  let lastC2sRelease = 0;
  let lastS2cRelease = 0;

  const emptyDirection = () => ({ total: 0, forwarded: 0, dropped: 0, droppedByType: {}, forwardedByType: {} });
  const stats = { c2s: emptyDirection(), s2c: emptyDirection() };

  function shouldDrop(message) {
    if (!message || typeof message !== "object") return false;
    if (!DROP_TYPES.includes(message.type)) return false;
    return random() * 100 < lossPct;
  }

  function relayFrame(direction, text, message, target) {
    const dir = stats[direction];
    dir.total += 1;
    const type = message && typeof message.type === "string" ? message.type : "raw";
    if (shouldDrop(message)) {
      dir.dropped += 1;
      dir.droppedByType[type] = (dir.droppedByType[type] ?? 0) + 1;
      return;
    }
    const now = performance.now();
    const releaseAt = Math.max(now + oneWayDelayMs, direction === "c2s" ? lastC2sRelease : lastS2cRelease);
    if (direction === "c2s") lastC2sRelease = releaseAt;
    else lastS2cRelease = releaseAt;
    const delay = Math.max(0, releaseAt - now);
    const timer = setTimeout(() => {
      timers.delete(timer);
      if (closed) return;
      try {
        target.send(text);
        dir.forwarded += 1;
        dir.forwardedByType[type] = (dir.forwardedByType[type] ?? 0) + 1;
      } catch {
        // Target closed while the frame was delayed.
      }
    }, delay);
    timers.add(timer);
  }

  function parseData(data) {
    const text = typeof data === "string" ? data : Buffer.isBuffer(data) ? data.toString("utf8") : String(data);
    try {
      return { text, message: JSON.parse(text) };
    } catch {
      return { text, message: null };
    }
  }

  const httpServer = http.createServer((request, response) => {
    response.writeHead(404, { "content-type": "application/json" });
    response.end(JSON.stringify({ error: "impairment_relay_only" }));
  });

  const detach = attachWebSocketServer(httpServer, {
    path: "/ws",
    onConnection(client, request) {
      if (closed) {
        client.close(1001, "relay_closed");
        return;
      }
      clientConnections.add(client);
      const upstream = new WebSocketImpl(upstreamWsUrl);
      upstreams.add(upstream);
      const buffered = [];
      let upstreamOpen = false;
      let clientOpen = true;

      const flushBuffered = () => {
        while (buffered.length > 0 && upstreamOpen && clientOpen) {
          const item = buffered.shift();
          relayFrame("c2s", item.text, item.message, upstream);
        }
      };

      upstream.addEventListener("open", () => {
        upstreamOpen = true;
        flushBuffered();
      });
      upstream.addEventListener("message", (event) => {
        const { text, message } = parseData(event.data);
        if (clientOpen) relayFrame("s2c", text, message, client);
      });
      const closeUpstream = () => {
        upstreamOpen = false;
        if (clientOpen) {
          clientOpen = false;
          clientConnections.delete(client);
          try {
            client.close(1000, "upstream_closed");
          } catch {
            // Already closed.
          }
        }
      };
      upstream.addEventListener("close", closeUpstream);
      upstream.addEventListener("error", () => {
        closeUpstream();
      });

      client.on("message", (data, isBinary) => {
        if (isBinary) return;
        const { text, message } = parseData(data);
        if (!upstreamOpen) buffered.push({ text, message });
        else relayFrame("c2s", text, message, upstream);
      });
      client.on("close", () => {
        clientOpen = false;
        clientConnections.delete(client);
        buffered.length = 0;
        try {
          upstream.close();
        } catch {
          // Already closed.
        }
      });
      client.on("error", () => {});
    },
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

  function getStats() {
    const totals = { total: 0, forwarded: 0, dropped: 0 };
    for (const dir of [stats.c2s, stats.s2c]) {
      totals.total += dir.total;
      totals.forwarded += dir.forwarded;
      totals.dropped += dir.dropped;
    }
    const observedLossPct = totals.total > 0 ? (totals.dropped / totals.total) * 100 : 0;
    return {
      direction: "client <-> impairment relay <-> gateway (loopback application-frame impairment)",
      configured: { latencyMs, oneWayDelayMs, lossPct, seed },
      c2s: { ...stats.c2s, droppedByType: { ...stats.c2s.droppedByType }, forwardedByType: { ...stats.c2s.forwardedByType } },
      s2c: { ...stats.s2c, droppedByType: { ...stats.s2c.droppedByType }, forwardedByType: { ...stats.s2c.forwardedByType } },
      totals: { ...totals, observedLossPct, pendingDelayedFrames: timers.size },
    };
  }

  async function close() {
    if (closed) return;
    closed = true;
    for (const timer of timers) clearTimeout(timer);
    timers.clear();
    for (const client of clientConnections) {
      try {
        client.close(1000, "relay_shutdown");
      } catch {
        // Already closed.
      }
    }
    for (const upstream of upstreams) {
      try {
        upstream.close();
      } catch {
        // Already closed.
      }
    }
    detach();
    await new Promise((resolve) => httpServer.close(() => resolve()));
  }

  return { host, port: actualPort, wsUrl: `ws://${host}:${actualPort}/ws`, getStats, close };
}
