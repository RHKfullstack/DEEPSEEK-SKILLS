#!/usr/bin/env node
/**
 * retention-record.mjs - writes one successor-sweep purge into the organizer artifact set.
 *
 * A sweep purge is a removal like any other, so it leaves the record organizer-gate.mjs validates:
 * a MANIFEST.md row written first, a plan row with the two confirmation columns, and a journal line
 * written before the removal runs. After the removal it appends one line to the project-level
 * .work/retention-log.jsonl, which outlives every run. Markdown tables are read and widened here;
 * this module removes nothing.
 */

import { appendFileSync, existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from "node:fs";
import { basename, dirname, resolve } from "node:path";
import { findTable, joinRow, normKey, splitRow } from "./retention-tables.mjs";

export const MANIFEST_COLUMNS = ["path", "class", "safety-class", "disposition", "evidence"];
export const PLAN_COLUMNS = ["path", "bytes", "class", "safety-class", "action", "undo", "evidence"];
export const PLAN_CONFIRM_COLUMNS = ["confirmed-by", "confirmed-at"];

const PLAN_ROW_PADDING = "-";
const TABLE_SEPARATOR = "---";
const PLAN_FILE_NAME_RE = /^plan-\d{4}-\d{2}-\d{2}-[a-z0-9-]+\.md$/;
const SINK_DATE_PREFIX_RE = /^\d{4}-\d{2}-\d{2}-/;

const lower = (p) => (process.platform === "win32" ? String(p).toLowerCase() : String(p));

function eolOf(text) {
  return text.includes("\r\n") ? "\r\n" : "\n";
}

function writeLines(file, lines, eol) {
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, lines.join(eol) + eol, "utf8");
}

/**
 * Appends rows to the first table whose header holds `columns`, and creates that table under
 * `heading` when the file has no such table. `extraColumns` are added to a table that lacks them,
 * so an agent-written seven-column plan gains the two confirmation columns without losing a row.
 * A row whose first cell is already in the table is not written twice. Returns the rows written.
 */
export function appendTableRows(file, { columns, extraColumns = [], rows, heading }) {
  const exists = existsSync(file);
  const text = exists ? readFileSync(file, "utf8") : "";
  const eol = exists ? eolOf(text) : "\n";
  const lines = exists ? text.split(/\r?\n/) : [];
  let table = exists ? findTable(lines, columns) : null;

  if (!table) {
    if (lines.length && lines[lines.length - 1].trim() !== "") lines.push("");
    lines.push(`## ${heading}`, "");
    table = { start: lines.length, end: lines.length + 1, header: columns.map(normKey) };
    lines.push(joinRow(columns), joinRow(columns.map(() => TABLE_SEPARATOR)));
  }

  const missing = extraColumns.filter((c) => !table.header.includes(normKey(c)));
  if (missing.length) {
    for (let i = table.start; i <= table.end; i++) {
      const filler = i === table.start ? missing
        : i === table.start + 1 ? missing.map(() => TABLE_SEPARATOR)
          : missing.map(() => PLAN_ROW_PADDING);
      lines[i] = joinRow([...splitRow(lines[i]), ...filler]);
    }
  }

  const known = new Set();
  for (let i = table.start + 2; i <= table.end; i++) {
    const cells = splitRow(lines[i]);
    if (cells.length) known.add(lower(cells[0]));
  }
  const fresh = rows.filter((row) => !known.has(lower(row[0])));
  lines.splice(table.end + 1, 0, ...fresh.map(joinRow));
  writeLines(file, lines, eol);
  return fresh.length;
}

function localDate(now = new Date()) {
  return [now.getFullYear(), String(now.getMonth() + 1).padStart(2, "0"), String(now.getDate()).padStart(2, "0")].join("-");
}

function existingPlanFiles(outDir) {
  if (!existsSync(outDir)) return [];
  try {
    return readdirSync(outDir).filter((n) => PLAN_FILE_NAME_RE.test(n)).sort().reverse();
  } catch {
    return [];
  }
}

