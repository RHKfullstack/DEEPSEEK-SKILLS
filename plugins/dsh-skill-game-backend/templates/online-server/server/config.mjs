/** Owns environment parsing and immutable runtime settings for the reference server. */

const DEFAULT_PORT = 8080;
const MAX_PORT = 65_535;
const DEFAULT_HOST = "127.0.0.1";
const DEFAULT_DB_FILE = "var/reference.sqlite";
const ACCESS_TTL_SECONDS = 900;
const REFRESH_TTL_SECONDS = 60 * 60 * 24 * 7;
const INTENT_TTL_SECONDS = 900;
const SESSION_WINDOW_SECONDS = 60;
const MAX_BODY_BYTES = 16 * 1024;
const MILLIS_PER_SECOND = 1000;

export function loadConfig(overrides = {}, env = process.env) {
  const port = Number(overrides.port ?? env.PORT ?? DEFAULT_PORT);
  if (!Number.isInteger(port) || port < 0 || port > MAX_PORT) throw new Error("PORT must be an integer from 0 to 65535.");
  const now = overrides.now ?? (() => Date.now());
  const host = String(overrides.host ?? env.HOST ?? DEFAULT_HOST);
  const dbPath = String(overrides.dbPath ?? env.DB_PATH ?? DEFAULT_DB_FILE);
  const trustProxy = parseFlag(overrides.trustProxy ?? env.TRUST_PROXY);
  return Object.freeze({
    port,
    host,
    dbPath,
    now,
    trustProxy,
    accessTtlMs: ACCESS_TTL_SECONDS * MILLIS_PER_SECOND,
    refreshTtlMs: REFRESH_TTL_SECONDS * MILLIS_PER_SECOND,
    intentTtlMs: INTENT_TTL_SECONDS * MILLIS_PER_SECOND,
    sessionWindowSeconds: SESSION_WINDOW_SECONDS,
    maxBodyBytes: overrides.maxBodyBytes ?? MAX_BODY_BYTES,
    buildId: String(overrides.buildId ?? env.BUILD_ID ?? "online-server-1.0.0"),
    gameName: String(overrides.gameName ?? env.GAME_NAME ?? "Aetherfall Reference Online"),
    exportedBy: String(overrides.exportedBy ?? env.EXPORTED_BY ?? env.USERNAME ?? "local-operator"),
  });
}

function parseFlag(value) {
  return value === true || value === "1" || value === "true";
}
