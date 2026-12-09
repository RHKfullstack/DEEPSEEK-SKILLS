#!/usr/bin/env node
/**
 * preview-gate — verifies a live-preview approval record.
 *
 * The record is data, not prose. This checker proves four things it can prove:
 *   1. the preview URL is local, carries an explicit port, and answers at the
 *      status the record claims (live HTTP GET, both stages);
 *   2. the screenshot named by the record exists inside the record directory,
 *      is a real image, is large enough to be a capture, its dimensions match
 *      the claim, and its bytes hash to the declared sha256;
 *   3. the diff artifact exists, its size matches `diffStat`, and every declared
 *      path appears in it;
 *   4. at ship stage the approval names a person, carries an ISO timestamp, the
 *      verbatim quote contains an approval token and no negation, the decision
 *      happened after the screenshot, and the artifact hash approved is the
 *      artifact hash on disk now.
 *
 * It cannot prove a human looked, or that the screenshot shows that URL. Those
 * limits are stated in SKILL.md and must not be papered over.
 *
 * Usage
 *   node preview-gate.mjs hash <file>
 *   node preview-gate.mjs <record.json> [--stage preview|ship] [--offline] [--json] [--verbose]
 *
 * Exit codes
 *   0  record passes for the requested stage
 *   1  gate failure (every failure is printed with a stable code)
 *   2  cannot evaluate (usage error, unreadable record, invalid JSON)
 */

import { createHash } from "node:crypto";
import { readFileSync, statSync, realpathSync } from "node:fs";
import { dirname, isAbsolute, relative, resolve } from "node:path";

const VERSION = "1.0.0";

const failures = [];
const warnings = [];
const notes = [];

const fail = (code, field, message) => failures.push({ code, field, message });
const warn = (code, field, message) => warnings.push({ code, field, message });
const note = (message) => notes.push(message);

const STAGES = new Set(["preview", "ship"]);

// ---------------------------------------------------------------------------
// field helpers
// ---------------------------------------------------------------------------

const PLACEHOLDER_EXACT = new Set([
  "n/a", "na", "tbd", "tbc", "todo", "fixme", "unknown", "xxx", "...", "…",
  "?", "-", "--", "none", "null", "undefined", "placeholder", "changeme",
  "lorem ipsum", "jane doe", "john doe", "replace me",
]);
const PLACEHOLDER_RE = /(^|[^a-z])(todo|tbd|tbc|fixme|changeme|placeholder|lorem ipsum)([^a-z]|$)/i;

function isPlaceholder(value) {
  const t = value.trim().toLowerCase();
  return PLACEHOLDER_EXACT.has(t) || PLACEHOLDER_RE.test(t) || /^<.*>$/.test(t) || t.startsWith("replace me");
}

function needObject(parent, key, label) {
  const v = parent?.[key];
  if (v === null || typeof v !== "object" || Array.isArray(v)) {
    fail("E_SHAPE", label, "missing or not an object");
    return null;
  }
  return v;
}

function needText(obj, key, label, { min = 1, max = 4000 } = {}) {
  const v = obj?.[key];
  if (typeof v !== "string" || v.trim() === "") {
    fail("E_FIELD", label, "missing or empty");
    return null;
  }
  const s = v.trim();
  if (s.length < min) {
    fail("E_FIELD", label, `shorter than the ${min}-character floor`);
    return null;
  }
  if (s.length > max) fail("E_FIELD", label, `longer than the ${max}-character ceiling`);
  if (isPlaceholder(s)) {
    fail("E_PLACEHOLDER", label, `is a placeholder value ("${s}")`);
    return null;
  }
  return s;
}

function needArray(obj, key, label, { min = 1, max = 64 } = {}) {
  const v = obj?.[key];
  if (!Array.isArray(v)) {
    fail("E_SHAPE", label, "missing or not an array");
    return null;
  }
  if (v.length < min) fail("E_SHAPE", label, `needs at least ${min} entr${min === 1 ? "y" : "ies"}`);
  if (v.length > max) fail("E_SHAPE", label, `has more than ${max} entries`);
  return v;
}

function needInt(obj, key, label, { min = 0, max = Number.MAX_SAFE_INTEGER } = {}) {
  const v = obj?.[key];
  if (typeof v !== "number" || !Number.isInteger(v)) {
    fail("E_FIELD", label, "missing or not an integer");
    return null;
  }
  if (v < min || v > max) {
    fail("E_FIELD", label, `is ${v}, outside ${min}..${max}`);
    return null;
  }
  return v;
}

