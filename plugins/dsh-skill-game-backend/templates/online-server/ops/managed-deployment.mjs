/** Owns starting and stopping a loopback reference API plus its optional HTTPS proxy as one managed unit. */

import { spawn } from "node:child_process";
import { mkdirSync } from "node:fs";
import { connect } from "node:net";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { startHttpsProxy } from "./https-proxy.mjs";

const OPS_DIR = dirname(fileURLToPath(import.meta.url));
const SERVER_ROOT = resolve(OPS_DIR, "..");
const SERVER_START = resolve(SERVER_ROOT, "server", "start.mjs");
const LOOPBACK_HOST = "127.0.0.1";
const LISTEN_PATTERN = /listening on (http:\/\/127\.0\.0\.1:(\d+))/;
const STARTUP_TIMEOUT_MS = 10_000;
const STOP_TIMEOUT_MS = 5_000;
const STOP_POLL_INTERVAL_MS = 40;
const STOP_WAIT_MS = 3_000;
const PORT_PROBE_TIMEOUT_MS = 400;
const STDERR_TAIL_LIMIT = 2_000;

export async function startManagedDeployment({ dbPath, tls = null, port = 0, env = process.env } = {}) {
  const absoluteDb = resolve(String(dbPath));
  mkdirSync(dirname(absoluteDb), { recursive: true });
  const useProxy = Boolean(tls);
  const backendListenPort = useProxy ? 0 : port;
  const child = spawn(process.execPath, [SERVER_START], {
    cwd: SERVER_ROOT,
    env: {
      ...env,
      HOST: LOOPBACK_HOST,
      PORT: String(backendListenPort),
      DB_PATH: absoluteDb,
      TRUST_PROXY: useProxy ? "1" : "0",
    },
    stdio: ["ignore", "pipe", "pipe"],
    windowsHide: true,
  });
  const runtime = observeChild(child);
  let started;
  try {
    started = await waitForStartup(child, runtime);
  } catch (error) {
    await runtime.stopChild();
    throw error;
  }
  let proxy = null;
  if (useProxy) {
    try {
      proxy = await startHttpsProxy({
        targetUrl: started.url,
        certPath: tls.certPath,
        keyPath: tls.keyPath,
        host: LOOPBACK_HOST,
      });
    } catch (error) {
      await runtime.stopChild();
      throw error;
    }
  }
  let stopPromise = null;
  const publicUrl = proxy ? proxy.url : started.url;
  const publicPort = proxy ? proxy.port : started.port;
  return {
    url: publicUrl,
    port: publicPort,
    backendUrl: started.url,
    backendPort: started.port,
    dbPath: absoluteDb,
    tls: useProxy,
    pid: child.pid,
    waitForExit: () => runtime.exitPromise,
    async stop() {
      if (!stopPromise) {
        stopPromise = (async () => {
          if (proxy) await proxy.close();
          await runtime.stopChild();
        })();
      }
      await stopPromise;
    },
  };
}

function observeChild(child) {
  let stderrTail = "";
  let stopChildPromise = null;
  child.stderr.setEncoding("utf8");
  child.stderr.on("data", (chunk) => {
    stderrTail = `${stderrTail}${chunk}`.slice(-STDERR_TAIL_LIMIT);
  });
  const exitPromise = new Promise((resolve) => {
    child.once("exit", (code, signal) => resolve({ code, signal }));
  });
  const spawnErrorPromise = new Promise((resolve) => {
    child.once("error", (error) => resolve(error));
  });
  return {
    exitPromise,
    spawnErrorPromise,
    getStderrTail: () => stderrTail.trim(),
    async stopChild() {
      if (!stopChildPromise) {
        stopChildPromise = (async () => {
          if (child.exitCode !== null || child.signalCode !== null) return;
          child.kill("SIGTERM");
          const timedOut = await Promise.race([
            exitPromise.then(() => false),
            delay(STOP_TIMEOUT_MS).then(() => true),
          ]);
          if (timedOut && child.exitCode === null && child.signalCode === null) {
            child.kill("SIGKILL");
            await exitPromise;
          }
        })();
      }
      await stopChildPromise;
    },
  };
}

function waitForStartup(child, runtime) {
  return new Promise((resolve, reject) => {
    let buffer = "";
    let isSettled = false;
    const finish = (callback, value) => {
      if (isSettled) return;
      isSettled = true;
      clearTimeout(timer);
      child.stdout.removeListener("data", onStdout);
      child.removeListener("exit", onExit);
      callback(value);
    };
    const onStdout = (chunk) => {
      buffer = `${buffer}${chunk}`;
      const match = buffer.match(LISTEN_PATTERN);
      if (match) finish(resolve, { url: match[1], port: Number(match[2]) });
    };
    const onExit = (code, signal) => {
      const stderr = runtime.getStderrTail();
      const detail = stderr ? ` stderr=${stderr}` : "";
      finish(reject, new Error(`Reference server exited before listening (code=${code}, signal=${signal}).${detail}`));
    };
    const timer = setTimeout(() => {
      finish(reject, new Error("Reference server did not report its loopback listener within the startup timeout."));
    }, STARTUP_TIMEOUT_MS);
    child.stdout.setEncoding("utf8");
    child.stdout.on("data", onStdout);
    child.once("exit", onExit);
    runtime.spawnErrorPromise.then((error) => {
      if (error) finish(reject, new Error(`Could not spawn reference server: ${error.message}`));
    });
  });
}

export async function isTcpPortOpen(port, host = LOOPBACK_HOST) {
  return new Promise((resolve) => {
    const socket = connect({ port, host });
    let isSettled = false;
    const finish = (isOpen) => {
      if (isSettled) return;
      isSettled = true;
      socket.destroy();
      resolve(isOpen);
    };
    socket.setTimeout(PORT_PROBE_TIMEOUT_MS, () => finish(false));
    socket.once("connect", () => finish(true));
    socket.once("error", () => finish(false));
  });
}

export async function waitForPortClosed(port, timeoutMs = STOP_WAIT_MS) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (!(await isTcpPortOpen(port))) return true;
    await delay(STOP_POLL_INTERVAL_MS);
  }
  return !(await isTcpPortOpen(port));
}

function delay(milliseconds) {
  return new Promise((resolve) => setTimeout(resolve, milliseconds));
}
