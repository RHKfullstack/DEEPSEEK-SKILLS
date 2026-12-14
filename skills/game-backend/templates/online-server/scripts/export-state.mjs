#!/usr/bin/env node
/** Owns read-only export of a live SQLite reference database into the game-backend state package. */

import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { DatabaseSync } from "node:sqlite";
import {
  CURRENCIES, OFFLINE_INCOME, SAVE_CURRENT_VERSION, SAVE_MIN_SUPPORTED_VERSION,
} from "../core/rules.mjs";
import { QUEST_CATALOG } from "../core/quests.mjs";
import { AUDIT_FIELD_NAMES, OPERATION_POLICIES } from "../server/operation-policy.mjs";
import { RATE_LIMITS } from "../server/rate-policy.mjs";
import { locateMarker, resolveCodeMarker } from "./source-locator.mjs";

const RATE_LIMIT_SECONDS = 3600;
const VALUE_CREATED_THRESHOLD_MINOR = 100_000;
const OFFLINE_CAP_HITS_THRESHOLD = 6;
const FRAUD_REVIEW_SLA_HOURS = 24;
const PLAYER_CAPACITY = 5000;
const DRAIN_SECONDS = 30;
const COMPENSATION_GOLD_MINOR = 100;
const SESSION_ACCESS_TTL_SECONDS = 900;
const EXIT_USAGE = 2;

function parseArgs(argv) {
  const options = { db: "var/reference.sqlite", out: "backend/state-package.json" };
  for (let index = 0; index < argv.length; index += 1) {
    const flag = argv[index];
    const value = argv[index + 1];
    if (!["--db", "--out", "--build", "--game", "--exported-by"].includes(flag) || value === undefined) {
      console.error("usage: node scripts/export-state.mjs [--db path] [--out path] [--build id] [--game name] [--exported-by name]");
      process.exit(EXIT_USAGE);
    }
    if (flag === "--db") options.db = value;
    if (flag === "--out") options.out = value;
    if (flag === "--build") options.buildId = value;
    if (flag === "--game") options.gameName = value;
    if (flag === "--exported-by") options.exportedBy = value;
    index += 1;
  }
  return options;
}

function rateLocator(action) {
  if (action === "login_attempt") return locateMarker("server/accounts.mjs", 'consumeRateLimit(db, { action: "login_attempt"');
  if (action === "chat") return locateMarker("server/http-server.mjs", 'consumeRateLimit(db, { action: "chat"');
  if (action === "account_create") return locateMarker("server/http-server.mjs", 'consumeRateLimit(db, { action: "account_create"');
  if (action.startsWith("op-admin-correction-")) return locateMarker("scripts/economy-correction.mjs", "consumeRateLimit(db, { action: operationId");
  return locateMarker("server/economy.mjs", "consumeRateLimit(db, { action: operationId");
}

function exportOperations() {
  return OPERATION_POLICIES.map((policy) => {
    const file = policy.sourceFile ?? (policy.operationId === "op-grant-item" ? "server/accounts.mjs" : "server/economy.mjs");
    const handler = locateMarker(file, policy.handlerMarker);
    const idem = locateMarker(file, policy.idemMarker);
    const audit = locateMarker(file, policy.auditMarker);
    return {
      operation_id: policy.operationId,
      kind: policy.kind,
      ...(policy.payment ? { payment: policy.payment } : {}),
      client_sends: [...policy.clientSends],
      decided_by: "server",
      transaction: { boundary: policy.boundary, isolation: policy.isolation, statements: [...policy.statements], lock_order: null },
      guard: { kind: policy.guardKind, statement: policy.guardStatement },
      idempotency: {
        key_source: policy.keySource, scope: policy.scope, unique_constraint: policy.uniqueConstraint,
        replay_response: "stored_response", payload_mismatch: policy.payloadMismatch, code_path: idem,
      },
      audit: { table: "audit_log", fields: [...AUDIT_FIELD_NAMES] },
      code_path: handler,
    };
  });
}