const ISO_RE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,9})?(?:Z|[+-]\d{2}:\d{2})$/;

function needIso(obj, key, label) {
  const s = needText(obj, key, label, { min: 20, max: 40 });
  if (!s) return null;
  if (!ISO_RE.test(s)) {
    fail("E_TIME", label, `is not ISO-8601 with an offset ("${s}")`);
    return null;
  }
  const t = Date.parse(s);
  if (Number.isNaN(t)) {
    fail("E_TIME", label, `does not parse as a time ("${s}")`);
    return null;
  }
  return t;
}

const SHA_RE = /^[a-f0-9]{64}$/;

function needSha(obj, key, label) {
  const s = needText(obj, key, label, { min: 64, max: 64 });
  if (!s) return null;
  const lower = s.toLowerCase();
  if (!SHA_RE.test(lower)) {
    fail("E_HASH_FORMAT", label, "is not a 64-character hex sha256");
    return null;
  }
  return lower;
}

// ---------------------------------------------------------------------------
// filesystem helpers
// ---------------------------------------------------------------------------

function realOrSelf(p) {
  try {
    return realpathSync(p);
  } catch {
    return p;
  }
}

function inside(baseDir, relPath, label) {
  if (typeof relPath !== "string" || relPath.trim() === "") {
    fail("E_FIELD", label, "missing path");
    return null;
  }
  const declared = relPath.trim();
  if (declared.length > 400) {
    fail("E_FIELD", label, "path is longer than 400 characters");
    return null;
  }
  const abs = resolve(baseDir, declared);
  const logical = relative(baseDir, abs);
  if (logical === "" || logical.startsWith("..") || isAbsolute(logical)) {
    fail("E_PATH_ESCAPE", label, `"${declared}" resolves outside the record directory`);
    return null;
  }
  const realBase = realOrSelf(baseDir);
  const realAbs = realOrSelf(abs);
  const realRel = relative(realBase, realAbs);
  if (realRel.startsWith("..") || isAbsolute(realRel)) {
    fail("E_PATH_ESCAPE", label, `"${declared}" escapes the record directory through a link`);
    return null;
  }
  return abs;
}

function requireFile(abs, label, { minBytes = 1, missingCode = "E_FILE_MISSING", smallCode = "E_FILE_SMALL" } = {}) {
  if (!abs) return null;
  let st;
  try {
    st = statSync(abs);
  } catch {
    fail(missingCode, label, `does not exist: ${abs}`);
    return null;
  }
  if (!st.isFile()) {
    fail(missingCode, label, `is not a regular file: ${abs}`);
    return null;
  }
  if (st.size < minBytes) {
    fail(smallCode, label, `is ${st.size} bytes, below the ${minBytes}-byte floor: ${abs}`);
    return null;
  }
  return st;
}

function sha256File(abs) {
  return createHash("sha256").update(readFileSync(abs)).digest("hex");
}

const short = (sha) => `${sha.slice(0, 12)}…`;

// ---------------------------------------------------------------------------
// screenshot
// ---------------------------------------------------------------------------

const IMAGE_EXT = { ".png": "png", ".jpg": "jpeg", ".jpeg": "jpeg", ".webp": "webp" };

