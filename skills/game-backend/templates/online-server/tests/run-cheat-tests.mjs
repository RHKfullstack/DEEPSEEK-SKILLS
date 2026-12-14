#!/usr/bin/env node
/** Owns the standalone cheat-test entrypoint with optional file-backed database for state export. */

import { existsSync } from "node:fs";
import { resolve } from "node:path";
import { runCheatScenarios } from "./cheat-scenarios.mjs";

const argv = process.argv.slice(2);
let dbPath = ":memory:";
for (let index = 0; index < argv.length; index += 1) {
  if (argv[index] === "--db" && argv[index + 1]) {
    dbPath = resolve(process.cwd(), argv[index + 1]);
    index += 1;
  } else {
    console.error("usage: node tests/run-cheat-tests.mjs [--db path]");
    process.exit(2);
  }
}
if (dbPath !== ":memory:" && existsSync(dbPath)) {
  console.error(`run-cheat-tests: refusing to reuse existing database ${dbPath}`);
  process.exit(2);
}
const startedAt = Date.now();
const { checks } = await runCheatScenarios({ dbPath });
console.log(`CHEAT TESTS PASSED: ${checks.length} checks, ${Date.now() - startedAt} ms, db=${dbPath}`);
