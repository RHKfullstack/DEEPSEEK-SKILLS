# Runbook: payment gateway

## Preconditions
- Access to the payment provider status page and the checkout feature flags.

## Steps
1. Check the provider status:
```bash
curl -s https://status.payments.example/api/v2/status.json
```
2. Confirm the breaker state:
```bash
curl -s 'http://prometheus.example:9090/api/v1/query?query=payment_breaker_state'
```
3. If the breaker is open, confirm the degraded path is serving pending payments:
```bash
curl -s -o /dev/null -w "%{http_code}\n" https://shop.example/checkout/pending
```
4. Re-queue pending charges once the provider recovers:
```bash
php artisan payments:requeue --since=30m
```

## Escalation
- Primary: #payments-oncall.
- Provider outage longer than 30 minutes: declare severity-2 and notify support.
