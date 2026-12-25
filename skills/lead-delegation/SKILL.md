---
name: lead-delegation
description: "Use on any large or heavy task, when work spans several files or subsystems, when a teammate is available, or when the Lead's own context is the bottleneck. Produces a delegation contract, a write-scope map and an audit record by a non-author, and stops when no independent audit can be commissioned."
---

# Lead Delegation

**A delegation that leaves no artifact cannot be audited, and a delegation that cannot be audited is the Lead's
own work wearing someone else's name.** So this skill does not ask the Lead to "delegate well". It makes three
kinds of file exist per job — a contract per workstream, one scope map per run, an audit record per workstream —
and a fourth, the checklist, that refuses to pass until the other three carry observations rather than adjectives.

The Lead's context is the resource being protected: the Lead decides, the delegate implements, and what comes
back is a distilled result the Lead can audit in a minute. That is not a courtesy to the delegates; it is how the
Lead still has judgement left when the audit is due.

## Rule L0 — Read your own delegation depth first

Every agent's runtime context states its delegation depth. When that line reads `remaining levels 0`, the agent
**cannot spawn an auditor** — not for its own work, not for anyone else's — and no plan fixes that. Two roles
follow, and they owe different things:

| You are | You can | You owe | You must not |
|---|---|---|---|
| **Lead** (levels > 0) | spawn a teammate or subagent that did not write the code | the audit of every delegate's output, or a named auditor who performs it | sign off your own integration commit |
| **Delegate** (levels = 0) | write inside your scope, run your gate | auditable output plus `AUDIT: NOT SELF-AUDITED — owed to <delegator>` | claim an audit you could not commission; audit yourself |

Observed, not theorised: in the 2026-12-10 skill-upgrade run the Lead ran at depth 0 and six parallel builders
ran at depth 1 with `remaining levels 0` and no `spawn_teammate` tool. The builders reported they could not
spawn an independent auditor; only the Lead could. A skill that tells a delegate to "have someone else audit
it" is unexecutable on exactly the agent that usually reads it.

So the obligation travels **up** the tree, to the nearest agent that can spawn: a delegate that cannot
commission a non-author audit returns `AUDIT: NOT SELF-AUDITED — owed to <delegator>`, and the delegator's
report cannot list that workstream as audited until the delegator has run the audit itself or spawned an
auditor for it. `audit owed` is never `done`. Check the depth line; do not assume this file's numbers.

**EVIDENCE:** `AUDIT-W<n>.md` — `Select-String -Path $sink\AUDIT-W*.md -Pattern '^\| (Author|Auditor|Independence basis)'` shows two different names per record, and the basis cell names the spawning agent and the time.

## The required artifact set

Four files. The scale policy says the scopes must be disjoint and the audit must be by a non-author; these
files are what proves it happened.

| Artifact | Filename (in the run sink, one copy each) | Filled by | When | Refuses when |
|---|---|---|---|---|
| Delegation contract | `DELEGATION-CONTRACT-W<n>.md` — from `templates/DELEGATION-CONTRACT.md` | Lead, per workstream | before the delegate starts | any field empty, or a `<placeholder>` left |
| Write-scope map | `WRITE-SCOPE-MAP.md` — from `templates/WRITE-SCOPE-MAP.md` | Lead, one per run | before the first write | a path in two rows, or a workstream with no gate |
| Audit record | `AUDIT-W<n>.md` — from `templates/AUDIT-RECORD.md` | an agent that did not write it | before the workstream is reported | author = auditor, or an exit code nobody observed |
| Completeness checklist | the run's copy of `CHECKLIST.md` | the agent reporting done | last, before the report | any claim without a command or a path behind it |

`organizer` owns **where** the sink is; this skill owns the filenames and the fact that the files exist. Copy
from `templates/` and fill — a template whose first line still reads `STATUS: UNFILLED` is not an artifact.

**The join rule that makes this hard to fake:** the report cites `W<n>`, and `W<n>` resolves to three files —
a contract, a map row, an audit record with a verdict. A sentence with no `W` behind it has no file behind it,
and the checklist has no line to mark PASS. That is the whole mechanism; everything below is detail.

**EVIDENCE:** `$sink` — `Get-ChildItem $sink -File | Where-Object { $_.Name -match '^(WRITE-SCOPE-MAP|DELEGATION-CONTRACT-W\d+|AUDIT-W\d+)\.md$' } | Measure-Object` counts `2n + 1`, and `$sink\CHECKLIST.md` sits beside them.

## Rule L1 — The contract is the whole interface

The delegate shares none of your conversation. It sees the brief and the filesystem. If you cannot write the
brief without guessing, you do not understand the task yet, and the answer is a delegated investigation — never
"I will start typing and see".

`templates/DELEGATION-CONTRACT.md` fixes the fields. The ones that are usually missing, and their failure:

- **Role limits** — a delegate that does not know it has `0` remaining levels will either try to delegate
  (blocked tool, wasted turn) or quietly self-audit. Write the limit into the contract.
