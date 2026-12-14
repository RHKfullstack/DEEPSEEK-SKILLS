/** Owns account onboarding, credentials, rotating single-active sessions and platform-link mutations. */

import { CURRENCY_CODES, RuleError, STARTER_KIT, WELCOME_MAIL } from "../core/rules.mjs";
import { withImmediateTransaction } from "./database.mjs";
import { creditInventory } from "./ledger.mjs";
import { consumeRateLimit } from "./rate-limits.mjs";
import { hashPassword, isoAt, newId, newOpaqueToken, sha256Hex, verifyPassword } from "./security.mjs";

const HTTP_BAD_REQUEST = 400;
const HTTP_UNAUTHORIZED = 401;
const HTTP_FORBIDDEN = 403;
const HTTP_NOT_FOUND = 404;
const HTTP_CONFLICT = 409;
const USERNAME_PATTERN = /^[a-z0-9_]{3,24}$/;
const DISPLAY_NAME_PATTERN = /^[A-Za-z0-9 _-]{1,24}$/;
const EMAIL_PATTERN = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;
const PROVIDER_PATTERN = /^[a-z0-9_]{2,20}$/;
const PLATFORM_EXTERNAL_MAX = 128;
const MAX_EMAIL_LENGTH = 254;

export function createAccount(db, config, input) {
  const username = String(input.username ?? "").trim().toLowerCase();
  const displayName = String(input.displayName ?? username).trim();
  const email = input.email === undefined || input.email === null ? null : String(input.email).trim().toLowerCase();
  if (!USERNAME_PATTERN.test(username)) throw new RuleError("invalid_username", HTTP_BAD_REQUEST, "Username must be 3-24 lowercase letters, digits or underscores.");
  if (!DISPLAY_NAME_PATTERN.test(displayName)) throw new RuleError("invalid_display_name", HTTP_BAD_REQUEST, "Display name must be 1-24 letters, digits, spaces, underscores or dashes.");
  if (email !== null && (email.length > MAX_EMAIL_LENGTH || !EMAIL_PATTERN.test(email))) throw new RuleError("invalid_email", HTTP_BAD_REQUEST, "Email address is not valid.");
  let encoded;
  try {
    encoded = hashPassword(input.password);
  } catch (error) {
    throw new RuleError("invalid_password", HTTP_BAD_REQUEST, error.message);
  }
  const nowMs = config.now();
  const at = isoAt(nowMs);
  const accountId = newId("acc");
  const characterId = newId("char");
  const mailId = `mail-${accountId}-${WELCOME_MAIL.mailId}`;
  try {
    return withImmediateTransaction(db, () => {
      db.prepare(`
        INSERT INTO accounts (account_id, username, display_name, email, password_hash, password_salt, ban_state, created_at, last_seen_at_ms)
        VALUES (?, ?, ?, ?, ?, ?, 'active', ?, ?)
      `).run(accountId, username, displayName, email, encoded.hash, encoded.salt, at, nowMs);
      const initialSave = { save_version: 1, heroName: displayName, tutorialSeen: false };
      db.prepare(`
        INSERT INTO characters (character_id, account_id, save_version, save_json, upgraded_from, created_at, save_updated_at)
        VALUES (?, ?, 1, ?, NULL, ?, ?)
      `).run(characterId, accountId, JSON.stringify(initialSave), at, at);
      for (const currency of CURRENCY_CODES) {
        db.prepare("INSERT INTO wallets (account_id, currency, balance_minor) VALUES (?, ?, 0)").run(accountId, currency);
      }
      db.prepare(`
        INSERT INTO mail (mail_id, account_id, mail_key, items_json, created_at) VALUES (?, ?, ?, ?, ?)
      `).run(mailId, accountId, WELCOME_MAIL.mailId, JSON.stringify(WELCOME_MAIL.items), at);
      consumeRateLimit(db, { action: "op-grant-item", subject: accountId, nowMs });
      for (const item of STARTER_KIT) {
        creditInventory(db, {
          characterId, itemId: item.itemId, delta: item.qty,
          operationId: "op-grant-item", actionKind: "grant_item",
          transactionId: `tx-onboard-${accountId}`, idempotencyKey: `onboard:${accountId}`,
          at, actorType: "system", actorId: "svc-onboarding", codeMarker: "server/accounts.mjs#createAccount",
        });
      }
      return { account_id: accountId, character_id: characterId, username, display_name: displayName, created_at: at, mail_id: mailId };
    });
  } catch (error) {
    if (String(error.message).includes("UNIQUE constraint failed: accounts.username")) {
      throw new RuleError("username_taken", HTTP_CONFLICT, "That username is already registered.");
    }
    throw error;
  }
}

