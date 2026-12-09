#!/usr/bin/env node

// Measures the built frontend assets that a bundle budget talks about: gzip bytes
// per JS/CSS file, and the total for the assets referenced by the entry HTML.
// It writes numbers only; it does not decide the budget. Paste the JSON chunks into
// budget.json and let check-frontend.mjs compare the measurement with the limit.
//
// Exit codes: 0 = measured, 2 = usage or input error.

import { existsSync, readFileSync, readdirSync, statSync, writeFileSync } from "node:fs";
import path from "node:path";
import { gzipSync } from "node:zlib";

const ASSET_EXT = new Set([".css", ".js", ".mjs"]);

function parseArgs(argv) {
  const options = { dist: "dist", entry: null, out: null, json: false, help: false };
  for (let index = 0; index < argv.length; index += 1) {
    const token = argv[index];
    const value = () => {
      index += 1;
      if (index >= argv.length) throw new Error(`${token} needs a value`);
      return argv[index];
    };
    if (token === "--dist") options.dist = value();
    else if (token === "--entry") options.entry = value();
    else if (token === "--out") options.out = value();
    else if (token === "--json") options.json = true;
    else if (token === "--help" || token === "-h") options.help = true;
    else throw new Error(`unknown argument: ${token}`);
  }
  return options;
}

const HELP = `Bundle measurement helper

Usage:
  node scripts/measure-bundle.mjs --dist <build-dir> [--entry <index.html>] [--out <file>] [--json]

  --dist   built output directory (default: dist)
  --entry  entry HTML that references the initial scripts and styles (default: <dist>/index.html)
  --out    write the JSON report to this file as UTF-8
  --json   print the JSON report instead of the table

Output chunks: { file, gzipKb, initial }. initial means the entry HTML references it.
Exit codes: 0 measured, 2 usage or input error.
`;

function toPosix(value) {
  return value.split(path.sep).join("/");
}

function walkAssets(directory) {
  const assets = [];
  const visit = (current) => {
    for (const entry of readdirSync(current, { withFileTypes: true })) {
      const absolute = path.join(current, entry.name);
      if (entry.isDirectory()) {
        if (entry.name === "node_modules") continue;
        visit(absolute);
        continue;
      }
      if (!entry.isFile()) continue;
      if (!ASSET_EXT.has(path.extname(entry.name))) continue;
      assets.push(absolute);
    }
  };
  visit(directory);
  return assets.sort();
}

function parseEntryReferences(entryFile) {
  const html = readFileSync(entryFile, "utf8");
  const references = new Set();
  const add = (url) => {
    if (!url) return;
    if (/^(?:[a-z]+:)?\/\//i.test(url) || url.startsWith("data:")) return;
    const clean = url.split(/[?#]/)[0];
    if (!clean) return;
    const absolute = clean.startsWith("/")
      ? path.join(path.dirname(entryFile), `.${clean}`)
      : path.resolve(path.dirname(entryFile), clean);
    references.add(path.normalize(absolute));
  };
  for (const match of html.matchAll(/<script\b[^>]*\bsrc\s*=\s*["']([^"']+)["'][^>]*>/gi)) add(match[1]);
  for (const match of html.matchAll(/<link\b[^>]*>/gi)) {
    const tag = match[0];
    if (!/\brel\s*=\s*["'][^"']*stylesheet/i.test(tag)) continue;
    const href = tag.match(/\bhref\s*=\s*["']([^"']+)["']/i);
    if (href) add(href[1]);
  }
  return references;
}

function run() {
  const options = parseArgs(process.argv.slice(2));
  if (options.help) {
    process.stdout.write(HELP);
    return 0;
  }
  const dist = path.resolve(options.dist);
  if (!existsSync(dist) || !statSync(dist).isDirectory()) throw new Error(`dist directory not found: ${dist}`);

  const entry = path.resolve(options.entry || path.join(dist, "index.html"));
  if (!existsSync(entry) || !statSync(entry).isFile()) {
    throw new Error(`entry HTML not found: ${entry}; pass --entry so initial assets are known`);
  }
  const references = parseEntryReferences(entry);

  const chunks = walkAssets(dist).map((absolute) => {
    const bytes = readFileSync(absolute);
    return {
      file: toPosix(path.relative(process.cwd(), absolute)),
      gzipKb: Number((gzipSync(bytes, { level: 9 }).length / 1024).toFixed(1)),
      initial: references.has(path.normalize(absolute)),
      ext: path.extname(absolute).toLowerCase(),
    };
  });

  const total = (extensions) =>
    Number(
      chunks
        .filter((chunk) => chunk.initial && extensions.has(chunk.ext))
        .reduce((sum, chunk) => sum + chunk.gzipKb, 0)
        .toFixed(1),
    );

  const report = {
    schema: "senior-frontend-engineering/measure@1",
    dist: toPosix(path.relative(process.cwd(), dist)) || ".",
    entry: toPosix(path.relative(process.cwd(), entry)),
    initialJsGzipKb: total(new Set([".js", ".mjs"])),
    initialCssGzipKb: total(new Set([".css"])),
    chunks: chunks.map(({ file, gzipKb, initial }) => ({ file, gzipKb, initial })),
  };

  const serialized = `${JSON.stringify(report, null, 2)}\n`;
  if (options.out) writeFileSync(path.resolve(options.out), serialized, "utf8");

  if (options.json) {
    process.stdout.write(serialized);
  } else {
    process.stdout.write(`bundle measurement: ${report.dist} (entry ${report.entry})\n`);
    for (const chunk of report.chunks) {
      process.stdout.write(`${chunk.initial ? "initial" : "lazy   "}  ${String(chunk.gzipKb).padStart(7)} KB  ${chunk.file}\n`);
    }
    process.stdout.write(`initial JS gzip: ${report.initialJsGzipKb} KB\ninitial CSS gzip: ${report.initialCssGzipKb} KB\n`);
    if (report.chunks.every((chunk) => !chunk.initial)) {
      process.stdout.write("WARN: no chunk matched the entry HTML; initial assets were not detected\n");
    }
    if (options.out) process.stdout.write(`wrote ${path.resolve(options.out)}\n`);
  }
  return 0;
}

let exitCode = 2;
try {
  exitCode = run();
} catch (error) {
  process.stderr.write(`measure-bundle: ${error.message}\n`);
  exitCode = 2;
}
process.exitCode = exitCode;
