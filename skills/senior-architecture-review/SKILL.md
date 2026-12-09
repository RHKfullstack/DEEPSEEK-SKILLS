---
name: senior-architecture-review
description: Use when reviewing a design, RFC or ADR, when a change crosses a service or module boundary, or when choosing between designs. Produces a review record and one ADR per decision, with costed rejected options, locators on every claim, data ownership, failure isolation and stop conditions.
---

# Senior Architecture Review

Produce a **review record** and one **ADR per significant decision** for a design, an RFC, an ADR under
consideration, or a change that crosses a service or module boundary — with the options that lost costed, the
boundaries and data ownership stated as facts with locators, the failure behaviour of every cross-boundary call,
the migration path back to today's system, and the operational numbers the shape is betting on. Two files, not an
essay: a verdict a second engineer can rerun.

> **Stack:** for Laravel/PHP + MySQL/Redis or React/Vite also load `stack-php-mysql`; for anything else load
> `stack-index`. Those skills own the *commands*; this one owns the *questions*. Do not label a check `UNAVAILABLE`
> before checking them.

## When this applies

- A design document, RFC or ADR is proposed and someone must accept or reject it.
- A new service, integration, datastore or public interface is being introduced.
- Two designs must be compared and the choice recorded rather than argued.
- An existing system's coupling, ownership or failure behaviour is under scrutiny and the question is "what shape
  should this be", not "is this diff correct".
- A "we will refactor to X" claim needs a path that lands incrementally.

## When it does not

- One module, one reversible choice → `senior-code-review` (S9).
- A finished diff or branch to certify → `senior-work-audit`.
- A deploy decision, or an interface-only change already covered by the release gate → `senior-release-gate`.
- The question is a trust boundary as attack surface, a schema, or a picture → S7 and the hand-off table below.

## What you must produce

| Artifact | Path | Source | Invalid without |
|---|---|---|---|
| Review record | `docs/reviews/<YYYY-MM-DD>-<slug>-architecture-review.md` | `templates/REVIEW-RECORD.md` | §11 checklist ticked (§0–§12 all present) |
| ADR, one per significant decision | `docs/adr/<NNNN>-<slug>.md` | `templates/ADR.md` | status, owner, ≥2 costed options, consequences, revisit trigger |
| Completeness checklist, inside §11 | — | `CHECKLIST.md`, this plugin | every row ticked or waived with a reason, signed |

A chat answer, a PR comment, a wiki page, a slide or a message is **not** a review record and cannot carry a
verdict. If you are asked for a review in a chat and the two files do not exist, the answer is: the files are the
review.

## The four rules that make a review a review

1. **No locator, no claim.** Every row that asserts something about the system carries `EVIDENCE: <path>#L<nn>`,
   `cmd: <command> → <observed>`, `PLANNED: <exact command>` or `UNAVAILABLE: <why> — <exact command>`. A row whose
   evidence cell is empty or a restatement of the design document is **deleted**, and a record with a deleted row
   cannot carry `ACCEPT`.
2. **Every decision carries the option it beat.** At least two costed options; one of them must be an option a
   competent engineer would actually take. A straw man is a finding against the review, not an option.
3. **Every adjective becomes a number and the signal that measures it, or it is deleted.** "Fast", "scalable",
   "reliable", "robust" and "secure" have no measurable form, so no observation can ever contradict them.
4. **A check you did not run is `PLANNED` or `UNAVAILABLE` with its exact command — never `PASSED`.** A design
   document is not evidence about a running system.

## What counts as a significant decision

A decision is significant — it gets a §1 row and an ADR — if **any** of these is true:

- it creates, moves or removes a **data owner**: a new writer for a table or aggregate, or a new reader that reads
  around an interface;
- it changes a **boundary**: new service, integration, datastore, queue, or public interface, or a new synchronous
  call across a process boundary;
- it is **one-way**: the data model, tenancy, identity, a public API shape, an event schema, money or time
  semantics;
- it changes a **failure mode**: a new outbound dependency, a retry, a timeout default, a queue, a cache;
- it makes a **former invariant conditional**: two writers instead of one, a cached copy, a replica read, eventual
  consistency where it used to be immediate;
- it is **expensive to undo**: more than one deploy, or a backfill.

A review that finds none of these is not an architecture review. Say so, and stop (S9).

## The door test — one-way or two-way

A door is **one-way** if any of these is true:

- the shape is on disk in a format that will outlive the code (schema, event payload, exported file, id format);
- an identifier's meaning changes (who mints it, what it encodes, whether it leaks ordering or tenancy);
- a client you do not deploy depends on it (mobile app in a store, partner integration, third-party contract);
- reverting needs a data backfill, a dual write, or a coordinated release.

It is **two-way** only if reverting is a single deploy **and** no data written in the new shape must be re-read by
the old code. When the reviewer and the author disagree, it is one-way. Write the label, the reason and the
evidence in §1; the door decides how much of this review is mandatory.

## The seven rows that carry the review

Each row below is a §, a table and an invalidity rule in `templates/REVIEW-RECORD.md`. Fill them in order.

