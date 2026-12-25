---
name: project-quality-chain
description: "Use whenever about to say done, finished, shipped or \"human na\", and when asked whether something is ready. Turns the claim into a checked artifact - one evidence row per step with the real command, output and exit code, and a gate that refuses prose."
---

# Project Quality Chain

**A completion claim is an artifact, and the artifact is machine-checked.**

Every other skill in this pack owns one check. This one owns the order those checks run in and the
evidence that they ran. Without it, "done" is a sentence; with it, "done" is a file a parser accepts or
refuses. The rule is not "write a nice summary". The rule is: **if `check-delivery.mjs` exits 1, the
change is not complete, whatever the prose says.**

## When this fires

- Before any reply that says done, finished, complete, ready, shipped, pushed, merged, deployed, or
  "human na", and whenever the user asks "is it ready", "ok na ba", "pwede na".
- Whenever a change touched application code, configuration, schema, or dependencies.
- **Not** for a question, a read, a plan, or an explanation. A read-only answer has no delivery check,
  and forcing one trains the user to ignore it.

## The artifact — `DELIVERY-CHECK.md`

One file, one block. The same block ends the completion reply. The file is the record; the reply is a
copy, so if they differ, the file is what the gate checked and the reply is a claim about it.

The block starts with the heading `## Delivery check`, and between that heading and the table sit
exactly the six lines below — a sentence, a note or a seventh field is a different schema and is refused.

**Placement belongs to `organizer`**: this is a run artifact, not a repository file, so it goes wherever
the run's output goes. Pass that path to the gate; this skill does not set it.

### The six metadata lines

| Line | Required value | The gate refuses |
|---|---|---|
| `Claim` | the object that changed and what is now true of it, ≥ 15 chars | a verdict word (`done`, `finished`, `ok`), fewer than three words, a placeholder |
| `Changed` | comma-separated paths (`src/a.ts, tests/a.test.ts`) or `none - <reason ≥ 10 chars>` | a token that is not a path; `none` with no reason |
| `Scale` | `SMALL` \| `LARGE` \| `HEAVY` | anything else |
| `Author` | the agent or person that wrote the change | empty, placeholder |
| `Not verified` | `none - <reason ≥ 15 chars>` or `item - why; item - why` | the line missing; an item with no reason |
| `Verdict` | `DONE` \| `DONE WITH CAVEATS` \| `NOT DONE` | `DONE` with an `UNAVAILABLE` row, a non-empty not-verified list, or an audit that is not `VERIFIED`; `DONE WITH CAVEATS` with no caveat recorded at all |

`NOT DONE` is a legal value in the enum and is still refused as a completion (`E_NOT_A_COMPLETION`):
a failure is reported as a failure, not certified in the block that exists to certify completions. Any
other `- Field:` line is refused (`E_FIELD_UNKNOWN`) — extra evidence is a table row, not a new field.

### The evidence table

Exactly five columns, fixed order; one row per step (and one per `gate` command), in chain order; extra
rows allowed for extra checks (`migration`, `a11y`, `load`).

```
| Step | Status | Command | Observed | Exit |
```

| Cell | Rule |
|---|---|
| `Step` | lowercase kebab-case. `preview`, `convention`, `defaults-grep`, `gate`, `audit` always appear; `release` appears as `PASS` or `N/A - <reason>`. `gate` may repeat — one row per command |
| `Status` | `PASS`, `UNAVAILABLE`, or `N/A`. `N/A` is allowed on `release` only — every other step applies to every change |
| `Command` | the real command in backticks. `N/A` takes `-`. `UNAVAILABLE` still names the command you would have run |
| `Observed` | what it printed: counts, codes, names. Not a feeling |
| `Exit` | the integer exit code for a shell row; `-` for `audit`, `release`, and any `N/A` or `UNAVAILABLE` row |

A step is never silently skipped: **omitting a row is a failure, not an omission**. Two rows for the
same step is a failure too — except `gate`, which takes one row per command so a failing command is the
one the row names.

### What each row must prove

