/** Owns tests for managed loopback API lifecycle, verified local HTTPS proxying and proxy header sanitization. */

import test from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { join } from "node:path";
import { ensureLocalTlsFixture, makeTempDir } from "./ops-test-helpers.mjs";
import { isTcpPortOpen, startManagedDeployment, waitForPortClosed } from "../../ops/managed-deployment.mjs";
import { startHttpsProxy } from "../../ops/https-proxy.mjs";
import { requestJson, runServerSmoke } from "../../ops/local-smoke.mjs";

function listen(server) {
  return new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => resolve(server.address().port));
  });
}

function closeServer(server) {
  server.closeAllConnections();
  return new Promise((resolve) => server.close(resolve));
}

test("managed HTTPS deployment runs real register/login/quests smoke and closes both listeners on stop", async (t) => {
  const tls = ensureLocalTlsFixture();
  if (!tls) {
    t.skip("OpenSSL is not available to generate the local TLS fixture.");
    return;
  }
  const dir = makeTempDir("managed-deployment");
  const dbPath = join(dir, "deployment.sqlite");
  const deployment = await startManagedDeployment({ dbPath, tls });
  try {
    assert.equal(deployment.tls, true);
    assert.match(deployment.url, /^https:\/\/127\.0\.0\.1:\d+$/);
    assert.match(deployment.backendUrl, /^http:\/\/127\.0\.0\.1:\d+$/);
    const smoke = await runServerSmoke({ baseUrl: deployment.url, caPath: tls.certPath });
    assert.equal(smoke.summary.status, "PASSED");
    assert.equal(smoke.summary.transport, "https");
    assert.equal(smoke.summary.quest_progress_recorded, true);
    assert.equal(smoke.summary.quest_after_battle.progress, 1);
    assert.equal(smoke.summary.tokens_in_evidence, false);
    assert.equal(JSON.stringify(smoke.summary).includes(smoke.credentials.password), false);
    await assert.rejects(
      () => requestJson(deployment.url, { path: "/healthz" }),
      (error) => error.code === "request_failed",
    );
  } finally {
    await deployment.stop();
  }
  assert.equal(await waitForPortClosed(deployment.port), true);
  assert.equal(await waitForPortClosed(deployment.backendPort), true);
  assert.equal(await isTcpPortOpen(deployment.port), false);
});

test("HTTPS proxy overwrites client forwarding headers and forwards path/method to loopback backend", async (t) => {
  const tls = ensureLocalTlsFixture();
  if (!tls) {
    t.skip("OpenSSL is not available to generate the local TLS fixture.");
    return;
  }
  const backend = createServer((request, response) => {
    response.writeHead(200, { "Content-Type": "application/json" });
    response.end(JSON.stringify({ headers: request.headers, url: request.url, method: request.method }));
  });
  const backendPort = await listen(backend);
  const proxy = await startHttpsProxy({ targetUrl: `http://127.0.0.1:${backendPort}`, certPath: tls.certPath, keyPath: tls.keyPath });
  try {
    const response = await requestJson(proxy.url, {
      method: "GET",
      path: "/echo?probe=1",
      headers: { "x-forwarded-for": "203.0.113.99", "x-forwarded-proto": "http", connection: "keep-alive" },
      caPath: tls.certPath,
    });
    assert.equal(response.status, 200);
    assert.equal(response.body.url, "/echo?probe=1");
    assert.equal(response.body.method, "GET");
    assert.notEqual(response.body.headers["x-forwarded-for"], "203.0.113.99");
    assert.match(response.body.headers["x-forwarded-for"], /^(127\.0\.0\.1|::ffff:127\.0\.0\.1)$/);
    assert.equal(response.body.headers["x-forwarded-proto"], "https");
  } finally {
    await proxy.close();
    await closeServer(backend);
  }
});
