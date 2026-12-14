/** Owns the fail-closed payment webhook verifier boundary that only emits receipts derived from verified provider events. */

import { createHmac, timingSafeEqual } from "node:crypto";

const PROVIDER_STRIPE = "stripe";
const DEFAULT_TOLERANCE_SECONDS = 300;
const MIN_TOLERANCE_SECONDS = 30;
const MAX_TOLERANCE_SECONDS = 900;
const MS_PER_SECOND = 1_000;
const MIN_WEBHOOK_SECRET_LENGTH = 16;
const SUPPORTED_EVENT_TYPES = new Set(["checkout.session.completed", "payment_intent.succeeded"]);
const CURRENCY_PATTERN = /^[a-z]{3}$/;
const ACCOUNT_ID_PATTERN = /^[A-Za-z0-9_.:-]{3,128}$/;
const EVENT_ID_PATTERN = /^evt_[A-Za-z0-9_]{3,128}$/;
const CHECKOUT_OBJECT_PATTERN = /^cs_[A-Za-z0-9_]{3,128}$/;
const PAYMENT_INTENT_OBJECT_PATTERN = /^pi_[A-Za-z0-9_]{3,128}$/;
const SIGNATURE_HEX_PATTERN = /^[0-9a-fA-F]{64}$/;
const TIMESTAMP_PATTERN = /^\d{1,16}$/;
const STRIPE_SIGNATURE_VERSION = "v1";
const STRIPE_TIMESTAMP_KEY = "t";
const STRIPE_SIGNATURE_HEADER = "stripe-signature";
const ENV = Object.freeze({
  PROVIDER: "OPS_PAYMENT_PROVIDER",
  STRIPE_WEBHOOK_SECRET: "STRIPE_WEBHOOK_SECRET",
  CURRENCY: "OPS_PAYMENT_CURRENCY",
  LIVEMODE: "OPS_PAYMENT_LIVEMODE",
  TOLERANCE_SECONDS: "OPS_PAYMENT_TOLERANCE_SECONDS",
});

export class PaymentWebhookError extends Error {
  constructor(code, message, details = {}) {
    super(message);
    this.name = "PaymentWebhookError";
    this.code = code;
    this.details = details;
  }
}

