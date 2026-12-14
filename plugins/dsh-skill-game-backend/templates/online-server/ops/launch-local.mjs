/** Owns the operator CLI that launches the reference API on 127.0.0.1 with optional local HTTPS termination. */

import { once } from "node:events";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { startManagedDeployment } from "./managed-deployment.mjs";

const DEFAULT_PORT = 0;
const MAX_PORT = 65_535;
const EXIT_USAGE = 2;
const EXIT_RUNTIME = 1;
const USAGE = "usage: node ops/launch-local.mjs --db <path> [--port <0-65535>] [--tls-cert <pem> --tls-key <pem>]";

export function parseLaunchArgs(argv) {
  const options = { db: null, port: DEFAULT_PORT, tlsCert: null, tlsKey: null };
  for (let index = 0; index < argv.length; index += 1) {
    const flag = argv[index];
    if (flag === "--help") return { help: true };
    const value = argv[index + 1];
    if (!["--db", "--port", "--tls-cert", "--tls-key"].includes(flag) || value === undefined) {
      throw new Error(USAGE);
    }
    if (flag === "--db") options.db = value;
    if (flag === "--port") options.port = parsePort(value);
    if (flag === "--tls-cert") options.tlsCert = value;
    if (flag === "--tls-key") options.tlsKey = value;
    index += 1;
  }
  if (!options.db) throw new Error("--db is required and must name a SQLite file inside the workspace.");
  if (Boolean(options.tlsCert) !== Boolean(options.tlsKey)) throw new Error("--tls-cert and --tls-key must be supplied together.");
  return options;
}

function parsePort(value) {
  const port = Number(value);
  if (!Number.isInteger(port) || port < 0 || port > MAX_PORT) throw new Error("--port must be an integer from 0 to 65535.");
  return port;
}

export async function runLauncher(argv) {
  const options = parseLaunchArgs(argv);
  if (options.help) {
    console.log(USAGE);
    return 0;
  }
  const tls = options.tlsCert ? { certPath: resolve(options.tlsCert), keyPath: resolve(options.tlsKey) } : null;
  const deployment = await startManagedDeployment({ dbPath: options.db, port: options.port, tls });
  console.log(JSON.stringify({
    status: "listening",
    mode: deployment.tls ? "https" : "http",
    url: deployment.url,
    backend_url: deployment.backendUrl,
    tls: deployment.tls,
    port: deployment.port,
    backend_port: deployment.backendPort,
    pid: deployment.pid,
    database: deployment.dbPath,
  }));
  const signal = Promise.race([once(process, "SIGINT"), once(process, "SIGTERM")]).then(([name]) => ({ kind: "signal", name }));
  const exited = deployment.waitForExit().then((info) => ({ kind: "exit", info }));
  const outcome = await Promise.race([signal, exited]);
  await deployment.stop();
  console.log(JSON.stringify({ status: "stopped", reason: outcome.kind === "signal" ? outcome.name : "backend_exited", exit: outcome.kind === "exit" ? outcome.info : null }));
  return outcome.kind === "exit" ? EXIT_RUNTIME : 0;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  runLauncher(process.argv.slice(2)).then((exitCode) => {
    process.exitCode = exitCode;
  }).catch((error) => {
    console.error(JSON.stringify({ ok: false, error: { code: "launch_failed", message: error.message } }));
    process.exitCode = error.message === USAGE ? EXIT_USAGE : EXIT_RUNTIME;
  });
}
