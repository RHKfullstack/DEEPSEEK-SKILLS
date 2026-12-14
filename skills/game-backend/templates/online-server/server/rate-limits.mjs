/** Owns atomic server-side fixed-window rate-limit counters shared by login, intents and chat. */

import { RuleError } from "../core/rules.mjs";
import { findRateLimit } from "./rate-policy.mjs";

const HTTP_TOO_MANY_REQUESTS = 429;
const MILLIS_PER_SECOND = 1000;

export function consumeRateLimit(db, { action, subject, nowMs }) {
  const policy = findRateLimit(action);
  if (!policy) throw new Error(`No rate-limit policy for action '${action}'.`);
  const windowMs = policy.windowSeconds * MILLIS_PER_SECOND;
  const windowStartSeconds = Math.floor(nowMs / windowMs) * policy.windowSeconds;
  const row = db.prepare(`
    INSERT INTO rate_limit_buckets (action, subject, window_start_s, request_count)
    VALUES (?, ?, ?, 1)
    ON CONFLICT(action, subject, window_start_s)
    DO UPDATE SET request_count = request_count + 1
    RETURNING request_count
  `).get(action, subject, windowStartSeconds);
  if (row.request_count > policy.maxPerWindow) {
    const retryAfterSeconds = Math.max(1, Math.ceil(((windowStartSeconds + policy.windowSeconds) * MILLIS_PER_SECOND - nowMs) / MILLIS_PER_SECOND));
    throw new RuleError("rate_limited", HTTP_TOO_MANY_REQUESTS, "Too many requests for this action; slow down and retry later.", {
      action,
      retry_after_seconds: retryAfterSeconds,
      on_limit: policy.onLimit,
    });
  }
  return { request_count: row.request_count, max_per_window: policy.maxPerWindow };
}
