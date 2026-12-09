# Runbook: checkout availability

## Preconditions
- Access to Grafana and the PagerDuty rotation.
- `kubectl` context set to the production cluster.

## Steps
1. Confirm the failure from the user side:
```bash
curl -s -o /dev/null -w "%{http_code}\n" https://shop.example/checkout
```
2. Read the current burn rate:
```bash
curl -s 'http://prometheus.example:9090/api/v1/query?query=checkout:availability:burn_rate5m'
```
3. If the burn rate stays above 14.4 for ten minutes, roll back the last checkout deploy:
```bash
kubectl -n shop rollout undo deployment/checkout-api
kubectl -n shop rollout status deployment/checkout-api
```
4. Confirm checkout succeeds after the rollback:
```bash
curl -s -o /dev/null -w "%{http_code}\n" https://shop.example/checkout
```

## Escalation
- Primary: #oncall-checkout in Slack.
- No acknowledgement in 5 minutes: page the reliability lead.
- No recovery 15 minutes after rollback: declare severity-1, open the incident channel, and page the engineering manager.
