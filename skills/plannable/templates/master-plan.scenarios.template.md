# MASTER_PLAN.md — scenario and part rows

`plannable create` fills these from a generic scenario bank. Replace the scenario lines and every part
`Outcome:` with the product's own words before implementing; the gate reads the `Outcome:` lines and the
three sub-rows of every part.

```markdown
## Product Scenarios

### SCN-001: REPLACE: a specific actor and action ("A guest books a room for a date range")
Outcome: REPLACE: what the user can do and observe, including the failure direction

### SCN-002: REPLACE: the second scenario, a different user goal
Outcome: REPLACE: the observable result of that goal

## Phase 1: REPLACE: the phase name

- [ ] Part 1: Read `plans/PART1_PLAN.ai.md`
  - Scenario: SCN-001
  - Outcome: REPLACE: the observable result of this part (one sentence, no "creation works")
  - Evidence: pending

- [ ] Part 2: Read `plans/PART2_PLAN.ai.md`
  - Scenario: SCN-002
  - Outcome: REPLACE: the observable result of this part
  - Evidence: pending
```

Rules the gate enforces on this file:

- a scenario row is `### SCN-nnn: <title>` immediately followed by `Outcome: <text>`; no duplicates;
- a part row is `- [ ] Part n: Read \`plans/…\`` followed by `Scenario:`, `Outcome:` and `Evidence:` rows;
- `Outcome: … creation works` / `management works` / `review works` is draft wording and fails;
- `REPLACE` is a template marker and fails.
