# Runbook: checkout latency

## Preconditions
- Access to the checkout dashboard and the production database read replica.

## Steps
1. Find the slow span:
```bash
curl -s 'http://jaeger.example:16686/api/traces?service=checkout-api&lookback=1h&limit=20'
```
2. Check the payment gateway latency:
```bash
curl -s 'http://prometheus.example:9090/api/v1/query?query=histogram_quantile(0.95,sum(rate(payment_request_seconds_bucket[5m]))by(le))'
```
3. If the gateway is the bottleneck, confirm the circuit breaker is open and the degraded path is serving:
```bash
curl -s 'http://prometheus.example:9090/api/v1/query?query=payment_breaker_state'
```
4. If the database is the bottleneck, find the slow query on the replica:
```bash
psql "$REPLICA_DSN" -c "SELECT pid, now() - query_start AS age, query FROM pg_stat_activity WHERE state = 'active' ORDER BY age DESC LIMIT 5;"
```

## Escalation
- Primary: #oncall-checkout.
- Payment gateway owner: #payments-oncall.
- No recovery in 20 minutes: declare severity-1 and page the engineering manager.
