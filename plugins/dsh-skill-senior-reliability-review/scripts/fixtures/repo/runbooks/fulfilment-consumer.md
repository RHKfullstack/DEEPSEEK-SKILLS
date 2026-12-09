# Runbook: fulfilment consumer freshness

## Preconditions
- Access to the consumer dashboard and the Kafka admin CLI.
- Know the current consumer group name from the deployment config.

## Steps
1. Read the consumer lag:
```bash
kafka-consumer-groups.sh --bootstrap-server kafka.example:9092 --describe --group fulfilment
```
2. Check whether the consumer is running:
```bash
kubectl -n shop get pods -l app=fulfilment-consumer
kubectl -n shop logs -l app=fulfilment-consumer --tail=100
```
3. If the consumer is stuck on a poison message, move the offset past it and record the message id:
```bash
kafka-consumer-groups.sh --bootstrap-server kafka.example:9092 --group fulfilment --reset-offsets --to-latest --topic orders --execute
```
4. Confirm lag is falling:
```bash
kafka-consumer-groups.sh --bootstrap-server kafka.example:9092 --describe --group fulfilment
```

## Escalation
- Primary: #oncall-fulfilment.
- No recovery in 20 minutes: page the fulfilment lead and declare severity-1.
