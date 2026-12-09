# Runbook: <alert or failure name>

## Preconditions
- <access this responder must already have>
- <tool or context that must be installed or set>

## Steps
1. <first action, with the command that performs it>
```bash
<literal command>
<literal command>
```
2. <second action>
```bash
<literal command>
```
3. <how to confirm the service recovered>

## Escalation
- Primary: <channel or rotation>.
- No acknowledgement in <n> minutes: <next person or role>.
- No recovery in <n> minutes: <declare severity and who to page>.
