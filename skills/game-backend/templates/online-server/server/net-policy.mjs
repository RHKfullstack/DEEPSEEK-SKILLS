/** Owns the request/response authority and failure behaviour rows exported for the game-netcode gate. */

import { REALTIME_AUTHORITY_POLICY, REALTIME_FAILURE_POLICY } from "../realtime/net-policy.mjs";

export const AUTHORITY_POLICY = Object.freeze([
  {
    system: "account_session", owner: "server", reward: "no", reconcile: "snap", toleranceMs: 0, rejectRule: "reject",
    file: "server/accounts.mjs", marker: "export function loginAccount(db, config, input, clientIp)",
    notes: "one active session per account; second login revokes the first token",
  },
  {
    system: "cloud_save", owner: "server", reward: "no", reconcile: "snap", toleranceMs: 0, rejectRule: "reject",
    file: "server/saves.mjs", marker: "export function updateCloudSave(db, config, session, body)",
    notes: "optimistic save_version check; future versions refused; value fields rejected",
  },
  {
    system: "shop_purchase", owner: "server", reward: "yes", reconcile: "snap", toleranceMs: 0, rejectRule: "reject",
    file: "server/economy.mjs", marker: "function commitShopPurchase({ db, session, params, at, requestId, transactionId })",
    notes: "server catalogue price; client sends sku intent only; idempotent request id",
  },
  {
    system: "craft_consume", owner: "server", reward: "yes", reconcile: "snap", toleranceMs: 0, rejectRule: "reject",
    file: "server/economy.mjs", marker: "function commitCraft({ db, session, params, at, requestId, transactionId })",
    notes: "server recipe consumes ore and gold atomically before granting output",
  },
  {
    system: "daily_reward", owner: "server", reward: "yes", reconcile: "snap", toleranceMs: 0, rejectRule: "reject",
    file: "server/economy.mjs", marker: "function commitClaimQuest({ db, session, nowMs, at, requestId, transactionId })",
    notes: "one claim per UTC day derived from server clock",
  },
  {
    system: "offline_income", owner: "server", reward: "yes", reconcile: "snap", toleranceMs: 0, rejectRule: "reject",
    file: "server/economy.mjs", marker: "function commitClaimOffline({ db, session, nowMs, at, requestId, transactionId })",
    notes: "server last_seen_at_ms and server clock; eight-hour cap; client clock ignored",
  },
  {
    system: "mail_claim", owner: "server", reward: "yes", reconcile: "snap", toleranceMs: 0, rejectRule: "reject",
    file: "server/economy.mjs", marker: "function commitMailClaim({ db, session, params, at, requestId, transactionId })",
    notes: "conditional mail claim; claimed_at marks the row and the mail is never deleted",
  },
  {
    system: "leaderboard_score", owner: "server", reward: "yes", reconcile: "snap", toleranceMs: 0, rejectRule: "reject",
    file: "server/saves.mjs", marker: "export function getLeaderboard(db, requestedLimit)",
    notes: "score derived from authoritative inventory; no client score endpoint",
  },
  {
    system: "chat_message", owner: "server", reward: "no", reconcile: "snap", toleranceMs: 0, rejectRule: "reject",
    file: "server/http-server.mjs", marker: "function postChat(db, config, session, input)",
    notes: "persisted chat moderated by server rate limit; no realtime relay in this template",
  },
  {
    system: "client_theme_preference", owner: "client", reward: "no", reconcile: "none", toleranceMs: 0, rejectRule: "ignore",
    file: "core/rules.mjs", marker: "function validateUiState(ui)",
    notes: "cosmetic UI preference only; persisted through versioned cloud save",
  },
  ...REALTIME_AUTHORITY_POLICY,
]);

export const FAILURE_POLICY = Object.freeze([
  {
    failure: "packet_loss", file: "server/economy.mjs", marker: "if (intent.status === \"completed\")",
    response: "The client retries commit with the same server request id and receives the stored response without a second mutation.",
    notes: "server-issued intents and Idempotency-Replayed response header",
  },
  {
    failure: "high_latency", file: "server/economy.mjs", marker: "if (nowMs > intent.expires_at_ms)",
    response: "Intents expire after a bounded server-side window and are rejected with intent_expired so the client creates a fresh request.",
    notes: "no realtime simulation loop is claimed",
  },
  {
    failure: "desync", file: "server/saves.mjs", marker: "if (currentVersion !== expectedVersion)",
    response: "Server state wins: a stale cloud save or offline window returns 409 and the client reloads the authoritative record.",
    notes: "optimistic save_version conflict",
  },
  {
    failure: "disconnect_mid_trade", file: "server/database.mjs", marker: "export function withImmediateTransaction(db, work)",
    response: "Every value-bearing commit runs in one immediate SQLite transaction, so a dropped connection cannot leave a partial wallet, inventory or audit entry.",
    notes: "single_db_transaction boundary",
  },
  {
    failure: "reconnect", file: "server/accounts.mjs", marker: "export function rotateRefreshToken(db, config, refreshToken)",
    response: "Refresh rotation restores the same account and character with fresh tokens; the previous access and refresh tokens stop resolving.",
    notes: "no fresh character is created",
  },
  {
    failure: "tick_overrun", file: "server/rate-limits.mjs", marker: "export function consumeRateLimit(db, { action, subject, nowMs })",
    response: "There is no realtime tick loop in this request/response backend; atomic fixed-window rate limits reject overload with 429 and Retry-After.",
    notes: "explicit non-applicability of simulation ticks",
  },
  {
    failure: "clock_skew", file: "server/economy.mjs", marker: "function commitClaimOffline({ db, session, nowMs, at, requestId, transactionId })",
    response: "The server clock alone decides offline income, daily keys, token expiry and intent expiry; client clock fields and headers are ignored or rejected.",
    notes: "X-Client-Time header is never read",
  },
  ...REALTIME_FAILURE_POLICY,
]);
