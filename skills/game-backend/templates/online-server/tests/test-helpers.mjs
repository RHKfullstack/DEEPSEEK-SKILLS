/** Owns shared HTTP client and deterministic-clock helpers used by reference-server tests and cheat scenarios. */

import { loadConfig } from "../server/config.mjs";
import { startReferenceServer } from "../server/http-server.mjs";

export const TEST_PASSWORD = "correct-horse-battery-9";
export const BASE_TIME_MS = Date.parse("2026-12-15T00:00:00.000Z");
const HOUR_MS = 60 * 60 * 1000;

export async function createTestApp({ dbPath = ":memory:", startMs = BASE_TIME_MS, nowRef = { nowMs: startMs } } = {}) {
  const config = loadConfig({
    port: 0,
    host: "127.0.0.1",
    dbPath,
    trustProxy: true,
    exportedBy: "reference-cheat-tests",
    buildId: "online-server-1.0.0-tests",
    now: () => nowRef.nowMs,
  });
  const app = await startReferenceServer(config);
  return { app, config, clock: nowRef };
}

export async function api(app, method, path, { token, body, headers = {} } = {}) {
  const requestHeaders = { ...headers };
  if (token) requestHeaders.authorization = `Bearer ${token}`;
  if (body !== undefined) requestHeaders["content-type"] = "application/json";
  const response = await fetch(`${app.url}${path}`, {
    method,
    headers: requestHeaders,
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await response.text();
  return { status: response.status, headers: response.headers, body: text.length > 0 ? JSON.parse(text) : null };
}

export async function registerAccount(app, { username, displayName, password = TEST_PASSWORD, email, ip } = {}) {
  return api(app, "POST", "/v1/accounts", {
    body: { username, displayName: displayName ?? username, password, ...(email ? { email } : {}) },
    ...(ip ? { headers: { "x-forwarded-for": ip } } : {}),
  });
}

export async function login(app, { username, password = TEST_PASSWORD, ip = "198.51.100.10" }) {
  return api(app, "POST", "/v1/sessions", { body: { username, password }, headers: { "x-forwarded-for": ip } });
}

export async function createIntent(app, token, kind, params = {}) {
  return api(app, "POST", "/v1/intents", { token, body: { kind, params } });
}

export async function commitIntent(app, token, requestId, body) {
  return api(app, "POST", `/v1/intents/${encodeURIComponent(requestId)}/commit`, { token, body });
}

export async function playIntent(app, token, kind, params = {}) {
  const created = await createIntent(app, token, kind, params);
  if (created.status !== 201) return { created, committed: null };
  const committed = await commitIntent(app, token, created.body.request_id);
  return { created, committed };
}

export function advanceHours(clock, hours) {
  clock.nowMs += hours * HOUR_MS;
}

export function errorCode(response) {
  return response?.body?.error?.code ?? null;
}
