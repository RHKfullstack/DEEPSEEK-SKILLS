/** Owns the validated, table-backed fraud review CLI for recording immutable reviewer decisions and listing them. */

import { randomUUID } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { fileURLToPath } from "node:url";
import { withImmediateTransaction } from "../server/database.mjs";

const DB_BUSY_TIMEOUT_MS = 5_000;
const DECISIONS = Object.freeze(["no_action", "rollback_grant", "compensation", "account_suspend", "refer_to_legal"]);
const REVIEW_FIELDS = Object.freeze(["review_id", "signal", "player_ids", "evidence_refs", "reviewed_at", "reviewer", "decision", "note"]);
const REVIEW_ID_PATTERN = /^[A-Za-z0-9._:-]{3,80}$/;
const SIGNAL_PATTERN = /^[a-z0-9][a-z0-9_.-]{1,63}$/;
const PLAYER_ID_PATTERN = /^[A-Za-z0-9_.:-]{3,128}$/;
const CONTROL_PATTERN = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/;
const MAX_PLAYER_IDS = 50;
const MAX_EVIDENCE_REFS = 50;
const MAX_REF_LENGTH = 500;
const MIN_REVIEWER_LENGTH = 2;
const MAX_REVIEWER_LENGTH = 80;
const MIN_NOTE_LENGTH = 5;
const MAX_NOTE_LENGTH = 1_000;
const MAX_INPUT_FILE_BYTES = 65_536;
const EXIT_REFUSED = 1;
const EXIT_USAGE = 2;
const USAGE_CODES = new Set(["usage_error", "database_missing", "input_missing"]);
const USAGE = [
  "usage:",
  "  node ops/fraud-review.mjs record --db <sqlite> --input <review.json>",
  "  node ops/fraud-review.mjs record --db <sqlite> --signal <name> --player-ids acc-1,acc-2 --evidence-refs ref-1,ref-2 --reviewer <name> --decision <decision> --note <text> [--review-id <id>] [--reviewed-at <iso>]",
  "  node ops/fraud-review.mjs list --db <sqlite> [--signal <name>] [--decision <decision>] [--player-id <id>]",
].join("\n");

export class FraudReviewError extends Error {
  constructor(code, message, details = {}) {
    super(message);
    this.name = "FraudReviewError";
    this.code = code;
    this.details = details;
  }
}