/** The plan organizer-gate.mjs reads for this sink: the newest existing one, else the one it would name. */
export function planFileFor(sink) {
  const outDir = resolve(sink, "out");
  const existing = existingPlanFiles(outDir);
  const slug = basename(resolve(sink)).replace(SINK_DATE_PREFIX_RE, "") || "run";
  return resolve(outDir, existing[0] || `plan-${localDate()}-${slug}.md`);
}

function writeNewPlan(planFile, sink) {
  const name = basename(planFile).replace(/\.md$/, "");
  writeLines(planFile, [
    `# PLAN — ${name}`,
    "",
    `Sink: ${basename(resolve(sink))}`,
    "Plan revision: 1",
    "Shown to the user: after the sweep, in its report; the owner's standing grant for sink retention is the approval",
    "",
    "## Removal candidates",
    "",
    joinRow([...PLAN_COLUMNS, ...PLAN_CONFIRM_COLUMNS]),
    joinRow([...PLAN_COLUMNS, ...PLAN_CONFIRM_COLUMNS].map(() => TABLE_SEPARATOR)),
    "",
    "## Protected, not planned",
    "",
    "- the current run, the latest run and every run a keep reason holds are never planned",
    "",
    "## Unsure, deferred",
    "",
    "- none",
    "",
    "## Settle order",
    "",
    "The successor sweep settles no directory.",
    "",
    "## Summary",
    "",
    "| safety class | items | bytes | gate |",
    "|---|---|---|---|",
    "| S3 | one row per expired run | measured per row | owner standing grant: sink retention |",
    "",
  ], "\n");
}

function appendJsonLine(file, entry) {
  mkdirSync(dirname(file), { recursive: true });
  appendFileSync(file, JSON.stringify(entry) + "\n", "utf8");
}

/**
 * Writes the record before the removal runs, in the order the organizer requires: the manifest
 * row, the plan row, then the journal line. Returns the plan file the row went into.
 */
export function recordPlannedPurge({ sink, runPath, measured, ageHours, hours, grantDate, reason }) {
  const evidence = [
    "`node sink-retention.mjs` measured newest file mtime",
    `${new Date(measured.newestMs).toISOString()}, ${ageHours.toFixed(1)} h before the sweep,`,
    `past the ${hours} h window; ${reason}`,
  ].join(" ");
  const confirmedBy = `owner standing grant: sink retention (${hours} h)`;
  const manifestRows = [[runPath, "disposable", "S3", "purge", evidence]];
  const planRows = [[runPath, String(measured.bytes), "disposable", "S3", "purge", "none", evidence, confirmedBy, grantDate]];
  const planFile = planFileFor(sink);
  const planIsNew = !existsSync(planFile);

  appendTableRows(resolve(sink, "MANIFEST.md"), {
    columns: MANIFEST_COLUMNS, rows: manifestRows, heading: "Expired runs purged by the successor sweep",
  });
  if (planIsNew) writeNewPlan(planFile, sink);
  appendTableRows(planFile, {
    columns: PLAN_COLUMNS, extraColumns: PLAN_CONFIRM_COLUMNS, rows: planRows, heading: "Removal candidates",
  });
  appendJsonLine(resolve(sink, "logs", `journal-${localDate()}.jsonl`), {
    ts: new Date().toISOString(),
    action: "purge",
    from: runPath,
    class: "S3",
    reason: `expired run: ${reason}`,
    undo: "none",
    "confirmed-by": confirmedBy,
    "confirmed-at": grantDate,
    bytes: measured.bytes,
    files: measured.files,
    newest: new Date(measured.newestMs).toISOString(),
  });
  return planFile;
}

/** Appends the durable line after the removal is verified; the sink itself may be swept tomorrow. */
export function recordFinishedPurge({ workDir, runPath, measured, hours, sink }) {
  appendJsonLine(resolve(workDir, "retention-log.jsonl"), {
    ts: new Date().toISOString(),
    action: "expire",
    run: runPath,
    bytes: measured.bytes,
    files: measured.files,
    newest: new Date(measured.newestMs).toISOString(),
    hours,
    sweptBy: resolve(sink),
  });
}

/** The byte size of a file, or 0 when it cannot be read; used by the sweep report. */
export function sizeOf(file) {
  try { return statSync(file).size; } catch { return 0; }
}
