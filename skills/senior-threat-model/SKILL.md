---
name: senior-threat-model
description: Use when designing or changing a trust boundary - auth, payment, upload, tenancy, external API - or when asked to threat model. Ships one committed THREAT-MODEL and a checker that refuses an asset with no value, a control with no owner and a boundary nothing crosses.
---

# Senior Threat Model

Produce a threat model that changes a design decision, not a document. The deliverable is one
committed `THREAT-MODEL.md` whose assets carry a value and a reason, whose trust boundaries name
the data crossing them, whose STRIDE rows each name a boundary and an entry point, whose controls
have a roster owner and a named verification, and whose accepted risk carries a residual decision
and an expiry. It passes the bundled checker or it is not a model.

> For stack-specific test commands, load `stack-php-mysql`, `stack-python` or `stack-index`.
> The gate itself is stack-neutral.

## When this applies

- A new system, service, integration or data flow is being designed.
- A change alters a trust boundary: new external API, new third-party processor, new auth path,
  new tenant model, new upload or payment path.
- A compliance or review process requires documented threat analysis.
- An incident revealed a class of threat nobody had modelled.
- An AI/LLM feature is being added; it brings indirect injection, tool-use and data-exposure threats.

## When it does not — hand off, do not stretch this skill

| The ask | Owner |
|---|---|
| Reduce exposure on a system already built and running | `senior-system-hardening` |
| "Is this line injectable", authn/authz in code, PII handling, uploads, tenant scoping | `senior-app-security` / `senior-code-review` |
| The shape of the system: boundaries, coupling, failure isolation, an ADR | `senior-architecture-review` |
| Dependency risk, lockfile, SBOM, build provenance | `senior-supply-chain-audit` |
| Licence class, KYC tiers, retention, market matrix | `casino-compliance` |
| Whether the tests prove the mitigation | `senior-test-adequacy` |
| The analysis has no decision attached (nobody can change the design) | Say so; write a risk-register entry, not a model |

A threat model models *design decisions at trust boundaries*. It does not re-review code, and it
does not audit dependencies. Name the handoff in the model's Scope section.

## The artifact

One file per system and design version, committed in the repository it describes:

```
docs/security/THREAT-MODEL-<system>.md
```

Use the repository's existing security-docs directory if it already has one; do not create a
second convention. Start from `templates/THREAT-MODEL.template.md`. A complete, passing worked
example — including the files it cites — is at `templates/example/THREAT-MODEL.md`.

Run the gate from the repository root:

```powershell
node <skill-dir>/scripts/check-threat-model.mjs --model docs/security/THREAT-MODEL-checkout.md --root .
```

- `--root` is the repository the model describes; every backticked path in the model is resolved
  against it.
- Exit `0` = the model passes. Exit `1` = refused, with every problem listed. Exit `2` = usage or
  I/O error.
- Fix the model, never the checker. Deleting rows to pass is a false claim, not a cleanup.

## Schema — what each section must contain

| # | Section | Required content |
|---|---|---|
| 1 | Model control | System, Design version, Model date, Risk tolerance, Model owner (owner ID), Peer review (`Name YYYY-MM-DD`), Standards editions, Build and ops path (`in scope` or `out of scope — reason`), Cross-check |
| 2 | Ownership | Owner roster: `OWNER-<n>` ID, name, remit. Every control owner and residual accepter must be an ID from this table |
| 3 | Scope | One paragraph, at least 120 characters, naming real repository paths in backticks; out-of-scope systems and their owners |
| 4 | Assumptions | `ASM-<n>`; `verified` needs a backticked path that proves it, `unverified` needs the consequence when it stops being true |
| 5 | Diagram | A fenced `mermaid` data-flow diagram in which every boundary ID appears (the gate checks presence and agreement, not mermaid semantics) |
| 6 | Assets | `A-<n>`; value `<level> — <reason>`, security properties, availability impact, evidence path |
| 7 | Trust boundaries | `B-<n>`; source and destination zone (they must differ), the data crossing |
| 8 | Entry points | `EP-<n>`; channel, auth, validation, and every boundary the flow crosses (comma-separated, so an outbound call is modelled on the entry point that starts it) |
| 9 | Threats | `T-<n>`; STRIDE, boundary, entry point, asset, concrete scenario, weakness ID, likelihood and impact as `<level> — <reason>`, decision |
| 10 | Controls | `C-<n>`; threat, roster owner, control, standard with edition, verification, detection, status, ticket for planned work |
| 11 | Residual risk | One row per accepted threat: what remains, detection, review date after the model date, accepting owner |
| 12 | Re-model triggers | At least two; at least one names the boundary, entry point, asset or threat that would force a new model |