function sniff(buf) {
  if (buf.length >= 8 && buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47) return "png";
  if (buf.length >= 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return "jpeg";
  if (buf.length >= 12 && buf.toString("ascii", 0, 4) === "RIFF" && buf.toString("ascii", 8, 12) === "WEBP") return "webp";
  return "unknown";
}

function checkScreenshot(rec, baseDir) {
  const shot = needObject(rec, "screenshot", "screenshot");
  if (!shot) return null;

  const declaredPath = needText(shot, "path", "screenshot.path", { max: 400 });
  const declaredSha = needSha(shot, "sha256", "screenshot.sha256");
  const width = needInt(shot, "width", "screenshot.width", { min: 320, max: 20000 });
  const height = needInt(shot, "height", "screenshot.height", { min: 200, max: 20000 });
  const capturedAt = needIso(shot, "capturedAt", "screenshot.capturedAt");
  needText(shot, "tool", "screenshot.tool", { max: 120 });

  if (capturedAt !== null && capturedAt > Date.now() + 5 * 60 * 1000) {
    fail("E_TIME_FUTURE", "screenshot.capturedAt", "is in the future");
  }

  const abs = declaredPath ? inside(baseDir, declaredPath, "screenshot.path") : null;
  const st = requireFile(abs, "screenshot.path", {
    minBytes: 1024,
    missingCode: "E_SCREENSHOT_MISSING",
    smallCode: "E_SCREENSHOT_SMALL",
  });
  if (!st) return { capturedAt };

  const dot = declaredPath.lastIndexOf(".");
  const ext = dot > declaredPath.lastIndexOf("/") && dot > declaredPath.lastIndexOf("\\") ? declaredPath.slice(dot).toLowerCase() : "";
  const expected = IMAGE_EXT[ext];
  if (!expected) {
    fail("E_SCREENSHOT_FORMAT", "screenshot.path", `"${ext}" is not a png/jpg/jpeg/webp capture`);
    return { capturedAt };
  }

  const buf = readFileSync(abs);
  const actual = sniff(buf);
  if (actual !== expected) {
    fail(
      "E_SCREENSHOT_FORMAT",
      "screenshot.path",
      `is named ${ext} but the bytes are ${actual === "unknown" ? "not an image" : actual}`,
    );
    return { capturedAt };
  }

  if (expected === "png" && buf.length >= 24) {
    const pngWidth = buf.readUInt32BE(16);
    const pngHeight = buf.readUInt32BE(20);
    if ((width && pngWidth !== width) || (height && pngHeight !== height)) {
      fail(
        "E_SCREENSHOT_SIZE",
        "screenshot.width/height",
        `declared ${width}x${height} but the PNG is ${pngWidth}x${pngHeight}`,
      );
    }
  }

  const actualSha = sha256File(abs);
  if (declaredSha && actualSha !== declaredSha) {
    fail(
      "E_SCREENSHOT_HASH",
      "screenshot.sha256",
      `declared ${short(declaredSha)} but the file on disk is ${short(actualSha)}`,
    );
  }
  note(`screenshot ${width}x${height} ${st.size} bytes sha256:${short(actualSha)}`);
  return { capturedAt, sha: actualSha };
}

// ---------------------------------------------------------------------------
// change + diff artifact
// ---------------------------------------------------------------------------

const KINDS = new Set(["ui", "api", "cli", "migration", "docs", "config"]);
const UI_EXT_RE = /\.(tsx|jsx|vue|svelte|astro|html|css|scss|sass|less|blade\.php)$/i;
const DOC_EXT_RE = /\.(md|mdx|txt|json|ya?ml|toml|ini|cfg|conf|env|rst|adoc)$/i;

function checkChange(rec, baseDir) {
  const change = needObject(rec, "change", "change");
  if (!change) return null;

  const kind = needText(change, "kind", "change.kind", { max: 20 });
  if (kind && !KINDS.has(kind)) {
    fail("E_KIND", "change.kind", `"${kind}" is not one of ${[...KINDS].join(", ")}`);
  }
  needText(change, "summary", "change.summary", { min: 12, max: 400 });

  const diffStat = needObject(change, "diffStat", "change.diffStat");
  const statFiles = needInt(diffStat, "files", "change.diffStat.files", { min: 1, max: 5000 });
  const statIns = needInt(diffStat, "insertions", "change.diffStat.insertions", { min: 0 });
  const statDel = needInt(diffStat, "deletions", "change.diffStat.deletions", { min: 0 });

  const pathsRaw = needArray(change, "paths", "change.paths", { min: 1, max: 500 });
  const paths = [];
  if (pathsRaw) {
    for (const [i, p] of pathsRaw.entries()) {
      if (typeof p !== "string" || p.trim() === "") {
        fail("E_FIELD", `change.paths[${i}]`, "is not a non-empty string");
        continue;
      }
      if (p.length > 400) fail("E_FIELD", `change.paths[${i}]`, "is longer than 400 characters");
      paths.push(p.trim().replace(/\\/g, "/"));
    }
    if (statFiles !== null && paths.length !== statFiles) {
      fail(
        "E_DIFFSTAT",
        "change.paths",
        `lists ${paths.length} path(s) but diffStat.files says ${statFiles} — the blast radius must be complete`,
      );
    }
  }

  const artifact = needObject(change, "artifact", "change.artifact");
  let artifactSha = null;
  let artifactText = null;
  let artifactExt = "";
  if (artifact) {
    const declaredPath = needText(artifact, "path", "change.artifact.path", { max: 400 });
    const declaredSha = needSha(artifact, "sha256", "change.artifact.sha256");
    const abs = declaredPath ? inside(baseDir, declaredPath, "change.artifact.path") : null;
    const st = requireFile(abs, "change.artifact.path", { minBytes: 1 });
    if (st && abs) {
      artifactExt = declaredPath.slice(declaredPath.lastIndexOf(".")).toLowerCase();
      artifactSha = sha256File(abs);
      if (declaredSha && artifactSha !== declaredSha) {
        fail(
          "E_ARTIFACT_HASH",
          "change.artifact.sha256",
          `declared ${short(declaredSha)} but the file on disk is ${short(artifactSha)}`,
        );
      }
      const buf = readFileSync(abs);
      // strip a UTF-8 BOM: a Windows shell redirect can prepend one, and a BOM
      // on the first `diff --git` line would silently lose a file from the count
      const text = buf.toString("utf8").replace(/^\uFEFF/, "");
      const looksLikeDiff = [".diff", ".patch"].includes(artifactExt) || text.startsWith("diff --git");
      if (looksLikeDiff) {
        artifactText = text;
        checkDiffText(artifactText, { statFiles, statIns, statDel, paths });
      } else {
        warn(
          "W_ARTIFACT_UNPARSED",
          "change.artifact.path",
          `"${artifactExt || "no extension"}" is not parsed as a diff — path/diffStat consistency is unchecked`,
        );
      }
      note(`artifact ${artifactExt || "file"} ${st.size} bytes sha256:${short(artifactSha)}`);
    }
  }

  // docs/config must not hide a source change
  if (kind === "docs" || kind === "config") {
    const nonDoc = paths.filter((p) => !DOC_EXT_RE.test(p));
    if (nonDoc.length) {
      fail(
        "E_KIND_PATHS",
        "change.paths",
        `kind "${kind}" but the change touches ${nonDoc.slice(0, 3).join(", ")} — that is not a documentary change`,
      );
    }
  }
  if (kind !== "docs" && kind !== "config") {
    const looksDoc = paths.every((p) => DOC_EXT_RE.test(p)) && paths.length > 0;
    if (looksDoc && kind === "ui") {
      fail("E_KIND_PATHS", "change.kind", `"ui" but no path looks like a rendered surface (${paths[0]})`);
    }
  }

  return { kind, artifactSha };
}

function checkDiffText(text, { statFiles, statIns, statDel, paths }) {
  if (!text.includes("diff --git")) {
    fail("E_DIFF_EMPTY", "change.artifact.path", "is a .diff but contains no `diff --git` section");
    return;
  }
  let files = 0;
  let ins = 0;
  let del = 0;
  for (const line of text.split("\n")) {
    if (line.startsWith("diff --git ")) {
      files += 1;
      continue;
    }
    if (line.startsWith("+++") || line.startsWith("---") || line.startsWith("@@")) continue;
    if (line.startsWith("+")) ins += 1;
    else if (line.startsWith("-")) del += 1;
  }
  if (statFiles !== null && files !== statFiles) {
    fail("E_DIFFSTAT", "change.diffStat.files", `the diff contains ${files} file(s), the record says ${statFiles}`);
  }
  if ((statIns !== null && ins !== statIns) || (statDel !== null && del !== statDel)) {
    fail(
      "E_DIFFSTAT",
      "change.diffStat.insertions/deletions",
      `the diff counts +${ins}/-${del}, the record says +${statIns}/-${statDel}`,
    );
  }
  const missing = paths.filter((p) => !text.includes(`a/${p}`) && !text.includes(`b/${p}`) && !text.includes(p));
  if (missing.length) {
    fail(
      "E_DIFF_PATHS",
      "change.paths",
      `declared but absent from the diff: ${missing.slice(0, 4).join(", ")}`,
    );
  }
}

// ---------------------------------------------------------------------------
// preview (URL, served command, build id, data source)
// ---------------------------------------------------------------------------

const LOCAL_HOSTS = new Set(["127.0.0.1", "localhost", "::1", "[::1]"]);
const DATA_SOURCES = new Set(["fixtures", "synthetic", "none"]);
const PROD_DATA = new Set(["production", "prod", "live", "real", "copy", "dump", "backup"]);

function checkPreview(rec) {
  const preview = needObject(rec, "preview", "preview");
  if (!preview) return null;

  const urlText = needText(preview, "url", "preview.url", { max: 500 });
  let url = null;
  if (urlText) {
    try {
      url = new URL(urlText);
    } catch {
      fail("E_URL_FORMAT", "preview.url", `is not a URL ("${urlText}")`);
    }
    if (url) {
      if (!/^https?:$/.test(url.protocol)) {
        fail("E_URL_FORMAT", "preview.url", `scheme "${url.protocol}" is not http/https`);
      }
      const host = url.hostname.toLowerCase();
      if (host === "0.0.0.0") {
        fail(
          "E_URL_LAN",
          "preview.url",
          "binds 0.0.0.0 — the preview is on the LAN; rebind 127.0.0.1 and re-serve",
        );
      } else if (!LOCAL_HOSTS.has(host)) {
        fail("E_URL_HOST", "preview.url", `host "${host}" is not loopback — a preview must be 127.0.0.1/localhost`);
      }
      if (!url.port) {
        fail("E_URL_PORT", "preview.url", "has no explicit port — the owner cannot open a URL you did not pin");
      } else {
        const port = Number(url.port);
        if (!Number.isInteger(port) || port < 1024 || port > 65535) {
          fail("E_URL_PORT", "preview.url", `port ${url.port} is outside 1024..65535`);
        }
      }
    }
  }

  needText(preview, "servedBy", "preview.servedBy", { max: 500 });
  const servedAt = needIso(preview, "servedAt", "preview.servedAt");
  if (servedAt !== null && servedAt > Date.now() + 5 * 60 * 1000) {
    fail("E_TIME_FUTURE", "preview.servedAt", "is in the future");
  }
  needText(preview, "buildId", "preview.buildId", { min: 3, max: 120 });

  const status = needInt(preview, "statusCode", "preview.statusCode", { min: 100, max: 599 });
  if (status !== null && (status < 200 || status >= 400)) {
    fail("E_STATUS", "preview.statusCode", `is ${status} — the page the owner opens must be 2xx/3xx, not an error or redirect page`);
  }

  const source = needText(preview, "dataSource", "preview.dataSource", { max: 40 });
  if (source) {
    const s = source.toLowerCase();
    if (PROD_DATA.has(s)) {
      fail(
        "E_PRODUCTION_DATA",
        "preview.dataSource",
        `is "${source}" — production data in a disposable preview is a data-escape, seed fixtures instead`,
      );
    } else if (!DATA_SOURCES.has(s)) {
      fail("E_DATASOURCE", "preview.dataSource", `"${source}" is not one of ${[...DATA_SOURCES].join(", ")}`);
    }
  }

  return { url, urlText, servedAt, status };
}

// ---------------------------------------------------------------------------
// review material
// ---------------------------------------------------------------------------

function checkReview(rec) {
  const review = needObject(rec, "review", "review");
  if (!review) return;

  const clickPath = needArray(review, "clickPath", "review.clickPath", { min: 2, max: 8 });
  if (clickPath) {
    for (const [i, step] of clickPath.entries()) {
      if (typeof step !== "string" || step.trim() === "") {
        fail("E_FIELD", `review.clickPath[${i}]`, "is not a non-empty string");
      } else if (isPlaceholder(step)) {
        fail("E_PLACEHOLDER", `review.clickPath[${i}]`, `is a placeholder ("${step.trim()}")`);
      }
    }
  }

  const criteria = needArray(review, "acceptanceCriteria", "review.acceptanceCriteria", { min: 1, max: 40 });
  let partial = false;
  if (criteria) {
    for (const [i, c] of criteria.entries()) {
      if (c === null || typeof c !== "object" || Array.isArray(c)) {
        fail("E_SHAPE", `review.acceptanceCriteria[${i}]`, "is not an object");
        continue;
      }
      const text = needText(c, "criterion", `review.acceptanceCriteria[${i}].criterion`, { max: 400 });
      const result = needText(c, "result", `review.acceptanceCriteria[${i}].result`, { max: 20 });
      if (result && !["met", "partial", "not-met"].includes(result)) {
        fail("E_CRITERION", `review.acceptanceCriteria[${i}].result`, `"${result}" is not met/partial/not-met`);
      }
      if (result === "not-met") {
        fail(
          "E_CRITERION_NOT_MET",
          `review.acceptanceCriteria[${i}]`,
          `"${text ?? "criterion"}" is not met — a preview that fails its own criteria is not approvable`,
        );
      }
      if (result === "partial") partial = true;
    }
  }

  const gaps = needArray(review, "knownGaps", "review.knownGaps", { min: 0, max: 40 });
  if (gaps) {
    for (const [i, g] of gaps.entries()) {
      if (typeof g !== "string" || g.trim() === "") {
        fail("E_FIELD", `review.knownGaps[${i}]`, "is not a non-empty string");
      }
    }
    if (partial && gaps.length === 0) {
      fail(
        "E_GAPS_MISSING",
        "review.knownGaps",
        "a criterion is partial but no gap is named — the owner is being asked to approve around an unknown",
      );
    }
  }
}

// ---------------------------------------------------------------------------
// approval — the record the skill is built on
// ---------------------------------------------------------------------------

const APPROVAL_TOKENS =
  /(^|[^a-z])(approved|approve|go ahead|go|ship it|ship|ok na|okay|ok|lgtm|proceed|yes|sige|push|deploy)([^a-z]|$)/i;
const NEGATIONS =
  /(^|[^a-z])(not|no|never|dont|don't|doesn't|isn't|aint|hold|wait|stop|change|revert|undo|redo|reject|another|again|hindi|dili|ayaw)([^a-z]|$)/i;

const NON_PERSON = new Set([
  "owner", "user", "me", "admin", "agent", "assistant", "ai", "claude", "deepseek", "gpt",
  "chatgpt", "copilot", "bot", "reviewer", "approver", "someone", "client", "dev", "developer",
  "tester", "qa", "nobody", "none", "unknown", "tbd", "todo", "team", "everyone", "anyone",
  "system", "the owner", "the user", "operator", "ops",
]);

function checkApproval(rec, change, baseDir, stage) {
  const approval = needObject(rec, "approval", "approval");
  if (!approval) return;

  const status = needText(approval, "status", "approval.status", { max: 20 });
  const allowed = ["pending", "approved", "rejected"];
  if (status && !allowed.includes(status)) {
    fail("E_APPROVAL_STATUS", "approval.status", `"${status}" is not ${allowed.join("/")}`);
  }

  if (status === "pending") {
    if (stage === "ship") {
      fail(
        "E_APPROVAL_MISSING",
        "approval.status",
        "is pending — the ship stage requires a recorded approval naming a person",
      );
    }
    // the rest of the block is filled at decision time; nothing to verify yet
    return;
  }

  if (status === "rejected") {
    const name = needText(approval?.approver, "name", "approval.approver.name", { min: 2, max: 80 });
    const decidedAt = needIso(approval, "decidedAt", "approval.decidedAt");
    if (name && NON_PERSON.has(name.toLowerCase())) {
      fail("E_APPROVAL_NAME", "approval.approver.name", `"${name}" is a role, not a person`);
    }
    const quote = needText(approval, "quote", "approval.quote", { max: 1000 });
    fail(
      "E_APPROVAL_REJECTED",
      "approval.status",
      quote ? `the owner rejected this preview — "${quote}" — do not ship; re-preview and re-ask` : "the owner rejected this preview — do not ship",
    );
    if (decidedAt !== null) note(`rejected by ${name ?? "?"} at ${new Date(decidedAt).toISOString()}`);
    return;
  }

  // status === "approved"
  const approver = needObject(approval, "approver", "approval.approver");
  const name = approver ? needText(approver, "name", "approval.approver.name", { min: 2, max: 80 }) : null;
  if (name) {
    if (NON_PERSON.has(name.toLowerCase())) {
      fail(
        "E_APPROVAL_NAME",
        "approval.approver.name",
        `"${name}" is a role or placeholder, not a person — an approval must name who gave it`,
      );
    }
    if (!/[\p{L}]/u.test(name)) {
      fail("E_APPROVAL_NAME", "approval.approver.name", `"${name}" contains no letters`);
    }
    if (approver?.account !== undefined) {
      needText(approver, "account", "approval.approver.account", { min: 2, max: 120 });
    }
  }

  const decidedAt = needIso(approval, "decidedAt", "approval.decidedAt");
  if (decidedAt !== null && decidedAt > Date.now() + 5 * 60 * 1000) {
    fail("E_TIME_FUTURE", "approval.decidedAt", "is in the future — a decision cannot post-date the record");
  }

  const quote = needText(approval, "quote", "approval.quote", { max: 1000 });
  if (quote) {
    if (NEGATIONS.test(quote)) {
      fail(
        "E_APPROVAL_QUALIFIED",
        "approval.quote",
        `contains a negation or a change request ("${quote}") — a qualified answer is not an approval; ask one direct question`,
      );
    } else if (!APPROVAL_TOKENS.test(quote)) {
      fail(
        "E_APPROVAL_QUOTE",
        "approval.quote",
        `contains no approval word ("${quote}") — "nice", "looks fine" and silence are not approval; ask "do you approve shipping this exact build — yes or no?"`,
      );
    }
  }

  const scope = needArray(approval, "scope", "approval.scope", { min: 1, max: 100 });
  if (scope) {
    for (const [i, s] of scope.entries()) {
      if (typeof s !== "string" || s.trim() === "" || isPlaceholder(s)) {
        fail("E_FIELD", `approval.scope[${i}]`, "is not a concrete scope item");
      }
    }
  }
  const notCovered = needArray(approval, "notCovered", "approval.notCovered", { min: 0, max: 100 });
  if (notCovered) {
    for (const [i, s] of notCovered.entries()) {
      if (typeof s !== "string" || s.trim() === "") {
        fail("E_FIELD", `approval.notCovered[${i}]`, "is not a non-empty string");
      }
    }
  }

  const approvedSha = needSha(approval, "artifactHash", "approval.artifactHash");
  if (approvedSha && change?.artifactSha && approvedSha !== change.artifactSha) {
    fail(
      "E_ARTIFACT_DRIFT",
      "approval.artifactHash",
      `the owner approved ${short(approvedSha)} but the artifact on disk is ${short(change.artifactSha)} — any change voids the approval; re-preview`,
    );
  }

  if (name && decidedAt !== null) note(`approved by ${name} at ${new Date(decidedAt).toISOString()} (quote: "${quote}")`);
  return { name, decidedAt };
}

// ---------------------------------------------------------------------------
// live URL
// ---------------------------------------------------------------------------

async function probe(url) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 5000);
  try {
    const res = await fetch(url.href, {
      method: "GET",
      redirect: "follow",
      signal: controller.signal,
      headers: { "user-agent": `preview-gate/${VERSION}` },
    });
    try {
      await res.body?.cancel();
    } catch {
      /* body already gone */
    }
    return { status: res.status, finalUrl: res.url };
  } catch (error) {
    const cause = error?.cause?.code ?? error?.cause?.message ?? error?.name ?? String(error);
    return { error: String(cause) };
  } finally {
    clearTimeout(timer);
  }
}

