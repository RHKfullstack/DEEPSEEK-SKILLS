/**
 * Owns the dependency-free RFC 6455 WebSocket server transport.
 *
 * Supports the server-to-client text frames used by the realtime gateway (unmasked), masked client
 * text frames, fragmentation, ping/pong and close. No external packages are required.
 */

import { createHash } from "node:crypto";
import { EventEmitter } from "node:events";

const WEBSOCKET_GUID = "258EAFA5-E914-47DA-95CA-C5AB0DC85B11";

export function websocketAcceptKey(clientKey) {
  return createHash("sha1").update(`${clientKey}${WEBSOCKET_GUID}`).digest("base64");
}

function encodeFrame(opcode, payload) {
  const body = Buffer.isBuffer(payload) ? payload : Buffer.from(payload ?? "", "utf8");
  let header;
  if (body.length < 126) {
    header = Buffer.from([0x80 | opcode, body.length]);
  } else if (body.length < 65536) {
    header = Buffer.alloc(4);
    header[0] = 0x80 | opcode;
    header[1] = 126;
    header.writeUInt16BE(body.length, 2);
  } else {
    header = Buffer.alloc(10);
    header[0] = 0x80 | opcode;
    header[1] = 127;
    header.writeBigUInt64BE(BigInt(body.length), 2);
  }
  return Buffer.concat([header, body]);
}

export class WebSocketConnection extends EventEmitter {
  constructor(socket, { maxPayload = 65536 } = {}) {
    super();
    this.socket = socket;
    this.maxPayload = maxPayload;
    this.buffer = Buffer.alloc(0);
    this.fragments = [];
    this.fragmentOpcode = null;
    this.closed = false;
    this.closeCode = null;
    socket.on("data", (chunk) => this._onData(chunk));
    socket.on("error", (error) => {
      if (!this.closed) this.emit("error", error);
      this._finish();
    });
    socket.on("close", () => this._finish());
    socket.on("end", () => this._finish());
  }

  get open() {
    return !this.closed && !this.socket.destroyed;
  }

  _finish() {
    if (this.closed) return;
    this.closed = true;
    this.emit("close", this.closeCode ?? 1006);
  }

  _onData(chunk) {
    if (this.closed) return;
    this.buffer = this.buffer.length === 0 ? chunk : Buffer.concat([this.buffer, chunk]);
    while (this._parseFrame()) {
      // Keep consuming complete frames until the buffer holds a partial one.
    }
  }

  _fail(code, reason) {
    if (this.closed) return false;
    this.closeCode = code;
    try {
      this._writeFrame(0x8, Buffer.concat([Buffer.from([(code >> 8) & 0xff, code & 0xff]), Buffer.from(reason ?? "", "utf8")]));
    } catch {
      // The peer may already be gone; the socket close still finishes the connection.
    }
    this.socket.end();
    this._finish();
    return false;
  }

