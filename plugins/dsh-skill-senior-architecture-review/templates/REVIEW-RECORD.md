# Architecture review — `<system>` — `<the decision, in one sentence>`

> Copy to `docs/reviews/<YYYY-MM-DD>-<slug>-architecture-review.md`, fill it, commit it with the design.
> **A chat answer, a PR comment, a wiki page or a message is not a review record** and cannot carry a verdict.
>
> **Evidence cell grammar** — every claim about the system carries exactly one of these, in its row:
> - `<path>#L<nn>` — a file and line in the repository under review;
> - `cmd: <command> → <observed output, one line>` — run in this review, output pasted;
> - `PLANNED: <exact command>` — not run yet, and the review cannot be `ACCEPT`;
> - `UNAVAILABLE: <why> — <exact command>` — cannot be run here, and the review cannot be `ACCEPT`;
> - `unknown` — legal in exactly two fields (a §5 consistency bound, a §8 budget). Either one forces
>   `NEEDS EVIDENCE`.
>
> **Refusal tokens** — a cell containing `TODO`, `TBD`, `n/a`, `as discussed`, `standard practice`,
> `looks good`, `we will handle it later` is empty. An empty row is deleted, not left; a record with a deleted row
> cannot carry `ACCEPT`.
>
> **Row ids** — `D<n>` decision, `D<n>-O<m>` option, `A<n>` attribute, `B<n>` boundary, `B<n>-K<m>` boundary
> contract, `T<n>` table, `X<n>` dependency, `M<n>` migration step, `N<n>` number, `F<n>` finding. `CHECKLIST.md`
> has commands that key off these prefixes.

## §0 Header

| field | value |
|---|---|
| Review id | `AR-<YYYY-MM-DD>-<slug>` |
| Reviewer | `<name — role>` |
| Decision owner | `<name — role>` |
| Date / deadline | `<YYYY-MM-DD>` / `<YYYY-MM-DD>` |
| Revision under review | `<repo @ sha>` · design doc `<path @ commit>` |
| Question | `<one sentence: what must be decided, by when>` |
| Out of scope | `<what this review deliberately does not decide>` |

## §1 Decision ledger

One row per **significant decision**. The definition and the door test are in the skill; both are mandatory.

| Id | Decision (one sentence) | Door | Why that door | Owner | Deadline | ADR |
|---|---|---|---|---|---|---|
| D1 | `<we will …>` | `one-way` | `EVIDENCE: <path#Lnn \| cmd: … → …>` | `<name>` | `<date>` | `docs/adr/0001-….md` |

> A row with no `ADR`, no owner, or a door of `two-way` with no evidence that revert is one deploy is incomplete.
> **S1 stops the review** when a `one-way` decision has no owner.

## §2 Options, per decision

At least two **costed** options per decision; one must be the option a competent engineer would actually choose.
A straw man is a finding against the review, not an option.

| Id | Option | Buys (number) | Spends (number) | Costed how | Outcome | Why it lost |
|---|---|---|---|---|---|---|
| D1-O1 | `<option>` | `<p95 ms / ops h / EUR /mo>` | `<the attribute it costs>` | `EVIDENCE: …` | `rejected` | `<measured or structural reason>` |
| D1-O2 | `<chosen>` | `<number>` | `<number>` | `EVIDENCE: …` | `chosen` | — |

> `do nothing` qualifies as an option only when it is genuinely viable; if it is not, say so in one line under the
> table rather than inventing it as a straw man.

## §3 Attributes examined

Silence is not neutral. Every attribute the decision touches is examined, or named as immaterial *with a reason*.

| Id | Attribute | Effect | Number that shows it | Evidence |
|---|---|---|---|---|
| A1 | `<latency / throughput / coupling / operability / cost / consistency / evolvability / security-posture / compliance / team cognitive load / …>` | `better` · `worse` · `neutral` · `not material` | `<number or "n/a — because …">` | `EVIDENCE: …` |