function isPlainObject(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function normalizeStringArray(value, { field, maxItems, pattern = null, errorCode }) {
  if (!Array.isArray(value) || value.length === 0 || value.length > maxItems) {
    throw new FraudReviewError(errorCode, `${field} must be a non-empty array of at most ${maxItems} entries.`);
  }
  const normalized = value.map((entry) => (typeof entry === "string" ? entry.trim() : ""));
  for (const entry of normalized) {
    if (entry.length === 0 || entry.length > MAX_REF_LENGTH || CONTROL_PATTERN.test(entry)) {
      throw new FraudReviewError(errorCode, `${field} entries must be printable non-empty strings.`);
    }
    if (pattern && !pattern.test(entry)) throw new FraudReviewError(errorCode, `${field} contains a malformed identifier.`);
  }
  if (new Set(normalized).size !== normalized.length) throw new FraudReviewError(errorCode, `${field} must not contain duplicates.`);
  return normalized;
}

export function normalizeFraudReviewInput(input, nowMs = Date.now()) {
  if (!isPlainObject(input)) throw new FraudReviewError("invalid_review", "Fraud review must be a JSON object.");
  for (const key of Object.keys(input)) {
    if (!REVIEW_FIELDS.includes(key)) throw new FraudReviewError("review_field_not_allowed", `Fraud review field '${key}' is not accepted.`);
  }
  const reviewId = input.review_id === undefined || input.review_id === null ? `fr-${randomUUID()}` : String(input.review_id).trim();
  if (!REVIEW_ID_PATTERN.test(reviewId)) throw new FraudReviewError("invalid_review_id", "review_id must match [A-Za-z0-9._:-]{3,80}.");
  const signal = typeof input.signal === "string" ? input.signal.trim() : "";
  if (!SIGNAL_PATTERN.test(signal)) throw new FraudReviewError("invalid_signal", "signal must be 2-64 lowercase letters, digits, dots, underscores or dashes.");
  const playerIds = normalizeStringArray(input.player_ids, { field: "player_ids", maxItems: MAX_PLAYER_IDS, pattern: PLAYER_ID_PATTERN, errorCode: "invalid_player_ids" });
  const evidenceRefs = normalizeStringArray(input.evidence_refs, { field: "evidence_refs", maxItems: MAX_EVIDENCE_REFS, errorCode: "invalid_evidence_refs" });
  let reviewedAtMs = nowMs;
  if (input.reviewed_at !== undefined && input.reviewed_at !== null && input.reviewed_at !== "") {
    reviewedAtMs = typeof input.reviewed_at === "string" ? Date.parse(input.reviewed_at) : NaN;
  }
  if (!Number.isFinite(reviewedAtMs)) throw new FraudReviewError("invalid_reviewed_at", "reviewed_at must be a valid ISO-8601 timestamp.");
  const reviewer = typeof input.reviewer === "string" ? input.reviewer.trim() : "";
  if (reviewer.length < MIN_REVIEWER_LENGTH || reviewer.length > MAX_REVIEWER_LENGTH || CONTROL_PATTERN.test(reviewer)) {
    throw new FraudReviewError("invalid_reviewer", `reviewer must contain ${MIN_REVIEWER_LENGTH}-${MAX_REVIEWER_LENGTH} printable characters.`);
  }
  if (!DECISIONS.includes(input.decision)) {
    throw new FraudReviewError("invalid_decision", `decision must be one of: ${DECISIONS.join(", ")}.`);
  }
  const note = typeof input.note === "string" ? input.note.trim() : "";
  if (note.length < MIN_NOTE_LENGTH || note.length > MAX_NOTE_LENGTH || CONTROL_PATTERN.test(note)) {
    throw new FraudReviewError("invalid_note", `note must contain ${MIN_NOTE_LENGTH}-${MAX_NOTE_LENGTH} printable characters.`);
  }
  return {
    review_id: reviewId,
    signal,
    player_ids: playerIds,
    evidence_refs: evidenceRefs,
    reviewed_at: new Date(reviewedAtMs).toISOString(),
    reviewer,
    decision: input.decision,
    note,
  };
}

function openReviewDatabase(dbPath, readOnly) {
  const absolutePath = resolve(process.cwd(), String(dbPath));
  if (!existsSync(absolutePath)) throw new FraudReviewError("database_missing", "Fraud review database was not found.");
  const db = new DatabaseSync(absolutePath, readOnly ? { readOnly: true } : {});
  db.exec(`PRAGMA busy_timeout = ${DB_BUSY_TIMEOUT_MS};`);
  const table = db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'fraud_reviews'").get();
  if (!table) {
    db.close();
    throw new FraudReviewError("schema_outdated", "Database has no fraud_reviews table; initialize the reference schema first.");
  }
  return db;
}

function rowToReview(row) {
  return {
    review_id: row.review_id,
    signal: row.signal,
    player_ids: JSON.parse(row.player_ids_json),
    evidence_refs: JSON.parse(row.evidence_refs_json),
    reviewed_at: row.reviewed_at,
    reviewer: row.reviewer,
    decision: row.decision,
    note: row.note,
  };
}

function sameReview(left, right) {
  return left.signal === right.signal
    && left.reviewed_at === right.reviewed_at
    && left.reviewer === right.reviewer
    && left.decision === right.decision
    && left.note === right.note
    && JSON.stringify(left.player_ids) === JSON.stringify(right.player_ids)
    && JSON.stringify(left.evidence_refs) === JSON.stringify(right.evidence_refs);
}

export function recordFraudReview({ dbPath, input, nowMs = Date.now() }) {
  const review = normalizeFraudReviewInput(input, nowMs);
  const db = openReviewDatabase(dbPath, false);
  try {
    return withImmediateTransaction(db, () => {
      const existingRow = db.prepare("SELECT * FROM fraud_reviews WHERE review_id = ?").get(review.review_id);
      if (existingRow) {
        const existing = rowToReview(existingRow);
        if (!sameReview(existing, review)) {
          throw new FraudReviewError("review_id_conflict", "This review_id is already recorded with different contents.", { review_id: review.review_id });
        }
        return { ok: true, status: "already_recorded", duplicate: true, writes: { fraud_reviews: 0 }, review: existing };
      }
      db.prepare(`
        INSERT INTO fraud_reviews (review_id, signal, player_ids_json, evidence_refs_json, reviewed_at, reviewer, decision, note)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?)
      `).run(
        review.review_id, review.signal, JSON.stringify(review.player_ids), JSON.stringify(review.evidence_refs),
        review.reviewed_at, review.reviewer, review.decision, review.note,
      );
      return { ok: true, status: "recorded", duplicate: false, writes: { fraud_reviews: 1 }, review };
    });
  } finally {
    db.close();
  }
}

export function listFraudReviews({ dbPath, filters = {} }) {
  for (const key of Object.keys(filters)) {
    if (!["signal", "decision", "playerId"].includes(key)) throw new FraudReviewError("usage_error", `Unsupported review filter '${key}'.`);
  }
  if (filters.decision !== undefined && !DECISIONS.includes(filters.decision)) {
    throw new FraudReviewError("usage_error", `Filter decision must be one of: ${DECISIONS.join(", ")}.`);
  }
  if (filters.signal !== undefined && !SIGNAL_PATTERN.test(String(filters.signal))) throw new FraudReviewError("usage_error", "Filter signal is malformed.");
  if (filters.playerId !== undefined && !PLAYER_ID_PATTERN.test(String(filters.playerId))) throw new FraudReviewError("usage_error", "Filter playerId is malformed.");
  const db = openReviewDatabase(dbPath, true);
  try {
    const clauses = [];
    const parameters = [];
    if (filters.signal !== undefined) {
      clauses.push("signal = ?");
      parameters.push(filters.signal);
    }
    if (filters.decision !== undefined) {
      clauses.push("decision = ?");
      parameters.push(filters.decision);
    }
    if (filters.playerId !== undefined) {
      clauses.push("EXISTS (SELECT 1 FROM json_each(fraud_reviews.player_ids_json) WHERE json_each.value = ?)");
      parameters.push(filters.playerId);
    }
    const where = clauses.length > 0 ? ` WHERE ${clauses.join(" AND ")}` : "";
    const rows = db.prepare(`SELECT * FROM fraud_reviews${where} ORDER BY reviewed_at, review_id`).all(...parameters);
    const reviews = rows.map(rowToReview);
    return { ok: true, count: reviews.length, reviews };
  } finally {
    db.close();
  }
}

function parseFlags(argv) {
  const options = {};
  for (let index = 0; index < argv.length; index += 1) {
    const flag = argv[index];
    if (flag === "--help") return null;
    if (!flag.startsWith("--")) throw new FraudReviewError("usage_error", `Unexpected argument '${flag}'. ${USAGE}`);
    const value = argv[index + 1];
    if (value === undefined) throw new FraudReviewError("usage_error", `Flag ${flag} requires a value. ${USAGE}`);
    if (Object.hasOwn(options, flag.slice(2))) throw new FraudReviewError("usage_error", `Flag ${flag} was supplied more than once.`);
    options[flag.slice(2)] = value;
    index += 1;
  }
  return options;
}

function assertOnly(options, allowed) {
  for (const key of Object.keys(options)) {
    if (!allowed.includes(key)) throw new FraudReviewError("usage_error", `Unknown flag --${key}. ${USAGE}`);
  }
}

function splitList(value) {
  return typeof value === "string" ? value.split(",").map((item) => item.trim()).filter((item) => item.length > 0) : [];
}

function readReviewInput(path) {
  const absolutePath = resolve(process.cwd(), String(path ?? ""));
  if (!path || !existsSync(absolutePath)) throw new FraudReviewError("input_missing", "Fraud review input file was not found.");
  const bytes = readFileSync(absolutePath);
  if (bytes.byteLength > MAX_INPUT_FILE_BYTES) throw new FraudReviewError("usage_error", "Fraud review input file is too large.");
  try {
    return JSON.parse(bytes.toString("utf8"));
  } catch {
    throw new FraudReviewError("usage_error", "Fraud review input file is not valid JSON.");
  }
}

export function parseFraudCliArgs(argv) {
  const [command, ...rest] = argv;
  if (!command || command === "--help" || command === "help") return { help: true };
  const options = parseFlags(rest);
  if (options === null) return { help: true };
  if (command === "record") {
    assertOnly(options, ["db", "input", "review-id", "signal", "player-ids", "evidence-refs", "reviewed-at", "reviewer", "decision", "note"]);
    if (!options.db) throw new FraudReviewError("usage_error", `record requires --db. ${USAGE}`);
    if (options.input) {
      const inputOnly = ["db", "input"];
      for (const key of Object.keys(options)) if (!inputOnly.includes(key)) throw new FraudReviewError("usage_error", "--input cannot be combined with individual review fields.");
      return { command, dbPath: options.db, input: readReviewInput(options.input) };
    }
    return {
      command,
      dbPath: options.db,
      input: {
        review_id: options["review-id"],
        signal: options.signal,
        player_ids: splitList(options["player-ids"]),
        evidence_refs: splitList(options["evidence-refs"]),
        reviewed_at: options["reviewed-at"],
        reviewer: options.reviewer,
        decision: options.decision,
        note: options.note,
      },
    };
  }
  if (command === "list") {
    assertOnly(options, ["db", "signal", "decision", "player-id"]);
    if (!options.db) throw new FraudReviewError("usage_error", `list requires --db. ${USAGE}`);
    return {
      command,
      dbPath: options.db,
      filters: { signal: options.signal, decision: options.decision, playerId: options["player-id"] },
    };
  }
  throw new FraudReviewError("usage_error", `Unknown command '${command}'. ${USAGE}`);
}

export function main(argv = process.argv.slice(2)) {
  try {
    const parsed = parseFraudCliArgs(argv);
    if (parsed.help) {
      console.log(USAGE);
      return 0;
    }
    const result = parsed.command === "record"
      ? recordFraudReview({ dbPath: parsed.dbPath, input: parsed.input })
      : listFraudReviews({ dbPath: parsed.dbPath, filters: parsed.filters });
    console.log(JSON.stringify(result, null, 2));
    return 0;
  } catch (error) {
    const code = error?.code ?? "fraud_review_failed";
    const payload = { ok: false, error: { code, message: error?.message ?? "Fraud review command failed." } };
    console.error(JSON.stringify(payload, null, 2));
    return USAGE_CODES.has(code) ? EXIT_USAGE : EXIT_REFUSED;
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  process.exitCode = main();
}