async function checkLive(preview, { offline, stage }) {
  if (!preview?.url) return;

  if (offline) {
    if (stage === "ship") {
      fail(
        "E_OFFLINE_SHIP",
        "preview.url",
        "the ship stage cannot run --offline: reachability is the claim being approved",
      );
    } else {
      warn("W_URL_UNPROVEN", "preview.url", "--offline: the URL was not fetched; reachability is unproven");
    }
    return;
  }

  const result = await probe(preview.url);
  if (result.error) {
    fail(
      "E_URL_UNREACHABLE",
      "preview.url",
      `${preview.url.href} did not answer (${result.error}) — the URL you hand the owner must be live`,
    );
    return;
  }
  if (preview.status !== null && result.status !== preview.status) {
    fail(
      "E_URL_STATUS",
      "preview.statusCode",
      `the record says ${preview.status} but ${preview.url.href} answered ${result.status} — the owner would open something else`,
    );
  }
  if (result.status >= 400) {
    fail("E_URL_STATUS", "preview.url", `${preview.url.href} answered ${result.status}`);
  }
  if (result.finalUrl && result.finalUrl !== preview.url.href) {
    warn("W_URL_REDIRECT", "preview.url", `redirected to ${result.finalUrl} — confirm the owner lands on the change, not a login page`);
  }
  note(`url live ${result.status} ${preview.url.href}`);
}

