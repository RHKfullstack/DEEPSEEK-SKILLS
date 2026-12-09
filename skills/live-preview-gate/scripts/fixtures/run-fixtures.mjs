/**
 * Proves the gate: starts a loopback server for the live cases, runs every
 * fixture, and compares the exit code and the failure codes against what each
 * fixture declares. Exit 0 means the gate still bites in all nine ways.
 *
 *   node scripts/fixtures/run-fixtures.mjs
 */

import { execFile } from "node:child_process";
import { createServer } from "node:http";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const HERE = dirname(fileURLToPath(import.meta.url));
const GATE = resolve(HERE, "..", "preview-gate.mjs");
const PORT = 8791;

// expected exit code, expected failure codes (sorted, joined), stage, extra flags
const CASES = [
  { dir: "pass", stage: "preview", flags: ["--offline"], exit: 0, codes: [] },
  { dir: "pass", stage: "ship", flags: [], exit: 0, codes: [] },
  { dir: "fail-no-url", stage: "preview", flags: ["--offline"], exit: 1, codes: ["E_FIELD"] },
  { dir: "fail-approval-unnamed", stage: "preview", flags: ["--offline"], exit: 1, codes: ["E_APPROVAL_NAME"] },
  { dir: "fail-screenshot-missing", stage: "preview", flags: ["--offline"], exit: 1, codes: ["E_SCREENSHOT_MISSING"] },
  { dir: "fail-silent-approval", stage: "preview", flags: ["--offline"], exit: 1, codes: ["E_APPROVAL_QUOTE"] },
  { dir: "fail-screenshot-hash", stage: "preview", flags: ["--offline"], exit: 1, codes: ["E_SCREENSHOT_HASH"] },
  { dir: "fail-artifact-drift", stage: "preview", flags: ["--offline"], exit: 1, codes: ["E_ARTIFACT_DRIFT"] },
  { dir: "fail-lan-url", stage: "preview", flags: ["--offline"], exit: 1, codes: ["E_URL_LAN"] },
  { dir: "fail-production-data", stage: "preview", flags: ["--offline"], exit: 1, codes: ["E_PRODUCTION_DATA"] },
  { dir: "fail-pending-ship", stage: "ship", flags: [], exit: 1, codes: ["E_APPROVAL_MISSING"] },
  // the same passing record, with the server still up, must refuse an offline ship
  { dir: "pass", stage: "ship", flags: ["--offline"], exit: 1, codes: ["E_OFFLINE_SHIP"] },
  // and an unreachable URL is proven separately, after the server closes
];

// Async on purpose: a synchronous spawn would block this process's event loop and
// the in-process server could never answer the child's request.
function run(record, stage, flags) {
  const args = [GATE, record, "--stage", stage, ...flags];
  return new Promise((resolveRun) => {
    execFile(process.execPath, args, { encoding: "utf8", timeout: 30000 }, (error, stdout, stderr) => {
      const status = error ? (typeof error.code === "number" ? error.code : 1) : 0;
      const output = `${stdout ?? ""}${stderr ?? ""}`;
      const codes = [...output.matchAll(/FAIL (\w+)/g)].map((m) => m[1]).sort();
      resolveRun({ status, codes, output });
    });
  });
}

const server = createServer((req, res) => {
  res.writeHead(200, { "content-type": "text/html" });
  res.end("<h1>invoices preview</h1>");
});

let failed = 0;

try {
  await new Promise((resolveListen, rejectListen) => {
    server.once("error", rejectListen);
    server.listen(PORT, "127.0.0.1", resolveListen);
  });

  for (const c of CASES) {
    const record = resolve(HERE, c.dir, "PREVIEW.json");
    const { status, codes, output } = await run(record, c.stage, c.flags);
    const got = [...new Set(codes)].join(",");
    const want = c.codes.join(",");
    const ok = status === c.exit && got === want;
    if (!ok) {
      failed += 1;
      console.log(`MISMATCH ${c.dir} ${c.stage} ${c.flags.join(" ")}: exit ${status} != ${c.exit} or codes "${got}" != "${want}"`);
      console.log(output.split("\n").map((l) => `    ${l}`).join("\n"));
    } else {
      console.log(`ok  ${c.dir.padEnd(24)} ${c.stage.padEnd(8)} exit=${status} codes=${want || "(none)"}`);
    }
  }
} finally {
  await new Promise((resolveClose) => server.close(resolveClose));
}

// server is closed: the passing record must now fail on reachability alone
{
  const record = resolve(HERE, "pass", "PREVIEW.json");
  const { status, codes } = await run(record, "ship", []);
  const got = [...new Set(codes)].join(",");
  const ok = status === 1 && got === "E_URL_UNREACHABLE";
  if (!ok) {
    failed += 1;
    console.log(`MISMATCH pass/server-down: exit ${status}, codes "${got}"`);
  } else {
    console.log(`ok  ${"pass (server down)".padEnd(24)} ship     exit=1 codes=E_URL_UNREACHABLE`);
  }
}

console.log(failed === 0 ? `RESULT PASS — ${CASES.length + 1} cases matched` : `RESULT FAIL — ${failed} mismatch(es)`);
process.exitCode = failed === 0 ? 0 : 1;
