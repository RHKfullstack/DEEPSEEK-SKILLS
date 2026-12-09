# Incident review: checkout outage, 2026-11-14

## Summary

Checkout failed for 22 minutes after a deploy raised the payment client timeout from
800ms to 5000ms. The connection pool filled, checkout requests queued, and users saw
the generic error page.

## Trigger

A deploy changed `PaymentClient` timeout to 5000ms while the checkout deadline stayed
at 2500ms. The worst-case request outlived its deadline and held a pool connection.

## Contributing causes

1. No config test compared the payment timeout with the checkout deadline.
2. Canary analysis watched HTTP 500s only; checkouts that failed with a form error
   were invisible.
3. The runbook had no rollback step for a timeout change.

## Detection

The availability fast-burn alert paged 4 minutes after the first failure. The on-call
rolled back at minute 18.

## Action items

| ID | Action | Owner | Due | Tracking | Status |
|---|---|---|---|---|---|
| AI-1 | Config test asserting payment timeout < checkout deadline | ana-silva | 2026-11-28 | OPS-481 | closed 2026-11-25 |
| AI-2 | Add checkout success to canary analysis | jose-ramirez | 2026-12-20 | OPS-482 | open |

## Verification

AI-1 was verified by running the new config test against the old 5000ms value: it fails,
and it passes on the corrected 800ms value (CI run 4182).
