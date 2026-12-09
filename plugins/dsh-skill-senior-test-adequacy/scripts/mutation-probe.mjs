#!/usr/bin/env node
/**
 * mutation-probe.mjs - Class A gate for the senior-test-adequacy skill.
 *
 * Proves that the test suite would CATCH a defect in one changed module. It mutates the
 * module one character-class at a time (relational / equality / boolean operators), runs the
 * project's own test command against each mutant, and reports which mutants survived. A
 * surviving mutant is a named place where no test distinguishes the correct behaviour from
 * the broken one - that number cannot be faked by writing more tests.
 *
 * The module is mutated IN PLACE, one mutant at a time. Safety:
 *   - the original bytes are held in memory AND written to <module>.adequacy-backup first;
 *   - the original is rewritten immediately after every single run, not only at the end;
 *   - SIGINT/SIGTERM/uncaughtException/exit all restore;
 *   - a stale backup at startup is a hard refusal (exit 4), never a silent overwrite;
 *   - the final sha256 must equal the starting sha256 or the run is invalid (exit 4).
 *
 * Exit codes:
 *   0  every mutant killed, baseline green across --repeats runs, module restored
 *   1  at least one mutant survived (the suite does not prove the module), or no mutant found
 *   2  baseline is not green - the suite already fails, so a kill cannot be attributed
 *   3  baseline is flaky - repeated runs disagree, so every kill is untrustworthy
 *   4  unsafe state - stale backup, unreadable/unwritable module, or failed restore
 *   5  usage error
 *
 * Usage:
 *   node scripts/mutation-probe.mjs --module src/price.ts --cmd "npx vitest run" \
 *        --out .work/2026-10-12-checkout/out/mutation-report.json
 *
 * There is no default output path on purpose: a report written into the repository root is
 * litter. --out is required and the resolved absolute path is printed.
 */

import { readFileSync, writeFileSync, existsSync, unlinkSync, mkdirSync } from "node:fs";
import { createHash } from "node:crypto";
import { spawnSync } from "node:child_process";
import { resolve, dirname, basename, extname, relative, isAbsolute, sep } from "node:path";

const EXIT = { PASS: 0, SURVIVORS: 1, BASELINE_RED: 2, FLAKY: 3, UNSAFE: 4, USAGE: 5 };

// --------------------------------------------------------------------------- arguments

function usage(msg) {
  if (msg) process.stderr.write(`mutation-probe: ${msg}\n\n`);
  process.stderr.write(
    "usage: mutation-probe.mjs --module <file> --cmd <test command> --out <report.json>\n" +
      "       [--cwd <dir>] [--operators relational,equality,boolean]\n" +
      "       [--max-mutants 20] [--repeats 2] [--timeout 120000] [--list]\n",
  );
  process.exit(EXIT.USAGE);
}

const BOOLEAN_FLAGS = new Set(["list"]);

function parseArgs(argv) {
  const out = {};
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "-h" || a === "--help") usage();
    if (!a.startsWith("--")) usage(`unexpected argument: ${a}`);
    const eq = a.indexOf("=");
    if (eq !== -1) {
      out[a.slice(2, eq)] = a.slice(eq + 1);
    } else if (BOOLEAN_FLAGS.has(a.slice(2))) {
      out[a.slice(2)] = true;
    } else {
      const next = argv[i + 1];
      if (next === undefined || next.startsWith("--")) usage(`--${a.slice(2)} needs a value`);
      out[a.slice(2)] = next;
      i++;
    }
  }
  return out;
}

const args = parseArgs(process.argv.slice(2));
// --list is read-only, so it needs no runner and writes nothing.
const listOnly = Boolean(args.list);
for (const required of listOnly ? ["module"] : ["module", "cmd", "out"]) {
  if (!args[required]) usage(`--${required} is required`);
}

const modulePath = resolve(args.module);
const outPath = args.out ? resolve(args.out) : null;
const cwd = resolve(args.cwd ?? process.cwd());
const testCommand = args.cmd;
const repeats = Math.max(2, Number(args.repeats ?? 2));
const maxMutants = Math.max(1, Number(args.maxMutants ?? args["max-mutants"] ?? 20));
const timeoutMs = Math.max(1000, Number(args.timeout ?? 120000));
const backupPath = `${modulePath}.adequacy-backup`;

// Record the module portably: relative to --cwd when it lives underneath it, absolute otherwise.
const moduleRel = relative(cwd, modulePath);
const moduleRef =
  moduleRel && !moduleRel.startsWith("..") && !isAbsolute(moduleRel) ? moduleRel.split(sep).join("/") : modulePath;

if (!Number.isInteger(repeats) || !Number.isInteger(maxMutants)) usage("--repeats and --max-mutants must be integers");
if (!existsSync(modulePath)) usage(`module not found: ${modulePath}`);

