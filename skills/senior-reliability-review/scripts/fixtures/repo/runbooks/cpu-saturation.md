# Runbook: checkout CPU saturation

## Preconditions
- Access to the production cluster and the checkout dashboard.

## Steps
1. Confirm the saturation is real and not a metrics gap:
```bash
kubectl -n shop top pods -l app=checkout-api
kubectl -n shop get hpa checkout-api
```
2. Check whether the saturation precedes user-visible errors. If the error rate is flat, treat it as capacity work and close the ticket:
```bash
curl -s 'http://prometheus.example:9090/api/v1/query?query=sum(rate(checkout_requests_total{outcome="error"}[5m]))/sum(rate(checkout_requests_total[5m]))'
```
3. If the error rate is rising, scale out and watch p95:
```bash
kubectl -n shop scale deployment/checkout-api --replicas=12
kubectl -n shop rollout status deployment/checkout-api
```
4. Record the saturation cause and the change in the incident ticket.

## Escalation
- Primary: #platform-oncall.
- If scaling does not reduce p95 within 15 minutes, page the reliability lead.