export function loginAccount(db, config, input, clientIp) {
  const nowMs = config.now();
  consumeRateLimit(db, { action: "login_attempt", subject: clientIp, nowMs });
  const username = String(input.username ?? "").trim().toLowerCase();
  const account = db.prepare("SELECT * FROM accounts WHERE username = ?").get(username);
  const isPasswordValid = account ? verifyPassword(String(input.password ?? ""), { hash: account.password_hash, salt: account.password_salt }) : false;
  if (!account || !isPasswordValid) throw new RuleError("invalid_credentials", HTTP_UNAUTHORIZED, "Username or password is incorrect.");
  if (account.ban_state !== "active") throw new RuleError("account_suspended", HTTP_FORBIDDEN, "This account is not active.");
  return withImmediateTransaction(db, () => {
    db.prepare("UPDATE sessions SET revoked_at = ?, revoked_reason = 'second_login' WHERE account_id = ? AND revoked_at IS NULL").run(isoAt(nowMs), account.account_id);
    const tokens = insertSession(db, config, account.account_id, nowMs);
    db.prepare("UPDATE accounts SET last_seen_at_ms = ? WHERE account_id = ?").run(nowMs, account.account_id);
    const character = db.prepare("SELECT character_id FROM characters WHERE account_id = ?").get(account.account_id);
    return {
      ...tokens,
      account_id: account.account_id,
      character_id: character.character_id,
      display_name: account.display_name,
    };
  });
}

function insertSession(db, config, accountId, nowMs) {
  const accessToken = newOpaqueToken();
  const refreshToken = newOpaqueToken();
  const expiresAtMs = nowMs + config.accessTtlMs;
  const refreshExpiresAtMs = nowMs + config.refreshTtlMs;
  db.prepare(`
    INSERT INTO sessions (session_id, account_id, access_token_hash, refresh_token_hash, issued_at, expires_at_ms, refresh_expires_at_ms)
    VALUES (?, ?, ?, ?, ?, ?, ?)
  `).run(newId("sess"), accountId, sha256Hex(accessToken), sha256Hex(refreshToken), isoAt(nowMs), expiresAtMs, refreshExpiresAtMs);
  return {
    access_token: accessToken,
    refresh_token: refreshToken,
    access_expires_at: isoAt(expiresAtMs),
    refresh_expires_at: isoAt(refreshExpiresAtMs),
  };
}

export function authenticateAccessToken(db, config, token) {
  if (typeof token !== "string" || token.length === 0) throw new RuleError("unauthorized", HTTP_UNAUTHORIZED, "A bearer access token is required.");
  const row = db.prepare(`
    SELECT s.session_id, s.account_id, s.expires_at_ms, s.revoked_at, a.username, a.display_name, a.ban_state,
           a.last_seen_at_ms, c.character_id, c.save_version
    FROM sessions s
    JOIN accounts a ON a.account_id = s.account_id
    JOIN characters c ON c.account_id = a.account_id
    WHERE s.access_token_hash = ?
  `).get(sha256Hex(token));
  if (!row || row.revoked_at !== null) throw new RuleError("unauthorized", HTTP_UNAUTHORIZED, "The access token is invalid or revoked.");
  if (row.expires_at_ms <= config.now()) throw new RuleError("session_expired", HTTP_UNAUTHORIZED, "The access token has expired.");
  if (row.ban_state !== "active") throw new RuleError("account_suspended", HTTP_FORBIDDEN, "This account is not active.");
  return {
    sessionId: row.session_id,
    accountId: row.account_id,
    characterId: row.character_id,
    username: row.username,
    displayName: row.display_name,
    saveVersion: Number(row.save_version),
    lastSeenAtMs: Number(row.last_seen_at_ms),
  };
}