| Step | `PASS` requires | Refused as |
|---|---|---|
| `preview` | `Exit 0`, an ISO-8601 timestamp (`2026-12-10T09:41`), the word approval | `E_OBS_STEP_RULE` |
| `convention` | a file path in the command or the observation | `E_OBS_STEP_RULE` |
| `defaults-grep` | starts with `<n> hits`, and the dispositions (fixed / justified / pre-existing) sum to n | `E_DISPOSITION` |
| `gate` | a number besides the exit code (tests, errors, warnings) | `E_OBS_NO_EVIDENCE` |
| `audit` | `VERDICT (self\|independent[, auditor <name>]) - checked: <a>; <b>` | `E_AUDIT_SHAPE` |
| `release` | `GO` (a `NO-GO` is a stop, not a completion) | `E_OBS_STEP_RULE` |

## The gate

`<skill-base>` is the base directory reported for this skill in `<skill_resources>`.

```powershell
node <skill-base>\scripts\check-delivery.mjs <artifact path>      # or `-` to read the reply on stdin
node <skill-base>\scripts\check-delivery.mjs <artifact path> --json
```

Exit `0` valid completion · `1` refused, one stable code per rule, every finding printed with its line ·
`2` the checker could not evaluate (unreadable file, bad flag). `--help` lists the usage.

It checks the **account**, not the work: schema, required steps, exit-code consistency, disposition
arithmetic, audit independence against `Scale`, and the verdict against the rows. It refuses the artifact
that makes an invented run indistinguishable from a real one — no command, a prose observation, a missing
exit code, a placeholder, a `TODO`, an ellipsis.

Honest limits, so nobody over-trusts it:

- It cannot know a command was really run. That is why the row needs a command, an observation and an
  exit code: fabrication then costs more than running it.
- It does not check that `Changed` paths exist — deleted files and monorepo-relative paths are legal.
- It does not validate the preview approval. `live-preview-gate` owns that record and its gate; this row
  carries only the result.
- It validates the file, not the reply. Do not retype the block into the reply; paste the checked file.

## The chain — six steps, in this order

### 0. Preview — before anything reaches production

Owner: `live-preview-gate`. Run its ship gate (`--stage ship`); this skill does not define
the preview surface, the approval format, or where the record lives. The row carries the verdict, the
exit code and the approval timestamp. **No approval, no `PASS`**: the row is `UNAVAILABLE`, and the
verdict cannot be `DONE`.

### 1. Convention first

Owner: `senior-production-defaults`, Phase 0. Read two existing files of the same layer and copy the
naming, error shape, response envelope, logging and validation location. The row names the files read;
a row that says "followed existing patterns" with no path is refused.

New layer? Say so in one sentence and name the pattern introduced — that sentence is the decision record.

### 2. The defaults grep

Owner: `senior-production-defaults`, Phase 3. Run its grep over the changed paths. Every hit gets one of
**fixed**, **justified**, or **pre-existing**. The counts must add up, and `later` is refused:
`E_DISPOSITION` is what "I will fix it in a follow-up" becomes.

### 3. The project gate

Owner: the project. Run the verification the project declares — not a substitute. **One row per
command**, not one row per `&&` chain: a chain that exits non-zero hides which command failed, and the
block needs the one that failed.

Record the exit code and the counts. Warnings are counted in `Observed`; a gate that only warns is not
gating, and making it fail belongs to `senior-quality-gate`.

No gate in the project? Stop — see Stop conditions, not a silent skip.

### 4. The audit

Owner: `senior-work-audit` (and `senior-code-review` for a diff). One of four verdicts: `VERIFIED`,
`VERIFIED WITH CAVEATS`, `UNVERIFIED`, `REGRESSION FOUND`. Name the auditor and what was checked — an
audit that found nothing still reports its scope.

- `Scale: LARGE` or `HEAVY` requires an auditor who did not write the change. A self-audit is labelled
  `self`, and on LARGE or HEAVY work it is refused (`E_AUDIT_INDEPENDENCE`).
- The audit reports; it does not repair. A defect sends the chain back to step 2, and steps 2–5 run
  again. The audit's conclusion is never edited.

### 5. The release gate

Owner: `senior-release-gate`. Run it only when the reply is about deploying, merging to a protected
branch, or a migration; the row records `GO`. Otherwise the row is `N/A - <reason>`: not a deploy, and
the reason says so.

## Worked example

The block below is `tests/fixtures/pass-small.md`; `tests/run-gate.mjs` runs it through the gate and
requires exit 0, so the example cannot drift from the schema.

