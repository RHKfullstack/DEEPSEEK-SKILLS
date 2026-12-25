---
name: senior-work-audit
description: Use when asked to audit, review or sweep work that already exists - a branch, a diff, a service or a whole repository. Re-runs every gate the work claims green, varies its invocation to catch a false pass, and returns a report the checker accepts.
---

# Senior Work Audit

Audit one unit of work that already exists — a branch, a diff, a service, a package or a whole repository — and return a verdict a stranger can re-derive from your command log: what is wrong, ranked by exploitability and blast radius, each finding carrying a locator, an observation, an impact and a severity another auditor can check.

Load this when the ask is "find what is wrong with this" over anything larger than one file. It is the **general audit**: it fixes the scope, re-executes the gates, ranks what it finds, and hands each specialist question to the skill that owns it. It does not replace the specialist bars — it subpoenas them.

## What this skill owns — and what it hands off

A handoff that re-implements the other skill's bar is the defect. Name the owner; do not restate its rules.

| Concern | Owner |
|---|---|
| Does this change deserve to land? | `senior-code-review` |
| Attack surface, secrets, privilege, exposure | `senior-system-hardening` |
| Do the tests prove the change? | `senior-test-adequacy` |
| Dependency risk, lockfile, provenance | `senior-supply-chain-audit` |
| Auth, uploads, tenancy, payment boundaries | `senior-threat-model` |
| Migration safety and rollback | `senior-data-migration-safety` |
| Schema, keys, indexes (not migration safety) | `senior-database-design` |
| A performance claim needing a number | `senior-performance-audit` |
| SLOs, alerting, degraded modes | `senior-reliability-review` |
| Is this the right design? | `senior-architecture-review` |
| App-level auth, authz, input handling | `senior-app-security` |
| May this ship today? | `senior-release-gate` |
| Where does the report file live? | `organizer` |
| The exact command for this stack | `stack-index`, `stack-php-mysql`, `stack-python` |

**The division:** `senior-code-review` judges a change *before* it lands. This skill audits work that *already exists* — including a repository with no diff at all — and its product is a reproducible report, not a review comment.

## Stop conditions

Stop, record the stop in the report, and set `UNVERIFIED`. Do not guess, and never substitute a narrative for a check.

1. **The target does not exist** or cannot be resolved — no branch, no path, no readable artefact.
2. **The tree does not build**, and fixing it means changing the artefact under audit. Auditing your own repair is not an audit.
3. **A gate cannot be executed at all** — missing runtime, credentials or service. Record the exact failure and exit code. That is `UNAVAILABLE`, never "passed earlier".
4. **The scope cannot be fixed** — no base to diff against *and* no tree census obtainable.
5. **More than half the ledger would be `Audited: no`.** That is a sample, not an audit. Report the ledger and let the owner decide.
6. **The command log would be empty.** With no command executed it is a review — say so and hand off to `senior-code-review`.

1–4 force `UNVERIFIED`. 5–6 stop the audit before findings.

## The audit contract — three artefacts, or it did not happen

An audit produces files, not a chat message.

| # | Artefact | Proven by |
|---|---|---|
| 1 | `AUDIT-REPORT.md` from `templates/AUDIT-REPORT.md` | `scripts/check-audit-report.ps1` exits **0** |
| 2 | `AUDIT-CHECKLIST.md` from `templates/AUDIT-CHECKLIST.md` | every cell filled, stop-condition rows answered |
| 3 | the command log inside artefact 1 | every row carries a real numeric exit code |