  _parseFrame() {
    if (this.buffer.length < 2) return false;
    const first = this.buffer[0];
    const second = this.buffer[1];
    const fin = (first & 0x80) !== 0;
    const rsv = first & 0x70;
    const opcode = first & 0x0f;
    const masked = (second & 0x80) !== 0;
    let length = second & 0x7f;
    let offset = 2;

    if (rsv !== 0) return this._fail(1002, "reserved bits set");
    if (length === 126) {
      if (this.buffer.length < 4) return false;
      length = this.buffer.readUInt16BE(2);
      offset = 4;
    } else if (length === 127) {
      if (this.buffer.length < 10) return false;
      const big = this.buffer.readBigUInt64BE(2);
      if (big > BigInt(this.maxPayload)) return this._fail(1009, "payload too large");
      length = Number(big);
      offset = 10;
    }
    if (length > this.maxPayload) return this._fail(1009, "payload too large");
    if (opcode >= 0x8 && (length > 125 || !fin)) return this._fail(1002, "invalid control frame");
    if (!masked) return this._fail(1002, "client frames must be masked");
    if (this.buffer.length < offset + 4 + length) return false;

    const mask = this.buffer.subarray(offset, offset + 4);
    offset += 4;
    const payload = Buffer.alloc(length);
    for (let index = 0; index < length; index += 1) {
      payload[index] = this.buffer[offset + index] ^ mask[index % 4];
    }
    this.buffer = this.buffer.subarray(offset + length);

    if (opcode === 0x8) {
      const code = payload.length >= 2 ? payload.readUInt16BE(0) : 1000;
      this.closeCode = code;
      if (!this.closed) {
        try {
          this._writeFrame(0x8, payload.length >= 2 ? payload.subarray(0, 2) : Buffer.alloc(0));
        } catch {
          // Ignore a peer that closed its socket before the reply could be written.
        }
      }
      this.socket.end();
      this._finish();
      return false;
    }
    if (opcode === 0x9) {
      this._writeFrame(0xA, payload);
      return true;
    }
    if (opcode === 0xA) {
      this.emit("pong", payload);
      return true;
    }
    if (opcode === 0x0) {
      if (this.fragmentOpcode === null) return this._fail(1002, "unexpected continuation frame");
      this.fragments.push(payload);
      const total = this.fragments.reduce((sum, part) => sum + part.length, 0);
      if (total > this.maxPayload) return this._fail(1009, "fragmented message too large");
      if (!fin) return true;
      const whole = Buffer.concat(this.fragments);
      const originalOpcode = this.fragmentOpcode;
      this.fragments = [];
      this.fragmentOpcode = null;
      this._deliver(originalOpcode, whole);
      return true;
    }
    if (opcode !== 0x1 && opcode !== 0x2) return this._fail(1002, "unsupported opcode");
    if (fin) {
      this._deliver(opcode, payload);
      return true;
    }
    if (this.fragmentOpcode !== null) return this._fail(1002, "nested fragmented message");
    this.fragmentOpcode = opcode;
    this.fragments = [payload];
    return true;
  }

  _deliver(opcode, payload) {
    if (opcode === 0x1) {
      this.emit("message", payload.toString("utf8"), false);
    } else {
      this.emit("message", payload, true);
    }
  }

  _writeFrame(opcode, payload) {
    if (this.socket.destroyed) return false;
    return this.socket.write(encodeFrame(opcode, payload));
  }

  send(text) {
    if (this.closed) return false;
    return this._writeFrame(0x1, Buffer.from(String(text), "utf8"));
  }

  ping(payload = Buffer.alloc(0)) {
    if (this.closed) return false;
    return this._writeFrame(0x9, payload);
  }

  close(code = 1000, reason = "") {
    if (this.closed) return;
    this.closeCode = code;
    const body = Buffer.concat([Buffer.from([(code >> 8) & 0xff, code & 0xff]), Buffer.from(reason, "utf8")]);
    try {
      this._writeFrame(0x8, body);
    } catch {
      // Socket already broken; finish below.
    }
    this.socket.end();
    this._finish();
  }
}

/** Attaches a WebSocket upgrade handler for one path to an existing node:http server. */
export function attachWebSocketServer(httpServer, { path = "/ws", onConnection, maxPayload = 65536 } = {}) {
  const handler = (request, socket, head) => {
    const key = request.headers["sec-websocket-key"];
    const upgrade = String(request.headers.upgrade ?? "").toLowerCase();
    let pathname = "/";
    try {
      pathname = new URL(request.url ?? "/", "http://localhost").pathname;
    } catch {
      pathname = "/";
    }
    if (upgrade !== "websocket" || typeof key !== "string" || pathname !== path) {
      socket.write("HTTP/1.1 404 Not Found\r\nConnection: close\r\nContent-Length: 0\r\n\r\n");
      socket.destroy();
      return;
    }
    const version = request.headers["sec-websocket-version"];
    if (version !== "13") {
      socket.write("HTTP/1.1 426 Upgrade Required\r\nSec-WebSocket-Version: 13\r\nConnection: close\r\nContent-Length: 0\r\n\r\n");
      socket.destroy();
      return;
    }
    const accept = websocketAcceptKey(key);
    socket.write(
      [
        "HTTP/1.1 101 Switching Protocols",
        "Upgrade: websocket",
        "Connection: Upgrade",
        `Sec-WebSocket-Accept: ${accept}`,
        "",
        "",
      ].join("\r\n"),
    );
    socket.setNoDelay(true);
    const connection = new WebSocketConnection(socket, { maxPayload });
    onConnection?.(connection, request);
    if (head && head.length > 0) connection._onData(head);
  };
  httpServer.on("upgrade", handler);
  return () => httpServer.off("upgrade", handler);
}
