#!/usr/bin/env node
/**
 * The encoding gate: byte-level checks over a file or a tree, with an exit code a build can read.
 *
 * It decides four things per file - is the container UTF-8 with no BOM, does it decode strictly,
 * does it carry replacement characters, does it carry a mojibake signature - and it lists the files
 * that declare themselves exempt. Everything it reports is derived from bytes on disk, never from
 * what a console printed.
 */

import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, readdirSync, statSync, existsSync, writeFileSync } from "node:fs";
import { dirname, extname, join, relative, resolve } from "node:path";

const TOOL = "encoding-hygiene";
const VERSION = "1.1.0";
const DEFAULT_MAX_BYTES = 8 * 1024 * 1024;

// Assembled from parts on purpose: written whole, this file would exempt itself from its own gate.
const MARKER = ["<!--", " deliberate-mojibake-examples", " -->"].join("");
const MARKER_BYTES = Buffer.from(MARKER, "utf8");

const BINARY_EXTENSIONS = [
  ".png", ".jpg", ".jpeg", ".gif", ".webp", ".ico", ".bmp", ".tif", ".tiff",
  ".pdf", ".zip", ".gz", ".tgz", ".bz2", ".xz", ".7z", ".rar", ".tar",
  ".exe", ".dll", ".so", ".dylib", ".node", ".wasm", ".o", ".a", ".lib",
  ".woff", ".woff2", ".ttf", ".otf", ".eot",
  ".mp3", ".mp4", ".mov", ".avi", ".wav", ".flac", ".ogg", ".webm",
  ".sqlite", ".db", ".class", ".jar", ".pyc", ".pickle", ".heapsnapshot",
];

const SKIP_DIRECTORIES = new Set([".git", "node_modules"]);

// A cp1252 render of a UTF-8 continuation byte (0x80-0xBF): U+00A0-U+00BF plus the assignments
// Windows-1252 gives the 0x80-0x9F block. A mojibake signature is the render of a lead byte
// (U+00C2-U+00FF) followed by one of these. A lone 'a-circumflex' is not evidence; the pair is.
const CONTINUATION_RENDER =
  "\u00A0-\u00BF\u0152\u0153\u0160\u0161\u0178\u017D\u017E\u0192\u02C6\u02DC" +
  "\u2013\u2014\u2018\u2019\u201A\u201C\u201D\u201E\u2020\u2021\u2022\u2026\u2030\u2039\u203A\u20AC\u2122";
const MOJIBAKE = new RegExp(`[\\u00C2-\\u00FF][${CONTINUATION_RENDER}]`, "g");

// U+FFFD as UTF-8. Found in the bytes, never in a decoded string: a lenient decoder inserts its own
// U+FFFD for invalid input, and counting those would report one defect twice.
const REPLACEMENT_BYTES = Buffer.from([0xef, 0xbf, 0xbd]);

const EXIT_CLEAN = 0;
const EXIT_FINDINGS = 1;
const EXIT_USAGE = 2;
const EXIT_REPORT_MISMATCH = 3;

const HELP = `${TOOL} ${VERSION} - byte-level encoding gate

usage: node scripts/scan.mjs [options] [path ...]

  (no path)              scan the current directory tree
  --json                 machine-readable report on stdout; diagnostics on stderr
  --out FILE             write the JSON report to FILE with writeFileSync (no shell involved)
  --include-exempt       also check files that carry the exemption marker (audit mode)
  --verify-report FILE   re-scan and compare against a recorded --json report
  --max-bytes N          skip files larger than N bytes (default ${DEFAULT_MAX_BYTES})
  --skip-ext .a,.b       add binary extensions to skip
  --help                 this text

--out exists because shell redirection is not encoding-neutral: in Windows PowerShell 5.1
\`node scan.mjs --json . > report.json\` writes UTF-16LE (ff fe ...) and the next tool cannot read it.

findings: utf8-bom, utf8-bom-repeated, utf16-bom, nul-bytes, invalid-utf8,
          replacement-char, mojibake

exit codes: 0 clean | 1 findings | 2 usage or I/O error | 3 report does not match the tree`;