> A row whose "Effect" is a feeling rather than a number or a named reason is deleted. If the project has an
> attribute vocabulary, use it and cite it; if it uses ISO/IEC 25010, cite the edition and note that the ISO 25000
> portal is a secondary rendering, not the ISO text.

## §4 Boundaries and coupling

| Id | Boundary / module | Owns (data or capability) | May call | Must not call (and what enforces it) | Coupling measured | Evidence |
|---|---|---|---|---|---|---|
| B1 | `<service/module>` | `<tables, aggregates>` | `<list>` | `<list + lint/architecture test>` | `fan-in <n> · fan-out <n> · cycles <n> · modules touched by a typical change <n>` | `EVIDENCE: <cycle-detector or dependency tool output>` |

> The "Must not call" column needs an enforcement mechanism, not an intention: an import-boundary rule, an
> architecture test, a network policy, or the literal word `review only` (which is a finding in §9).
> The coupling figures come from a command whose output is pasted in §12, not from the design document.

### §4b Contract at each boundary

Only for a boundary with a wire contract, or with consumers you do not deploy (a mobile app in a store, a partner,
another team's service). A boundary with neither does not need this block.

| Id | Boundary | Error shape | Versioning + deprecation window | Consumer inventory | Client-facing limits | Compatibility rule | Evidence |
|---|---|---|---|---|---|---|---|
| B1-K1 | `<boundary>` | `<RFC 9457 problem+json \| in-house shape \| none — finding>` | `<scheme, sunset date, how consumers are told>` | `<n consumers, named>` | `<page size, payload, concurrency, timeout>` | `<additive-only \| versioned \| breaking allowed because …>` | `EVIDENCE: …` |

> "We will never break it", with no deprecation mechanism, no consumer inventory and no sunset date, is a §9
> finding — not a contract. A client-facing limit that is absent from the contract is discovered by the client in
> production. The rule set the contract is checked against (`RFC 9457`, `RFC 9110`, a named guideline) is cited per
> item, never asserted as "standard practice".

## §5 Data ownership

| Id | Table / aggregate | Single writer | Readers (how they read: interface / replica / direct SQL) | Consistency bound | Id minted by | Evidence |
|---|---|---|---|---|---|---|
| T1 | `<table>` | `<service>` | `<service — via API>` | `<max lag, e.g. "≤ 2 s p99, alerted above 30 s">` | `<service, format>` | `EVIDENCE: <schema + writer search>` |

> Two writers on one row is **stop condition S2**. A reader using `direct SQL` is a finding. `eventually consistent`
> with no number in the consistency column is a deleted cell.

## §6 Failure isolation

One row per outbound dependency or cross-boundary call.

| Id | Dependency | Timeout | Retry (backoff, jitter, budget) | Idempotency | Isolation (breaker / bulkhead / pool) | Behaviour when slow | Behaviour when down | Blast radius | Detected by |
|---|---|---|---|---|---|---|---|---|---|
| X1 | `<dep>` | `<value + config locator>` | `<value>` | `<key / naturally idempotent / none + finding>` | `<mechanism>` | `<degrade / queue / shed>` | `<degrade / queue / shed>` | `<what else fails with it>` | `<alert, metric, log line>` |

> A dependency with `none` in timeout, retry or idempotency is a §9 finding, and **S3** stops `ACCEPT` when the
> dependency sits on a write path.

## §7 Evolvability and migration path

| Id | Step (from today's state to the target) | Independently deployable | Independently revertible | Revert command | Old/new coexistence | Transitional element deleted by | Evidence |
|---|---|---|---|---|---|---|---|
| M1 | `<step>` | `yes/no` | `yes/no` | `<exact command>` | `<what runs at once>` | `<date or "never — justified">` | `EVIDENCE: …` |

> A step that is not independently revertible is a one-way door and belongs in §1 as one. A target with no step
> list, or a first step that is "rewrite the service", is **S4**: the review stops and says the target is
> unreachable from today's system.

## §8 Operational consequences

| Id | Number | Value | Signal that measures it | Evidence |
|---|---|---|---|---|
| N1 | scale envelope — load at which the shape breaks | `<req/s, rows, GB, concurrency>` | `<load test / projection>` | `EVIDENCE: …` |
| N2 | what breaks first, and recovery behaviour | `<the component>` → `<degrade / shed / queue / fail>` | `<the signal>` | `EVIDENCE: …` |
| N3 | latency budget | `<p95 / p99 target>` | `<metric + dashboard>` | `EVIDENCE: …` |
| N4 | error-rate ceiling | `<％>` | `<metric + alert>` | `EVIDENCE: …` |
| N5 | payload / page-size / concurrency ceilings | `<values>` | `<contract + enforcement point>` | `EVIDENCE: …` |
| N6 | retention / RPO / RTO | `<values>` | `<backup job, restore drill date>` | `EVIDENCE: …` |
| N7 | backpressure | `<bounded queue size + behaviour when full>` | `<metric>` | `EVIDENCE: …` |
| N8 | resource declaration | `<cpu/mem requests and limits>` | `EVIDENCE: <manifest or config locator>` | `EVIDENCE: …` |

> An adjective in this table (`fast`, `scalable`, `robust`, `secure`) with no number is deleted, and the row goes to
> §9 as a finding against the design.

## §9 Findings

Severity-ranked. Blocking findings come first. A finding is a defect in the design or a gap in the evidence, never a
preference.

| Id | Severity | Finding | Where | Number / observation | Blocking? | Owner to fix |
|---|---|---|---|---|---|---|
| F1 | `critical` · `high` · `medium` · `low` | `<what is wrong>` | `<path#Lnn or artifact>` | `<the figure or the output>` | `blocking` · `follow-up` | `<name>` |

> A review that found nothing still lists, under §10, **what was checked and how**. Absence of findings is evidence
> only when the checks are named; silence is not a pass.

## §10 Coverage limits and verdict

**Not reviewed** (each with the label and the exact command that would cover it):

| Area | Label | Exact command / owner |
|---|---|---|
| `<area>` | `PLANNED` · `UNAVAILABLE <why>` | `<command>` — `<owner skill or person>` |

**Verdict** — exactly one of `ACCEPT` · `ACCEPT WITH CONDITIONS` · `NEEDS EVIDENCE` · `REJECT`, on one line in this
exact form so `CHECKLIST.md` check 5 can find it:

```
**VERDICT: <ACCEPT|ACCEPT WITH CONDITIONS|NEEDS EVIDENCE|REJECT>** — <why, one sentence>. Conditions: <condition — owner — date>.
```

```
**VERDICT: NEEDS EVIDENCE** — the consistency bound in T2 is `unknown` and N1 was never measured. Conditions: T2 bound measured and alerted — <owner> — <date>.
```

(That second line is an example — delete it.)

> Rules: `ACCEPT` requires §11 fully ticked and no blocking finding. `NEEDS EVIDENCE` is mandatory when any §5 or §8
> cell is `unknown`. `REJECT` is mandatory when a stop condition fired and the design does not answer it. A verdict
> with no §11 block is not a verdict.

## §11 Completeness checklist

Paste the whole table from `CHECKLIST.md`, then tick each row `[x]` or record a waiver with a reason. An unticked row
with no waiver forces `NEEDS EVIDENCE`.

`<pasted checklist block>`

## §12 Evidence log

Every command run in this review, with its exit code and the line of output that supports a claim above.

| # | Command | Exit | Observed |
|---|---|---|---|
| 1 | `<command>` | `<0/1>` | `<one line>` |

> Serialize this log: it is what a second reviewer reruns to check you. A command listed here but absent from §2–§8
> is an unclaimed observation; a §2–§8 claim with no command or path here is an unsupported claim.
