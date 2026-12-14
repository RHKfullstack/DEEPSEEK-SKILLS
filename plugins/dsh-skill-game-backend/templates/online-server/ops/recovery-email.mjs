/** Owns the fail-closed recovery email adapter that delivers reset links only over certificate-verified implicit TLS SMTP. */

import { randomUUID } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { isIP } from "node:net";
import { resolve } from "node:path";
import { connect as tlsConnect } from "node:tls";

const REQUIRED_ENV = Object.freeze([
  "OPS_SMTP_HOST", "OPS_SMTP_PORT", "OPS_SMTP_SECURE", "OPS_SMTP_USER",
  "OPS_SMTP_PASSWORD", "OPS_SMTP_FROM", "OPS_RECOVERY_LINK_BASE",
]);
const EMAIL_PATTERN = /^[A-Za-z0-9.!#$%&'*+/=?^_`{|}~-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)+$/;
const HOST_PATTERN = /^[A-Za-z0-9.-]+$/;
const EHLO_PATTERN = /^[A-Za-z0-9.-]+$/;
const TOKEN_PATTERN = /^[A-Za-z0-9._~-]{16,512}$/;
const REPLY_LINE_PATTERN = /^(\d{3})([ -])(.*)$/;
const DEFAULT_EHLO_NAME = "localhost";
const DEFAULT_EXPIRES_MINUTES = 30;
const MIN_EXPIRES_MINUTES = 5;
const MAX_EXPIRES_MINUTES = 240;
const MAX_EMAIL_LENGTH = 254;
const MIN_PORT = 1;
const MAX_PORT = 65_535;
const SMTP_TIMEOUT_MS = 15_000;
const MAX_REPLY_BYTES = 65_536;
const TLS_MIN_VERSION = "TLSv1.2";
const SMTP_GREETING = 220;
const SMTP_OK = 250;
const SMTP_RECIPIENT_OK = 251;
const SMTP_AUTH_CHALLENGE = 334;
const SMTP_AUTH_OK = 235;
const SMTP_DATA_READY = 354;
const SMTP_QUIT_OK = 221;
const ZERO_WIDTH_SPACE = "\u0000";

export class RecoveryEmailError extends Error {
  constructor(code, message, details = {}) {
    super(message);
    this.name = "RecoveryEmailError";
    this.code = code;
    this.details = details;
  }
}

function isNonEmptyString(value) {
  return typeof value === "string" && value.trim().length > 0;
}

function isValidEmail(value) {
  return typeof value === "string" && value.length <= MAX_EMAIL_LENGTH && EMAIL_PATTERN.test(value);
}

function readConfig(env) {
  const missing = [];
  const invalid = [];
  for (const name of REQUIRED_ENV) {
    if (!isNonEmptyString(env[name])) missing.push(name);
  }
  const host = String(env.OPS_SMTP_HOST ?? "").trim();
  if (host && !HOST_PATTERN.test(host)) invalid.push("OPS_SMTP_HOST");
  const port = Number(env.OPS_SMTP_PORT);
  if (isNonEmptyString(env.OPS_SMTP_PORT) && (!Number.isInteger(port) || port < MIN_PORT || port > MAX_PORT)) invalid.push("OPS_SMTP_PORT");
  const secure = String(env.OPS_SMTP_SECURE ?? "").trim().toLowerCase();
  if (secure && !["true", "1"].includes(secure)) invalid.push("OPS_SMTP_SECURE");
  const from = String(env.OPS_SMTP_FROM ?? "").trim();
  if (from && !isValidEmail(from)) invalid.push("OPS_SMTP_FROM");
  const ehloName = String(env.OPS_SMTP_EHLO_NAME ?? DEFAULT_EHLO_NAME).trim();
  if (!EHLO_PATTERN.test(ehloName)) invalid.push("OPS_SMTP_EHLO_NAME");
  let linkBase = null;
  if (isNonEmptyString(env.OPS_RECOVERY_LINK_BASE)) {
    try {
      const parsed = new URL(String(env.OPS_RECOVERY_LINK_BASE).trim());
      if (parsed.protocol !== "https:" || parsed.username || parsed.password || parsed.search || parsed.hash || /[\r\n]/.test(parsed.href)) {
        invalid.push("OPS_RECOVERY_LINK_BASE");
      } else {
        linkBase = parsed.href;
      }
    } catch {
      invalid.push("OPS_RECOVERY_LINK_BASE");
    }
  }
  let caPath = null;
  if (isNonEmptyString(env.OPS_SMTP_CA_FILE)) {
    caPath = resolve(process.cwd(), String(env.OPS_SMTP_CA_FILE).trim());
    if (!existsSync(caPath)) invalid.push("OPS_SMTP_CA_FILE");
  }
  const available = missing.length === 0 && invalid.length === 0;
  return {
    available,
    missing,
    invalid,
    host,
    port: Number.isInteger(port) ? port : null,
    secure: true,
    user: String(env.OPS_SMTP_USER ?? ""),
    password: String(env.OPS_SMTP_PASSWORD ?? ""),
    from,
    ehloName,
    linkBase,
    caPath,
  };
}

export function describeRecoveryEmail(env = process.env) {
  const config = readConfig(env);
  const reason = config.available ? null : config.missing.length > 0 ? "smtp_unconfigured" : "smtp_config_invalid";
  return {
    available: config.available,
    reason,
    missing: config.missing,
    invalid: config.invalid,
    transport: "implicit_tls_smtp_only",
    tls_verification_required: true,
    live_delivery_verified: false,
  };
}

function buildRecoveryLink(linkBase, token) {
  const url = new URL(linkBase);
  url.searchParams.set("token", token);
  return url.toString();
}

function composeMessage({ from, to, link, expiresMinutes, ehloName, nowMs }) {
  const domain = from.split("@")[1];
  const messageId = `<${randomUUID()}@${domain}>`;
  const lines = [
    `From: ${from}`,
    `To: ${to}`,
    "Subject: Password recovery request",
    `Date: ${new Date(nowMs).toUTCString()}`,
    `Message-ID: ${messageId}`,
    "MIME-Version: 1.0",
    "Content-Type: text/plain; charset=utf-8",
    "Content-Transfer-Encoding: 8bit",
    "",
    "A password recovery request was received for this account.",
    `Open this link within ${expiresMinutes} minutes:`,
    link,
    "",
    "If you did not request this, ignore this email.",
  ];
  return { messageId, data: `${lines.join("\r\n")}\r\n` };
}

function createLineReader(socket) {
  let buffer = "";
  let currentLines = [];
  const queuedReplies = [];
  let pending = null;
  let failure = null;
  const deliver = (reply) => {
    if (pending) {
      const resolvePending = pending.resolve;
      pending = null;
      resolvePending(reply);
    } else {
      queuedReplies.push(reply);
    }
  };
  const fail = (error) => {
    if (!failure) failure = error;
    if (pending) {
      const rejectPending = pending.reject;
      pending = null;
      rejectPending(failure);
    }
  };
  socket.on("data", (chunk) => {
    buffer += chunk;
    if (Buffer.byteLength(buffer, "utf8") > MAX_REPLY_BYTES) {
      fail(new RecoveryEmailError("smtp_protocol_error", "SMTP server reply exceeded the configured limit."));
      socket.destroy();
      return;
    }
    let newlineIndex = buffer.indexOf("\n");
    while (newlineIndex >= 0) {
      let line = buffer.slice(0, newlineIndex);
      buffer = buffer.slice(newlineIndex + 1);
      if (line.endsWith("\r")) line = line.slice(0, -1);
      const match = REPLY_LINE_PATTERN.exec(line);
      if (!match) {
        fail(new RecoveryEmailError("smtp_protocol_error", "SMTP server sent a malformed reply."));
        socket.destroy();
        return;
      }
      currentLines.push(line);
      if (match[2] === " ") {
        deliver({ code: Number(match[1]), lines: currentLines.slice(), text: currentLines.join("\n") });
        currentLines = [];
      }
      newlineIndex = buffer.indexOf("\n");
    }
  });
  socket.on("error", () => fail(new RecoveryEmailError("smtp_connection_failed", "SMTP connection failed.")));
  socket.on("close", () => fail(new RecoveryEmailError("smtp_connection_closed", "SMTP connection closed before the server replied.")));
  return {
    readReply() {
      if (queuedReplies.length > 0) return Promise.resolve(queuedReplies.shift());
      if (failure) return Promise.reject(failure);
      return new Promise((resolveReply, rejectReply) => {
        pending = { resolve: resolveReply, reject: rejectReply };
      });
    },
  };
}

function openTlsSocket(config) {
  return new Promise((resolveSocket, rejectSocket) => {
    const options = {
      host: config.host,
      port: config.port,
      rejectUnauthorized: true,
      minVersion: TLS_MIN_VERSION,
    };
    if (!isIP(config.host)) options.servername = config.host;
    if (config.caPath) options.ca = readFileSync(config.caPath);
    const socket = tlsConnect(options, () => {
      socket.removeListener("error", onConnectError);
      resolveSocket(socket);
    });
    const onConnectError = () => rejectSocket(new RecoveryEmailError("smtp_connection_failed", "Could not establish verified TLS SMTP connection."));
    socket.once("error", onConnectError);
    socket.setTimeout(SMTP_TIMEOUT_MS, () => {
      socket.destroy();
      rejectSocket(new RecoveryEmailError("smtp_timeout", "SMTP connection timed out."));
    });
    socket.setEncoding("utf8");
  });
}

function writeLine(socket, line) {
  return new Promise((resolveWrite, rejectWrite) => {
    socket.write(`${line}\r\n`, (error) => {
      if (error) rejectWrite(new RecoveryEmailError("smtp_connection_failed", "SMTP command could not be written."));
      else resolveWrite();
    });
  });
}

async function command({ socket, reader, line }) {
  await writeLine(socket, line);
  return reader.readReply();
}

function expectReply(reply, acceptedCodes, errorCode, message) {
  const allowed = Array.isArray(acceptedCodes) ? acceptedCodes : [acceptedCodes];
  if (!allowed.includes(reply.code)) throw new RecoveryEmailError(errorCode, message, { smtp_code: reply.code });
  return reply;
}

function chooseAuthMechanism(reply) {
  const authLine = reply.lines.map((line) => line.slice(4)).find((line) => line.toUpperCase().startsWith("AUTH "));
  if (!authLine) throw new RecoveryEmailError("smtp_auth_unavailable", "SMTP server did not advertise an authentication mechanism.");
  const mechanisms = authLine.slice(5).toUpperCase().split(/\s+/);
  if (mechanisms.includes("LOGIN")) return "LOGIN";
  if (mechanisms.includes("PLAIN")) return "PLAIN";
  throw new RecoveryEmailError("smtp_auth_unavailable", "SMTP server does not advertise AUTH LOGIN or AUTH PLAIN.");
}

async function authenticate({ socket, reader, mechanism, config }) {
  if (mechanism === "LOGIN") {
    expectReply(await command({ socket, reader, line: "AUTH LOGIN" }), SMTP_AUTH_CHALLENGE, "smtp_auth_failed", "SMTP AUTH LOGIN was not accepted.");
    expectReply(await command({ socket, reader, line: Buffer.from(config.user, "utf8").toString("base64") }), SMTP_AUTH_CHALLENGE, "smtp_auth_failed", "SMTP username was not accepted.");
    expectReply(await command({ socket, reader, line: Buffer.from(config.password, "utf8").toString("base64") }), SMTP_AUTH_OK, "smtp_auth_failed", "SMTP authentication failed.");
    return;
  }
  const credentials = Buffer.from(`${ZERO_WIDTH_SPACE}${config.user}${ZERO_WIDTH_SPACE}${config.password}`, "utf8").toString("base64");
  let reply = await command({ socket, reader, line: `AUTH PLAIN ${credentials}` });
  if (reply.code === SMTP_AUTH_CHALLENGE) reply = await command({ socket, reader, line: credentials });
  expectReply(reply, SMTP_AUTH_OK, "smtp_auth_failed", "SMTP authentication failed.");
}

function dotStuff(messageData) {
  return messageData.replace(/^\./gm, "..");
}

async function deliverMessage({ config, to, token, expiresMinutes, nowMs }) {
  const link = buildRecoveryLink(config.linkBase, token);
  const { messageId, data } = composeMessage({ from: config.from, to, link, expiresMinutes, ehloName: config.ehloName, nowMs });
  const socket = await openTlsSocket(config);
  socket.setTimeout(SMTP_TIMEOUT_MS, () => socket.destroy(new RecoveryEmailError("smtp_timeout", "SMTP command timed out.")));
  try {
    const reader = createLineReader(socket);
    expectReply(await reader.readReply(), SMTP_GREETING, "smtp_greeting_failed", "SMTP server did not send a ready greeting.");
    const helo = expectReply(await command({ socket, reader, line: `EHLO ${config.ehloName}` }), SMTP_OK, "smtp_hello_failed", "SMTP EHLO failed.");
    const mechanism = chooseAuthMechanism(helo);
    await authenticate({ socket, reader, mechanism, config });
    expectReply(await command({ socket, reader, line: `MAIL FROM:<${config.from}>` }), SMTP_OK, "smtp_sender_rejected", "SMTP server rejected the sender.");
    expectReply(await command({ socket, reader, line: `RCPT TO:<${to}>` }), [SMTP_OK, SMTP_RECIPIENT_OK], "smtp_recipient_rejected", "SMTP server rejected the recipient.");
    expectReply(await command({ socket, reader, line: "DATA" }), SMTP_DATA_READY, "smtp_data_rejected", "SMTP server rejected the DATA command.");
    await writeLine(socket, `${dotStuff(data)}.`);
    expectReply(await reader.readReply(), SMTP_OK, "smtp_message_rejected", "SMTP server rejected the recovery message.");
    try {
      const quit = await command({ socket, reader, line: "QUIT" });
      if (quit.code !== SMTP_QUIT_OK) {
        // Server already accepted the message; QUIT status is informational.
      }
    } catch {
      // Server already accepted the message; QUIT status is informational.
    }
    return {
      accepted: true,
      provider: "smtp",
      message_id: messageId,
      accepted_for_delivery: true,
      recipient_domain: to.split("@")[1],
      expires_minutes: expiresMinutes,
      tls_verified: true,
    };
  } finally {
    socket.destroy();
  }
}

export function createRecoveryEmailAdapter(env = process.env) {
  return Object.freeze({
    status: () => describeRecoveryEmail(env),
    async sendRecovery({
      to,
      token,
      expiresMinutes = DEFAULT_EXPIRES_MINUTES,
      nowMs = Date.now(),
    } = {}) {
      const config = readConfig(env);
      if (!config.available) {
        const reason = config.missing.length > 0 ? "smtp_unconfigured" : "smtp_config_invalid";
        throw new RecoveryEmailError("recovery_email_unavailable", "Recovery email delivery is unavailable until SMTP configuration is complete.", {
          reason,
          missing: config.missing,
          invalid: config.invalid,
        });
      }
      if (!isValidEmail(to)) throw new RecoveryEmailError("recovery_recipient_invalid", "Recovery recipient email is not valid.");
      if (typeof token !== "string" || !TOKEN_PATTERN.test(token)) throw new RecoveryEmailError("recovery_token_invalid", "Recovery token must be a 16-512 character URL-safe opaque token.");
      if (!Number.isInteger(expiresMinutes) || expiresMinutes < MIN_EXPIRES_MINUTES || expiresMinutes > MAX_EXPIRES_MINUTES) {
        throw new RecoveryEmailError("recovery_expiry_invalid", `Recovery link expiry must be ${MIN_EXPIRES_MINUTES}-${MAX_EXPIRES_MINUTES} minutes.`);
      }
      if (!Number.isFinite(nowMs)) throw new RecoveryEmailError("recovery_time_invalid", "Recovery message clock must be a finite epoch millisecond value.");
      return deliverMessage({ config, to, token, expiresMinutes, nowMs });
    },
  });
}