function hexBytes(buffer) {
  return [...buffer].map((byte) => byte.toString(16).padStart(2, "0")).join(" ");
}

function hexCodepoints(text) {
  return [...text].map((char) => char.codePointAt(0).toString(16).padStart(4, "0")).join(" ");
}

function lineColumn(text, index) {
  let line = 1;
  let lastBreak = -1;
  for (let i = 0; i < index; i += 1) {
    if (text.charCodeAt(i) === 10) {
      line += 1;
      lastBreak = i;
    }
  }
  return { line, column: index - lastBreak };
}

function firstInvalidUtf8(bytes, start) {
  let i = start;
  const end = bytes.length;
  while (i < end) {
    const lead = bytes[i];
    if (lead <= 0x7f) {
      i += 1;
      continue;
    }
    if (lead >= 0xc2 && lead <= 0xdf) {
      if (i + 1 >= end || !isContinuation(bytes[i + 1])) return i;
      i += 2;
      continue;
    }
    if (lead >= 0xe0 && lead <= 0xef) {
      const low = lead === 0xe0 ? 0xa0 : 0x80;
      const high = lead === 0xed ? 0x9f : 0xbf;
      if (i + 2 >= end) return i;
      if (bytes[i + 1] < low || bytes[i + 1] > high || !isContinuation(bytes[i + 2])) return i;
      i += 3;
      continue;
    }
    if (lead >= 0xf0 && lead <= 0xf4) {
      const low = lead === 0xf0 ? 0x90 : 0x80;
      const high = lead === 0xf4 ? 0x8f : 0xbf;
      if (i + 3 >= end) return i;
      if (
        bytes[i + 1] < low ||
        bytes[i + 1] > high ||
        !isContinuation(bytes[i + 2]) ||
        !isContinuation(bytes[i + 3])
      ) {
        return i;
      }
      i += 4;
      continue;
    }
    return i;
  }
  return -1;
}

function isContinuation(byte) {
  return byte >= 0x80 && byte <= 0xbf;
}

function analyzeFile(absPath) {
  const bytes = readFileSync(absPath);
  const result = {
    path: relative(process.cwd(), absPath) || absPath,
    bytes: bytes.length,
    sha256: createHash("sha256").update(bytes).digest("hex"),
    exempt: bytes.includes(MARKER_BYTES),
    findings: [],
  };
  const add = (kind, count, first, note, samples) =>
    result.findings.push(samples ? { kind, count, first, note, samples } : { kind, count, first, note });

  const hasUtf16Bom =
    bytes.length >= 2 &&
    ((bytes[0] === 0xff && bytes[1] === 0xfe) || (bytes[0] === 0xfe && bytes[1] === 0xff));
  if (hasUtf16Bom) {
    // No exemption can apply here: in UTF-16 an ASCII marker is never contiguous, so the file
    // cannot carry one. Fix the container instead of excusing it.
    add("utf16-bom", 1, { line: 1, column: 1, byteOffset: 0 }, hexBytes(bytes.subarray(0, 2)));
    return result;
  }

  let bodyStart = 0;
  const hasUtf8Bom = bytes.length >= 3 && bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf;
  if (hasUtf8Bom) {
    add("utf8-bom", 1, { line: 1, column: 1, byteOffset: 0 }, "ef bb bf");
    bodyStart = 3;
    const doubled =
      bytes.length >= 6 && bytes[3] === 0xef && bytes[4] === 0xbb && bytes[5] === 0xbf;
    if (doubled) add("utf8-bom-repeated", 1, { line: 1, column: 1, byteOffset: 3 }, "ef bb bf ef bb bf");
  }

  const nulOffset = findNul(bytes, bodyStart, 1024);
  if (nulOffset >= 0) {
    add(
      "nul-bytes",
      1,
      { line: 1, column: 1, byteOffset: nulOffset, codepoints: hexBytes(bytes.subarray(nulOffset, nulOffset + 4)) },
      "a NUL in the first kilobyte: UTF-16 without a BOM, or a binary with a text extension",
    );
    return result;
  }

  const invalidAt = firstInvalidUtf8(bytes, bodyStart);
  const body = bytes.subarray(bodyStart);
  const text = body.toString("utf8"); // lenient; a corrupt file still gets its later checks
  if (invalidAt >= 0) {
    const prefix = bytes.subarray(bodyStart, invalidAt).toString("utf8");
    const { line, column } = lineColumn(prefix, prefix.length);
    add(
      "invalid-utf8",
      1,
      { line, column, byteOffset: invalidAt, codepoints: hexBytes(bytes.subarray(invalidAt, invalidAt + 4)) },
      "these bytes do not decode as UTF-8; the file is not text yet",
    );
  }

  const replacementOffsets = findByteSequence(bytes, REPLACEMENT_BYTES, bodyStart);
  if (replacementOffsets.length > 0) {
    const prefix = bytes.subarray(bodyStart, replacementOffsets[0]).toString("utf8");
    const { line, column } = lineColumn(prefix, prefix.length);
    add(
      "replacement-char",
      replacementOffsets.length,
      { line, column, byteOffset: replacementOffsets[0], codepoints: "fffd" },
      "the file itself holds U+FFFD (ef bf bd): a character was already lost before this scan",
    );
  }

  const hits = [...text.matchAll(MOJIBAKE)];
  if (hits.length > 0) {
    const samples = hits.slice(0, 5).map((hit) => ({
      ...lineColumn(text, hit.index),
      codepoints: hexCodepoints(hit[0]),
    }));
    add(
      "mojibake",
      hits.length,
      samples[0],
      "cp1252-rendered UTF-8: the render of a lead byte followed by the render of a continuation byte",
      samples,
    );
  }

  return result;
}

