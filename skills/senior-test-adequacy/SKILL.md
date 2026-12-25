---
name: senior-test-adequacy
description: "Use when a completion claim rests on \"tests pass\", or when tests were added, weakened or skipped. Proves the tests would catch a defect - a mutation probe runs the suite against each mutant, and the gate recomputes the score from the probe's own JSON."
---

# Senior Test Adequacy

Answer one question: **do the tests prove this change?** Not "do tests pass" — whether the suite
would fail if the change were wrong. The answer is a filled `ADEQUACY.md` whose every number is
recomputed from a real run, and a gate that exits non-zero when the evidence does not support the
claim.

> **Delta — do not duplicate these siblings.** `senior-code-review` judges the diff (including test
> changes) as code. `senior-quality-gate` owns whether CI blocks and whether a gate can fail at all.
> `senior-work-audit` audits the change; `project-quality-chain` owns the done/ship evidence block;
> `senior-release-gate` decides whether it ships. This skill owns exactly one thing: the falsifying
> power of the tests over this change. If the request is "review this diff" load `senior-code-review`;
> if it is "does the build gate block" load `senior-quality-gate`. When both this skill and
> `senior-work-audit` run, report both verdicts separately — this verdict judges the *tests*, and
> adequate tests over a broken change still fail the audit.

> **Scripts ship beside this file.** Resolve `scripts/…`, `templates/…` and `fixtures/…` against the
> base directory the skill loader reports, never against the current directory.

## When this applies

- A completion claim rests on "tests pass" and someone must decide what that is worth.
- Tests were added, edited, weakened, skipped or quarantined in the change.
- A defect shipped through a green suite, or a regression returned after being called fixed.
- The suite is flaky, order-dependent, slow, or fails only in CI.
- A new module, package or consumer contract needs its verification strategy set before the code.

## When it does not

- No test code and no verification claim in scope: that is `senior-code-review`.
- Documentation, formatting or generated output with no executable behaviour: say so in one line and
  stop — stop condition **S7**.
- A deliberate smoke suite labelled as such: record the limit, do not grade it as full verification.

## The artifact is mandatory

1. Copy `templates/ADEQUACY.md` to `.work/<run>/out/ADEQUACY.md` and fill every field. A report the
   owner asked to keep goes to `docs/verification/<change>.md`, committed. Never the repository root.
2. Produce `mutation-report.json` beside it with `scripts/mutation-probe.mjs`. The gate re-reads that
   file; a score you typed is not evidence.
3. Run the gate:

   ```powershell
   node <base>\scripts\adequacy-gate.mjs --report .work\<run>\out\ADEQUACY.md
   ```

   Exit 0 only for a supported `VERIFIED`. Any other outcome — including a good report with a bad
   number — is a non-zero exit that blocks the claim. Record the real code.

**The rule that makes a generic answer impossible:** the words "tests pass", "coverage is good" or
"mutation tested" are never admissible evidence in this skill. The only admissible evidence is a
number the gate recomputes from its own parts, or a command with the exit code it produced. The gate
recomputes `changed_lines_percent` from covered/total, `mutation_score` from killed/total, and both of
those against the probe's JSON — so a plausible-looking report is refused unless a run produced it.

## The four numbers that decide the verdict

| # | Question | Field | Fails when |
|---|---|---|---|
| 1 | Does the suite fail when the change is reverted? | `revert_exit` | it is `0` — the tests do not verify this change |
| 2 | Are the changed lines and branches exercised? | `changed_lines_percent`, `branches_percent` | below the project's own threshold, or branch < 100 |
| 3 | Would a defect in the changed module be caught? | `mutation_score`, survivors | any survivor is not proven equivalent |
| 4 | Is the result repeatable? | `repeat_runs`, `repeat_failures` | fewer than 2 runs, or any disagreement |

## Phase 1 — Pin the claim and what runs it (F1)

1. Restate the claim as one falsifiable sentence: "test T proves behaviour B of change C, shown by
   output O." Free-form claims cannot be graded; a claim with no test is a gap, not a pass.
2. Pin the revision: `git rev-parse HEAD`, `git status --porcelain`.
3. Separate the change: `git diff --name-only <base>...HEAD` — put source paths in `changed_source`
   and test/spec paths in `changed_tests`.