function isPlainObject(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function readConfiguration(env) {
  const provider = String(env[ENV.PROVIDER] ?? "").trim().toLowerCase();
  const missing = [];
  const invalid = [];
  if (!provider) missing.push(ENV.PROVIDER);
  else if (provider !== PROVIDER_STRIPE) invalid.push(ENV.PROVIDER);
  if (provider === PROVIDER_STRIPE) {
    const secret = typeof env[ENV.STRIPE_WEBHOOK_SECRET] === "string" ? env[ENV.STRIPE_WEBHOOK_SECRET] : "";
    if (!secret) missing.push(ENV.STRIPE_WEBHOOK_SECRET);
    else if (secret.length < MIN_WEBHOOK_SECRET_LENGTH) invalid.push(ENV.STRIPE_WEBHOOK_SECRET);
    const currency = String(env[ENV.CURRENCY] ?? "").trim().toLowerCase();
    if (!currency) missing.push(ENV.CURRENCY);
    else if (!CURRENCY_PATTERN.test(currency)) invalid.push(ENV.CURRENCY);
    const livemodeRaw = String(env[ENV.LIVEMODE] ?? "").trim().toLowerCase();
    if (!livemodeRaw) missing.push(ENV.LIVEMODE);
    else if (!["true", "false"].includes(livemodeRaw)) invalid.push(ENV.LIVEMODE);
    let toleranceSeconds = DEFAULT_TOLERANCE_SECONDS;
    if (env[ENV.TOLERANCE_SECONDS] !== undefined && env[ENV.TOLERANCE_SECONDS] !== "") {
      const parsed = Number(env[ENV.TOLERANCE_SECONDS]);
      if (!Number.isInteger(parsed) || parsed < MIN_TOLERANCE_SECONDS || parsed > MAX_TOLERANCE_SECONDS) invalid.push(ENV.TOLERANCE_SECONDS);
      else toleranceSeconds = parsed;
    }
    const configured = missing.length === 0 && invalid.length === 0;
    return {
      provider: provider || null,
      configured,
      missing,
      invalid,
      secret: configured ? secret : null,
      expectedCurrency: currency,
      expectedLivemode: livemodeRaw === "true",
      toleranceSeconds,
    };
  }
  if (provider) invalid.push(ENV.PROVIDER);
  return {
    provider: provider || null,
    configured: false,
    missing,
    invalid,
    secret: null,
    expectedCurrency: null,
    expectedLivemode: null,
    toleranceSeconds: DEFAULT_TOLERANCE_SECONDS,
  };
}

export function describePaymentWebhook(env = process.env) {
  const config = readConfiguration(env);
  return {
    provider: config.provider,
    configured: config.configured,
    missing: config.missing,
    invalid: config.invalid,
    expected_currency: config.expectedCurrency,
    expected_livemode: config.expectedLivemode,
    tolerance_seconds: config.toleranceSeconds,
    wallet_credit_supported: false,
  };
}

export function createPaymentWebhookVerifier(env = process.env) {
  const config = readConfiguration(env);
  return Object.freeze({
    provider: config.provider,
    configured: config.configured,
    describe: () => describePaymentWebhook(env),
    verifyWebhook({ headers, rawBody, nowMs = Date.now() } = {}) {
      if (!config.configured) {
        const code = config.provider === PROVIDER_STRIPE ? "payment_provider_unconfigured" : config.provider ? "payment_provider_unsupported" : "payment_provider_unconfigured";
        throw new PaymentWebhookError(code, "Payment webhook verification is unavailable until the provider and signing configuration are complete.", {
          missing: config.missing,
          invalid: config.invalid,
        });
      }
      return verifyStripeWebhook(config, { headers, rawBody, nowMs });
    },
  });
}

function getHeader(headers, targetName) {
  if (!isPlainObject(headers)) return null;
  for (const [name, value] of Object.entries(headers)) {
    if (name.toLowerCase() !== targetName) continue;
    if (Array.isArray(value)) return typeof value[0] === "string" ? value[0] : null;
    return typeof value === "string" ? value : null;
  }
  return null;
}

function parseStripeSignature(header) {
  if (typeof header !== "string" || header.trim().length === 0) {
    throw new PaymentWebhookError("webhook_signature_missing", "Stripe-Signature header is required.");
  }
  const timestamps = [];
  const signatures = [];
  for (const rawPart of header.split(",")) {
    const part = rawPart.trim();
    if (!part) continue;
    const pair = part.split("=");
    if (pair.length !== 2) throw new PaymentWebhookError("webhook_signature_malformed", "Stripe-Signature header is malformed.");
    const [key, value] = pair;
    if (key === STRIPE_TIMESTAMP_KEY) {
      if (!TIMESTAMP_PATTERN.test(value)) throw new PaymentWebhookError("webhook_signature_malformed", "Stripe-Signature timestamp is malformed.");
      timestamps.push(Number(value));
    }
    if (key === STRIPE_SIGNATURE_VERSION) {
      if (!SIGNATURE_HEX_PATTERN.test(value)) throw new PaymentWebhookError("webhook_signature_malformed", "Stripe-Signature digest is malformed.");
      signatures.push(Buffer.from(value, "hex"));
    }
  }
  if (timestamps.length !== 1 || signatures.length === 0) {
    throw new PaymentWebhookError("webhook_signature_malformed", "Stripe-Signature must carry one timestamp and at least one v1 signature.");
  }
  return { timestampSeconds: timestamps[0], signatures };
}

function verifyStripeSignature({ signatureHeader, rawBuffer, config, nowMs }) {
  const { timestampSeconds, signatures } = parseStripeSignature(signatureHeader);
  const nowSeconds = Math.floor(nowMs / MS_PER_SECOND);
  if (Math.abs(nowSeconds - timestampSeconds) > config.toleranceSeconds) {
    throw new PaymentWebhookError("webhook_timestamp_out_of_tolerance", "Webhook timestamp is outside the accepted replay tolerance.");
  }
  const signedPayload = Buffer.concat([Buffer.from(`${timestampSeconds}.`, "utf8"), rawBuffer]);
  const expected = createHmac("sha256", config.secret).update(signedPayload).digest();
  const matches = signatures.some((candidate) => candidate.length === expected.length && timingSafeEqual(candidate, expected));
  if (!matches) throw new PaymentWebhookError("webhook_signature_invalid", "Webhook signature verification failed.");
}

function extractReceipt(event, config) {
  if (!EVENT_ID_PATTERN.test(String(event.id ?? ""))) throw new PaymentWebhookError("webhook_payload_invalid", "Webhook event id is missing or malformed.");
  if (!SUPPORTED_EVENT_TYPES.has(event.type)) throw new PaymentWebhookError("webhook_event_unsupported", "Webhook event type is not accepted by this receipt boundary.");
  if (typeof event.livemode !== "boolean") throw new PaymentWebhookError("webhook_payload_invalid", "Webhook event livemode flag is missing.");
  if (event.livemode !== config.expectedLivemode) throw new PaymentWebhookError("webhook_livemode_mismatch", "Webhook event livemode does not match the configured payment mode.");
  const object = event.data?.object;
  if (!isPlainObject(object)) throw new PaymentWebhookError("webhook_payload_invalid", "Webhook event data object is missing.");
  const isCheckout = event.type === "checkout.session.completed";
  if (isCheckout && object.payment_status !== "paid") throw new PaymentWebhookError("webhook_payment_not_paid", "Checkout session is not paid.");
  if (!isCheckout && object.status !== "succeeded") throw new PaymentWebhookError("webhook_payment_not_paid", "Payment intent is not succeeded.");
  const amountMinor = isCheckout ? object.amount_total : object.amount_received;
  if (!Number.isSafeInteger(amountMinor) || amountMinor <= 0) throw new PaymentWebhookError("webhook_amount_invalid", "Verified event does not carry a positive integer minor-unit amount.");
  const currency = typeof object.currency === "string" ? object.currency.toLowerCase() : "";
  if (!CURRENCY_PATTERN.test(currency) || currency !== config.expectedCurrency) {
    throw new PaymentWebhookError("webhook_currency_mismatch", "Verified event currency does not match the configured settlement currency.");
  }
  const objectId = object.id;
  const idPattern = isCheckout ? CHECKOUT_OBJECT_PATTERN : PAYMENT_INTENT_OBJECT_PATTERN;
  if (typeof objectId !== "string" || !idPattern.test(objectId)) throw new PaymentWebhookError("webhook_receipt_invalid", "Verified event object id is missing or malformed.");
  const accountId = object.metadata?.account_id;
  if (typeof accountId !== "string" || !ACCOUNT_ID_PATTERN.test(accountId)) {
    throw new PaymentWebhookError("webhook_account_binding_invalid", "Verified event metadata must bind a valid account_id.");
  }
  return {
    verified: true,
    provider: PROVIDER_STRIPE,
    event_id: event.id,
    event_type: event.type,
    livemode: event.livemode,
    receipt: {
      provider_object_id: objectId,
      account_id: accountId,
      amount_minor: amountMinor,
      currency,
      paid: true,
    },
    wallet_credit_applied: false,
  };
}

function verifyStripeWebhook(config, { headers, rawBody, nowMs }) {
  const signatureHeader = getHeader(headers, STRIPE_SIGNATURE_HEADER);
  if (!signatureHeader) throw new PaymentWebhookError("webhook_signature_missing", "Stripe-Signature header is required.");
  const rawBuffer = Buffer.isBuffer(rawBody) ? rawBody : Buffer.from(String(rawBody ?? ""), "utf8");
  if (rawBuffer.byteLength === 0) throw new PaymentWebhookError("webhook_payload_invalid", "Raw webhook body is required.");
  if (!Number.isFinite(nowMs)) throw new PaymentWebhookError("webhook_timestamp_invalid", "Verification clock must be a finite epoch millisecond value.");
  verifyStripeSignature({ signatureHeader, rawBuffer, config, nowMs });
  let event;
  try {
    event = JSON.parse(rawBuffer.toString("utf8"));
  } catch {
    throw new PaymentWebhookError("webhook_payload_invalid", "Verified webhook body is not valid JSON.");
  }
  if (!isPlainObject(event)) throw new PaymentWebhookError("webhook_payload_invalid", "Verified webhook body must be a JSON object.");
  return extractReceipt(event, config);
}