Both files go in the run sink — `.work/<YYYY-MM-DD>-<slug>/out/` (`organizer` owns the path). Run the checker from this skill's base directory:

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File <skill-base>\scripts\check-audit-report.ps1 -Path .work\<run>\out\AUDIT-REPORT.md
```

`powershell.exe` ships on every Windows; `pwsh -NoProfile -File <same args>` is equivalent where PowerShell 7 exists. Exit `0` sound, `1` violations listed, `2` unreadable file.

**What the checker does and does not do.** It validates the document — required sections, exact column sets, severity recomputed from the matrix, every `confirmed` finding resolving to a command-log row with a real exit code, rank order, verdict consistency. It cannot tell whether your observation is true; that part is the audit. The checker only makes a fabricated audit look like the work it claims to be.

## Severity: reachability × blast radius

Severity is a lookup, not an opinion, and the checker recomputes it. This is the ranking rule: exploitability first, then blast.

- **Reach** — `R0` no credentials, network or untrusted input; `R1` any authenticated principal; `R2` local access, operator action or an adjacent position; `R3` unreachable — dead code, test-only, or behind a flag nothing enables.
- **Blast** — `B0` data loss or corruption, full compromise, cross-tenant exposure, or a false result in the product's core claim; `B1` one tenant, account class or customer-visible workflow; `B2` one path degrades, a workaround exists; `B3` hygiene — naming, dead code, style, docs.

| | `B0` | `B1` | `B2` | `B3` |
|---|---|---|---|---|
| **`R0`** | Critical | Critical | High | Medium |
| **`R1`** | Critical | High | High | Medium |
| **`R2`** | High | Medium | Medium | Low |
| **`R3`** | Medium | Low | Low | Low |

A data-loss bug in dead code is `Medium` because nothing reaches it. Say so in the observation — that is the ranking working, not a hedge.

## The finding record

Seven fields, all checked. A finding missing one is not a finding: move it to `## Not checked` with an owner.

- **`ID`** — `F-001`, unique, three digits.
- **`Locator`** — `path:line` or `path:line-line`, `package@version`, or a URL. Line numbers mandatory. "The auth module" is not a locator.
- **`Observation`** — what you saw, containing a **quoted fragment of the artefact in backticks**: the code line, the output line, the header. A paraphrase with no quotation is a claim.
- **`Impact`** — what breaks, for whom. Name the party.
- **`Severity`**, **`Reach`**, **`Blast`** — the lookup and its two axes.
- **`Grade`** and **`Repro`** — three rules, and the split is not optional:

| Grade | Means | `Repro` must be |
|---|---|---|
| `confirmed` | You reproduced it, or read the exact code path. | `C-<n>` — a command-log row with its exit code and output — or `code:<locator>` when the quoted line is self-evident. A `C-` id that does not exist is a violation. |
| `suspected` | Plausible, not proven. | `check: <the one command or read that confirms or clears it>`. |
| `not-checked` | Deliberately out of scope. | `owner: <skill or role>`, reason in `## Not checked`. |

**Never report a hypothesis as a finding.** Four provable findings beat twenty that read well; noise is a failed audit, not a thorough one.

## Phases

Seven, in order. Each ends with something that goes into the report.

### P1 — Fix the claim and the scope

Restate the claim as a falsifiable sentence: *"Change X makes Y do Z, demonstrated by W."* A claim you cannot falsify cannot be audited — say so.

Then enumerate the scope in **one of two modes**, chosen by what exists:

- **Diff mode** — a base exists. Pin it (`git rev-parse HEAD`, `git status --porcelain --ignored`, `git merge-base HEAD origin/main`) and measure the diff.
- **Tree mode** — no base: a bare repository, an inherited service. There is no `<base>...HEAD`; the scope is a census of what exists.

Record the scope as a **ledger**, one row per subsystem or package, each `Audited: yes` or `Audited: no` with an owner. The ledger is what makes a partial audit honest instead of misleading.

### P2 — Reconstruct ground truth from the repository

Read the artefact, not the description of it. Two checks pay for themselves:

- Search the whole tree for the changed symbol, not just the diff. A handler shared by three endpoints is where a one-endpoint fix leaves two holes.
- List additions nothing references. A new exported symbol with no caller outside tests is dead on arrival.

For every specialist concern the scope touched, **invoke the owning skill now**, before findings are written. A specialist verdict that arrives after the report exists gets bolted on; one that arrives before shapes the rank.

### P3 — Re-execute the gates (RE-RUN)

**This is the phase that finds the findings.** A gate's report is not evidence; the gate *running* is evidence.

For every gate the work claims green — CI, lint, type check, tests, scan, migration check:

1. Find the exact command the author's harness uses, in the workflow, `Makefile`, `package.json` script or release note.
2. Run it yourself. Record command, exit code and observed output as a command-log row.
3. Record it in `## Gate re-execution` with `Re-run: yes` and the exit code.

