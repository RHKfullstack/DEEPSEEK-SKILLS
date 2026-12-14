/** Owns tests for explicit recovery-email unavailability and certificate-verified local TLS SMTP protocol delivery. */

import test from "node:test";
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";
import { createServer as createTlsServer } from "node:tls";
import { ensureLocalTlsFixture } from "./ops-test-helpers.mjs";
import { RecoveryEmailError, createRecoveryEmailAdapter, describeRecoveryEmail } from "../../ops/recovery-email.mjs";

function baseEnv(port, certPath, overrides = {}) {
  return {
    OPS_SMTP_HOST: "127.0.0.1",
    OPS_SMTP_PORT: String(port),
    OPS_SMTP_SECURE: "true",
    OPS_SMTP_USER: "recovery-user",
    OPS_SMTP_PASSWORD: "recovery-test-password",
    OPS_SMTP_FROM: "no-reply@example.test",
    OPS_RECOVERY_LINK_BASE: "https://game.example.test/recover",
    OPS_SMTP_CA_FILE: certPath,
    ...overrides,
  };
}

function startMockSmtp({ keyPath, certPath, expectedUser, expectedPassword }) {
  const received = [];
  const commands = [];
  const sockets = new Set();
  const server = createTlsServer({ key: readFileSync(keyPath), cert: readFileSync(certPath) }, (socket) => {
    sockets.add(socket);
    socket.setEncoding("utf8");
    let buffer = "";
    let inData = false;
    let dataLines = [];
    let authStage = null;
    let authUser = null;
    let from = null;
    const recipients = [];
    const send = (line) => socket.write(`${line}\r\n`);
    send("220 localhost ESMTP ops-test");
    socket.on("data", (chunk) => {
      buffer += chunk;
      let newlineIndex = buffer.indexOf("\r\n");
      while (newlineIndex >= 0) {
        const line = buffer.slice(0, newlineIndex);
        buffer = buffer.slice(newlineIndex + 2);
        if (inData) {
          if (line === ".") {
            inData = false;
            received.push({ from, recipients: recipients.slice(), data: dataLines.join("\r\n"), authUser });
            dataLines = [];
            send("250 2.0.0 queued");
          } else {
            dataLines.push(line.startsWith("..") ? line.slice(1) : line);
          }
        } else if (authStage === "user") {
          authUser = Buffer.from(line, "base64").toString("utf8");
          authStage = "pass";
          send("334 UGFzc3dvcmQ6");
        } else if (authStage === "pass") {
          const pass = Buffer.from(line, "base64").toString("utf8");
          const ok = authUser === expectedUser && pass === expectedPassword;
          authStage = null;
          commands.push({ auth_ok: ok });
          send(ok ? "235 2.7.0 Authentication successful" : "535 5.7.8 Authentication credentials invalid");
        } else if (line.startsWith("EHLO ")) {
          send("250-localhost");
          send("250-AUTH LOGIN PLAIN");
          send("250 SIZE 1048576");
        } else if (line === "AUTH LOGIN") {
          authStage = "user";
          send("334 VXNlcm5hbWU6");
        } else if (line.startsWith("MAIL FROM:")) {
          from = line.slice("MAIL FROM:".length).trim();
          send("250 2.1.0 OK");
        } else if (line.startsWith("RCPT TO:")) {
          recipients.push(line.slice("RCPT TO:".length).trim());
          send("250 2.1.5 OK");
        } else if (line === "DATA") {
          inData = true;
          send("354 End data with <CR><LF>.<CR><LF>");
        } else if (line === "QUIT") {
          send("221 2.0.0 Bye");
          socket.end();
        } else {
          send("500 5.5.1 Unrecognized command");
        }
        newlineIndex = buffer.indexOf("\r\n");
      }
    });
    socket.on("error", () => {});
    socket.once("close", () => sockets.delete(socket));
  });
  return new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      resolve({
        port: server.address().port,
        received,
        commands,
        close: async () => {
          for (const socket of sockets) socket.destroy();
          await new Promise((done) => server.close(done));
        },
      });
    });
  });
}