4. Name the job and command that actually runs this suite:
   `Select-String -Path .github\workflows\*.yml -Pattern "run:|paths:|if:"`. If a path filter or an
   `if:` can skip this change, say so — a suite that never ran is not evidence. Do not audit *whether*
   the gate blocks; that is `senior-quality-gate`.
5. Classify each suite by resource access: small (no network, no database, no clock), medium (local
   process), large (external systems). This sets how much of the run you can trust as hermetic.
6. If the change edits an expected value, deletes an assertion or skips a test, the Phase 2 result is
   void unless the new expectation is justified outside the test — name it in `caveats`.

## Phase 2 — Falsify by reverting (F2)

Run the revert against the named source paths only. Never `git stash` a bare path list, and never
revert the whole worktree — unrelated uncommitted work changes what the run measures.

```powershell
git diff <base>...HEAD -- <changed source paths> > .work\<run>\tmp\change.patch
git apply -R .work\<run>\tmp\change.patch
<runner>                                  # must exit NON-ZERO
$revert = $LASTEXITCODE
git apply .work\<run>\tmp\change.patch
<runner>                                  # must exit ZERO
$restore = $LASTEXITCODE
```

- Record `revert_exit` and `restore_exit`. `revert_exit: 0` is a finding: the tests do not verify the
  change. Quote the failing output, not a summary of it.
- For a defect fix, prove the new regression test against the pre-fix revision in a worktree inside
  the run sink so it never litters the repo:
  `git worktree add .work\<run>\tmp\prefix <pre-fix-sha>`, run the test there, expect failure, then
  `git worktree remove .work\<run>\tmp\prefix`.
- Flag-gated behaviour: run both configurations. Both are part of the claim.

## Phase 3 — Coverage on the changed lines only (F3)

A repository percentage is not evidence; it hides the new branch. Report the diff.

| Stack | Command |
|---|---|
| Python | `pytest --cov=<pkg> --cov-branch --cov-report=xml` then `diff-cover coverage.xml --compare-branch=origin/main` |
| Go | `go test -coverprofile=cover.out -covermode=atomic ./...` then `go tool cover -func=cover.out` |
| JS/TS | `nyc --reporter=text --reporter=lcov <runner>` or the project's `vitest --coverage`; restrict with `diff-cover` |
| PHP | `php artisan test --coverage-clover coverage.xml` then `diff-cover coverage.xml` |
| C/C++ | `gcovr --txt --branches` scoped to the changed files |

- `changed_lines_percent` must equal covered/total — the gate recomputes it.
- `coverage_threshold` is **the project's own bar**, read from the config that enforces it. Do not
  invent one. If the project has none, set `0` and say so in `caveats`; that is a finding about the
  project, not a pass.
- `branches_percent` must be 100 for `VERIFIED`. A covered line with an unexecuted branch is untested
  logic, which is why Phase 6 exists.

## Phase 4 — Mutation survival: the number that cannot be faked (F4)

Assertion counting is not needed: a test that asserts nothing — including one that only asserts a
mock was called — kills no mutant. The score already contains that judgement, and unlike a count it
cannot be raised by writing more tests.

```powershell
node <base>\scripts\mutation-probe.mjs `
  --module <changed source module> `
  --cmd "<the runner command>" `
  --cwd <project dir> `
  --out <report dir>\mutation-report.json
```

The probe mutates the module in place, one operator at a time, runs your suite against each mutant and
restores the original bytes after every single run. It refuses to start if a previous run left a
backup, and it verifies the restored file by sha256.

| Exit | Meaning | What you do |
|---|---|---|
| 0 | every mutant killed | record the score; continue |
| 1 | survivors, or no mutable site | list each survivor; no test distinguishes it; continue |
| 2 | baseline red — the suite already fails | stop: **S3** |
| 3 | baseline flaky — repeated runs disagree | stop: **S3** |
| 4 | unsafe: stale backup or failed restore | stop immediately: **S4** |

- Default operators are `relational`, `equality`, `boolean` — the boundary and logic flips this skill
  owns. `--operators` widens or narrows the set; `--list` prints the mutants without running anything.
- Read the survivor list as a work queue, not a score. Each row names the exact line whose behaviour
  no test pins. Add the test.