## What the gate refuses

Each refusal is a defect in the model, not a formatting preference:

1. A placeholder in a required cell — `<...>`, `TODO`, `TBD`, `FIXME`, `unknown`, `n/a`, or a cell that is only a dash.
2. An asset whose value is a bare level with no reason, or whose security-properties list is empty.
   Availability is a reliability property here: it goes in its own column.
3. A boundary that no entry point crosses, or that no threat names.
4. An entry point that lists a boundary that does not exist.
5. A threat with no boundary, or one whose entry point does not cross the named boundary.
6. A threat with no asset, a scenario shorter than 40 characters or a bare category name, or a
   weakness that is not `CWE-<n>`, `LLM<nn>`, `API<n>` or `A<nn>`.
7. A score without a level and a written reason.
8. A non-accept threat with no control; a control whose owner is not on the roster.
9. A standard reference without a format and an edition: `ASVS v5.0.0-1.2.5`, `NIST AC-2`,
   `CIS 16.12` — and the edition must be declared in Model control.
10. A verification that names nothing runnable (a command, rule or path in backticks), or a
    backticked path that does not exist under `--root`.
11. An accepted threat without a residual statement, a detection, a future review date and an
    accepting owner.
12. A diagram that does not mark every boundary; a peer review that is missing or is the model
    owner.

## Decisions — four outcomes, no fifth

| Decision | Requires | Gate check |
|---|---|---|
| mitigate | A control with a roster owner, a verification, a detection, and a ticket when planned | Section 10 row; planned rows need a ticket |
| transfer | A control naming the instrument (contract, processor, insurer) and its verification | Section 10 row; verification path must exist |
| eliminate | A control that removes the path, with verification showing it is gone | Section 10 row |
| accept | A residual statement, a detection that would reveal exploitation, a review date, an accepting owner | Section 11 row; no control row |

The model's output is the backlog: every `planned` control is a work item, linked to its threat ID
by the control row. A control marked `implemented` still needs a named verification; "already
done" is not evidence.

## Sourcing rules — what counts as evidence

- **Scope is derived, not asked.** Read the repository, name the real paths, state the assumption.
  Never open with a question about authorisation, ownership or scope.
- **A path is proof of existence, not of correctness.** The checker proves the file exists; it
  cannot prove the file is the right control, or that a command passes. Say what you ran.
- **Verified means verified.** An assumption marked `verified` must cite the file that proves it.
  If no file can, mark it `unverified` and write the consequence.
- **Pin editions.** Name the edition you actually applied in Model control. An undated citation
  cannot be re-checked after the next revision.
- **No invented thresholds, fees, licence classes or statistics.** If a value must come from the
  client's licence, contract or instrument, say exactly that and record it as an assumption.

## Stop conditions

Stop and report — do not fill the gap with a guess:

- **STOP-1:** No repository or design artifact exists to derive the scope from. State what is
  missing and return nothing; do not invent boundaries or entry points.
- **STOP-2:** No second reviewer is available. A threat model is walked with someone who did not
  write it; the peer-review field is not self-signable. The model is not done.
- **STOP-3:** The risk tolerance is a business decision the repository cannot supply. Ask exactly
  one plain question. If it goes unanswered, do not invent a tolerance and do not rank.
- **STOP-4:** A mitigation has no path to a ticket or an owner. Record it as unowned work and stop;
  an implemented claim without a verification is the same failure.
- **STOP-5:** The asset, boundary or control belongs to another system (gateway internals, hosting,
  licensing, a vendor contract). Hand it to the owning team or skill; do not model it as in scope.
- **STOP-6:** The gate fails and you disagree with a rule. Fix the model, or amend template and
  checker together in the same change. Never delete a row or weaken the check to pass.

## Procedure — one artifact row at a time

1. **Scope and control block.** Read the repository; fill System, Design version, Model date, Risk
   tolerance, Model owner, Standards editions, Build and ops path, Cross-check.
2. **Roster and assumptions.** Name the owners; mark each assumption verified (with a path) or
   unverified (with the consequence).
3. **Diagram and boundaries.** Draw the mermaid DFD; put every boundary on an edge; list the data
   crossing each one.
4. **Entry points.** Every input path with auth and validation, including admin, queue, scheduled,
   build/deploy and operator paths. An outbound flow is modelled on the entry point that starts it.
5. **Assets.** Value with a reason; confidentiality/integrity/non-repudiation/accountability/
   authenticity; availability impact separately; evidence path.