export function rotateRefreshToken(db, config, refreshToken) {
  if (typeof refreshToken !== "string" || refreshToken.length === 0) throw new RuleError("invalid_refresh_token", HTTP_UNAUTHORIZED, "A refresh token is required.");
  const nowMs = config.now();
  return withImmediateTransaction(db, () => {
    const row = db.prepare(`
      SELECT s.session_id, s.account_id, s.revoked_at, s.refresh_expires_at_ms, a.ban_state
      FROM sessions s JOIN accounts a ON a.account_id = s.account_id
      WHERE s.refresh_token_hash = ?
    `).get(sha256Hex(refreshToken));
    if (!row || row.revoked_at !== null || row.refresh_expires_at_ms <= nowMs) {
      throw new RuleError("invalid_refresh_token", HTTP_UNAUTHORIZED, "The refresh token is invalid, rotated or expired.");
    }
    if (row.ban_state !== "active") throw new RuleError("account_suspended", HTTP_FORBIDDEN, "This account is not active.");
    const next = insertSessionTokens(nowMs, config);
    db.prepare(`
      UPDATE sessions SET access_token_hash = ?, refresh_token_hash = ?, issued_at = ?, expires_at_ms = ?, refresh_expires_at_ms = ?
      WHERE session_id = ?
    `).run(sha256Hex(next.accessToken), sha256Hex(next.refreshToken), isoAt(nowMs), next.expiresAtMs, next.refreshExpiresAtMs, row.session_id);
    return {
      access_token: next.accessToken,
      refresh_token: next.refreshToken,
      access_expires_at: isoAt(next.expiresAtMs),
      refresh_expires_at: isoAt(next.refreshExpiresAtMs),
    };
  });
}

function insertSessionTokens(nowMs, config) {
  return {
    accessToken: newOpaqueToken(),
    refreshToken: newOpaqueToken(),
    expiresAtMs: nowMs + config.accessTtlMs,
    refreshExpiresAtMs: nowMs + config.refreshTtlMs,
  };
}

export function revokeCurrentSession(db, config, session) {
  const nowMs = config.now();
  withImmediateTransaction(db, () => {
    db.prepare("UPDATE sessions SET revoked_at = ?, revoked_reason = 'logout' WHERE session_id = ? AND revoked_at IS NULL").run(isoAt(nowMs), session.sessionId);
    db.prepare("UPDATE accounts SET last_seen_at_ms = ? WHERE account_id = ?").run(nowMs, session.accountId);
  });
  return { revoked: true };
}

export function linkPlatform(db, config, accountId, input) {
  const provider = String(input.provider ?? "").trim().toLowerCase();
  const externalId = String(input.externalId ?? "").trim();
  if (!PROVIDER_PATTERN.test(provider)) throw new RuleError("invalid_provider", HTTP_BAD_REQUEST, "Provider must be 2-20 lowercase letters, digits or underscores.");
  if (externalId.length === 0 || externalId.length > PLATFORM_EXTERNAL_MAX) throw new RuleError("invalid_external_id", HTTP_BAD_REQUEST, "External id must be 1-128 characters.");
  const linkId = newId("link");
  try {
    db.prepare("INSERT INTO platform_links (link_id, account_id, provider, external_id, created_at) VALUES (?, ?, ?, ?, ?)").run(linkId, accountId, provider, externalId, isoAt(config.now()));
  } catch (error) {
    if (String(error.message).includes("UNIQUE constraint failed: platform_links.provider, platform_links.external_id")) {
      throw new RuleError("platform_already_linked", HTTP_CONFLICT, "That platform identity is already linked to an account.");
    }
    throw error;
  }
  return { link_id: linkId, account_id: accountId, provider, external_id: externalId };
}

export function unlinkPlatform(db, accountId, linkId) {
  const result = db.prepare("DELETE FROM platform_links WHERE link_id = ? AND account_id = ?").run(linkId, accountId);
  if (Number(result.changes) !== 1) throw new RuleError("link_not_found", HTTP_NOT_FOUND, "No such platform link belongs to this account.");
  return { link_removed: true, account_kept: true };
}

export function startRecovery(input) {
  const email = String(input.email ?? "").trim().toLowerCase();
  if (!EMAIL_PATTERN.test(email)) throw new RuleError("invalid_email", HTTP_BAD_REQUEST, "Email address is not valid.");
  return { accepted: true, next_step: "support_verification" };
}
