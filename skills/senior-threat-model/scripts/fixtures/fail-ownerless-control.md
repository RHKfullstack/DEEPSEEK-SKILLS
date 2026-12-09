# Threat model — ownerless control fixture

<!-- Failing fixture: a control owned by OWNER-9 (not in the roster), a TODO detection,
     an asset with a level but no value reason, and an accepted threat with no residual row.
     Expected: exit 1 with the owner, placeholder, asset-value and residual-risk failures. -->

## 1. Model control

| Field | Value |
|---|---|
| System | Ownerless control fixture |
| Design version | fixture-1 |
| Model date | 2026-12-10 |
| Risk tolerance | No unauthenticated write reaches persistent state; degraded reads are acceptable for minutes. |
| Model owner | OWNER-1 |
| Peer review | Rina Santos 2026-12-11 |
| Standards editions | CWE Top 25:2025; NIST SP 800-53 Rev. 5 |
| Build and ops path | out of scope — the deploy pipeline is a separate example system owned by the platform team |
| Cross-check | none — minimal fixture, no incident cross-check was possible |

## 2. Ownership

| ID | Name | Remit |
|---|---|---|
| OWNER-1 | Alex Tan | The example skill module and its release |

## 3. Scope

The scope is the skill module `index.js`, its package metadata `package.json` and the instruction body `SKILL.md` in this plugin; the harness that loads them is outside this model and owned elsewhere.

## 4. Assumptions

| ID | Assumption | Status | Evidence or consequence |
|---|---|---|---|
| ASM-1 | The harness loads the skill module once at startup and never re-reads it per turn | unverified | If it reloads per turn, a modified body can change behaviour between the review and the run. |

## 5. Diagram

```mermaid
flowchart LR
  H[Harness] -->|B-1: registration payload| S[Skill module]
```

## 6. Assets

| ID | Asset | Value | Properties | Availability impact | Evidence |
|---|---|---|---|---|---|
| A-1 | Skill instruction body | high — a modified body silently changes the agent's instructions in every session | integrity, authenticity | degraded | `SKILL.md` |
| A-2 | Cached instruction copy | high | integrity | none | `index.js` |

## 7. Trust boundaries

| ID | Boundary | From | To | Data crossing |
|---|---|---|---|---|
| B-1 | Harness to skill module | application | admin-plane | Registration payload and the instruction body |

## 8. Entry points

| ID | Entry point | Channel | Auth | Validation | Boundary |
|---|---|---|---|---|---|
| EP-1 | Skill module import | internal-service | none | Module import and schema check | B-1 |

## 9. Threats

| ID | STRIDE | Boundary | Entry point | Asset | Scenario | Weakness | Likelihood | Impact | Decision |
|---|---|---|---|---|---|---|---|---|---|
| T-1 | tampering | B-1 | EP-1 | A-1 | A modified SKILL.md body is loaded by the harness and silently changes the agent's instructions for every session. | CWE-345 | medium — the plugin directory is writable by the local user | high — every session inherits the altered instructions | mitigate |
| T-2 | information disclosure | B-1 | EP-1 | A-2 | The harness copies the instruction body into a world-readable cache directory that other local users can read. | CWE-200 | low — the cache is on a single-user workstation | medium — instructions and internal paths leak | accept |

## 10. Controls

| ID | Threat | Owner | Control | Standard | Verification | Detection | Status | Ticket |
|---|---|---|---|---|---|---|---|---|
| C-1 | T-1 | OWNER-9 | Pin the plugin package and verify its files against a recorded digest before loading | NIST SI-7 | `node --check index.js` | TODO | implemented | — |

## 11. Residual risk

| Threat | Residual risk | Detection | Review date | Accepted by |
|---|---|---|---|---|

## 12. Re-model triggers

- B-1 changes: the harness gains a second loader or reloads the module per turn.
- A-1 changes: the instruction body is split into more files.