// ---------------------------------------------------------------------------
// main
// ---------------------------------------------------------------------------

function usage() {
  return [
    `preview-gate ${VERSION}`,
    "",
    "Usage:",
    "  node preview-gate.mjs hash <file>",
    "  node preview-gate.mjs <record.json> [--stage preview|ship] [--offline] [--json] [--verbose]",
    "",
    "Stages:",
    "  preview  before the record is shown to the owner (approval may be pending)",
    "  ship     before production is touched (approval must be approved, named, timed, bound)",
    "",
    "Exit codes: 0 pass · 1 gate failure · 2 cannot evaluate",
  ].join("\n");
}

function reportHuman({ recordAbs, stage, verbose }) {
  const lines = [];
  lines.push(`preview-gate ${VERSION} · stage=${stage} · ${recordAbs}`);
  if (verbose) {
    for (const n of notes) lines.push(`  ok   ${n}`);
  }
  for (const w of warnings) lines.push(`  warn ${w.code}  ${w.field}  ${w.message}`);
  for (const f of failures) lines.push(`  FAIL ${f.code}  ${f.field}  ${f.message}`);
  if (failures.length === 0) {
    lines.push(`RESULT PASS — ${notes.length} verified fact(s), ${warnings.length} warning(s). Exit 0.`);
  } else {
    lines.push(`RESULT FAIL — ${failures.length} failure(s). Exit 1.`);
  }
  console.log(lines.join("\n"));
}