| § | What it states | A row is invalid if |
|---|---|---|
| 1 | Decision, door, owner, deadline, ADR | owner is a team, or a `one-way` door has no evidence |
| 2 | Options: buys a number, spends a number, costed how, why it lost | fewer than two costed options, or a straw man |
| 3 | Attributes examined: effect and the number that shows it | an attribute the decision touches has no row |
| 4 | Boundaries: owns, may call, must not call **and what enforces it**, coupling measured, and §4b contract for consumers you do not deploy | "must not call" has no enforcement, a public boundary has no deprecation window, or coupling is quoted from the design doc |
| 5 | Data ownership: one writer per table, reader mode, consistency bound, id minting | two writers, a direct-SQL reader, or "eventual" with no number |
| 6 | Failure isolation per dependency: timeout, retry, idempotency, isolation, slow vs down, blast radius, detection | any of those is `none` on a write path |
| 7 | Migration: numbered steps, each deployable and revertible, revert command, transitional deletion date | the first step is a rewrite, or a step has no revert |

§8 operability (scale envelope, budgets and their signals, backpressure, resource declarations), §9 findings with
severity and locator, §10 coverage limits and verdict, §11 the checklist, §12 the evidence log — same rule: no
locator, no row.

## The verdict — four words

| Verdict | Required state |
|---|---|
| `ACCEPT` | §11 fully ticked, zero blocking findings, no `unknown` in §5/§8, no stop condition fired |
| `ACCEPT WITH CONDITIONS` | as above, and every condition names an owner and a date; no condition is a stop condition |
| `NEEDS EVIDENCE` | any `unknown` consistency bound or budget, any `PLANNED` label a row depends on, or S3/S6/S8 |
| `REJECT` | a stop condition fired and the design does not answer it |

"Proceed with these considerations" is not a verdict. If the record cannot name one of the four words, it is
incomplete, and the review is not finished.

## Stop conditions

A stop condition ends the review at that point with the verdict it names. Firing one is a correct outcome.

| # | Condition | Action |
|---|---|---|
| S1 | The design exists only as a conversation, a slide or a verbal plan | Stop; name the artifact needed. Do not review a description |
| S2 | Two writers on one table/aggregate, or a direct-SQL reader across a boundary, with no reconciliation plan | Stop; `REJECT`; name both writers |
| S3 | A write-path dependency with no timeout or no idempotency story | Stop; `NEEDS EVIDENCE` until the values exist |
| S4 | The first migration step is a big-bang cutover, or the target has no per-step revert | Stop; `REJECT`, or accept only an incrementally reachable subset |
| S5 | A one-way decision with no named owner | Stop; ask for the owner, do not fill §2 on their behalf |
| S6 | An adjective with no number and no signal | Stop; convert to `PLANNED: <command>` and `NEEDS EVIDENCE` |
| S7 | The question is a trust boundary as attack surface, a schema, or a picture | Stop; hand to the owner skill (below) and record the hand-off path in §10 |
| S8 | Evidence is unobtainable — no repo access, no load figures, no cost model, nothing running | Stop; `NEEDS EVIDENCE` with the exact commands. Never `ACCEPT` on the document alone |
| S9 | The decision is local to one module and revertible by one deploy | Stop; it is not an architecture review — `senior-code-review` |

## Getting the facts — commands, and the substitution rule

Run these against the repository under review, paste the output into §12, and cite the line in the row. `git` and
`grep` are the baseline; a stack-specific equivalent comes from `stack-php-mysql` / `stack-index`.

```sh
# 1. Change-frequency: where coupling costs money. Substitute the real source root.
git log --format= --name-only --since='6 months ago' -- <src-root> | sort | uniq -c | sort -rn | head -30
git diff --name-only <base>...HEAD | cut -d/ -f1-3 | sort -u | wc -l   # modules one feature already touches

# 2. Dependency graph and cycles (pick the one the stack has; write which you ran).
npx madge --circular --extensions ts src/          # TS/JS
pnpm exec depcruise --validate .dependency-cruiser.js src/   # TS/JS with rules
go list -deps ./...                                 # Go
cargo tree                                          # Rust
vendor/bin/deptrac analyse                          # PHP, if deptrac.yaml exists

# 3. Timeout / retry / backoff inventory for §6.
grep -rn "timeout" . --include=*.yaml --include=*.yml --include=*.php --include=*.ts --include=*.go --include=*.py | head -40

# 4. Who writes this table (§5). Repeat per table; include the ORM writes, not only raw SQL.
grep -rn "INSERT INTO <table>\|UPDATE <table>\|->update(\|->save(" . --include=*.php --include=*.sql --include=*.ts | head -40

# 5. Declared resources (§8 N8). No Kubernetes? Use the compose file, the systemd unit, or the platform config.
kubectl get deploy -o json | jq '.items[].spec.template.spec.containers[] | {name, resources}'
docker compose config | grep -A4 'deploy:'    # compose v2
```

**Substitution rule.** If a command does not fit the target's stack, the check is not deleted: take the equivalent
from `stack-index` (or `stack-php-mysql`), run that, and write the command you actually ran. `UNAVAILABLE` is for
evidence that cannot be obtained at all — not for a command that needed translating. When there is no substitute
(no load test exists, no cost model exists), the value is `unknown` and the verdict is `NEEDS EVIDENCE`; that is a
finding about the design's evidence, and a legitimate outcome.