// --------------------------------------------------------------------------- mutation operators

const q = "'\"`";
const RELATIONAL = { ">=": ">", "<=": "<", ">": ">=", "<": "<=" };
const EQUALITY = { "===": "!==", "!==": "===", "==": "!=", "!=": "==" };
const BOOLEAN = { "&&": "||", "||": "&&", true: "false", false: "true", True: "False", False: "True", and: "or", or: "and" };

const OPERATORS = {
  relational: {
    re: /(>=|<=|>|<)/g,
    map: RELATIONAL,
    // `=>`, `->`, `>>`, `<<`, `>>=` are not relational comparisons; mutating them breaks
    // the file syntactically, which every suite "kills" and therefore inflates the score.
    reject: (line, i, token) => {
      const prev = line[i - 1] ?? "";
      const next = line[i + token.length] ?? "";
      return [">", "<", "=", "-"].includes(prev) || [">", "<", "="].includes(next);
    },
  },
  equality: {
    re: /(===|!==|==|!=)/g,
    map: EQUALITY,
    reject: (line, i, token) => {
      const prev = line[i - 1] ?? "";
      const next = line[i + token.length] ?? "";
      return prev === "=" || next === "=";
    },
  },
  boolean: {
    re: /(&&|\|\||\btrue\b|\bfalse\b|\bTrue\b|\bFalse\b|\band\b|\bor\b)/g,
    map: BOOLEAN,
    // `a &&& b` and `a ||| b` are not the operators we think they are.
    reject: (line, i) => {
      const prev = line[i - 1] ?? "";
      return prev === "&" || prev === "|";
    },
  },
};

const wanted = String(args.operators ?? "relational,equality,boolean")
  .split(",")
  .map((s) => s.trim())
  .filter(Boolean);
for (const op of wanted) if (!OPERATORS[op]) usage(`unknown operator "${op}" (have: ${Object.keys(OPERATORS).join(", ")})`);

const lineComment = /\.(py|rb|sh|bash|ps1|pl|r|yml|yaml)$/i.test(modulePath) ? "#" : "//";

function firstMutantInLine(line, operatorName) {
  const spec = OPERATORS[operatorName];
  spec.re.lastIndex = 0;
  let m;
  while ((m = spec.re.exec(line)) !== null) {
    const token = m[0];
    const i = m.index;
    if (!spec.map[token]) continue;
    if (spec.reject(line, i, token)) continue;
    // Inside a single-line string literal? Count unescaped quotes before the match.
    let quotes = 0;
    for (let k = 0; k < i; k++) if (q.includes(line[k]) && line[k - 1] !== "\\") quotes++;
    if (quotes % 2 === 1) continue;
    // Trailing comment? A `#` or `//` before the match means the token is prose.
    const commentAt = line.indexOf(lineComment);
    if (commentAt !== -1 && commentAt < i) continue;
    if (lineComment === "#" && line.indexOf("//") !== -1 && line.indexOf("//") < i) continue;
    return { index: i, token, replacement: spec.map[token] };
  }
  return null;
}

