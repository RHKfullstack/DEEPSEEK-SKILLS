/** Owns the JSON/HTTP routing surface, bearer auth, body limits and graceful lifecycle of the reference server. */

import { createServer } from "node:http";
import { questCatalogView } from "../core/quests.mjs";
import { CHAT_MAX_LENGTH, RuleError, catalogView, isPlainObject } from "../core/rules.mjs";
import {
  authenticateAccessToken, createAccount, linkPlatform, loginAccount, revokeCurrentSession,
  rotateRefreshToken, startRecovery, unlinkPlatform,
} from "./accounts.mjs";
import { openDatabase } from "./database.mjs";
import { commitIntent, createIntent } from "./economy.mjs";
import { getProfile } from "./profile.mjs";
import { loadQuestStatus } from "./quests.mjs";
import { consumeRateLimit } from "./rate-limits.mjs";
import { getLeaderboard, loadCloudSave, updateCloudSave } from "./saves.mjs";
import { isoAt } from "./security.mjs";

const HTTP_OK = 200;
const HTTP_CREATED = 201;
const HTTP_NO_CONTENT = 204;
const HTTP_BAD_REQUEST = 400;
const HTTP_UNAUTHORIZED = 401;
const HTTP_NOT_FOUND = 404;
const HTTP_METHOD_NOT_ALLOWED = 405;
const HTTP_CONFLICT = 409;
const HTTP_PAYLOAD_TOO_LARGE = 413;
const HTTP_INTERNAL_ERROR = 500;
const MAX_CHAT_TRIM_LENGTH = CHAT_MAX_LENGTH;

export async function startReferenceServer(config) {
  const db = openDatabase(config.dbPath);
  const server = createServer((req, res) => {
    handleRequest(db, config, req, res).catch((error) => {
      if (ruleErrorResponse(error, res)) return;
      if (!res.headersSent) sendJson(res, HTTP_INTERNAL_ERROR, { ok: false, error: { code: "internal_error", message: "Unexpected server error." } });
      else res.end();
      console.error("request failed:", error?.message ?? "unexpected error");
    });
  });
  await new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(config.port, config.host, resolve);
  });
  const address = server.address();
  const url = `http://${config.host}:${address.port}`;
  return {
    db,
    server,
    url,
    port: address.port,
    async close() {
      await new Promise((resolve) => server.close(resolve));
      db.close();
    },
  };
}

async function handleRequest(db, config, req, res) {
  setSecurityHeaders(res);
  const url = new URL(req.url ?? "/", "http://localhost");
  const method = req.method ?? "GET";
  if (method === "GET" && url.pathname === "/healthz") return sendJson(res, HTTP_OK, { ok: true, service: "online-server-reference", server_time: isoAt(config.now()) });
  if (method === "GET" && url.pathname === "/v1/catalog") return sendJson(res, HTTP_OK, { ...catalogView(), ...questCatalogView() });
  if (method === "GET" && url.pathname === "/v1/leaderboard") return sendJson(res, HTTP_OK, getLeaderboard(db, url.searchParams.get("limit")));
  if (method === "POST" && url.pathname === "/v1/accounts") {
    const input = await readJson(req, config);
    consumeRateLimit(db, { action: "account_create", subject: getClientIp(req, config), nowMs: config.now() });
    return sendJson(res, HTTP_CREATED, createAccount(db, config, input));
  }
  if (method === "POST" && url.pathname === "/v1/sessions") {
    const input = await readJson(req, config);
    return sendJson(res, HTTP_OK, loginAccount(db, config, input, getClientIp(req, config)));
  }
  if (method === "POST" && url.pathname === "/v1/sessions/refresh") {
    const input = await readJson(req, config);
    return sendJson(res, HTTP_OK, rotateRefreshToken(db, config, input.refresh_token));
  }
  if (method === "POST" && url.pathname === "/v1/recovery/request") return sendJson(res, HTTP_OK, startRecovery(await readJson(req, config)));
  if (method === "POST" && url.pathname === "/v1/sessions/logout") {
    const session = requireSession(db, config, req);
    return sendJson(res, HTTP_OK, revokeCurrentSession(db, config, session));
  }
  const intentMatch = url.pathname.match(/^\/v1\/intents\/([^/]+)\/commit$/);
  if (intentMatch) {
    if (method !== "POST") return sendJson(res, HTTP_METHOD_NOT_ALLOWED, errorBody("method_not_allowed", "Use POST to commit an intent."));
    const session = requireSession(db, config, req);
    const submitted = await readJson(req, config, { allowEmpty: true });
    const outcome = commitIntent(db, config, session, decodeURIComponent(intentMatch[1]), submitted);
    res.setHeader("Idempotency-Replayed", outcome.replayed ? "true" : "false");
    return sendJson(res, outcome.httpStatus, outcome.body);
  }
  const linkMatch = url.pathname.match(/^\/v1\/links\/([^/]+)$/);
  if (method === "DELETE" && linkMatch) {
    const session = requireSession(db, config, req);
    return sendJson(res, HTTP_OK, unlinkPlatform(db, session.accountId, decodeURIComponent(linkMatch[1])));
  }
  if (url.pathname.startsWith("/v1/")) return routeAuthenticated(db, config, req, res, method, url);
  return sendJson(res, HTTP_NOT_FOUND, errorBody("not_found", "No such route."));
}