function exportRateLimits() {
  return RATE_LIMITS.map((limit) => ({
    action: limit.action, dimension: limit.dimension, window_seconds: limit.windowSeconds,
    max_per_window: limit.maxPerWindow, enforced_at: "server", on_limit: limit.onLimit, code_path: rateLocator(limit.action),
  }));
}

function exportFraudReviews(db) {
  return db.prepare("SELECT * FROM fraud_reviews ORDER BY reviewed_at, review_id").all().map((row) => ({
    review_id: row.review_id, signal: row.signal, player_ids: JSON.parse(row.player_ids_json),
    evidence_refs: JSON.parse(row.evidence_refs_json), reviewed_at: row.reviewed_at,
    reviewer: row.reviewer, decision: row.decision, note: row.note,
  }));
}

function buildPackage(db, options) {
  const accountsRows = db.prepare("SELECT account_id, display_name, ban_state, created_at FROM accounts ORDER BY created_at, account_id").all();
  const charactersRows = db.prepare("SELECT character_id, account_id, save_version, created_at, upgraded_from, save_updated_at FROM characters ORDER BY account_id").all();
  const walletRows = db.prepare("SELECT account_id, currency, balance_minor FROM wallets").all();
  const accounts = accountsRows.map((account) => {
    const balances = Object.fromEntries(CURRENCIES.map((currency) => [currency.code, 0]));
    for (const wallet of walletRows) if (wallet.account_id === account.account_id) balances[wallet.currency] = Number(wallet.balance_minor);
    return {
      account_id: account.account_id, created_at: account.created_at, ban_state: account.ban_state,
      wallet_owner: true, balances,
      characters: charactersRows.filter((character) => character.account_id === account.account_id).map((character) => ({
        character_id: character.character_id, save_version: Number(character.save_version), created_at: character.created_at,
      })),
    };
  });
  const platformLinks = db.prepare("SELECT link_id, account_id, provider, external_id FROM platform_links ORDER BY link_id").all().map((link) => ({
    link_id: link.link_id, account_id: link.account_id, provider: link.provider, external_id: link.external_id,
    unique_constraint: "uq_platform_link (provider, external_id)",
    unlink: { allowed: true, effect: "link_removed_account_kept", code_path: locateMarker("server/accounts.mjs", "export function unlinkPlatform(") },
  }));
  const auditRows = db.prepare("SELECT * FROM audit_log ORDER BY seq").all();
  for (let index = 0; index < auditRows.length; index += 1) {
    if (Number(auditRows[index].seq) !== index + 1) throw new Error("audit_log sequence is not gapless; refusing to export a broken chain.");
  }
  const currencyMutations = db.prepare("SELECT * FROM currency_mutations ORDER BY account_id, currency, sequence").all().map((row) => ({
    mutation_id: row.mutation_id, account_id: row.account_id, currency: row.currency, sequence: Number(row.sequence),
    delta_minor: Number(row.delta_minor), balance_before_minor: Number(row.balance_before_minor),
    balance_after_minor: Number(row.balance_after_minor), operation_id: row.operation_id, transaction_id: row.transaction_id,
    idempotency_key: row.idempotency_key, audit_id: row.audit_id, at: row.at,
  }));
  const inventoryEvents = db.prepare("SELECT * FROM inventory_events ORDER BY character_id, item_id, sequence").all().map((row) => ({
    event_id: row.event_id, character_id: row.character_id, item_id: row.item_id, sequence: Number(row.sequence),
    delta: Number(row.delta), qty_before: Number(row.qty_before), qty_after: Number(row.qty_after),
    operation_id: row.operation_id, transaction_id: row.transaction_id, idempotency_key: row.idempotency_key,
    audit_id: row.audit_id, at: row.at,
  }));
  const saveRecords = charactersRows.map((row) => ({
    character_id: row.character_id, save_version: Number(row.save_version),
    upgraded_from: row.upgraded_from === null ? null : Number(row.upgraded_from), at: row.save_updated_at,
  }));
  const source = {
    game: options.gameName ?? process.env.GAME_NAME ?? "Aetherfall Reference Online",
    stack: "Node.js 24 reference server + SQLite 3 WAL via node:sqlite; Nakama/PostgreSQL blueprint is not runtime-verified",
    commit: options.buildId ?? process.env.BUILD_ID ?? "online-server-1.0.0",
    captured_at: new Date().toISOString(),
    export_command: `node scripts/export-state.mjs ${process.argv.slice(2).join(" ")}`.trim(),
    exported_by: options.exportedBy ?? process.env.EXPORTED_BY ?? process.env.USERNAME ?? "local-operator",
  };
  const fromSeq = auditRows.length === 0 ? 0 : Number(auditRows[0].seq);
  const toSeq = auditRows.length === 0 ? 0 : Number(auditRows[auditRows.length - 1].seq);
  const questHeroes = db.prepare("SELECT character_id, level, updated_at FROM heroes ORDER BY character_id").all().map((row) => ({
    character_id: row.character_id, level: Number(row.level), updated_at: row.updated_at,
  }));
  const questClocks = db.prepare("SELECT character_id, last_daily_date, last_weekly_monday, updated_at FROM quest_clock ORDER BY character_id").all();
  const questStates = db.prepare("SELECT character_id, quest_id, period_key, progress, claimed_at, updated_at FROM quest_state ORDER BY character_id, quest_id, period_key").all().map((row) => ({
    character_id: row.character_id, quest_id: row.quest_id, period_key: row.period_key,
    progress: Number(row.progress), claimed_at: row.claimed_at, updated_at: row.updated_at,
  }));
  return {
    package_version: 1,
    source,
    currencies: CURRENCIES,
    identity: {
      model: "The account owns the wallet, entitlements and ban state; the character owns inventory and the versioned cloud save, and belongs to exactly one account.",
      accounts,
      platform_links: platformLinks,
      sessions: [{
        kind: "access_and_refresh_session", ttl_seconds: SESSION_ACCESS_TTL_SECONDS, refresh: true,
        rotation: "Refresh rotates both access and refresh tokens in place; the previous refresh token and access token stop resolving, and a second login revokes the first session.",
        client_storage: "memory", revoked_on: ["logout", "ban", "password_change", "second_login", "admin_revoke"],
        code_path: locateMarker("server/accounts.mjs", "function insertSession(db, config, accountId, nowMs)"),
      }],
      recovery: { method: "email_plus_support", security_questions: false, code_path: locateMarker("server/accounts.mjs", "export function startRecovery(") },
    },
    operations: exportOperations(),
    currency_mutations: currencyMutations,
    inventory_events: inventoryEvents,
    save_schema: {
      record_field: "save_version", current_version: SAVE_CURRENT_VERSION, min_supported_version: SAVE_MIN_SUPPORTED_VERSION,
      future_version_policy: "reject",
      migrations: [{
        from: 1, to: 2,
        description: "Add questState and ui defaults to legacy hero saves while preserving heroName and tutorialSeen; saves above version 2 are rejected.",
        reversible: false, code_path: locateMarker("core/rules.mjs", "export function migrateSave(save)"),
      }],
    },
    save_records: saveRecords,
    audit_log: {
      table: "audit_log", insert_only: true, no_update_path: true,
      sequence: { from: fromSeq, to: toSeq, gapless: true },
      rows: auditRows.map((row) => ({
        audit_id: row.audit_id, seq: Number(row.seq), at: row.at, actor: { type: row.actor_type, id: row.actor_id },
        action: row.action, subject: { type: row.subject_type, id: row.subject_id },
        before: row.before_json === null ? null : JSON.parse(row.before_json), after: JSON.parse(row.after_json),
        request_id: row.request_id, code_path: resolveCodeMarker(row.code_path),
      })),
    },
    rate_limits: exportRateLimits(),
    anomaly_rules: [
      {
        rule_id: "ar-value-created", metric: "value_created_minor_per_hour",
        unit: "currency minor units created per account per rolling hour, summed over positive currency_mutations delta_minor",
        threshold: VALUE_CREATED_THRESHOLD_MINOR, window_seconds: RATE_LIMIT_SECONDS, action: "review", owner: "economy-oncall",
      },
      {
        rule_id: "ar-offline-cap-hits", metric: "offline_claims_hitting_cap_per_hour",
        unit: "offline income claims credited at the configured cap per account per hour",
        threshold: OFFLINE_CAP_HITS_THRESHOLD, window_seconds: RATE_LIMIT_SECONDS, action: "log", owner: "economy-oncall",
      },
    ],
    fraud: {
      owner: "game-backend",
      signals: [
        {
          signal: "dupe_grant",
          query: "SELECT account_id, currency, idempotency_key, COUNT(*) AS c FROM currency_mutations GROUP BY account_id, currency, idempotency_key HAVING c > 1 UNION ALL SELECT c.account_id, e.item_id, e.idempotency_key, COUNT(*) FROM inventory_events e JOIN characters c ON c.character_id = e.character_id GROUP BY c.account_id, e.item_id, e.idempotency_key HAVING COUNT(*) > 1",
          threshold: "one group with more than one mutation row for the same idempotency key", action: "review",
        },
        {
          signal: "economy_anomaly",
          query: "SELECT account_id, SUM(delta_minor) AS created_minor FROM currency_mutations WHERE delta_minor > 0 AND at >= :window_start GROUP BY account_id HAVING SUM(delta_minor) > 100000",
          threshold: "positive currency delta above 100000 minor units per account within one hour", action: "review",
        },
      ],
      review_policy: { reviewer_required: true, auto_ban: false, sla_hours: FRAUD_REVIEW_SLA_HOURS },
      reviews: exportFraudReviews(db),
    },
    matchmaking: {
      applicable: false,
      reason: "This idle RPG backend has a leaderboard but no matchmaking queue, lobby or real-time match session.",
    },
    shards: [{ shard_id: "primary", region: "self-hosted-single-node", player_capacity: PLAYER_CAPACITY }],
    handoff: {
      applicable: false,
      reason: "The verified reference topology is one primary SQLite shard with no shard transfer; horizontal multi-region handoff must be implemented before multi-shard deployment.",
    },
    quest_state: {
      model: "Server-authoritative quests: main and achievement keys are permanent, daily keys use the UTC date, weekly keys use the Monday-start UTC date; clock watermarks only move forward and progress is recorded only inside successful server transactions.",
      catalog: QUEST_CATALOG,
      heroes: questHeroes,
      clocks: questClocks,
      states: questStates,
    },
    live_ops: {
      restart_strategy: "rolling replacement of one reference-server container behind the TLS reverse proxy after connection drain",
      drain_seconds: DRAIN_SECONDS,
      rollback_build: "previous immutable container image digest is retained for two releases; the first production deploy must record its baseline digest before traffic is enabled",
      economy_correction: {
        mechanism: "scripted_audited",
        artifact: "node scripts/economy-correction.mjs --db /data/reference.sqlite --request correction.json --ticket <ticket-id> --approver game-operations-lead --dry-run|--apply",
        approver: "operator-asserted CLI label game-operations-lead only; not authenticated. Production must require verified OS/service identity or a signed approval ticket before --apply.",
        approval_authentication: "operator_asserted_label_not_authenticated",
      },
      incident_status: "operator-managed status page on the game domain, linked from the launcher and community channel",
      compensation_policy: `outages longer than 60 minutes affecting the primary shard grant ${COMPENSATION_GOLD_MINOR} gold per affected account through the same scripted, audited correction path with a support ticket reference`,
    },
  };
}

const options = parseArgs(process.argv.slice(2));
const dbPath = resolve(process.cwd(), options.db);
const outPath = resolve(process.cwd(), options.out);
if (!existsSync(dbPath)) {
  console.error(`export-state: database not found: ${dbPath}`);
  process.exit(EXIT_USAGE);
}
const db = new DatabaseSync(dbPath, { readOnly: true });
try {
  const statePackage = buildPackage(db, options);
  mkdirSync(dirname(outPath), { recursive: true });
  writeFileSync(outPath, `${JSON.stringify(statePackage, null, 2)}\n`, "utf8");
  console.log(`exported ${statePackage.identity.accounts.length} accounts, ${statePackage.operations.length} operations, ${statePackage.audit_log.rows.length} audit rows, ${statePackage.currency_mutations.length} currency mutations, ${statePackage.inventory_events.length} inventory events -> ${outPath}`);
} finally {
  db.close();
}