async function main() {
  const argv = process.argv.slice(2);

  if (argv.length === 0 || argv.includes("--help") || argv.includes("-h")) {
    console.log(usage());
    return 0;
  }

  if (argv[0] === "hash") {
    const file = argv[1];
    if (!file) {
      console.error("preview-gate: hash needs a file path");
      return 2;
    }
    const abs = resolve(process.cwd(), file);
    let sha;
    try {
      sha = sha256File(abs);
    } catch (error) {
      console.error(`preview-gate: cannot hash ${abs}: ${error.code ?? error.message}`);
      return 2;
    }
    console.log(sha);
    return 0;
  }

  let stage = "ship";
  let offline = false;
  let json = false;
  let verbose = false;
  let recordArg = null;

  for (let i = 0; i < argv.length; i += 1) {
    const a = argv[i];
    if (a === "--offline") offline = true;
    else if (a === "--json") json = true;
    else if (a === "--verbose") verbose = true;
    else if (a === "--stage") {
      stage = argv[i + 1];
      i += 1;
    } else if (a.startsWith("--stage=")) {
      stage = a.slice("--stage=".length);
    } else if (a.startsWith("--")) {
      console.error(`preview-gate: unknown flag ${a}`);
      return 2;
    } else if (recordArg === null) {
      recordArg = a;
    } else {
      console.error(`preview-gate: unexpected argument ${a}`);
      return 2;
    }
  }

  if (!STAGES.has(stage)) {
    console.error(`preview-gate: --stage must be preview or ship, got "${stage}"`);
    return 2;
  }
  if (!recordArg) {
    console.error("preview-gate: no record path given");
    return 2;
  }

  const recordAbs = resolve(process.cwd(), recordArg);
  let raw;
  try {
    // tolerate a UTF-8 BOM: editors add one, JSON.parse rejects it
    raw = readFileSync(recordAbs, "utf8").replace(/^\uFEFF/, "");
  } catch (error) {
    console.error(`preview-gate: cannot read ${recordAbs}: ${error.code ?? error.message}`);
    return 2;
  }
  let record;
  try {
    record = JSON.parse(raw);
  } catch (error) {
    console.error(`preview-gate: ${recordAbs} is not valid JSON: ${error.message}`);
    return 2;
  }
  if (record === null || typeof record !== "object" || Array.isArray(record)) {
    console.error(`preview-gate: ${recordAbs} must contain a JSON object`);
    return 2;
  }

  const baseDir = dirname(recordAbs);

  const version = record.schemaVersion;
  if (version !== `1.0.0`) {
    fail(
      "E_SCHEMA",
      "schemaVersion",
      version === undefined ? 'missing — copy templates/preview-record.json' : `"${version}" is not 1.0.0`,
    );
  }
  needText(record, "run", "run", { min: 1, max: 120 });

  const change = checkChange(record, baseDir);
  const preview = checkPreview(record);
  const shot = checkScreenshot(record, baseDir);
  checkReview(record);
  checkApproval(record, change, baseDir, stage);
  await checkLive(preview, { offline, stage });

  // ordering: served -> captured -> decided
  const servedAt = preview?.servedAt ?? null;
  const capturedAt = shot?.capturedAt ?? null;
  const decidedRaw = record?.approval?.decidedAt;
  const decidedAt = typeof decidedRaw === "string" ? Date.parse(decidedRaw) : null;
  if (servedAt !== null && capturedAt !== null && capturedAt < servedAt) {
    fail("E_TIME_ORDER", "screenshot.capturedAt", "precedes preview.servedAt — the capture cannot predate the server");
  }
  if (capturedAt !== null && decidedAt !== null && !Number.isNaN(decidedAt) && decidedAt < capturedAt) {
    fail(
      "E_TIME_ORDER",
      "approval.decidedAt",
      "precedes the screenshot — the owner cannot approve a page that had not been captured yet",
    );
  }

  if (json) {
    console.log(
      JSON.stringify(
        {
          ok: failures.length === 0,
          stage,
          record: recordAbs,
          verified: notes,
          warnings,
          failures,
        },
        null,
        2,
      ),
    );
  } else {
    reportHuman({ recordAbs, stage, verbose });
  }

  return failures.length === 0 ? 0 : 1;
}

process.exitCode = await main();
