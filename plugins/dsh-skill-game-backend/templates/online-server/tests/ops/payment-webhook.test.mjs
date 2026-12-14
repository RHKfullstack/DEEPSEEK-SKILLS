/** Owns fail-closed tests for the payment webhook verifier using only synthetic locally signed payloads. */

import test from "node:test";
import assert from "node:assert/strict";
import { createHmac, randomBytes } from "node:crypto";
import { PaymentWebhookError, createPaymentWebhookVerifier, describePaymentWebhook } from "../../ops/payment-webhook.mjs";

const NOW_SECONDS = 1_800_000_000;
const NOW_MS = NOW_SECONDS * 1_000;
const SECRET = `whsec_local_${randomBytes(16).toString("hex")}`;

function makeEnv(overrides = {}) {
  return {
    OPS_PAYMENT_PROVIDER: "stripe",
    STRIPE_WEBHOOK_SECRET: SECRET,
    OPS_PAYMENT_CURRENCY: "usd",
    OPS_PAYMENT_LIVEMODE: "false",
    ...overrides,
  };
}

function checkoutEvent(overrides = {}) {
  return {
    id: "evt_local_checkout_001",
    type: "checkout.session.completed",
    livemode: false,
    data: {
      object: {
        id: "cs_local_checkout_001",
        payment_status: "paid",
        amount_total: 1999,
        currency: "usd",
        metadata: { account_id: "acc-local-test" },
      },
    },
    ...overrides,
  };
}

function sign(rawBody, { secret = SECRET, timestampSeconds = NOW_SECONDS } = {}) {
  const digest = createHmac("sha256", secret).update(`${timestampSeconds}.${rawBody}`).digest("hex");
  return `t=${timestampSeconds},v1=${digest}`;
}

function verifyEvent(event, { env = makeEnv(), nowMs = NOW_MS, header, rawBody } = {}) {
  const verifier = createPaymentWebhookVerifier(env);
  const body = rawBody ?? JSON.stringify(event);
  return verifier.verifyWebhook({ headers: { "stripe-signature": header ?? sign(body) }, rawBody: body, nowMs });
}

function assertWebhookError(fn, code) {
  assert.throws(fn, (error) => error instanceof PaymentWebhookError && error.code === code);
}

test("unconfigured or unsupported payment providers fail closed without exposing secrets", () => {
  const rawBody = JSON.stringify(checkoutEvent());
  assert.equal(describePaymentWebhook({}).configured, false);
  const verifier = createPaymentWebhookVerifier({});
  assertWebhookError(
    () => verifier.verifyWebhook({ headers: { "stripe-signature": "t=1,v1=00" }, rawBody, nowMs: NOW_MS }),
    "payment_provider_unconfigured",
  );
  const partial = createPaymentWebhookVerifier(makeEnv({ STRIPE_WEBHOOK_SECRET: "" }));
  assert.equal(partial.configured, false);
  assert.deepEqual(partial.describe().missing, ["STRIPE_WEBHOOK_SECRET"]);
  const unsupported = createPaymentWebhookVerifier({ OPS_PAYMENT_PROVIDER: "paypal" });
  assert.equal(unsupported.configured, false);
  assertWebhookError(
    () => unsupported.verifyWebhook({ headers: { "stripe-signature": "t=1,v1=00" }, rawBody, nowMs: NOW_MS }),
    "payment_provider_unsupported",
  );
  const secretLeakProbe = createPaymentWebhookVerifier(makeEnv({ STRIPE_WEBHOOK_SECRET: "whsec_tiny" }));
  assert.equal(JSON.stringify(secretLeakProbe.describe()).includes("whsec_tiny"), false);
  assert.deepEqual(secretLeakProbe.describe().invalid, ["STRIPE_WEBHOOK_SECRET"]);
});

test("verified synthetic checkout webhook returns provider-derived receipt and never credits a wallet", () => {
  const verifier = createPaymentWebhookVerifier(makeEnv());
  const event = checkoutEvent();
  const rawBody = JSON.stringify(event);
  const result = verifier.verifyWebhook({ headers: { "Stripe-Signature": sign(rawBody) }, rawBody, nowMs: NOW_MS });
  assert.equal(result.verified, true);
  assert.equal(result.provider, "stripe");
  assert.equal(result.event_id, event.id);
  assert.equal(result.event_type, "checkout.session.completed");
  assert.equal(result.livemode, false);
  assert.deepEqual(result.receipt, {
    provider_object_id: "cs_local_checkout_001",
    account_id: "acc-local-test",
    amount_minor: 1999,
    currency: "usd",
    paid: true,
  });
  assert.equal(result.wallet_credit_applied, false);
  assert.equal(verifier.describe().wallet_credit_supported, false);
  const payload = {
    id: "evt_local_intent_001",
    type: "payment_intent.succeeded",
    livemode: false,
    data: { object: { id: "pi_local_intent_001", status: "succeeded", amount_received: 2500, currency: "usd", metadata: { account_id: "acc-local-test" } } },
  };
  const intentBody = JSON.stringify(payload);
  const intentResult = verifier.verifyWebhook({ headers: { "stripe-signature": sign(intentBody) }, rawBody: intentBody, nowMs: NOW_MS });
  assert.equal(intentResult.receipt.amount_minor, 2500);
  assert.equal(intentResult.receipt.provider_object_id, "pi_local_intent_001");
});