```md
## Delivery check

- Claim: CSV export no longer truncates multi-byte fields; fixed in src/export/csv.ts
- Changed: src/export/csv.ts, tests/export/csv.test.ts
- Scale: SMALL
- Author: builder-042
- Not verified: none - the change is one function and its unit test, both exercised by the gate command
- Verdict: DONE

| Step | Status | Command | Observed | Exit |
|---|---|---|---|---|
| preview | PASS | `node .dsh/plugins/dsh-skill-live-preview-gate/scripts/preview-gate.mjs preview/PREVIEW.json --stage ship` | exit 0, 3 facts verified; owner approved 2026-12-10T09:41+08:00 | 0 |
| convention | PASS | `Get-Content src/export/csv.ts, src/export/json.ts` | read 2 files, 380 lines; copied the error envelope and the log call | 0 |
| defaults-grep | PASS | `rg -n "console\.log\|catch \(e\)" src/export` | 3 hits: 2 fixed, 1 pre-existing | 0 |
| gate | PASS | `pnpm test -- --run tests/export/csv.test.ts` | 12 passed, 0 failed, 0 warnings | 0 |
| gate | PASS | `pnpm exec tsc --noEmit` | 0 errors, 214 files | 0 |
| audit | PASS | `subagent senior-code-review on the diff` | VERIFIED (independent, auditor reviewer-3) - checked: byte-boundary math; error path | - |
| release | N/A | - | not a deploy - local branch fix, no protected branch | - |
```

Copy `templates/delivery-check.md` as the starting point. **It fails the gate unchanged** — the
placeholders are instructions to invent, and the gate treats them as such.

## Boundaries — what this skill does not own

| Owner | Owns | This skill consumes |
|---|---|---|
| `organizer` | where an artifact lives, and the deletion gate | the artifact path, passed to the gate |
| `live-preview-gate` | the preview surface, `preview/PREVIEW.json`, the approval record and its checker | the verdict, exit code and timestamp in the `preview` row |
| `senior-production-defaults` | what a "default" is (Phase 3) and the convention read (Phase 0) | the two rows and their counts |
| `senior-quality-gate` | making a gate exist and making it fail | the command it installs |
| `senior-work-audit`, `senior-code-review` | the audit method and its findings | the verdict and the `checked:` list |
| `senior-release-gate` | the go/no-go and the rollback plan | the `release` row |
| `webapp-build` | a web app's spec and `check-app.mjs`, which runs the production build in a browser | its `CHECK-APP ... -> PASS` line as the project gate for a web app (`CHECK-APP mode=desktop` on the packaged app for a desktop app) |

Duplicating any of them here is the defect this table exists to prevent: the order and the evidence are
this skill's ground, and nothing else is.

## Stop conditions

Stop means: do not emit the block, and say what failed and what is needed. Do not guess a command, an
exit code, or an approval into existence.

1. **A row cannot be filled truthfully** — stop. Reporting `NOT DONE` (no block) with the failing
   command is a finished answer; inventing the row is not.
2. **The project declares no gate** — stop and load `senior-quality-gate` to install one; a completion
   report is not the place to silently become an installation project. If the owner declines, the row is
   `UNAVAILABLE` and the verdict is at best `DONE WITH CAVEATS`.
3. **The audit found a defect** — stop the completion claim; fix, return to step 2, re-run steps 2–5.
4. **The preview has no explicit approval** — stop. Silence is not approval; the row is `UNAVAILABLE`
   and the verdict cannot be `DONE`.
5. **The defaults grep has an undispositioned hit** — stop. Fix it or justify it; `later` is not a
   justification.
6. **A required step's tool is unavailable** — stop that row as `UNAVAILABLE`, with the exact command
   you would have run and the reason you could not. The verdict downgrades; the row is not deleted.
7. **`Scale` is LARGE or HEAVY and the auditor wrote the change** — stop and get an independent audit.
8. **`check-delivery.mjs` exits 1** — stop. Fix the artifact, never the checker. Editing the gate to
   pass is the failure the gate exists to prevent.

## Definition of done

- The artifact exists at the path `organizer` assigned, and `check-delivery.mjs` exits `0` on it.
- The evidence block in the reply is that file, copied — not retyped, not summarised.
- The verdict is `DONE` or `DONE WITH CAVEATS`; every `UNAVAILABLE` row appears in `Not verified`.
- A `NOT DONE` reply carries no block: it carries the failing command and what the next attempt needs.

## Sink retention

`DELIVERY-CHECK.md` is copied into the project tree when the owner keeps it, or its run is pinned with an empty `.keep` file in the run directory. The sink copy alone is removed by the successor sweep 24 hours after the run's newest file.