function findNul(bytes, start, limit) {
  const end = Math.min(bytes.length, start + limit);
  for (let i = start; i < end; i += 1) if (bytes[i] === 0) return i;
  return -1;
}

function findByteSequence(bytes, needle, start) {
  const offsets = [];
  let at = bytes.indexOf(needle, start);
  while (at !== -1) {
    offsets.push(at);
    at = bytes.indexOf(needle, at + needle.length);
  }
  return offsets;
}

function parseArgs(argv) {
  const options = {
    inputs: [],
    includeExempt: false,
    json: false,
    verifyReport: null,
    out: null,
    maxBytes: DEFAULT_MAX_BYTES,
    skipExt: new Set(BINARY_EXTENSIONS),
    help: false,
  };
  const takeValue = (flag, index) => {
    const value = argv[index];
    if (value === undefined || value.startsWith("-")) throw new Error(`${flag} needs a value`);
    return value;
  };

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "--help" || arg === "-h") options.help = true;
    else if (arg === "--json") options.json = true;
    else if (arg === "--include-exempt") options.includeExempt = true;
    else if (arg === "--verify-report") options.verifyReport = takeValue(arg, (i += 1));
    else if (arg === "--out") options.out = takeValue(arg, (i += 1));
    else if (arg === "--max-bytes") options.maxBytes = Number(takeValue(arg, (i += 1)));
    else if (arg === "--skip-ext") {
      for (const ext of takeValue(arg, (i += 1)).split(",")) {
        const clean = ext.trim().toLowerCase();
        if (clean) options.skipExt.add(clean.startsWith(".") ? clean : `.${clean}`);
      }
    } else if (arg.startsWith("-")) throw new Error(`unknown option ${arg} (try --help)`);
    else options.inputs.push(arg);
  }
  if (!options.inputs.length) options.inputs.push(".");
  if (!Number.isFinite(options.maxBytes) || options.maxBytes <= 0) throw new Error("--max-bytes must be positive");
  return options;
}

