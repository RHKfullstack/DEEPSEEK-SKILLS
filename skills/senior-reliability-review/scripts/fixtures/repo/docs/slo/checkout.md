# Checkout SLOs

Service: checkout-api. Reviewed: 2026-12-10.

## SLIs and SLOs

| SLO | SLI | Target | Window | Baseline |
|---|---|---|---|---|
| checkout-availability-28d | good checkout requests / valid checkout requests | 99.9% | 28 days | 99.94% |
| checkout-latency-28d | checkout requests under 400ms / valid requests | 99.0% | 28 days | 99.5% |
| fulfilment-freshness-28d | fulfilment events under 60s lag / all events | 99.0% | 28 days | 99.7% |

Availability is measured at the edge, from the request metrics the CDN and the
application both feed. Latency is measured from the same edge histogram. Fulfilment
freshness is measured from the consumer lag histogram, `event.created_at` to commit.

## Error-budget policy

Owner: maria-chen (reliability lead).

| Budget consumed | Consequence |
|---|---|
| 50% | Freeze non-critical feature work in checkout; reliability fixes go first. |
| 75% | Escalate to the engineering manager; every checkout change needs a reliability review. |
| 100% | Feature freeze until the budget recovers above 50%; the team works only on reliability. |

Last invoked: 2026-11-15, after the checkout outage. The policy is proven at least once.
