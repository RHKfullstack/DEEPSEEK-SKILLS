#!/usr/bin/env node
/**
 * retention-tables.mjs - reads and finds the Markdown tables of the organizer artifact set.
 *
 * The manifest and the plan are Markdown tables. This module holds the one parser the successor
 * sweep uses to find a table by its header and to split a row into cells with the same rules as
 * organizer-gate.mjs (backticks dropped, escaped pipes kept). It never writes.
 */

export const normKey = (s) => String(s).replace(/`/g, "").trim().toLowerCase().replace(/[\s_]+/g, "-");

export function splitRow(line) {
  let s = line.trim();
  if (s.startsWith("|")) s = s.slice(1);
  if (s.endsWith("|")) s = s.slice(0, -1);
  const cells = [];
  let cur = "";
  for (let i = 0; i < s.length; i++) {
    const ch = s[i];
    if (ch === "\\" && s[i + 1] === "|") { cur += "|"; i++; }
    else if (ch === "|") { cells.push(cur.trim()); cur = ""; }
    else cur += ch;
  }
  cells.push(cur.trim());
  return cells;
}

export function joinRow(cells) {
  return `| ${cells.map((c) => String(c).replace(/\|/g, "\\|")).join(" | ")} |`;
}

function isSeparator(line) {
  return /^\|[\s:|-]+\|?$/.test(line.trim()) && line.includes("-");
}

/** Every table in a text: its normalized header, its rows with cells, and the line each row starts on. */
export function parseTables(text) {
  const lines = text.split(/\r?\n/);
  const tables = [];
  for (let i = 0; i < lines.length; i++) {
    if (!lines[i].trim().startsWith("|") || !isSeparator(lines[i + 1] || "")) continue;
    const header = splitRow(lines[i]).map(normKey);
    const rows = [];
    let j = i + 2;
    for (; j < lines.length; j++) {
      if (!lines[j].trim().startsWith("|")) break;
      rows.push({ cells: splitRow(lines[j]), line: j + 1 });
    }
    tables.push({ header, rows, start: i, end: j - 1 });
    i = j - 1;
  }
  return tables;
}

/** The first table whose header holds every name in `columns`, or null. */
export function findTable(lines, columns) {
  const tables = parseTables(lines.join("\n"));
  const found = tables.find((t) => columns.every((c) => t.header.includes(normKey(c))));
  return found ? { start: found.start, end: found.end, header: found.header } : null;
}
