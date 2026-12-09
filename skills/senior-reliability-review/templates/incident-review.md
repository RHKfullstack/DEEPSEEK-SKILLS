# Incident review: <short title>

## Summary

<What users experienced, for how long, and the user-visible impact. No blame.>

## Trigger

<The proximate trigger: the deploy, the config change, the traffic shape.>

## Contributing causes

1. <Systemic cause: a missing guard, a test that watched the wrong signal, a runbook gap.>
2. <Another systemic cause.>

## Detection

<Which alert fired, how long after the first failure, and who responded. If detection was
late, say what was missing rather than who missed it.>

## Impact

- Users affected: <number or percentage>
- Duration: <start to resolution>
- Error budget consumed: <minutes or events, and the percentage of the window budget>

## Action items

| ID | Action | Owner | Due | Tracking | Status |
|---|---|---|---|---|---|
| AI-1 | <the change that makes the failure harder> | <named person> | <YYYY-MM-DD> | <issue> | open |

## Verification

<How at least one fix was proven: the test that fails on the old behaviour, or the failure
re-injected and the guard observed. "Reviewed" is not verification.>