- A survivor is `equivalent` **only** when you can state why no input distinguishes it — write that
  reason in the `cause` column. Marking a survivor equivalent to reach `VERIFIED` is the failure this
  skill exists to prevent: **S5**.
- Report the denominator with the score. A 100% score over three mutants is a small claim, not a
  strong one; `candidates.truncated` in the JSON tells you how many sites were left untested.

## Phase 5 — Determinism (F5)

`--repeats` on the probe already gives `repeat_runs` and `repeat_failures` mechanically; the gate
re-reads both from its JSON. Then demonstrate one order variation and one environment variation:

| Stack | Order variation |
|---|---|
| pytest | `pytest -p randomly` (pytest-randomly) |
| Go | `go test -shuffle=on ./...` |
| Jest | `jest --randomize` — **requires Jest ≥ 29.5.0**; on older versions use `--runInBand` twice in a different file order |
| Vitest | `vitest run --sequence.shuffle` |
| Node test runner | pass the test files in reversed order with `--test-concurrency=1` |
| PHP | `phpunit --order-by=random` |

Environment variation: `$env:TZ='Pacific/Kiritimati'; <runner>` in PowerShell, or `TZ=Pacific/Kiritimati <runner>`
in bash. Record the exact command and its exit code; both variants must pass.

Do not count `time.sleep`, `Thread.sleep`, `cy.wait(` or `setTimeout(` as synchronisation — they are
the flake sources the two-run and order-variant results catch. A second-run pass after a first-run
failure is state leakage, not luck.

## Phase 6 — Negative, boundary and failure paths (F6)

- For each branch the change adds, name the test that feeds it a failing or boundary input. Empty,
  single element, maximum, unicode, duplicate keys and null are the default candidates.
- Concurrency and idempotency: duplicate submission, two writers on one record, a retried request with
  the same key.