function collectFiles(options) {
  const files = [];
  const skipped = [];
  const seen = new Set();

  const consider = (absPath, size) => {
    if (seen.has(absPath)) return;
    const ext = extname(absPath).toLowerCase();
    if (options.skipExt.has(ext)) {
      skipped.push({ path: relative(process.cwd(), absPath) || absPath, reason: `binary extension ${ext}` });
      return;
    }
    if (size > options.maxBytes) {
      skipped.push({
        path: relative(process.cwd(), absPath) || absPath,
        reason: `${size} bytes is over --max-bytes ${options.maxBytes}`,
      });
      return;
    }
    seen.add(absPath);
    files.push(absPath);
  };

  const walk = (directory) => {
    const entries = readdirSync(directory, { withFileTypes: true }).sort((a, b) => (a.name < b.name ? -1 : 1));
    for (const entry of entries) {
      const absPath = join(directory, entry.name);
      if (entry.isDirectory()) {
        if (!SKIP_DIRECTORIES.has(entry.name)) walk(absPath);
      } else if (entry.isFile()) {
        consider(absPath, statSync(absPath).size);
      } else {
        skipped.push({ path: relative(process.cwd(), absPath) || absPath, reason: "not a regular file" });
      }
    }
  };

  for (const input of options.inputs) {
    const absPath = resolve(input);
    if (!existsSync(absPath)) throw new Error(`no such path: ${input}`);
    const stats = statSync(absPath);
    if (stats.isDirectory()) walk(absPath);
    else consider(absPath, stats.size);
  }

  files.sort((a, b) => (a < b ? -1 : 1));
  skipped.sort((a, b) => (a.path < b.path ? -1 : 1));
  return { files, skipped };
}

function scan(options) {
  const { files, skipped } = collectFiles(options);
  const results = files.map((file) => analyzeFile(file));
  const exemptFiles = results.filter((file) => file.exempt).map((file) => file.path);

  const counted = results.filter((file) => !file.exempt || options.includeExempt);
  const findingCount = counted.reduce((sum, file) => sum + file.findings.length, 0);
  const findingFiles = results.filter((file) => file.findings.length > 0);

  return {
    tool: TOOL,
    version: VERSION,
    generated: new Date().toISOString(),
    inputs: options.inputs.map((input) => resolve(input)),
    options: {
      includeExempt: options.includeExempt,
      maxBytes: options.maxBytes,
      skipExt: [...options.skipExt].sort(),
    },
    totals: {
      scanned: results.length,
      skipped: skipped.length,
      exempt: exemptFiles.length,
      findings: findingCount,
    },
    exemptFiles,
    skippedFiles: skipped,
    findingFiles,
    exitCode: findingCount > 0 ? EXIT_FINDINGS : EXIT_CLEAN,
  };
}

function formatHuman(report) {
  const lines = [];
  lines.push(`${TOOL} scan ${report.version}`);
  lines.push(`inputs: ${report.inputs.join(", ")}`);
  lines.push(
    `scanned ${report.totals.scanned} files · ${report.totals.skipped} skipped · ${report.totals.exempt} exempt` +
      (report.options.includeExempt ? " · exemptions audited" : ""),
  );

  for (const file of report.findingFiles) {
    const marked = file.exempt && !report.options.includeExempt ? " [exempt, not failing]" : "";
    lines.push("");
    lines.push(`${file.path}${marked}`);
    for (const finding of file.findings) {
      const where = `L${finding.first.line}:${finding.first.column}`;
      const sample = finding.first.codepoints ? `  ${finding.first.codepoints}` : "";
      lines.push(`  ${finding.kind.padEnd(18)} ${String(finding.count).padStart(4)} hit(s)  first ${where}${sample}`);
    }
  }

  if (report.totals.exempt > 0) {
    lines.push("");
    lines.push(`exempt by marker: ${report.exemptFiles.join(", ")}`);
  }
  if (report.totals.skipped > 0) {
    lines.push(`skipped: ${report.skippedFiles.map((file) => `${file.path} (${file.reason})`).join(", ")}`);
  }

  lines.push("");
  if (report.exitCode === EXIT_CLEAN) {
    lines.push(`PASS  ${report.totals.scanned} files clean`);
  } else {
    const failing = report.findingFiles.filter((file) => !file.exempt || report.options.includeExempt).length;
    lines.push(`FAIL  ${failing} file(s) with ${report.totals.findings} finding(s)`);
  }
  return lines.join("\n");
}

