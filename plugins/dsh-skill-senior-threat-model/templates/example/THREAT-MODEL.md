# Threat model — Acme checkout (worked example)

<!--
  PASSING WORKED EXAMPLE for the senior-threat-model skill. The code under this directory
  is illustrative; the model is structurally complete on purpose, so it doubles as the
  gate's passing fixture. Run, from the plugin root:

      node scripts/check-threat-model.mjs --model templates/example/THREAT-MODEL.md --root templates/example

  The NIST control IDs used here show the required format; they are illustrative and were
  not checked against the SP 800-53 control text.
-->

## 1. Model control

| Field | Value |
|---|---|
| System | Acme checkout (worked example) |
| Design version | example-2026-12-10 |
| Model date | 2026-12-10 |
| Risk tolerance | No cardholder data stored or logged outside the gateway; silent double charges are unacceptable; a degraded checkout for short bursts is tolerable. |
| Model owner | OWNER-1 |
| Peer review | Priya Raman 2026-12-12 |
| Standards editions | OWASP Top 10:2025; CWE Top 25:2025; ASVS v5.0.0; NIST SP 800-53 Rev. 5 |
| Build and ops path | in scope |
| Cross-check | none — this is a worked example, so no incident cross-check was performed |

## 2. Ownership

| ID | Name | Remit |
|---|---|---|
| OWNER-1 | Dana Cruz | Checkout service maintainer and its on-call rota |

## 3. Scope

The scope is the public checkout flow in `routes.php`, the payment controller `src/PaymentController.php`, the server-side total calculation in `src/CheckoutService.php`, the gateway client `src/GatewayClient.php`, the webhook handler `src/WebhookHandler.php`, and the deploy workflow `.github/workflows/deploy.yml`. Out of scope: the payment gateway's internal systems, the card network, and the hosting provider's control plane; those are owned by the respective providers.

## 4. Assumptions

| ID | Assumption | Status | Evidence or consequence |
|---|---|---|---|
| ASM-1 | The gateway signs every webhook with the shared HMAC secret before it is delivered | verified | `src/WebhookHandler.php` reads the signature header and the raw body |
| ASM-2 | TLS terminates at the load balancer and the app sees plain HTTP internally | unverified | No infrastructure configuration is committed in this repository; if TLS terminates inside the app the boundary list and T-2 change. |

## 5. Diagram

```mermaid
flowchart LR
  U[Browser] -->|B-1: card form| A[Checkout app]
  A -->|B-2: API call| G[Payment gateway]
  G -->|B-3: signed webhook| W[Webhook endpoint]
  A -->|B-5: request context| L[(Log sink)]
  CI[CI workflow] -->|B-4: deploy| P[Production]
```

## 6. Assets

| ID | Asset | Value | Properties | Availability impact | Evidence |
|---|---|---|---|---|---|
| A-1 | Cardholder data in the checkout form | critical — a PAN or CVC exposure is a PCI incident and a reportable breach | confidentiality, integrity | none | `src/PaymentController.php` |
| A-2 | Payment gateway API credential | high — anyone holding it can create and query charges as the merchant | confidentiality, integrity | none | `config/payments.php` |
| A-3 | Order and price records | high — a wrong total moves money and cannot be reconstructed from logs | integrity, accountability | degraded | `src/CheckoutService.php` |
| A-4 | Production deployment credential | critical — it grants code execution in production under the service identity | confidentiality, integrity, authenticity | outage | `.github/workflows/deploy.yml` |

## 7. Trust boundaries

| ID | Boundary | From | To | Data crossing |
|---|---|---|---|---|
| B-1 | Cardholder browser to checkout app | browser | application | Card number, CVC, cart contents and the CSRF token over HTTPS |
| B-2 | Checkout app to payment gateway | application | third-party | API credential, amount, card token and idempotency key |
| B-3 | Payment gateway to webhook endpoint | third-party | application | Payment status, order ID and the HMAC signature |
| B-4 | CI workflow to production deploy | ci-cd | admin-plane | Deploy role token, built artifact digest and migration job output |
| B-5 | Checkout app to log sink | application | data-store | Request context and exception payloads, including any card fields accidentally captured |

## 8. Entry points