- Failure injection for any retry, queue or failover path — a fault-injecting fake at the boundary,
  [Toxiproxy](https://github.com/Shopify/toxiproxy), or [Chaos Mesh](https://www.chaos-mesh.org/).
  Assert that the system reaches its defined terminal state, not that an error was logged.
- The mechanical anchor is Phases 3 and 4: an unexecuted branch lowers `branches_percent`, and a
  missing negative test leaves a survivor. The table names the test; the numbers cannot be talked past.

## Phase 7 — Honesty mechanisms (F7)

Count these, do not describe them. Each blocks `VERIFIED` above the stated value.

```powershell
pytest -rs                                         # skips in the run
Select-String -Path <tests> -Pattern "it\.only|describe\.only|test\.only|@pytest\.mark\.skip|t\.Skip|xfail"
Select-String -Path <tests> -Pattern "jest -u|--update-snapshots|-u\b"
```

- `focused_only` (an `.only` left in) — silently disables the rest of the file and must be `0`.
- `skipped_or_xfail` — a suite that disables tests is not evidence; must be `0` for `VERIFIED`.
- `retry_only_passes` — a retried pass is a race that was observed; must be `0`.
- `snapshot_regenerated` — `yes` moves a regression from "detected" to "committed" in one flag; must
  be `no`.
- Consumer contracts: where another service consumes the changed shape, a producer's green unit suite
  coexists with every consumer broken. Run the contract test or state that no consumer contract exists.

## Phase 8 — Verdict (F8)

The mapping is mechanical, so two reviewers with the same evidence cannot disagree.

| Evidence | Verdict | Gate exit |
|---|---|---|
| every check passes | `VERIFIED` | 0 |
| complete report, one named limit the tests cannot close | `VERIFIED_WITH_CAVEATS` | 1 — the release gate decides |
| complete report, numbers fail: survivors, coverage below threshold, branch < 100, flake | `INADEQUATE` | 1 |
| the evidence could not be produced | `UNVERIFIED` | n/a — do not write a half-filled report; stop under S1 and report the blocker with its command |

- `INADEQUATE` judges the **tests**, not the change; say which, explicitly.
- A check that was not executed is `PLANNED` or `UNAVAILABLE` with its exact command — never `PASSED`,
  and never a reason to promote the verdict. An unavailable check is a legitimate terminal state; an
  unavailable check counted as a pass is not.
- Record suite wall-clock time. A feedback loop too slow to run during development is a verification
  risk in its own right.

## Stop conditions

Stop and report rather than guess. Each names what you do instead.

- **S1 — the runner cannot execute here** (missing service, private registry, CI-only secret). Do not
  write `ADEQUACY.md`. Report `UNVERIFIED` with the exact command, its real error, and the one change
  that makes it runnable.
- **S2 — there is no mutable site** (config, data, formatting, generated code). The change has no
  executable behaviour; say so in one line and do not grade it. Do not manufacture mutants.
- **S3 — the probe returns 2 or 3**: the suite is already red or already flaky. That is the finding.
  Report it and stop; a score measured against a broken baseline is meaningless.
- **S4 — the probe returns 4**: the working tree may be corrupted. Report the backup path verbatim,
  restore deliberately, and never continue the measurement in that state.
- **S5 — a survivor's equivalence cannot be proven.** It stays `untested`. Name the test that would
  kill it. Never mark it equivalent to reach `VERIFIED`.
- **S6 — no changed-line coverage tool and no branch data.** Coverage is `UNAVAILABLE`; the gate cannot
  pass and the verdict cannot be `VERIFIED`. Name the tool to install.
- **S7 — the diff is docs, formatting or generated output.** Not applicable; do not run this skill.
- **S8 — a required value belongs to the project** (its coverage threshold, its definition of
  equivalent). Ask once and record the answer. Do not invent a number to make the gate pass.

## Definition of done

All five, each backed by an artifact and an exit code:

1. `ADEQUACY.md` is filled from the template at `.work/<run>/out/ADEQUACY.md`, and
   `scripts/adequacy-gate.mjs` exits **0** on it.
2. `mutation-report.json` beside it was produced by `scripts/mutation-probe.mjs` with
   `module_sha256_before == module_sha256_after` and `result: ALL_KILLED`.
3. `revert_exit` is non-zero and `restore_exit` is 0, both from a run you quote.
4. Coverage is on the changed lines with `branches_percent` 100 and a threshold that came from the
   project.
5. Two or more repeated runs agree, and one order variation and one environment variation passed.

A report missing any of these is not a deliverable; it is a draft with a verdict attached.

## Self-test

`fixtures/` ships one passing and four failing cases, re-runnable at any time and writing nothing:

```powershell
node <base>\scripts\mutation-probe.mjs --module fixtures\probe-strong\src\calc.mjs --list  # 11 sites, exit 0
node <base>\scripts\adequacy-gate.mjs --report fixtures\report-pass\ADEQUACY.md            # exit 0
node <base>\scripts\adequacy-gate.mjs --report fixtures\report-crosscheck\ADEQUACY.md      # exit 1
```

`probe-weak` (a suite that asserts nothing) scores 0%, `probe-red` exits 2 on an already-red
baseline, and `report-survivors`, `report-todo`, `report-math` and `report-crosscheck` are each
refused on a different check.

## Method sources

Coverage as a negative indicator: [Martin Fowler, TestCoverage](https://martinfowler.com/bliki/TestCoverage.html).
Test sizes: [Google Testing Blog](https://testing.googleblog.com/2010/12/test-sizes.html).
Mutation score and equivalent mutants: [PIT](https://pitest.org/), [Stryker](https://stryker-mutator.io/),
[mutation-testing.org](https://mutation-testing.org/). Verification as a distinct practice with its own
evidence — **PW.8, "Test Executable Code to Identify Vulnerabilities and Verify Compliance", tasks
PW.8.1–PW.8.2**, not PW.7 (which is code review): [NIST SP 800-218 SSDF v1.1](https://csrc.nist.gov/pubs/sp/800/218/final).
Real dependencies instead of doubles at the boundary: [Testcontainers](https://testcontainers.com/).
Consumer contracts: [Pact](https://docs.pact.io/). Order randomisation: [pytest-randomly](https://github.com/pytest-dev/pytest-randomly).

## Sink retention

Once the gate exits 0, `ADEQUACY.md` and `mutation-report.json` are copied to `docs/verification/`, or the run is pinned with an empty `.keep` file in the run directory. `tmp/change.patch`, `tmp/prefix` and the mutation worktree are removed before the run ends (`git worktree remove --force`, then `git worktree prune`). A `*.adequacy-backup` file beside a source module is never removed by any sweep.
