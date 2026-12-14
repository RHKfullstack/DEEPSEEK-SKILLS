/** Owns versioned cloud-save reads, optimistic writes, future-version refusal and leaderboard queries. */

import {
  LEADERBOARD_WEIGHTS,
  RuleError,
  SAVE_CURRENT_VERSION,
  SAVE_MIN_SUPPORTED_VERSION,
  isPlainObject,
  migrateSave,
  validateCloudSaveData,
} from "../core/rules.mjs";
import { withImmediateTransaction } from "./database.mjs";
import { isoAt } from "./security.mjs";

const HTTP_BAD_REQUEST = 400;
const HTTP_NOT_FOUND = 404;
const HTTP_CONFLICT = 409;
const MAX_LEADERBOARD_LIMIT = 100;
const DEFAULT_LEADERBOARD_LIMIT = 20;

export function loadCloudSave(db, config, session) {
  const nowMs = config.now();
  return withImmediateTransaction(db, () => {
    const row = db.prepare("SELECT save_version, save_json, upgraded_from, save_updated_at FROM characters WHERE character_id = ?").get(session.characterId);
    if (!row) throw new RuleError("character_missing", HTTP_NOT_FOUND, "Character no longer exists.");
    const stored = JSON.parse(row.save_json);
    if (Number(row.save_version) === SAVE_CURRENT_VERSION) {
      return { save_version: Number(row.save_version), upgraded_from: row.upgraded_from, save: stored, updated_at: row.save_updated_at };
    }
    const migrated = migrateSave({ ...stored, save_version: Number(row.save_version) });
    const upgradedFrom = row.upgraded_from ?? migrated.upgradedFrom;
    const at = isoAt(nowMs);
    db.prepare(`
      UPDATE characters SET save_version = ?, save_json = ?, upgraded_from = ?, save_updated_at = ?
      WHERE character_id = ?
    `).run(migrated.save.save_version, JSON.stringify(migrated.save), upgradedFrom, at, session.characterId);
    return { save_version: migrated.save.save_version, upgraded_from: upgradedFrom, save: migrated.save, updated_at: at };
  });
}

export function updateCloudSave(db, config, session, body) {
  if (!isPlainObject(body)) throw new RuleError("invalid_save_request", HTTP_BAD_REQUEST, "Save update must be a JSON object.");
  for (const key of Object.keys(body)) {
    if (key !== "expected_version" && key !== "data") throw new RuleError("invalid_save_request", HTTP_BAD_REQUEST, `Field '${key}' is not accepted by the save endpoint.`);
  }
  const expectedVersion = body.expected_version;
  if (!Number.isInteger(expectedVersion)) throw new RuleError("invalid_save_version", HTTP_BAD_REQUEST, "expected_version must be an integer.");
  if (expectedVersion > SAVE_CURRENT_VERSION) {
    throw new RuleError("future_save_rejected", HTTP_CONFLICT, "A future save version is rejected; this build will not guess at newer fields.", { save_version: expectedVersion, current_version: SAVE_CURRENT_VERSION });
  }
  if (expectedVersion < SAVE_MIN_SUPPORTED_VERSION) {
    throw new RuleError("unsupported_save_version", HTTP_CONFLICT, "This save version is below the supported minimum.", { save_version: expectedVersion, min_supported_version: SAVE_MIN_SUPPORTED_VERSION });
  }
  const data = validateCloudSaveData(body.data ?? {});
  const nowMs = config.now();
  const at = isoAt(nowMs);
  return withImmediateTransaction(db, () => {
    const row = db.prepare("SELECT save_version, save_json, upgraded_from FROM characters WHERE character_id = ?").get(session.characterId);
    if (!row) throw new RuleError("character_missing", HTTP_NOT_FOUND, "Character no longer exists.");
    const currentVersion = Number(row.save_version);
    if (currentVersion !== expectedVersion) {
      throw new RuleError("save_version_conflict", HTTP_CONFLICT, "The cloud save changed since this client read it.", { current_version: currentVersion, expected_version: expectedVersion });
    }
    const existing = JSON.parse(row.save_json);
    const mergedInput = { ...existing, ...data, save_version: expectedVersion };
    const migrated = migrateSave(mergedInput);
    const upgradedFrom = row.upgraded_from ?? migrated.upgradedFrom;
    db.prepare(`
      UPDATE characters SET save_version = ?, save_json = ?, upgraded_from = ?, save_updated_at = ?
      WHERE character_id = ? AND save_version = ?
    `).run(migrated.save.save_version, JSON.stringify(migrated.save), upgradedFrom, at, session.characterId, expectedVersion);
    return { save_version: migrated.save.save_version, upgraded_from: upgradedFrom, save: migrated.save, updated_at: at };
  });
}

export function getLeaderboard(db, requestedLimit) {
  const parsed = requestedLimit === undefined || requestedLimit === null || requestedLimit === "" ? DEFAULT_LEADERBOARD_LIMIT : Number(requestedLimit);
  if (!Number.isInteger(parsed) || parsed < 1 || parsed > MAX_LEADERBOARD_LIMIT) {
    throw new RuleError("invalid_leaderboard_limit", HTTP_BAD_REQUEST, `limit must be an integer from 1 to ${MAX_LEADERBOARD_LIMIT}.`);
  }
  const rows = db.prepare(`
    SELECT c.character_id, a.display_name,
      COALESCE(SUM(CASE WHEN i.item_id = 'sword' THEN i.qty ELSE 0 END), 0) * ? +
      COALESCE(SUM(CASE WHEN i.item_id = 'potion' THEN i.qty ELSE 0 END), 0) * ? +
      COALESCE(SUM(CASE WHEN i.item_id = 'ore' THEN i.qty ELSE 0 END), 0) * ? AS score
    FROM characters c
    JOIN accounts a ON a.account_id = c.account_id
    LEFT JOIN inventory i ON i.character_id = c.character_id
    WHERE a.ban_state = 'active'
    GROUP BY c.character_id, a.display_name, c.created_at
    ORDER BY score DESC, c.created_at ASC, c.character_id ASC
    LIMIT ?
  `).all(LEADERBOARD_WEIGHTS.sword, LEADERBOARD_WEIGHTS.potion, LEADERBOARD_WEIGHTS.ore, parsed);
  return {
    scoring: "server-derived from authoritative inventory; client-supplied scores are never accepted",
    entries: rows.map((row, index) => ({ rank: index + 1, character_id: row.character_id, display_name: row.display_name, score: Number(row.score) })),
  };
}