test("webhook signature, raw-body tamper, replay tolerance and rotated-signature handling", () => {
  const verifier = createPaymentWebhookVerifier(makeEnv());
  const original = JSON.stringify(checkoutEvent());
  const header = sign(original);
  const tampered = JSON.stringify(checkoutEvent({ data: { object: { ...checkoutEvent().data.object, amount_total: 999_999 } } }));
  assertWebhookError(
    () => verifier.verifyWebhook({ headers: { "stripe-signature": header }, rawBody: tampered, nowMs: NOW_MS }),
    "webhook_signature_invalid",
  );
  const tamperedHeader = header.replace(/v1=(.)/, (_, first) => `v1=${first === "a" ? "b" : "a"}`);
  assertWebhookError(
    () => verifier.verifyWebhook({ headers: { "stripe-signature": tamperedHeader }, rawBody: original, nowMs: NOW_MS }),
    "webhook_signature_invalid",
  );
  assertWebhookError(
    () => verifier.verifyWebhook({ headers: {}, rawBody: original, nowMs: NOW_MS }),
    "webhook_signature_missing",
  );
  assertWebhookError(
    () => verifier.verifyWebhook({ headers: { "stripe-signature": "v1=zzzz" }, rawBody: original, nowMs: NOW_MS }),
    "webhook_signature_malformed",
  );
  assertWebhookError(
    () => verifier.verifyWebhook({ headers: { "stripe-signature": header }, rawBody: original, nowMs: NOW_MS + 301_000 }),
    "webhook_timestamp_out_of_tolerance",
  );
  const validSignature = header.split("v1=")[1];
  const rotated = `t=${NOW_SECONDS},v1=${"0".repeat(64)},v1=${validSignature}`;
  const rotatedResult = verifier.verifyWebhook({ headers: { "stripe-signature": rotated }, rawBody: original, nowMs: NOW_MS });
  assert.equal(rotatedResult.verified, true);
  const wrongSecretHeader = sign(original, { secret: `whsec_local_${randomBytes(16).toString("hex")}` });
  assertWebhookError(
    () => verifier.verifyWebhook({ headers: { "stripe-signature": wrongSecretHeader }, rawBody: original, nowMs: NOW_MS }),
    "webhook_signature_invalid",
  );
});

test("verified webhook still rejects unsupported, unpaid, mismatched or malformed receipts", () => {
  assertWebhookError(() => verifyEvent(checkoutEvent({ type: "customer.created" })), "webhook_event_unsupported");
  assertWebhookError(() => verifyEvent(checkoutEvent(), { env: makeEnv({ OPS_PAYMENT_LIVEMODE: "true" }) }), "webhook_livemode_mismatch");
  assertWebhookError(() => verifyEvent(checkoutEvent(), { env: makeEnv({ OPS_PAYMENT_CURRENCY: "eur" }) }), "webhook_currency_mismatch");
  const unpaid = checkoutEvent();
  unpaid.data.object.payment_status = "unpaid";
  assertWebhookError(() => verifyEvent(unpaid), "webhook_payment_not_paid");
  const zeroAmount = checkoutEvent();
  zeroAmount.data.object.amount_total = 0;
  assertWebhookError(() => verifyEvent(zeroAmount), "webhook_amount_invalid");
  const missingBinding = checkoutEvent();
  missingBinding.data.object.metadata = {};
  assertWebhookError(() => verifyEvent(missingBinding), "webhook_account_binding_invalid");
  const badObject = checkoutEvent();
  badObject.data.object.id = "pi_wrong_prefix";
  assertWebhookError(() => verifyEvent(badObject), "webhook_receipt_invalid");
  const rawBadJson = "not-json";
  assertWebhookError(
    () => verifyEvent(null, { rawBody: rawBadJson, header: sign(rawBadJson) }),
    "webhook_payload_invalid",
  );
  const rawArray = "[]";
  assertWebhookError(
    () => verifyEvent(null, { rawBody: rawArray, header: sign(rawArray) }),
    "webhook_payload_invalid",
  );
  const invalidTolerance = createPaymentWebhookVerifier(makeEnv({ OPS_PAYMENT_TOLERANCE_SECONDS: "99999" }));
  assert.equal(invalidTolerance.configured, false);
  assert.deepEqual(invalidTolerance.describe().invalid, ["OPS_PAYMENT_TOLERANCE_SECONDS"]);
});