6. **Threats.** Walk each boundary through STRIDE; write the concrete scenario, name the weakness,
   score with a reason.
7. **Controls.** One row per decision; owner from the roster; standard with edition; verification
   command or path; detection signal; ticket when planned.
8. **Residual risk.** For each accept: what remains, how you would learn it happened, when it is
   reviewed, who accepts it. Write the re-model triggers.
9. **Peer review and gate.** Walk the model with the reviewer, record their name and date, run the
   checker. Paste the PASS line into the change or the risk record.

## Definition of done

- `node <skill-dir>/scripts/check-threat-model.mjs --model <path> --root .` exits `0` and its
  output is included in the change or report.
- The peer-review field names a real reviewer who is not the model owner, with a date on or after
  the model date.
- The model is committed at the path above.
- The report names the top residual risk, its detection and its expiry date.

Evidence line the model itself carries:

```
EVIDENCE: docs/security/THREAT-MODEL-checkout.md — node <skill-dir>/scripts/check-threat-model.mjs
--model docs/security/THREAT-MODEL-checkout.md --root . → PASS, exit 0 (4 assets, 5 boundaries, 6 threats)
```

## Failure modes this gate now prevents

1. **Decorative boundaries.** A boundary no entry point crosses, or no threat names, fails.
2. **Floating threats.** A threat with no boundary, or with an entry point that does not cross it,
   fails.
3. **Category scenarios.** "SQL injection" names a weakness class, not a path; the row fails until
   it names the boundary, the entry point and the concrete flow.
4. **Ownerless mitigations.** An owner not on the roster fails; "security team" is not an owner.
5. **Accepted risk with no expiry or detection.** The residual row is required and the review date
   must be after the model date.
6. **The template shipped as the answer.** Every placeholder is refused; a skeleton cannot pass.
7. **The build and operator path quietly omitted.** If the model control says the build path is in
   scope, an entry point must exist for it.
8. **A checker edited to pass.** That is now a deliberate false claim, not an accident; the gate is
   a floor, and the peer review is the truth step.

## Limits

The checker validates structure, required fields, real paths and cross-references. It cannot prove
a threat is real, that a control works, that a mermaid diagram renders, or that a verification
command passes. A path can point at the wrong file. Those are the peer reviewer's job and the
named verification's job; the gate exists so a paragraph cannot stand in for either.

## Sink retention

Every path the model cites is a committed repository path, never `.work/<run>/…`. The checker re-reads each cited path, and the organizer's successor sweep purges a finished run 24 hours after its newest file, so a cited sink path fails the model afterwards.

## Sources

| Source | Used for |
|---|---|
| [OWASP Threat Modeling Cheat Sheet](https://cheatsheetseries.owasp.org/cheatsheets/Threat_Modeling_Cheat_Sheet.html) | Process, DFD conventions, STRIDE application |
| [OWASP ASVS 5.0.0](https://owasp.org/www-project-application-security-verification-standard/) | Control mapping; reference format `v5.0.0-1.2.5`, stable release 30 May 2025 |
| [OWASP Top 10:2025](https://top10.owasp.org/2025/) | Risk classes applied per flow; A03 Software Supply Chain Failures, A10 Mishandling of Exceptional Conditions |
| [OWASP API Security Top 10](https://owasp.org/API-Security/) | Object- and function-level authorisation threats |
| [OWASP LLM Top 10](https://genai.owasp.org/llm-top-10/) | Indirect injection, insecure output handling, excessive agency |
| [CWE Top 25](https://cwe.mitre.org/top25/), [2025 archive](https://cwe.mitre.org/top25/archive/2025/2025_cwe_top25.html) | Weakness IDs; 2025 ranks #1 CWE-79, #2 CWE-89, #3 CWE-352, #4 CWE-862, #5 CWE-787 |
| [NIST SP 800-53 Rev. 5](https://csrc.nist.gov/pubs/sp/800/53/r5/upd1/final) | Control IDs for the control mapping (`NIST AC-2`) |
| [CIS Controls](https://www.cisecurity.org/controls/cis-controls-list) | Safeguard IDs for the control mapping (`CIS 16.12`) |
| [Microsoft SDL](https://www.microsoft.com/en-us/securityengineering/sdl/) | Threat modelling as a required design practice |
| [Architecture Decision Records](https://adr.github.io/) | Recording decisions the model forces |
| [ISO/IEC 25010](https://iso25000.com/index.php/en/iso-25000-standards/iso-25010) | Security properties; the ISO 25000 portal's secondary rendering, not the ISO text |