A gate you did not run is `Re-run: no`, and that row forces `UNVERIFIED`. There is no exception for a green badge you can see: it proves someone else's run, on someone else's commit, at someone else's time.

### P4 — Vary the interface (VARY)

**A gate is proven only by an invocation form its author did not use.**

Every gate is written and tested against its documented happy path, so the hole is in the form nobody tried. For each gate, run **at least one** form the author's harness does not:

- the negated or opposite flag — `--dismiss` where the author used `--keep`, `--no-<flag>`, `-Mode malformed` where the author used `-Mode documented`;
- the empty input, or the single element where the author's fixture had many — zero files, an empty config, a header-only file;
- the value by another route — a flag instead of an environment variable, a config file instead of a positional argument;
- input that *should* be rejected, in the form most likely to be accepted.

| Outcome | `Result` | Consequence |
|---|---|---|
| Passes the normal form, fails the variant **correctly** | `proven` | The gate does what its owner claims. |
| Passes both, and the variant input was invalid | `false-pass` | **Critical finding.** Evidence is the *pair* of rows — the form that returns PASS and the form that should not — both `C-` ids in `Repro`. |
| Only the documented form was ever run | `unproven` | The gate is not evidence. `VERIFIED` is not available. |

A `false-pass` is the highest-value finding an audit produces, because the author could not have found it: they only ran their own happy path. Say plainly that this is what happened.

### P5 — Grade and rank

Grade every finding by the three rules above, then sort: severity, then reach `R0`→`R3`, then blast `B0`→`B3`, then ID. The checker enforces the order — a hygiene nit above a reachable `Critical` is a structural violation, not a matter of taste.

### P6 — Verdict and residual risk

One of four terms, and it must survive the consistency rules:

| Verdict | Means | Requires |
|---|---|---|
| `VERIFIED` | The claim holds, on evidence. | No `Critical`, no `High`, no `not-checked` finding, every gate `proven`. |
| `VERIFIED WITH CAVEATS` | It holds, with named limits. | At least one finding — the caveats are those findings. |
| `UNVERIFIED` | The evidence is insufficient either way. | A `not-checked` finding, a `not-run`/`unproven` gate, or an un-audited ledger row. |
| `REGRESSION FOUND` | The work breaks something that worked. | At least one `confirmed` finding. |

`UNVERIFIED` is a real answer, not a failure to answer. Then: **proven vs claimed** as two separate lists, a **residual-risk** register (`risk | likelihood | impact | detection`), and **`## Not checked`** — what you did not check, why, and who must.

### P7 — Write the report, then run the checker

Fill `templates/AUDIT-REPORT.md` and `templates/AUDIT-CHECKLIST.md`, run the checker, fix violations until exit `0`. The header carries the audited revision **including dirty and untracked state**; `## Environment` carries OS, runtime versions and whether the run was on a clean checkout — `local-only green` is a failure mode this skill exists to catch.

## Commands that actually run

Pick the row for the shell you are in. If the stack is not here, resolve the command through `stack-index` — do not invent one. `$b` is the base from `git merge-base HEAD origin/main`; set it once, never paste a literal.

| Purpose | PowerShell (Windows) |
|---|---|
| Diffstat | `git diff --stat "$b...HEAD"` |
| Largest changes | `git diff --numstat "$b...HEAD" \| Sort-Object { [int]($_ -split [char]9)[0] } -Descending \| Select-Object -First 40` |
| Blast by extension | `git diff --name-only "$b...HEAD" \| Group-Object { [IO.Path]::GetExtension($_) } \| Sort-Object Count -Descending \| Select-Object Count, Name` |
| High-risk paths | `git diff --name-only "$b...HEAD" \| Where-Object { $_ -match 'ci\|auth\|migrat\|deploy\|infra\|lock\|\.env' }` |
| Tree census (tree mode) | `git ls-files \| Group-Object { ($_ -split '/')[0] } \| Sort-Object Count -Descending \| Select-Object -First 20 Count, Name` |
| Repeat a gate 10× | `1..10 \| ForEach-Object { & <gate>; "run=$_ exit=$LASTEXITCODE" }` |

