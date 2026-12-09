# Runbook: catalog reads

## Preconditions
- Access to the catalog cache and the checkout feature flags.

## Steps
1. Confirm the catalog API is slow or failing:
```bash
curl -s -o /dev/null -w "%{http_code} %{time_total}\n" https://catalog.example/api/products?limit=20
```
2. Confirm the cache is warm:
```bash
redis-cli -h cache.example INFO keyspace
```
3. If the dependency is unhealthy, confirm checkout is serving cached names:
```bash
curl -s https://shop.example/checkout | grep -c 'data-catalog="cached"'
```
4. Leave the bulkhead engaged until the catalog p95 returns below 300ms.

## Escalation
- Primary: #catalog-oncall.
- No recovery in 30 minutes: page the checkout reliability lead.