test("unconfigured SMTP returns explicit unavailable and never leaks configured secret values", async () => {
  const status = describeRecoveryEmail({});
  assert.equal(status.available, false);
  assert.equal(status.reason, "smtp_unconfigured");
  assert.ok(status.missing.includes("OPS_SMTP_HOST"));
  assert.ok(status.missing.includes("OPS_SMTP_PASSWORD"));
  const adapter = createRecoveryEmailAdapter({});
  await assert.rejects(
    () => adapter.sendRecovery({ to: "player@example.test", token: randomBytes(24).toString("base64url") }),
    (error) => error instanceof RecoveryEmailError && error.code === "recovery_email_unavailable" && error.details.reason === "smtp_unconfigured",
  );
  const secretValue = "VerySecretTestPasswordValue";
  const partial = baseEnv(465, "missing-ca.pem", { OPS_SMTP_HOST: "", OPS_SMTP_PASSWORD: secretValue });
  const partialStatus = describeRecoveryEmail(partial);
  assert.equal(partialStatus.available, false);
  assert.equal(JSON.stringify(partialStatus).includes(secretValue), false);
  const insecure = baseEnv(465, "missing-ca.pem", { OPS_SMTP_SECURE: "false" });
  const insecureStatus = describeRecoveryEmail(insecure);
  assert.equal(insecureStatus.available, false);
  assert.ok(insecureStatus.invalid.includes("OPS_SMTP_SECURE"));
  const httpLink = baseEnv(465, "missing-ca.pem", { OPS_RECOVERY_LINK_BASE: "http://game.example.test/recover" });
  assert.ok(describeRecoveryEmail(httpLink).invalid.includes("OPS_RECOVERY_LINK_BASE"));
  const configuredButUnused = createRecoveryEmailAdapter(baseEnv(1, null));
  await assert.rejects(
    () => configuredButUnused.sendRecovery({ to: "not-an-email", token: randomBytes(24).toString("base64url") }),
    (error) => error instanceof RecoveryEmailError && error.code === "recovery_recipient_invalid",
  );
  await assert.rejects(
    () => configuredButUnused.sendRecovery({ to: "player@example.test", token: "short" }),
    (error) => error instanceof RecoveryEmailError && error.code === "recovery_token_invalid",
  );
  await assert.rejects(
    () => configuredButUnused.sendRecovery({ to: "player@example.test", token: randomBytes(24).toString("base64url"), expiresMinutes: 999 }),
    (error) => error instanceof RecoveryEmailError && error.code === "recovery_expiry_invalid",
  );
});

test("configured adapter speaks real implicit-TLS SMTP locally and refuses wrong credentials", async (t) => {
  const tls = ensureLocalTlsFixture();
  if (!tls) {
    t.skip("OpenSSL is not available to generate the local TLS fixture.");
    return;
  }
  const user = "recovery-user";
  const password = "recovery-test-password";
  const server = await startMockSmtp({ keyPath: tls.keyPath, certPath: tls.certPath, expectedUser: user, expectedPassword: password });
  try {
    const adapter = createRecoveryEmailAdapter(baseEnv(server.port, tls.certPath));
    assert.equal(adapter.status().available, true);
    assert.equal(adapter.status().tls_verification_required, true);
    const token = randomBytes(24).toString("base64url");
    const result = await adapter.sendRecovery({ to: "player@example.test", token, expiresMinutes: 20 });
    assert.equal(result.accepted, true);
    assert.equal(result.accepted_for_delivery, true);
    assert.equal(result.tls_verified, true);
    assert.equal(result.recipient_domain, "example.test");
    assert.equal(server.received.length, 1);
    assert.equal(server.received[0].from, "<no-reply@example.test>");
    assert.deepEqual(server.received[0].recipients, ["<player@example.test>"]);
    assert.equal(server.received[0].authUser, user);
    assert.match(server.received[0].data, new RegExp(`https://game\\.example\\.test/recover\\?token=${token}`));
    assert.match(server.received[0].data, /Subject: Password recovery request/);
    assert.match(server.received[0].data, /Open this link within 20 minutes:/);
    assert.equal(server.received[0].data.includes(password), false);
    assert.equal(server.commands.every((entry) => entry.auth_ok), true);
    const wrongAdapter = createRecoveryEmailAdapter(baseEnv(server.port, tls.certPath, { OPS_SMTP_PASSWORD: "wrong-password-value" }));
    await assert.rejects(
      () => wrongAdapter.sendRecovery({ to: "player@example.test", token: randomBytes(24).toString("base64url") }),
      (error) => error instanceof RecoveryEmailError && error.code === "smtp_auth_failed" && error.details.smtp_code === 535,
    );
  } finally {
    await server.close();
  }
});
