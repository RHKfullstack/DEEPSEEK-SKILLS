# PLAN_EVIDENCE.md — the evidence row shape the gate reads

One `### PART-nnn` section per completed part. Write it with the CLI so `MASTER_PLAN.md` and
`PLAN_STATE.md` stay generated:

```powershell
plannable evidence PART-001 "passed: guest can book a room and gets a confirmation code" `
  --artifact "npm test -- bookings" --check "exit 0 — 12 passed, 0 failed"
```

That produces exactly:

```markdown
### PART-001

passed: guest can book a room and gets a confirmation code

Artifacts:
- npm test -- bookings
- Check: exit 0 — 12 passed, 0 failed
```

What the gate checks, in order:

1. a label in the summary — `passed` completes a part; `planned`, `implemented` and `unavailable` do not;
2. one artifact row is the command actually run, verbatim;
3. one row is the observed result — `Check:` or `Result:`, or any row containing `exit <n>`;
4. `Unavailable: <reason>` is honest and is never the only row on a completed part;
5. `REPLACE` in any row is an unreplaced template marker and fails the gate.

Replace every value above with the real command and its real output. A copied example is a fabricated
claim: the gate can see the shape, and the owner can re-run the command.