- **Identity** — the delegate's agent name as the runtime returned it, and the auditor's name. Never "a worker".
- **Acceptance** — observations, never adjectives. "Clean", "robust" and "production-ready" are refused by the
  template's own refusal rule; a delegate cannot be held to a quality word.
- **Verify** — one exact command, runnable from the delegate's shell, with the expected exit code. A command
  the delegate cannot run is a stop condition, not a nicety.
- **Return format** — the six lines at the end of the template, including `SCOPE:` and `AUDIT:`.

**EVIDENCE:** `DELEGATION-CONTRACT-W<n>.md` — `Select-String -Path $sink\DELEGATION-CONTRACT-W<n>.md -Pattern '<[A-Za-z][^>]*>|STATUS: UNFILLED'` returns nothing, and every field in the template appears exactly once.

## Rule L2 — The scope map: one file, one writer per path

The policy fixes that write scopes must be disjoint. This skill owns the file that proves it and the command
that catches a collision: `WRITE-SCOPE-MAP.md` has one row per workstream, every owned path appears in exactly
one row, and the Lead is the named integration owner — the only writer of the final diff, the shared index and
the commit.

Two rules that keep it honest:

- **A path two workstreams need is one workstream.** Serialise it or merge it; do not "coordinate" a shared
  write. Overlap found in the map is a stop, not a risk to manage.
- **The map is written before the work, not after.** A map edited to legalise what was already written is a
  receipt, not evidence; if the scope changed, say so in the report and re-scope explicitly.

**EVIDENCE:** `WRITE-SCOPE-MAP.md` — its two checks, run and recorded in the template's own `Recorded result:` lines: the duplicate-path `Group-Object` pipe prints nothing, and the scope-delta listing has no path outside an owned prefix.

## Rule L3 — Who may audit, and what the record must contain

"The delegate says it passed" is a claim, not a result. The audit bar is `senior-work-audit`; this skill owns
the record that the bar was met, and Rule L0 fixes which agent is allowed to write it. Three things the record
must carry, because each is a different failure:

1. **An independence basis that is a fact** — who spawned the auditor, when, and that it never opened those
   paths. "A second reviewer" is not a basis; a name and a spawn is.
2. **The commands the auditor ran, with the exit codes it observed** — not the author's paste. Re-running a
   check the author already ran is verification; §2 of the record says so explicitly when that is all there is.
3. **A filled quiet-damage table** — deleted file, out-of-scope path, weakened test, encoding change, stale
   count. An audit that found nothing still fills the table: the rows are the evidence it happened.

The Lead's own integration commit is in scope too — it is audited by someone else, so
"the Lead checked the Lead's own work" is the one audit that never counts.

**EVIDENCE:** `AUDIT-W<n>.md` — `Select-String -Path $sink\AUDIT-W<n>.md -Pattern '^\| (Author|Auditor)'` yields two different names, every §2 row carries a number, §4 has no blank row, and §8 states a verdict.

## Rule L4 — Report from evidence: join, do not recall

- **Quote, do not recall.** A finding is a `W<n>`, a file, a line, and the output that proved it.
- **Report the disagreement.** The audit record has a §6 for it, and the disagreement ships with the finding it
  contradicts. The policy sets that obligation; the record is what stops it living in the Lead's memory.
- **Separate passed from not checked.** "Not checked" is a status; silence is a claim that it passed.
- **Attribute.** Author, auditor, verdict — three fields, per workstream. The owner is trusting an audit of
  someone else's work, which is a different claim from "I wrote it".
- **The completion block is `project-quality-chain`'s**; this skill adds the attribution line and nothing else
  to it. Do not create a second evidence block.

**EVIDENCE:** the report — `Select-String -Path <report> -Pattern 'W\d+'` returns only ids that resolve to an `AUDIT-W<n>.md`, and every `audit owed` workstream appears in that output with an owner named beside it.

## Rule L5 — Context economy: decisions in, dumps out

- A delegate returns the six contract lines, never a file body, a full log, or a transcript excerpt.
- The Lead keeps decisions — what was chosen, rejected and why, with the evidence line — and pushes accumulating
  state into a file. `context-handoff` owns that file.
- Long investigation is the worst offender per token spent: tens of thousands of tokens to produce a paragraph
  is the correct trade, because the paragraph is what the Lead needs to decide.
- The moment the Lead is scrolling a delegate's transcript, the delegation has failed, not succeeded.

**EVIDENCE:** the report's `W<n>` row, quoting the delegate's return — `(Select-String -Path <report> -Pattern '^(CHANGED|VERIFY|OUTPUT|SCOPE|AUDIT|NOT DONE):').Count` is `6 × <n>`, and no quoted block is a file body or a full log.

## Stop conditions

Stop and report; do not guess, and do not substitute a paragraph for a missing artifact.