function findingSignature(file) {
  return file.findings
    .map((finding) => `${finding.kind}x${finding.count}`)
    .sort()
    .join(",");
}

function compareReports(recorded, fresh) {
  const problems = [];
  const note = (message) => problems.push(message);

  for (const key of ["scanned", "skipped", "exempt", "findings"]) {
    const before = recorded.totals?.[key];
    const now = fresh.totals[key];
    if (before !== now) note(`totals.${key}: recorded ${before} but the tree now reports ${now}`);
  }
  if (recorded.exitCode !== fresh.exitCode) {
    note(`exitCode: recorded ${recorded.exitCode} but the tree now reports ${fresh.exitCode}`);
  }
  if (JSON.stringify(recorded.exemptFiles ?? []) !== JSON.stringify(fresh.exemptFiles)) {
    note(`exemptFiles: recorded ${JSON.stringify(recorded.exemptFiles ?? [])} now ${JSON.stringify(fresh.exemptFiles)}`);
  }
  if (JSON.stringify(recorded.options?.skipExt ?? []) !== JSON.stringify(fresh.options.skipExt)) {
    note("options.skipExt: the recorded scan used a different skip list");
  }

  const before = new Map((recorded.findingFiles ?? []).map((file) => [file.path, file]));
  const now = new Map(fresh.findingFiles.map((file) => [file.path, file]));
  for (const [path, file] of now) {
    const prior = before.get(path);
    if (!prior) note(`${path}: not in the recorded report`);
    else if (prior.sha256 !== file.sha256) note(`${path}: bytes changed since the report (sha256 differs)`);
    else if (findingSignature(prior) !== findingSignature(file)) {
      note(`${path}: findings differ (recorded ${findingSignature(prior) || "none"}, now ${findingSignature(file) || "none"})`);
    }
  }
  for (const path of before.keys()) if (!now.has(path)) note(`${path}: recorded but no findings now`);

  return problems;
}

function main(argv) {
  let options;
  try {
    options = parseArgs(argv);
  } catch (error) {
    process.stderr.write(`${error.message}\n`);
    return EXIT_USAGE;
  }
  if (options.help) {
    process.stdout.write(`${HELP}\n`);
    return EXIT_CLEAN;
  }

  try {
    if (options.verifyReport) {
      const recorded = JSON.parse(readFileSync(resolve(options.verifyReport), "utf8"));
      const fresh = scan({
        inputs: recorded.inputs ?? options.inputs,
        includeExempt: Boolean(recorded.options?.includeExempt),
        maxBytes: recorded.options?.maxBytes ?? DEFAULT_MAX_BYTES,
        skipExt: new Set(recorded.options?.skipExt ?? BINARY_EXTENSIONS),
      });
      const problems = compareReports(recorded, fresh);
      if (problems.length === 0) {
        process.stdout.write(`PASS  ${options.verifyReport} matches the tree (${fresh.totals.scanned} files)\n`);
        return EXIT_CLEAN;
      }
      if (options.json) process.stdout.write(`${JSON.stringify({ tool: TOOL, version: VERSION, verified: false, problems, fresh }, null, 2)}\n`);
      else process.stdout.write(`FAIL  ${options.verifyReport} does not describe this tree\n${problems.map((p) => `  ${p}`).join("\n")}\n`);
      return EXIT_REPORT_MISMATCH;
    }

    const report = scan(options);
    if (options.out) {
      const target = resolve(options.out);
      mkdirSync(dirname(target), { recursive: true });
      writeFileSync(target, `${JSON.stringify(report, null, 2)}\n`, "utf8");
      if (!options.json) process.stdout.write(`report written to ${target}\n`);
    }
    if (options.json) {
      process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
      if (report.exitCode !== EXIT_CLEAN) {
        process.stderr.write(`FAIL  ${report.totals.findings} finding(s) in ${report.findingFiles.length} file(s)\n`);
      }
    } else {
      process.stdout.write(`${formatHuman(report)}\n`);
    }
    return report.exitCode;
  } catch (error) {
    process.stderr.write(`${error.message}\n`);
    return EXIT_USAGE;
  }
}

process.exit(main(process.argv.slice(2)));