function collectMutants(text) {
  const lines = text.split("\n");
  const mutants = [];
  let skippedLines = 0;
  for (let ln = 0; ln < lines.length; ln++) {
    const line = lines[ln];
    const trimmed = line.trim();
    if (!trimmed) continue;
    if (/^(\/\/|#|\/\*|\*|<!--|-->)/.test(trimmed)) { skippedLines++; continue; }
    if (/^\s*(import|from|require|export\s+\{|export\s+\*)\b/.test(line)) { skippedLines++; continue; }
    let found = false;
    for (const op of wanted) {
      const hit = firstMutantInLine(line, op);
      if (!hit) continue;
      const mutatedLine = line.slice(0, hit.index) + hit.replacement + line.slice(hit.index + hit.token.length);
      if (mutatedLine === line) continue;
      // Identical mutants reached through two operators count once.
      if (mutants.some((m) => m.line === ln + 1 && m.mutatedLine === mutatedLine)) continue;
      mutants.push({
        line: ln + 1,
        operator: op,
        originalLine: line,
        mutatedLine,
        original: hit.token,
        mutated: hit.replacement,
      });
      found = true;
    }
    if (!found) skippedLines++;
  }
  return { mutants, skippedLines, totalLines: lines.length };
}

// --------------------------------------------------------------------------- run helpers

function sha256(buf) {
  return createHash("sha256").update(buf).digest("hex");
}

function runSuite() {
  const started = Date.now();
  const res = spawnSync(testCommand, {
    shell: true,
    cwd,
    timeout: timeoutMs,
    encoding: "utf8",
    maxBuffer: 16 * 1024 * 1024,
  });
  const duration = Date.now() - started;
  const exit = res.status === null ? null : res.status;
  const tail = (res.stderr || res.stdout || "").trim().split(/\r?\n/).slice(-6).join("\n").slice(0, 600);
  return { exit, duration_ms: duration, timed_out: exit === null, output_tail: tail };
}

// --------------------------------------------------------------------------- state + restore

const originalBuf = readFileSync(modulePath);
const originalText = originalBuf.toString("utf8");
const hashBefore = sha256(originalBuf);
let mutatedNow = false;

function restore() {
  if (!mutatedNow) return;
  try {
    writeFileSync(modulePath, originalBuf);
    mutatedNow = false;
  } catch (err) {
    process.stderr.write(`mutation-probe: FATAL restore failed: ${err.message}\n`);
    process.stderr.write(`mutation-probe: original bytes are in ${backupPath}\n`);
    process.exit(EXIT.UNSAFE);
  }
}

function restoreAndExit(code) {
  restore();
  process.exit(code);
}

for (const [signal, code] of [["SIGINT", 130], ["SIGTERM", 143], ["SIGHUP", 129]]) {
  process.on(signal, () => {
    process.stderr.write(`\nmutation-probe: ${signal} - restoring ${modulePath}\n`);
    restoreAndExit(code);
  });
}
process.on("uncaughtException", (err) => {
  process.stderr.write(`mutation-probe: uncaught ${err.stack || err}\n`);
  restoreAndExit(EXIT.UNSAFE);
});
process.on("exit", restore);

if (listOnly) {
  const { mutants, skippedLines } = collectMutants(originalText);
  const shown = mutants.slice(0, maxMutants);
  process.stdout.write(`mutation-probe: ${mutants.length} candidate(s) in ${modulePath} - listing only, nothing run\n`);
  for (const m of shown) {
    process.stdout.write(`  ${basename(modulePath)}:${m.line}  ${m.operator}  ${m.original} -> ${m.mutated}\n`);
  }
  if (mutants.length > shown.length) process.stdout.write(`  ... ${mutants.length - shown.length} more (raise --max-mutants)\n`);
  process.stdout.write(`  skipped lines: ${skippedLines}\n`);
  process.exit(EXIT.PASS);
}

// A stale backup means a previous run was killed mid-mutation. Refuse: the module on disk
// may already be a mutant, and silently continuing would measure a corrupted file.
if (existsSync(backupPath)) {
  process.stderr.write(
    `mutation-probe: refusing to run - ${backupPath} already exists.\n` +
      `  A previous probe was interrupted and the module may be left mutated.\n` +
      `  Restore deliberately, then delete the backup:\n` +
      `    Copy-Item -LiteralPath '${backupPath}' -Destination '${modulePath}' -Force\n` +
      `    Remove-Item -LiteralPath '${backupPath}'\n`,
  );
  process.exit(EXIT.UNSAFE);
}

mkdirSync(dirname(outPath), { recursive: true });

// --------------------------------------------------------------------------- baseline

process.stderr.write(`mutation-probe: baseline x${repeats} - ${testCommand}  (cwd ${cwd})\n`);
const baselineRuns = [];
for (let r = 0; r < repeats; r++) {
  const run = runSuite();
  baselineRuns.push(run);
  process.stderr.write(`  run ${r + 1}: exit ${run.exit ?? "timeout"}  ${run.duration_ms} ms\n`);
}
const baselinePasses = baselineRuns.filter((r) => r.exit === 0).length;
const baselineGreen = baselinePasses === repeats;
const baselineFlaky = baselinePasses > 0 && baselinePasses < repeats;

function writeReport(body) {
  const payload = {
    schema: "dsh-senior-test-adequacy/mutation-report@1",
    generated_at: new Date().toISOString(),
    module: moduleRef,
    module_abs: modulePath,
    module_sha256_before: hashBefore,
    module_sha256_after: sha256(readFileSync(modulePath)),
    test_command: testCommand,
    cwd,
    operators: wanted,
    baseline: { repeats, runs: baselineRuns, green: baselineGreen, flaky: baselineFlaky },
    ...body,
  };
  writeFileSync(outPath, JSON.stringify(payload, null, 2) + "\n");
  return payload;
}

if (!baselineGreen) {
  const verdict = baselineFlaky ? "FLAKY" : "NOT GREEN";
  writeReport({ candidates: null, mutants: [], totals: null, survivors: [], result: verdict });
  process.stderr.write(
    `\nmutation-probe: baseline is ${verdict} (${baselinePasses}/${repeats} runs passed).\n` +
      (baselineFlaky
        ? "  Repeated runs disagree, so a killed mutant cannot be told apart from a flake.\n"
        : "  The suite already fails, so every mutant would be 'killed' for the wrong reason.\n") +
      `  Report: ${outPath}\n`,
  );
  process.exit(baselineFlaky ? EXIT.FLAKY : EXIT.BASELINE_RED);
}

// --------------------------------------------------------------------------- mutate

const { mutants: allMutants, skippedLines, totalLines } = collectMutants(originalText);
const mutants = allMutants.slice(0, maxMutants);
process.stderr.write(`mutation-probe: ${allMutants.length} candidate(s), testing ${mutants.length}\n`);

writeFileSync(backupPath, originalBuf);
const results = [];
let survivors = 0;

try {
  for (let i = 0; i < mutants.length; i++) {
    const m = mutants[i];
    const lines = originalText.split("\n");
    lines[m.line - 1] = m.mutatedLine;
    mutatedNow = true;
    writeFileSync(modulePath, lines.join("\n"), "utf8");
    const run = runSuite();
    restore();

    let status;
    if (run.exit === null) status = "killed"; // the suite did not pass - it hung or crashed
    else if (run.exit === 0) { status = "survived"; survivors++; }
    else status = "killed";

    results.push({
      id: i + 1,
      line: m.line,
      operator: m.operator,
      original_line: m.originalLine.trim(),
      mutated_line: m.mutatedLine.trim(),
      original: m.original,
      mutated: m.mutated,
      exit: run.exit,
      status,
      duration_ms: run.duration_ms,
      output_tail: status === "survived" ? "" : run.output_tail,
    });
    process.stderr.write(`  ${i + 1}/${mutants.length}  line ${m.line} ${m.operator} ${m.original}->${m.mutated}  ${status}\n`);
  }
} finally {
  restore();
  if (mutatedNow === false && existsSync(backupPath)) {
    const restoredHash = sha256(readFileSync(modulePath));
    if (restoredHash !== hashBefore) {
      writeReport({
        candidates: { found: allMutants.length, tested: mutants.length, skipped_lines: skippedLines, total_lines: totalLines },
        mutants: results,
        totals: null,
        survivors: [],
        result: "RESTORE_FAILED",
      });
      process.stderr.write(`mutation-probe: RESTORE FAILED - ${modulePath} differs from its original bytes.\n  backup: ${backupPath}\n`);
      process.exit(EXIT.UNSAFE);
    }
    unlinkSync(backupPath);
  }
}

const killed = results.filter((r) => r.status === "killed").length;
const total = results.length;
const score = total === 0 ? 0 : Math.round((killed / total) * 1000) / 10;
const survivorList = results
  .filter((r) => r.status === "survived")
  .map((r) => ({ id: r.id, line: r.line, operator: r.operator, original: r.original, mutated: r.mutated, original_line: r.original_line }));

const result = total === 0 ? "NO_MUTANTS" : survivors === 0 ? "ALL_KILLED" : "SURVIVORS";

writeReport({
  candidates: { found: allMutants.length, tested: total, truncated: allMutants.length - total, skipped_lines: skippedLines, total_lines: totalLines },
  mutants: results,
  totals: { total, killed, survived: survivors, score },
  survivors: survivorList,
  result,
});

const reportPath = outPath;
process.stdout.write(`\nmutation-probe: ${modulePath}\n`);
process.stdout.write(`  baseline  ${baselinePasses}/${repeats} green\n`);
process.stdout.write(`  mutants   ${total} tested of ${allMutants.length} candidate(s)\n`);
process.stdout.write(`  killed    ${killed}/${total}  (${score.toFixed(1)}%)\n`);
process.stdout.write(`  survivors ${survivorList.length}\n`);
process.stdout.write(`  restored  sha256 ${sha256(readFileSync(modulePath)) === hashBefore ? "match" : "MISMATCH"}\n`);
process.stdout.write(`  report    ${reportPath}\n`);

if (total === 0) {
  process.stderr.write("\nmutation-probe: FAIL - no mutable site was found in this module.\n  A module with no mutant proves nothing about the suite. Widen --operators or pick the module that holds the logic.\n");
  process.exit(EXIT.SURVIVORS);
}
if (survivors > 0) {
  process.stderr.write(`\nmutation-probe: FAIL - ${survivors} mutant(s) survived. No test distinguishes the correct code from:\n`);
  for (const s of survivorList) {
    process.stderr.write(`  ${basename(modulePath)}:${s.line}  ${s.operator}  "${s.original}" -> "${s.mutated}"   in: ${s.original_line}\n`);
  }
  process.stderr.write("  A survivor is an untested behaviour, not a formatting opinion. Add the test or classify it as equivalent.\n");
  process.exit(EXIT.SURVIVORS);
}
process.stdout.write("\nmutation-probe: PASS - every mutant was killed by the suite.\n");
process.exit(EXIT.PASS);