In POSIX sh the same six are `git diff --numstat "$b"...HEAD | sort -k1 -nr | head -40`, `... | sed 's/.*\.//' | sort | uniq -c | sort -rn`, `grep -Ei '…'`, `git ls-files | cut -d/ -f1 | sort | uniq -c | sort -rn`, and `for i in $(seq 1 10); do <gate>; echo "run $i exit=$?"; done`. Exit code of the last command: `$LASTEXITCODE` (PowerShell), `$?` (sh).

**Known host facts, observed, not assumed.** On Windows `sed`, `head` and `uniq` are absent from PATH unless Git's `usr/bin` is prepended, and `sort` resolves to the PowerShell `Sort-Object` **alias** — so `sort -k1 -nr` fails with `NamedParameterNotFound` and `sed 's/.*\.//'` fails with `The term 'sed' is not recognized`. A `for i in $(seq 1 10)` written inside PowerShell is expanded by PowerShell before bash sees it, and dies with `syntax error near unexpected token`, exit `2`. `pwsh` is absent on a Windows PowerShell-only host; `powershell.exe` sits at `%WINDIR%\System32\WindowsPowerShell\v1.0\powershell.exe`.

## Definition of done

Mechanical. A bullet with no check does not belong here.

1. `AUDIT-REPORT.md` exists at the sink path and the checker exits **0**.
2. `AUDIT-CHECKLIST.md` exists and every cell is filled.
3. The audited revision is in the header, with dirty and untracked state stated.
4. Every `confirmed` finding resolves to a command-log row with a real exit code.
5. Every gate the work claims green is in `## Gate re-execution` with `Re-run: yes` **and** a variant invocation.
6. The scope ledger covers every subsystem touched; every `no` names an owner.
7. The verdict is one of the four terms and passes the consistency rules.
8. `## Not checked` and `## Residual risk` are both non-empty.

## Anti-patterns — each of these has shipped a false audit

1. **Citing the gate's report.** A green badge is someone else's run. Re-run it or write `UNVERIFIED`.
2. **Running only the documented form.** The author did that too — that is why the hole survived (P4).
3. **Auditing the description instead of the artefact.** The text says "adds validation"; the diff validates one of three endpoints sharing the handler.
4. **A command quoted but never executed.** Not in the log with an exit code means it did not happen — composed commands are the cheapest fabrication in the trade.
5. **Local-only green.** An uncommitted file, a global tool version, a populated cache. Verify on a clean checkout; state it if you could not.
6. **Default-value drift.** A one-character change to a timeout, retry, batch size or feature default is the highest-impact, lowest-visibility diff line there is.
7. **Camouflage and SHA drift.** A regenerated client or lockfile buries the three meaningful hunks; squash, rebase and cherry-pick change the SHA. Audit the generator input and the tree that ships.
8. **The narrowed scope, and severity by feeling.** "I read the two files I opened" is the most common failure of all — `Audited: no` with an owner is honest, silence is not. `High` because it felt important is the other half; the matrix is the answer.

## Sink retention

`AUDIT-REPORT.md` and `AUDIT-CHECKLIST.md` are copied into the project tree when the owner keeps them, or the run is pinned with an empty `.keep` file in the run directory. A clean checkout made for the audit goes under `.work/<run>/tmp/` and is removed with the run.

## Sources

- [NIST SP 800-218 SSDF v1.1](https://csrc.nist.gov/pubs/sp/800/218/final) — review and verification as distinct practices; a self-reported "done" is an input, never a result.
- [OWASP Top 10 hub](https://owasp.org/www-project-top-ten/) and [CWE Top 25](https://cwe.mitre.org/top25/) — risk classes and weakness names for the Impact field. Edition-specific category IDs are deliberately not restated.
- [OWASP ASVS](https://owasp.org/www-project-application-security-verification-standard/) and [Google Engineering Practices](https://google.github.io/eng-practices/review/) — handed to `senior-app-security` and `senior-code-review`.
- [12-Factor App — Config](https://12factor.net/config), [Evolutionary Database Design](https://martinfowler.com/articles/evodb.html), [ISO/IEC 25010 via the ISO 25000 portal](https://iso25000.com/index.php/en/iso-25000-standards/iso-25010) — config in the environment; expand/contract schema evolution; a secondary rendering of the quality model, not the ISO text itself.