1. **You cannot write the contract without a decision nobody has made.** That is an owner question. Stop and ask.
2. **A path would appear in two workstreams.** Stop, merge or serialise, rewrite the map. Never share a write.
3. **A delegate wrote outside its scope.** Stop integration, name the path, ask the delegate. Do not adopt it.
4. **You are the author and you are the only available auditor.** Stop the "done" claim; return
   `AUDIT: NOT SELF-AUDITED — owed to <delegator>` and let the audit travel up.
5. **A release/tag/commit is about to be described as audited with no `AUDIT-W<n>.md`.** Stop. It is
   `audit-owed`, and that word goes in the report.
6. **The gate cannot be run here** (missing tool, no network, wrong shell). Stop and say so; a verification
   command that was skipped is never recorded as passing.
7. **A finding is blocking.** The workstream is `FAIL`. The Lead may disagree in writing; it may not overrule
   the verdict into a PASS.

## Kill the default

Four mechanical obstructions, and a nice paragraph hits every one:

| A lazy agent would write | What stops it |
|---|---|
| "I delegated the work to several workers and reviewed it" | no `W` ids, no map, no records — the checklist has nothing to mark PASS |
| "The audit found no issues" | §4 quiet-damage table is empty ⇒ recorded as *not checked*, not as clean |
| "All tests pass" | §2 needs an exit code the auditor observed; the phrase is a refusal token in `CHECKLIST.md` |
| "We are at 80% complete" | no percent exists here; a workstream is `PASS`, `FAIL` or `audit-owed` |

## Anti-default table

| Default | The gate |
|---|---|
| The Lead does the bulk "because it is faster" | the Lead's context is what the split protects; delegate the bulk, keep the audit |
| A brief that is a paragraph of intent | `templates/DELEGATION-CONTRACT.md` — every field it defines, or no delegation |
| "A worker" with no name | the contract records the agent name the runtime returned |
| Two writers on one path | one row per path in the map; a duplicate is a stop |
| Trusting the delegate's summary | `AUDIT-W<n>.md` §1 diff, §2 exit codes, §4 quiet damage |
| The Lead auditing its own integration commit | author ≠ auditor, checked in the record's header |
| A delegate claiming an audit it could not commission | `AUDIT: NOT SELF-AUDITED — owed to <delegator>`, and `audit-owed` in the report |
| Pasting a full log back to the Lead | the six-line return, capped |
| Reporting a delegate's claim as your own check | quote the auditor's command and its exit code |
| Hiding a finding you disagree with | `AUDIT-W<n>.md` §6, and the disagreement ships |
| Marking done with no `W` behind it | `CHECKLIST.md` line 12 + 13 |

## Overlap — what this skill does not own

- **`dsh-policy-scale`** (the SCALE POLICY section) owns *when* a job is LARGE or HEAVY, the roster, the spawn
  and task-board discipline, and the rule that the audit is done by someone who did not write the code. This
  skill takes that as given and owns the artifacts, the audit topology of Rule L0, and the checklist.
- **`organizer`** owns where the sink is and what may be deleted. This skill names files, never a directory.
- **`senior-work-audit`** owns the audit's bar and its phases; `AUDIT-W<n>.md` is where its output is recorded.
- **`senior-code-review`** owns judging a diff before it lands; this skill owns who is allowed to sign it.
- **`project-quality-chain`** owns the completion evidence block. This skill adds attribution to it, never a
  second block.
- **`context-handoff`** owns the transfer document between sessions.
- **`plannable`** owns `MASTER_PLAN.md` and the parts; the Lead maps parts to `W` workstreams.

## Sink retention

`DELEGATION-CONTRACT-W<n>.md`, `WRITE-SCOPE-MAP.md`, `AUDIT-W<n>.md` and `CHECKLIST.md` are cited after the run closes, so they are copied into the project tree, or their run is pinned with an empty `.keep` file in the run directory, before the reply reports them. The successor sweep purges a finished run 24 hours after its newest file.

## Sources — verified 2026-12-10

- [Anthropic — Effective context engineering for AI agents](https://www.anthropic.com/research/effective-context-engineering-for-ai-agents)
  — the attention budget and context rot; sub-agent architectures where the delegate's deep work stays in the
  delegate while the Lead holds a distilled result. (Served 200 at this URL on 2026-12-10; the older
  `/engineering/` path 308-redirects here.)
- [Anthropic — How we built our multi-agent research system](https://www.anthropic.com/research/multi-agent-research-system)
  — the orchestrator/worker split and the failure mode of vague delegation: "without detailed task
  descriptions, agents duplicate work, leave gaps". (Served 200 on 2026-12-10.)
- This pack's own scale policy, `dsh-policy-scale/prompts/scale-policy.md` in the installed profile — the rules
  that decide when a job escalates and who audits; this skill assumes they fired.
- The delegation-depth constraint in Rule L0 is observed from this harness's runtime context (2026-12-10), not
  quoted from a published source; the JS that enforces it is inside the packed `app.asar` and was not read.
