# ADR-<NNNN>: <decision title — a sentence, not a noun phrase>

> Copy this file to `docs/adr/<NNNN>-<slug>.md`, next to the code it governs, and commit it with the change.
> An ADR that lives in a wiki does not get diffed in review and is not a decision record here.
> Replace every `<…>`. A field left as `TODO`, `TBD`, `n/a` or "as discussed" invalidates the record.

| field | value |
|---|---|
| Status | `proposed` · `accepted` · `rejected` · `deprecated` · `superseded by ADR-<NNNN>` |
| Date | `<YYYY-MM-DD>` |
| Decision owner | `<name — role>` — the person who answers for this in a year |
| Review record | `<docs/reviews/…-architecture-review.md>` §1 `D<N>` |
| Supersedes | `<ADR-NNNN or none>` |
| Door | `one-way` · `two-way` — and the reason, from the test in the skill |
| Revisit by | `<YYYY-MM-DD or "on <named event>">` |

## Context and problem

<What forces the decision. Two or three sentences a new engineer can read cold: the constraint, who feels it, and
what breaks if nothing changes. No history essay, no solution.>

## Decision drivers

- `<driver>` — with the number that makes it a driver: `<figure>` and `EVIDENCE: <path#Lnn | cmd: … → …>`.
- …

## Considered options

At least **two rejected options must be costed**, not described. A row whose "why it lost" is a feeling
("cleaner", "more standard", "the team prefers") is not a costed option and must be deleted.

| # | Option | Buys (number) | Spends (number) | Costed how | Why it lost |
|---|---|---|---|---|---|
| O1 | `<the option a competent engineer would actually pick>` | `<p95 ms / ops hours / EUR per month>` | `<the attribute it costs>` | `EVIDENCE: <test, model, vendor limit>` | `<the measured or structural reason>` |
| O2 | `<chosen option>` | `<number>` | `<number>` | `EVIDENCE: …` | — chosen |
| O3 | `do nothing` | — | — | `EVIDENCE: …` | `<only if doing nothing is genuinely viable; otherwise delete the row and say why it is not>` |

## Decision outcome

<Chosen option `O<n>`, in one sentence, in the active voice: "We <do X> because <driver>, accepting <cost>.">

## Consequences

**Positive** — `<what becomes true that was not>`.

**Negative, and how it is carried** — `<what is now worse>`, mitigated by `<mechanism>`, owned by `<name>`, detected
by `<signal or alert>`. A negative consequence with no mitigation and no owner is an accepted risk: write
`accepted risk — <owner> — detected by <signal>`.

**What this decision now forbids** — `<the class of change that would violate it>`.

## Invariant this decision protects

<One sentence that can be tested or alarmed on: "exactly one service writes `<table>`", "no request path exceeds
`<n>` synchronous hops", "the wire format is additive-only". Name the test, the constraint or the alert that
enforces it: `EVIDENCE: <path#Lnn | cmd: … → …>`. If nothing enforces it, write `enforced by review only` and say
so in the review record §10 — an invariant with no enforcement is a hope.>

## Revisit trigger

<The observation that would reopen this: a load figure, a cost line, a vendor limit, a breach of the invariant, a
date. "If it stops working" is not a trigger. State the number and the place it is measured.>

## Evidence

| # | Claim this record rests on | Locator |
|---|---|---|
| E1 | `<claim>` | `<path#Lnn>` or `cmd: <command> → <observed output>` |
| E2 | … | `PLANNED: <exact command>` / `UNAVAILABLE: <why> — <exact command>` |

## Links

- Review record: `<path>`
- Threat model for any trust boundary this decision creates: `<path>` — owned by `senior-threat-model`, **not**
  by this ADR. If the decision crosses a trust boundary and that path is empty, the ADR is not ready to accept.
- Schema design for any table this decision owns: `<path>` — owned by `senior-database-design`.
- Diagram: `<path>` — owned by `diagram-and-wireframe`; a picture in this ADR is a pointer, not the review.