## Hand-offs — the ground this skill does not own

This record reviews the **shape**. It does not map threats, design the schema, or draw the picture. Link the
sibling artifact by path in §4/§10; do not reproduce its content here.

| Question | Owner | What this record does instead |
|---|---|---|
| Trust boundaries as an attack surface, STRIDE, auth design, assets and entry points | `senior-threat-model` | links the threat model path; treating "security" as one §3 attribute row is how a boundary stops being examined |
| The schema: keys, column types, indexes, normalisation, constraints | `senior-database-design` | §5 records **who writes** and **how readers read**, never the schema |
| C4 diagrams, sequence diagrams, wireframes, the picture itself | `diagram-and-wireframe` | draws nothing; §4's edge list is the text a diagram must match |
| Auditing a finished diff or a branch | `senior-work-audit` | reviews the shape before and after, not the hunks |
| Whether the tests prove the change | `senior-test-adequacy` | §7 names each step and its revert command; that question is theirs |
| Go/no-go for a deploy, rollback plan, launch checklist | `senior-release-gate` | §10 says whether the **design** is acceptable, not whether it may ship |
| A local, reversible choice inside one module | `senior-code-review` | S9 stops and hands over |
| Writing the code itself | `senior-code-craft`, `senior-production-defaults` | out of scope |

If a decision crosses a trust boundary and no threat model exists, §10 records `PLANNED: senior-threat-model` and
the verdict cannot be `ACCEPT`. A boundary that is only a call graph edge is not a reviewed boundary.

## Failure modes a naive reviewer misses — and the row that catches each

| Symptom | Caught by |
|---|---|
| The review reads as a preference ("X is cleaner") | C5–C6: a costed rejected option, or it is a finding against the review |
| "Security: accepted, auth is handled" | hand-off rule + C24: a trust boundary needs the threat-model path in §10 |
| Diagram-driven approval | C8/§4: coupling is measured by a command, not quoted from the picture |
| "Eventually consistent" | C10: a number in the consistency column, or the cell is deleted |
| Big-bang migration or a rewrite in a design document | C13 + S4 |
| Distributed monolith: shared DB, shared release train | §4 "must not call" needs an enforcement mechanism (C8) |
| Non-functional requirements as adjectives | C7/C16 + checklist check 4 |
| No backpressure story | C17: bounded queue size and the behaviour when full |
| Versioning by hope | §4 consumer list + §7 transitional deletion dates (C14) |
| Reviewing only the new system | §7 steps start at today's state; the seam is a row, not a note |

## Definition of done

- The record exists at `docs/reviews/…` and one ADR per significant decision at `docs/adr/…`, both committed with
  the change — not in a wiki, not in a chat.
- §11 is fully ticked or waived with reasons, and signed by the reviewer and the decision owner.
- Every row in §2–§8 carries a locator; §12 lists every command with its exit code.
- The verdict is one of the four words and is consistent with the checklist rules.
- Every sibling artifact is linked by path, or explicitly recorded as absent with the reason it is acceptable.
- Every claim the review could not check is `PLANNED` or `UNAVAILABLE` with its exact command.

## Sources

- [ADR — Architecture Decision Records](https://adr.github.io/) and the [MADR template](https://adr.github.io/madr/) — decision structure with options, outcome and consequences; `templates/ADR.md` follows MADR's shape.
- [Nygard — Documenting Architecture Decisions](https://cognitect.com/blog/2011/11/15/documenting-architecture-decisions) — context / decision / consequences.
- [ISO/IEC 25010 quality model](https://iso25000.com/index.php/en/iso-25000-standards/iso-25010) — quality characteristics, as the ISO 25000 portal renders them (a secondary source, not the ISO text; cite the edition your project uses, or the project's own attribute vocabulary).
- [RFC 9457 — Problem Details for HTTP APIs](https://www.rfc-editor.org/rfc/rfc9457.html) and [RFC 9110 — HTTP Semantics](https://www.rfc-editor.org/rfc/rfc9110.html) — the error contract and protocol semantics a boundary contract is written against.
- [Zalando RESTful API Guidelines](https://opensource.zalando.com/restful-api-guidelines/), [Google AIPs](https://google.aip.dev/) — numbered rules to cite per interface item, if the boundary is HTTP.
- [12-Factor App](https://12factor.net/) — config, disposability, dev/prod parity, checked literally in §8.
- [C4 model](https://c4model.com/) and [arc42](https://docs.arc42.org/home/) — the vocabulary for the picture and the structure of a review document; the picture itself belongs to `diagram-and-wireframe`.
- [AWS Well-Architected Framework](https://docs.aws.amazon.com/wellarchitected/latest/framework/welcome.html) — pillar question sets; ask them, record the ones with no answer in §10.
- [Kubernetes — Managing Resources for Containers](https://kubernetes.io/docs/concepts/configuration/manage-resources-containers/) — requests, limits and QoS classes behind §8 N8.
