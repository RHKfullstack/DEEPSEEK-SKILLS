/** Owns the loopback HTTP smoke flow for health, registration, login, server-authoritative quests and restart checks. */

import { randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";
import { request as httpRequest } from "node:http";
import { request as httpsRequest } from "node:https";

const HTTP_OK = 200;
const HTTP_CREATED = 201;
const REQUEST_TIMEOUT_MS = 10_000;
const MAX_RESPONSE_BYTES = 1_000_000;
const EXPECTED_QUEST_COUNT = 12;
const BATTLE_STAGE_ID = 1;
const SMOKE_DISPLAY_NAME = "Ops Smoke";
const CREDENTIAL_BYTES_USER = 8;
const CREDENTIAL_BYTES_PASSWORD = 18;

export class LocalSmokeError extends Error {
  constructor(code, message, details = {}) {
    super(message);
    this.name = "LocalSmokeError";
    this.code = code;
    this.details = details;
  }
}

export function requestJson(baseUrl, {
  method = "GET",
  path = "/healthz",
  headers = {},
  body,
  caPath = null,
  timeoutMs = REQUEST_TIMEOUT_MS,
} = {}) {
  const endpoint = new URL(path, baseUrl.endsWith("/") ? baseUrl : `${baseUrl}/`);
  const payload = body === undefined ? null : Buffer.from(JSON.stringify(body));
  const requestHeaders = { accept: "application/json", ...headers };
  if (payload) {
    requestHeaders["content-type"] = "application/json";
    requestHeaders["content-length"] = String(payload.byteLength);
  }
  const transport = endpoint.protocol === "https:" ? httpsRequest : httpRequest;
  const options = {
    hostname: endpoint.hostname,
    port: endpoint.port || undefined,
    path: `${endpoint.pathname}${endpoint.search}`,
    method,
    headers: requestHeaders,
    timeout: timeoutMs,
  };
  if (endpoint.protocol === "https:" && caPath) options.ca = readFileSync(caPath);
  return new Promise((resolve, reject) => {
    const request = transport(options, (response) => {
      const chunks = [];
      let receivedBytes = 0;
      response.on("data", (chunk) => {
        receivedBytes += chunk.length;
        if (receivedBytes > MAX_RESPONSE_BYTES) {
          request.destroy(new Error("response_too_large"));
          return;
        }
        chunks.push(chunk);
      });
      response.on("end", () => {
        const text = Buffer.concat(chunks).toString("utf8");
        let parsed = null;
        try {
          parsed = JSON.parse(text);
        } catch {
          parsed = null;
        }
        resolve({ status: response.statusCode ?? 0, headers: response.headers, body: parsed });
      });
    });
    request.on("timeout", () => request.destroy(new Error("request_timeout")));
    request.on("error", (error) => reject(new LocalSmokeError("request_failed", `Smoke request failed: ${error.message}`)));
    if (payload) request.write(payload);
    request.end();
  });
}

export async function runServerSmoke({ baseUrl, caPath = null }) {
  const username = `ops_${randomBytes(CREDENTIAL_BYTES_USER).toString("hex")}`;
  const password = `${randomBytes(CREDENTIAL_BYTES_PASSWORD).toString("base64url")}aA1!`;
  const steps = [];
  const call = async (name, { method, path, headers, body, status, evidencePath } = {}) => {
    const response = await requestJson(baseUrl, { method, path, headers, body, caPath });
    steps.push({ name, method, path: evidencePath ?? path, status: response.status, expected_status: status });
    if (response.status !== status) {
      throw new LocalSmokeError("smoke_step_failed", `Smoke step ${name} returned HTTP ${response.status}, expected ${status}.`, { step: name, status: response.status });
    }
    return response.body;
  };
  const health = await call("healthz", { method: "GET", path: "/healthz", status: HTTP_OK });
  if (health?.ok !== true) throw new LocalSmokeError("smoke_step_failed", "Health response did not report ok.", { step: "healthz" });
  const account = await call("register", {
    method: "POST",
    path: "/v1/accounts",
    body: { username, password, displayName: SMOKE_DISPLAY_NAME },
    status: HTTP_CREATED,
  });
  if (!String(account?.account_id ?? "").startsWith("acc-") || !String(account?.character_id ?? "").startsWith("char-")) {
    throw new LocalSmokeError("smoke_step_failed", "Registration did not return account and character ids.", { step: "register" });
  }
  const session = await call("login", { method: "POST", path: "/v1/sessions", body: { username, password }, status: HTTP_OK });
  const accessToken = session?.access_token;
  if (typeof accessToken !== "string" || accessToken.length === 0) {
    throw new LocalSmokeError("smoke_step_failed", "Login did not return an access token.", { step: "login" });
  }
  const auth = { authorization: `Bearer ${accessToken}` };
  const boardBefore = await call("quests_before", { method: "GET", path: "/v1/quests", headers: auth, status: HTTP_OK });
  if (!Array.isArray(boardBefore?.quests) || boardBefore.quests.length !== EXPECTED_QUEST_COUNT) {
    throw new LocalSmokeError("smoke_step_failed", "Quest board did not return the expected server catalogue.", { step: "quests_before" });
  }
  const questBefore = boardBefore.quests.find((quest) => quest.quest_id === "main-first-win");
  if (!questBefore || questBefore.progress !== 0) {
    throw new LocalSmokeError("smoke_step_failed", "Fresh account did not start with zero first-win quest progress.", { step: "quests_before" });
  }
  const intent = await call("create_battle_intent", {
    method: "POST",
    path: "/v1/intents",
    headers: auth,
    body: { kind: "battle_stage", params: { stageId: BATTLE_STAGE_ID } },
    status: HTTP_CREATED,
  });
  if (typeof intent?.request_id !== "string" || intent.request_id.length === 0) {
    throw new LocalSmokeError("smoke_step_failed", "Battle intent did not return a server request id.", { step: "create_battle_intent" });
  }
  const commitPath = `/v1/intents/${encodeURIComponent(intent.request_id)}/commit`;
  const commit = await call("commit_battle_intent", {
    method: "POST",
    path: commitPath,
    headers: auth,
    body: {},
    status: HTTP_OK,
    evidencePath: "/v1/intents/:request_id/commit",
  });
  if (commit?.ok !== true || commit.result?.won !== true || commit.result?.progress_recorded !== true) {
    throw new LocalSmokeError("smoke_step_failed", "Server-authoritative battle commit did not report a recorded win.", { step: "commit_battle_intent" });
  }
  const boardAfter = await call("quests_after", { method: "GET", path: "/v1/quests", headers: auth, status: HTTP_OK });
  const questAfter = boardAfter?.quests?.find((quest) => quest.quest_id === "main-first-win");
  if (!questAfter || questAfter.progress !== questAfter.target || questAfter.claimable !== true) {
    throw new LocalSmokeError("smoke_step_failed", "Server-recorded battle win did not advance the quest board.", { step: "quests_after" });
  }
  return {
    summary: {
      status: "PASSED",
      transport: new URL(baseUrl).protocol.replace(":", ""),
      steps,
      account_created: true,
      login_authenticated: true,
      quest_catalogue_count: boardBefore.quests.length,
      battle_stage: BATTLE_STAGE_ID,
      battle_won: true,
      quest_progress_recorded: true,
      quest_after_battle: {
        quest_id: questAfter.quest_id,
        progress: questAfter.progress,
        target: questAfter.target,
        claimable: questAfter.claimable,
      },
      gold_balance_after_minor: commit.result.gold_balance_after_minor,
      tokens_in_evidence: false,
      credentials_persisted_to_disk: false,
    },
    credentials: {
      username,
      password,
      accountId: account.account_id,
      characterId: account.character_id,
    },
  };
}

export async function verifyExistingLogin({ baseUrl, caPath = null, username, password }) {
  const steps = [];
  const call = async (name, { method, path, headers, body, status } = {}) => {
    const response = await requestJson(baseUrl, { method, path, headers, body, caPath });
    steps.push({ name, method, path, status, expected_status: status });
    if (response.status !== status) {
      throw new LocalSmokeError("smoke_step_failed", `Recovery verification step ${name} returned HTTP ${response.status}.`, { step: name, status: response.status });
    }
    return response.body;
  };
  const health = await call("healthz", { method: "GET", path: "/healthz", status: HTTP_OK });
  if (health?.ok !== true) throw new LocalSmokeError("smoke_step_failed", "Recovered server health check failed.", { step: "healthz" });
  const session = await call("login_existing_account", { method: "POST", path: "/v1/sessions", body: { username, password }, status: HTTP_OK });
  if (typeof session?.access_token !== "string") throw new LocalSmokeError("smoke_step_failed", "Existing account login failed after restore.", { step: "login_existing_account" });
  const board = await call("quests_after_restore", { method: "GET", path: "/v1/quests", headers: { authorization: `Bearer ${session.access_token}` }, status: HTTP_OK });
  const quest = board?.quests?.find((entry) => entry.quest_id === "main-first-win");
  if (!quest || quest.progress !== quest.target || quest.claimable !== true) {
    throw new LocalSmokeError("smoke_step_failed", "Restored account quest progress did not survive the restore.", { step: "quests_after_restore" });
  }
  return {
    status: "PASSED",
    steps,
    existing_account_login: true,
    quest_progress_preserved: true,
    quest_after_restore: { quest_id: quest.quest_id, progress: quest.progress, target: quest.target, claimable: quest.claimable },
    tokens_in_evidence: false,
  };
}