| ID | Entry point | Channel | Auth | Validation | Boundary |
|---|---|---|---|---|---|
| EP-1 | POST /checkout | internet | customer session cookie | CheckoutRequest: required fields, length caps, CSRF token | B-1, B-2, B-5 |
| EP-2 | POST /gateway/webhook | internet | HMAC signature over the raw body | Signature check before JSON decode, then a schema check | B-3 |
| EP-3 | Deploy workflow on main | build-deploy | OIDC role restricted to the production environment | Protected branch, required review, artifact digest | B-4 |

## 9. Threats

| ID | STRIDE | Boundary | Entry point | Asset | Scenario | Weakness | Likelihood | Impact | Decision |
|---|---|---|---|---|---|---|---|---|---|
| T-1 | spoofing | B-3 | EP-2 | A-3 | An attacker posts a fabricated payment-success callback for an unpaid order; without signature verification the order is marked paid and shipped. | CWE-347 | medium — the endpoint is public and the callback shape is documented | high — free goods ship and reconciliation breaks | mitigate |
| T-2 | tampering | B-1 | EP-1 | A-3 | A customer edits the hidden total field; if the server trusts it the order is persisted below cost and the gateway is asked to charge the edited amount. | CWE-472 | high — the total is rendered into the form and is trivially editable | high — direct revenue loss on every tampered order | mitigate |
| T-3 | information disclosure | B-5 | EP-1 | A-1 | The exception handler serialises the whole request into the log, so a declined card writes the PAN and CVC to the log sink. | CWE-532 | medium — one catch block currently logs the request body | critical — PCI incident and a reportable breach | mitigate |
| T-4 | denial of service | B-1 | EP-1 | A-3 | A scripted burst of checkout posts exhausts the PHP worker pool during a sale, so real customers cannot complete payment. | CWE-770 | medium — no per-IP limit at the edge and the gateway is slow on retries | medium — checkout degrades for minutes during the burst | accept |
| T-5 | elevation of privilege | B-4 | EP-3 | A-4 | A stolen CI token pushes a workflow change that deploys arbitrary code with the production role, bypassing the protected branch. | CWE-269 | low — tokens are short-lived and main requires review | critical — full production compromise | mitigate |
| T-6 | information disclosure | B-2 | EP-1 | A-2 | The gateway key is read from a file under the web root, so a misconfigured static route serves it to any visitor. | CWE-200 | low — the config sits above the document root today | high — charge and refund capability with the merchant credential | mitigate |

## 10. Controls

| ID | Threat | Owner | Control | Standard | Verification | Detection | Status | Ticket |
|---|---|---|---|---|---|---|---|---|
| C-1 | T-1 | OWNER-1 | Verify the HMAC signature over the raw webhook body before decoding or acting on it | NIST SC-13 | `phpunit --filter WebhookSignatureTest` | `payment_webhook_invalid_signature_total` | planned | ACME-141 |
| C-2 | T-2 | OWNER-1 | Recompute the order total from server-side product prices before persisting or charging | NIST SI-10 | `phpunit --filter CheckoutTotalTest` | `checkout_total_mismatch_total` | implemented | — |
| C-3 | T-3 | OWNER-1 | Allowlist logged request fields and redact anything matching a card pattern before writing | NIST AU-3 | `phpunit --filter LogRedactionTest` | `log_redaction_drops_total` | implemented | — |
| C-4 | T-5 | OWNER-1 | Deploy only from a reviewed commit on main through an OIDC role with required reviewers | NIST SI-7 | `gh api repos/acme/checkout/branches/main/protection` | `deploy_denied_total` | implemented | — |
| C-5 | T-6 | OWNER-1 | Keep the gateway credential outside the document root and load it from the environment | NIST SC-12 | `grep -R sk_live public src` | `secret_scan_findings_total` | planned | ACME-152 |

## 11. Residual risk

| Threat | Residual risk | Detection | Review date | Accepted by |
|---|---|---|---|---|
| T-4 | Checkout degrades during a scripted burst until the edge rate limit or the gateway absorbs it; orders fail closed and are never double charged. | `checkout_worker_queue_depth` | 2027-06-30 | OWNER-1 |

## 12. Re-model triggers

- B-1 changes: any new checkout entry point, payment method or field that carries card data.
- B-2 or B-3 changes: gateway API version, webhook signing scheme, or a second payment processor.
- EP-3 changes: the deploy workflow, its OIDC role, or the branch protection rules.
