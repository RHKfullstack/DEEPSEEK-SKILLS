# Threat model — <system name>

<!--
  SKELETON — this file fails the gate until every <...> placeholder is replaced.
  That is deliberate: the template is the shape of the answer, not the answer.

  Fill all twelve sections, keep the columns in order, replace rows instead of deleting
  columns. Then run, from the repository root:

      node <skill-dir>/scripts/check-threat-model.mjs --model <path to this file> --root .

  Exit 0 means the model is structurally complete. Exit 1 lists exactly what is missing.
  The gate checks structure, required fields, real repository paths and cross-references.
  It cannot check whether a threat is real or a control works — that is what the peer
  review field and the named verification are for.
-->

## 1. Model control

| Field | Value |
|---|---|
| System | <system name> |
| Design version | <commit sha, tag or design version this model applies to> |
| Model date | <YYYY-MM-DD> |
| Risk tolerance | <what loss or exposure the owner accepts, in one sentence — at least 25 characters> |
| Model owner | OWNER-1 |
| Peer review | <reviewer name> <YYYY-MM-DD> |
| Standards editions | <the editions you actually applied, e.g. OWASP Top 10:2025; CWE Top 25:2025; ASVS v5.0.0; NIST SP 800-53 Rev. 5> |
| Build and ops path | in scope |
| Cross-check | <a known incident or breach this model would have caught> or: none — <why no cross-check was possible> |

## 2. Ownership

| ID | Name | Remit |
|---|---|---|
| OWNER-1 | <accountable person> | <what they own, e.g. the checkout service and its on-call rota> |

## 3. Scope

<One paragraph, at least 120 characters. Name the services, stores, third parties and the
repository paths in backticks — the gate resolves every backticked path and fails if it does
not exist. State what is out of scope and who owns it.>

## 4. Assumptions

| ID | Assumption | Status | Evidence or consequence |
|---|---|---|---|
| ASM-1 | <something the model depends on, at least 20 characters> | verified | <backticked repository path that proves it> |
| ASM-2 | <an assumption that cannot be proven from this repository> | unverified | <what changes when it stops being true — at least 30 characters> |

## 5. Diagram

<!-- Mark every boundary ID from section 7 on an edge label. The gate fails if the
     diagram and the boundary table disagree. -->

```mermaid
flowchart LR
  U[Browser] -->|B-1: <data>| A[Application]
  A -->|B-2: <data>| D[<data store or third party>]
```

## 6. Assets

| ID | Asset | Value | Properties | Availability impact | Evidence |
|---|---|---|---|---|---|
| A-1 | <asset, at least 3 characters> | <critical/high/medium/low> — <why it has that value, at least 15 characters> | confidentiality, integrity | degraded | <backticked repository path> |

## 7. Trust boundaries

<!-- From and To are zones: internet, browser, partner, application, data-store,
     admin-plane, ci-cd, third-party. They must differ; a boundary where trust does not
     change is not a boundary. Every boundary must be crossed by an entry point and named
     by at least one threat. -->

| ID | Boundary | From | To | Data crossing |
|---|---|---|---|---|
| B-1 | <boundary name> | internet | application | <the data that crosses, at least 10 characters> |

## 8. Entry points

<!-- Channel: internet, browser, partner, internal-service, operator, build-deploy,
     queue, scheduled. Boundary takes a comma-separated list of every boundary the flow
     crosses, so an outbound call is modelled on the entry point that starts it.
     If section 1 says "Build and ops path: in scope", at least one entry point here
     must use channel build-deploy or operator. -->

| ID | Entry point | Channel | Auth | Validation | Boundary |
|---|---|---|---|---|---|
| EP-1 | <entry point, at least 5 characters> | internet | <auth mechanism, or "none"> | <validation point, or "none"> | B-1 |

## 9. Threats

<!-- STRIDE: spoofing, tampering, repudiation, information disclosure, denial of service,
     elevation of privilege. Likelihood and Impact are "<level> — <reason>". Weakness:
     CWE-<n>, LLM<nn>, API<n> or A<nn>. Decision: mitigate, transfer, accept, eliminate.
     Every non-accept threat needs a control in section 10; every accept threat needs a
     residual row in section 11. -->

| ID | STRIDE | Boundary | Entry point | Asset | Scenario | Weakness | Likelihood | Impact | Decision |
|---|---|---|---|---|---|---|---|---|---|
| T-1 | tampering | B-1 | EP-1 | A-1 | <the concrete path, at least 40 characters — not a category name> | CWE-20 | medium — <why, at least 10 characters> | high — <why, at least 10 characters> | mitigate |

## 10. Controls

<!-- Owner must be an ID from section 2. Standard: "ASVS v5.0.0-1.2.5", "NIST AC-2" or
     "CIS 16.12", and the standard's edition must appear in "Standards editions".
     Verification names a command, rule or path in backticks; a backticked path must exist.
     Detection names the log/metric/alert in backticks, or says "none — <reason>". -->

| ID | Threat | Owner | Control | Standard | Verification | Detection | Status | Ticket |
|---|---|---|---|---|---|---|---|---|
| C-1 | T-1 | OWNER-1 | <what is implemented, at least 25 characters> | NIST SI-10 | <backticked command or path> | <backticked log line, metric or alert> | planned | <#123 or TEAM-45 or URL> |

## 11. Residual risk

<!-- One row for every threat decided "accept". Review date is after the model date. -->

| Threat | Residual risk | Detection | Review date | Accepted by |
|---|---|---|---|---|
| T-<n> | <what remains and who carries it, at least 30 characters> | <backticked signal or "none — <reason>"> | <YYYY-MM-DD> | OWNER-1 |

## 12. Re-model triggers

- <at least two triggers; at least one names the boundary, entry point, asset or threat that would force a re-model>
- <e.g. "B-1 changes: any new checkout entry point or payment method">

## Judgement calls the gate cannot check

Record, in the change or review, the one threat you found hardest to rate and why. The
checker sees structure; a peer sees whether the model is true.
