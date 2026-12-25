---
name: plannable
description: Use for plannable create, run-next, status, verify or complete, and before implementing any part a draft plan produced. Always-on - load it on every turn. Ships a plan gate that exits 1 on a generic draft, a placeholder file or check, and evidence that never ran.
---

[PLANNABLE — DeepSeek Harness Edition]

Scenario-driven implementation planning via the `plannable` CLI (globally installed). Use this workflow when the user asks to plan, build step-by-step, or implement a feature in parts.

## Priority vs Plan Mode

If the session is in plan mode (the plan-mode plugin's guidance is active), plan mode wins for THIS turn: explore and submit your plan via exit_plan_mode; do not edit files yet. Once the user approves or leaves plan mode, resume plannable implementation: run `plannable run-next` and continue part-by-part. Do not treat plannable's part files as the plan-mode deliverable — the plan-mode plan describes the work; plannable tracks its execution.

## Commands

```txt
plannable create "<goal>"      # create MASTER_PLAN.md with parts
plannable run-next             # print the next pending part + CTX
plannable status               # overview of parts and state
plannable verify               # plan-integrity checks (44 on the 3-part draft; 8 + 12 per part after)
plannable evidence PART-XXX "message" --artifact "cmd" [--check "observed result"]   # record evidence
plannable complete PART-XXX    # check off a part after evidence
plannable doctor [--json]      # diagnose plan state
plannable repair               # regenerate PLAN_STATE.md
plannable compress plan.md     # convert a Markdown plan to plans/<name>.ai.md
plannable expand [plans/PART1_PLAN.ai.md]   # print a part as readable Markdown
```

## Where the plan files live

The plan is the memory of one run, so it lives in that run's sink:

```
.work/<YYYY-MM-DD>-<slug>/
├── MASTER_PLAN.md
├── PLAN_STATE.md
├── PLAN_EVIDENCE.md
└── plans/PART<n>_PLAN.ai.md
```

- **Never** put `MASTER_PLAN.md` at the project root. It is the run's memory, not a deliverable, and a root-level plan file is exactly the clutter `organizer` forbids.
- Run `plannable create` from the sink, or move the three files there immediately after it.
- The CLI resolves every plan path against the current directory, so run `plannable` from the sink directory. `parts/` is not a plannable directory: the CLI writes `plans/PART<n>_PLAN.ai.md` and `plannable verify` requires `plans/`.
- **Exception:** a plan the owner asks to keep (a roadmap, a client-facing plan) is a durable document - it goes to `docs/plans/<goal>.md`, committed.
- The same split decides everything else in this skill: a **deploy checklist, runbook, release note or ADR** is read after the run, so it belongs in the **project tree** - never in the sink.

## Rules

- **Check for an existing plan first.** Before `plannable create`, list `.work/` for the newest run and read its `MASTER_PLAN.md` / `PLAN_STATE.md`. If the goal continues that work, resume it (`plannable status`, `plannable run-next`) instead of creating a second plan - two plans for one goal is the defect `organizer` calls one-home-per-idea.

- Treat `plannable create a CRM` as `plannable create "CRM"` - quote the goal. Unquoted, every positional word joins the product name: `plannable create a CRM` names the product `A CRM` (measured), which then appears in `MASTER_PLAN.md`, `PLAN_STATE.md` and every part `CTX`.
- Do not require `plannable init` before `plannable create`.
- Always read `MASTER_PLAN.md` first.
- Treat `plannable run-next` as the command to load the next pending part.
- Never load all part files unless the user explicitly asks.
- Implement one part at a time. Do not edit unrelated files.
- Stop on stop conditions in the active part.
- Run listed verification commands where possible.
- Record evidence in `PLAN_EVIDENCE.md` before checking off work.
- Let `plannable evidence`/`plannable complete` regenerate `PLAN_STATE.md`; do not hand-edit it.
- Check off the matching part in `MASTER_PLAN.md` only after evidence exists.
- Run `plannable verify` before final completion.

## Enrich the Draft (Important)

`plannable create` writes a deterministic first draft. Before implementing:

1. Read `MASTER_PLAN.md` and replace generic scenarios with product-specific ones the user actually described. Preserve any `CTX` request and user exclusions; revise conflicting scenario hints.
2. Enrich one part at a time: make `G` the user goal, `T` concrete actions, and `AC` observable results (include a failure case). Keep only relevant stack, conventions, and dependency facts in `CTX`; replace guesses in `F` and `V` with actual paths and checks.
3. Keep the `@PlannablePlan v0.1` structure intact, then run `plannable verify` — it checks structure and state, not content; its generic-wording warnings cover only some drafts and never fail it. The plan is enriched only when the Draft Gate below exits 0.

## Draft Gate (before the first implementation edit)

`plannable create` drafts from a generic scenario bank, and `plannable verify` passes that draft: measured
on a fresh 3-part draft it reports `44 check(s) passed, 0 failed`, exit 0, and for single-word products it
prints no generic-wording warning at all (the detector knows six fixed strings, the bank interpolates ten
nouns). Verification passing is not permission to implement.

The gate is mechanical and exit 0 is required before the first implementation edit:

```powershell
node "<skill-base>/scripts/plan-gate.mjs" "<plan-dir>" --project "<project-root>"
# PowerShell launcher with the same exit codes (Windows PowerShell 5.1 or pwsh 7):
powershell -File "<skill-base>\scripts\plan-gate.ps1" "<plan-dir>" --project "<project-root>"
```

`<skill-base>` is the directory the skill loader reports for this skill. It refuses, one
`FAIL <code> file:line` per finding:

- **draft wording** — `User creates a booking`, `Booking creation works`, the fixed template sentences;
- **placeholders** — `? identify files for this part`, `Identify and run project-specific checks`, `REPLACE`, `{{…}}`, `path/to/`;
- **`F` entries** that name no file path;
- **`V` entries** with no runnable command and no `manual: <observed check>`, or still holding `TBD`/`TODO`/`identify`;
- **`AC`** that copies a task, or carries no failure/edge case;
- **evidence** for a completed part without a `passed` label, a command row and an observed result row;
- **placement** — a plan outside `.work/` or `docs/plans/`, or a plan at the project root.

Exit codes: `0` pass, `1` findings, `2` usage error. `plannable verify` remains the structure/state
authority; run it first, then the gate. Fix the plan, never the gate.

## Evidence-Gated Completion

- Each part must be verified before it is checked off: run the listed verification commands, capture real output, record it via `plannable evidence` before `plannable complete`.
- Distinguish planned, implemented, passed, and unavailable. Do not claim a part is done without evidence.
- `plannable verify` / `complete` audit plan state and evidence; they do not certify application security.
- The gate reads each completed part's evidence section (`templates/plan-evidence.template.md`):

  ```powershell
  plannable evidence PART-001 "passed: <what changed>" --artifact "<command you ran>" --check "exit 0 — <observed output>"
  ```

  - the summary carries one label: `passed` completes a part; `planned`, `implemented` and `unavailable` do not;
  - one artifact row is the command, verbatim; one row is the observed result (`Check:`/`Result:`, or `exit <n>`);
  - `Unavailable: <reason>` is honest and is never the only row on a completed part.
- The done/ship claim is not made here: when the owner asks whether the work is ready, hand this evidence to `project-quality-chain`.

## Stop conditions

Stop and report instead of continuing when:

- the Draft Gate exits 1: the plan is not implementable. Fix the plan; no implementation edit before exit 0.
- the part's `V:` has no runnable command and no `manual:` check: the part cannot be completed - add the check or split the part.
- a completed part's evidence is not `passed`, or names no command/result: uncheck it in `MASTER_PLAN.md`, run `plannable repair`, and record the real command and output.
- the only evidence available is `Unavailable: <reason>`: leave the part pending with the reason.
- `MASTER_PLAN.md` is at the project root: move the run to `.work/<YYYY-MM-DD>-<slug>/` first.
- an existing plan is present: resume it (`plannable status`, `plannable run-next`); never `plannable create --force` without the owner's word.

## Bundled references

The safeguard/guidance modules and the Draft Gate ship beside this file. Start with `guidance.md`
(the index), then read only the modules whose trigger applies:

| file | covers |
|---|---|
| `references/plannable/guidance.md` | index - how to select and apply the rules |
| `references/plannable/baseline.md` | `baseline.secrets` (always), `baseline.dependencies` (dependencies) |
| `references/plannable/access.md` | `access.owner`, `access.login`, `access.session` |
| `references/plannable/data.md` | `data.recovery` (storedData) |
| `references/plannable/input.md` | `input.boundary`, `input.files`, `input.urls` |
| `references/plannable/quality.md` | `quality.change` (always), `quality.ui` (ui) |
| `references/plannable/services.md` | `services.events`, `services.resources` |
| `scripts/plan-gate.mjs` | the draft/evidence gate; `scripts/plan-gate.ps1` is the Windows launcher |
| `templates/part-plan.template.ai.md` | enriched part shape; any remaining `REPLACE` fails the gate |
| `templates/plan-evidence.template.md` | the evidence row shape the gate reads |
| `templates/master-plan.scenarios.template.md` | the scenario and part rows to replace after `create` |

Rules: handle routine safeguards without asking whether they are wanted; ask only unresolved product
choices. Reuse rules already inline in the current revision; load a module text only to add, refresh or
resolve a rule. Never infer scope from the product name or package presence alone - unknown is not
absent. Add a `CTX: - basis[rule.id]: <why it applies>` line plus `[rule.id]` text in `C`, `T`,
`AC` and `V`; IDs alone are insufficient. Record the rule ID, the changed path, the actual command or
manual check, the observed result, and the limits. Planned, implemented, passed and unavailable are
different labels - never label an unavailable check passed.

## Sink retention

A completed plan does not keep its run: `PLAN_EVIDENCE.md` is copied to `docs/plans/`, or the run is pinned with an empty `.keep` file in the run directory, when the evidence must outlive it. A plan with an unchecked `- [ ] Part n` row, or a `PLAN_STATE.md` without its `MASTER_PLAN.md`, marks the run unfinished, and the organizer's successor sweep keeps that run.