async function routeAuthenticated(db, config, req, res, method, url) {
  const session = requireSession(db, config, req);
  if (method === "GET" && url.pathname === "/v1/me") return sendJson(res, HTTP_OK, getProfile(db, config, session));
  if (method === "GET" && url.pathname === "/v1/quests") return sendJson(res, HTTP_OK, loadQuestStatus(db, config, session));
  if (method === "GET" && url.pathname === "/v1/save") return sendJson(res, HTTP_OK, loadCloudSave(db, config, session));
  if (method === "PUT" && url.pathname === "/v1/save") return sendJson(res, HTTP_OK, updateCloudSave(db, config, session, await readJson(req, config)));
  if (method === "POST" && url.pathname === "/v1/intents") return sendJson(res, HTTP_CREATED, createIntent(db, config, session, await readJson(req, config)));
  if (method === "POST" && url.pathname === "/v1/chat") return sendJson(res, HTTP_CREATED, postChat(db, config, session, await readJson(req, config)));
  if (method === "POST" && url.pathname === "/v1/links") return sendJson(res, HTTP_CREATED, linkPlatform(db, config, session.accountId, await readJson(req, config)));
  if (url.pathname === "/v1/me" || url.pathname === "/v1/quests" || url.pathname === "/v1/save" || url.pathname === "/v1/intents" || url.pathname === "/v1/chat" || url.pathname === "/v1/links") {
    return sendJson(res, HTTP_METHOD_NOT_ALLOWED, errorBody("method_not_allowed", "Method is not allowed for this route."));
  }
  return sendJson(res, HTTP_NOT_FOUND, errorBody("not_found", "No such route."));
}

function postChat(db, config, session, input) {
  const nowMs = config.now();
  consumeRateLimit(db, { action: "chat", subject: session.characterId, nowMs });
  const body = typeof input.message === "string" ? input.message.trim() : "";
  if (body.length === 0 || body.length > MAX_CHAT_TRIM_LENGTH) throw new RuleError("invalid_chat_message", HTTP_BAD_REQUEST, `Message must be 1-${MAX_CHAT_TRIM_LENGTH} characters.`);
  const result = db.prepare("INSERT INTO chat_messages (account_id, character_id, body, created_at) VALUES (?, ?, ?, ?)").run(session.accountId, session.characterId, body, isoAt(nowMs));
  return { chat_id: Number(result.lastInsertRowid), body, created_at: isoAt(nowMs), persisted: true };
}

function requireSession(db, config, req) {
  const header = String(req.headers.authorization ?? "");
  if (!header.startsWith("Bearer ")) throw new RuleError("unauthorized", HTTP_UNAUTHORIZED, "A bearer access token is required.");
  return authenticateAccessToken(db, config, header.slice("Bearer ".length).trim());
}

function getClientIp(req, config) {
  if (config.trustProxy) {
    const forwarded = String(req.headers["x-forwarded-for"] ?? "").split(",")[0].trim();
    if (forwarded.length > 0) return forwarded;
  }
  return req.socket.remoteAddress ?? "loopback-unidentified";
}

async function readJson(req, config, { allowEmpty = false } = {}) {
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > config.maxBodyBytes) throw new RuleError("body_too_large", HTTP_PAYLOAD_TOO_LARGE, "Request body exceeds the configured limit.");
    chunks.push(chunk);
  }
  if (chunks.length === 0 || size === 0) {
    if (allowEmpty) return {};
    throw new RuleError("invalid_json", HTTP_BAD_REQUEST, "A JSON request body is required.");
  }
  let parsed;
  try {
    parsed = JSON.parse(Buffer.concat(chunks).toString("utf8"));
  } catch {
    throw new RuleError("invalid_json", HTTP_BAD_REQUEST, "Request body is not valid JSON.");
  }
  if (!isPlainObject(parsed)) throw new RuleError("invalid_json_object", HTTP_BAD_REQUEST, "Request body must be a JSON object.");
  return parsed;
}

function setSecurityHeaders(res) {
  res.setHeader("Content-Type", "application/json; charset=utf-8");
  res.setHeader("Cache-Control", "no-store");
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("X-Frame-Options", "DENY");
  res.setHeader("Content-Security-Policy", "default-src 'none'; frame-ancestors 'none'");
}

function errorBody(code, message, details) {
  return { ok: false, error: { code, message, ...(details ? { details } : {}) } };
}

function sendJson(res, status, payload) {
  if (res.writableEnded) return;
  res.statusCode = status;
  res.end(JSON.stringify(payload));
}

export function ruleErrorResponse(error, res) {
  if (error instanceof RuleError) {
    if (error.status === HTTP_CONFLICT && !res.headersSent) res.setHeader("Cache-Control", "no-store");
    if (error.code === "rate_limited") res.setHeader("Retry-After", String(error.details.retry_after_seconds));
    sendJson(res, error.status, errorBody(error.code, error.message, error.details));
    return true;
  }
  return false;
}
