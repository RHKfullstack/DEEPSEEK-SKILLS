---
name: senior-production-defaults
description: Use when implementing, generating or scaffolding a controller, service, model, endpoint, component, hook or form, and before reporting any feature built - stops tutorial-grade framework defaults from shipping by scanning the tree and refusing to pass without a filled report.
---

# Senior Production Defaults

A framework default is a starting point, not a decision. `make:controller`, a generator, a tutorial
and a copied Stack Overflow answer all produce the same thing: the shape of the file, with every
decision left out. Everything that separates a demo from production lives in what the default
omitted.

So this skill is **one scan over the tree** and **one artifact**, and the exit code of the scan is
what decides whether the feature was built. "I considered the defaults" is not an output of this
skill, and there is nowhere here to write it.

## When this applies

- Writing, generating, scaffolding or extending a controller, service, action, model, form request,
  endpoint, React component, hook or form.
- Taking generator output, a tutorial scaffold, or a copied snippet into a project.
- Before reporting any feature built, fixed or ready.

## When it does not

- A pure styling or copy change with no data path: `ui-design`.
- A review of someone else's diff: `senior-code-review`.
- A docs, dependency or CI-only change.
- A tree with no PHP/JS/TS source at all (a Python or Go service, a static site). The scanner would
  report `scanned 0 files` and **stop with exit 2** rather than pass vacuously. Route the commands
  through `stack-index`, keep the manual rows, and do not claim this gate ran.

## Sibling boundaries - the ground this skill does not take

The overlap with the rest of the pack is real, so state the delta before reading on.

| The ground | Owner | The delta here |
|---|---|---|
| Code shape: names, function length, module boundaries, magic numbers, `TODO` hygiene, commented-out code, the two-neighbour convention read | `senior-code-craft` (G1-G10, Phase 0) | Not restated. Phase 0 is deleted from this skill: code-craft's `convention_source` is the artifact and G1 fails without it. |
| Authn, authz, tenant scoping, PII, XSS, CSRF, the CORS *policy*, secrets, mass-assignment *exploitability* | `senior-app-security` (Phases 4, 6, 7) | That skill asks "is this request path unsafe". This one asks "did the generator leave a default in the file I am about to commit". |
| A hit on app-security's **non-dismissible** list: `AS-MAS-01` (`$guarded = []`), `AS-SQL-01` (interpolated SQL), `AS-HASH-01`, `AS-ENV-01`, `AS-SECRET-01` | `senior-app-security` | **This scanner implements none of them and cannot waive one.** A waiver here for a class the sibling refuses to dismiss would be a weaker path to production, which is the defect, not the fix. Only an edit clears it. |
| Whether a diff is correct under failure | `senior-code-review` | Review judges a diff that exists. This runs before that diff is offered for review. |
| Timeout and retry *design*, SLOs, circuit breakers | `senior-reliability-review` | M01 requires a timeout to exist and names where the number lives. The number and the policy are that skill's. |
| N+1 *measurement* | `senior-performance-audit` | M02 requires an observed query count. Producing it is that skill's job. |
| Schema, keys, indexes | `senior-database-design` | PD04 flags an unbounded read, not a missing index. The schema is not judged here. |
| Queue mechanics, retry and backoff, idempotency *proof* | `senior-background-jobs` | M07 requires the statement and the mechanism. The proof is theirs. |
| React rendering, state ownership, keys, accessibility, bundle budget | `senior-frontend-engineering` (Phases 2, 3) | PD03 and PD05 catch the silenced type and the unstable key. The four async states are M06; their Phase 3 owns the shape. |
| Visual craft, tokens, refusing the platform control | `ui-design` (2, 4b) | Not restated. |
| Concrete commands | `stack-php-mysql`, `stack-index` | This skill ships exactly one command of its own: the scan. |
| Turning rules into a required CI gate | `senior-quality-gate` | This scanner is a component you wire into that gate; it is not the gate design. |
| Artifact placement and deletion | `organizer` | The report and waiver file are project deliverables, not sink scratch. |

Rows retired from the old tables, with their new home: string-built SQL and raw exception text ->
`senior-app-security`; `TODO`/commented-out code and magic numbers -> `senior-code-craft` G3/G4/G5;
`useEffect` cleanup, optimistic rollback, prop drilling, a second fetching pattern ->
`senior-frontend-engineering` and code-craft G1; inline styles and native controls -> `ui-design`;
"copy hardcoded in JSX" -> **deleted, no owner and no artifact**. Everything else became a `PD` or
an `M` row below.

## The gate

| Artifact | Path | Proof |
|---|---|---|
| The scan | stdout, no artifact | `check-defaults.ps1 -Root .` exits `0` |
| The report | `defaults-report.md` in the project, started from `<skill-base>/templates/DEFAULTS-REPORT.md` | the same command validates it |
| Waivers | `defaults-waivers.json`, only when a hit is justified | the same command validates every entry |

```powershell
powershell -NoProfile -File <skill-base>/scripts/check-defaults.ps1 -Root .
powershell -NoProfile -File <skill-base>/scripts/check-defaults.ps1 -Root . -ScanOnly
powershell -NoProfile -File <skill-base>/scripts/check-defaults.ps1 -ListRules
powershell -NoProfile -File <skill-base>/scripts/check-defaults.ps1 -SelfTest
```

| Exit | Meaning |
|---|---|
| `0` | PASS - every rule clear, report complete, every waiver valid |
| `1` | FAIL - at least one open (unwaived) hit |
| `2` | ERROR - root unreadable, or **zero files scanned**. A vacuous pass is a lie, not a pass |
| `3` | FAIL - report missing, still containing `{{placeholders}}`, missing a manual row, or naming a waiver the waiver file does not contain |
| `4` | FAIL - waiver invalid: unknown rule, missing file, reason under 40 chars or a placeholder, no owner, bad or expired date |

`-SelfTest` runs the shipped fixtures and expects `0, 0, 1, 3, 4`. If it does not print
`SELFTEST PASS - 5/5`, the gate is broken and its verdict on your code means nothing.

## The scan - eight defaults a machine can prove

| ID | It rejects | The default it comes from | What replaces it |
|---|---|---|---|
| PD01 | `dd()`, `dump()`, `var_dump()`, `print_r()`, `console.log/debug/dir/trace`, `DB::enableQueryLog()` | the debugging session that was never cleaned up | delete it; a real log line has level, message and context |
| PD02 | an empty or comment-only `catch` body, and `.catch(() => {})` | "make the error go away" | handle it, log it with context, or map it to a typed error |
| PD03 | `: any`, `<any>` (`useState<any[]>`), `as any`, `@ts-ignore`, `@ts-expect-error`, `@ts-nocheck` | the type error silenced to unblock a build | the real type, or `unknown` narrowed at the boundary |
| PD04 | `Model::all()`, `SELECT *` / `select *` | "load everything, filter later" | explicit columns plus a limit, a pagination call, or a cap the caller must pass |
| PD05 | `key={index}` and `key={Math.random()}` | the React list tutorial | a stable id from the data |
| PD06 | `APP_DEBUG=true`, `display_errors=on`, `'debug' => true`, a `debug: true` config line | the scaffold `.env` nobody edited | default it off; let the environment turn it on locally |
| PD07 | `Access-Control-Allow-Origin: *`, `origin: '*'`, `allowed_origins => ['*']` | "fix the CORS error by allowing everything" | name the real origin(s) in config; the policy is `senior-app-security` |
| PD08 | `Mail::send()`, `Notification::send()` on a request path | the tutorial that sends mail inline | send from the queue the project already runs |

The scanner enumerates the **filesystem**, not the index, so uncommitted scaffold is scanned - which
is the only case that matters here. It reads, and never writes, the tree it scans.

## The manual rows - eight defaults no regex can prove

These are validated as **answered**, never as **correct**. A false answer passes the machine and is
a review defect; the skill says so rather than pretending the gate checked it.

| ID | The question | An answer that counts | Method owner |
|---|---|---|---|
| M01 | Every outbound call in the change | its timeout and its bound, and where both live | `senior-reliability-review` |
| M02 | N+1 and query-in-a-loop | a query count you observed, or why no loop query exists | `senior-performance-audit` |
| M03 | List endpoint pagination | the maximum page size as a number, with file and line | this skill |
| M04 | Multi-step write boundary | the transaction, or the named compensating action | `senior-database-design` |
| M05 | Where the business rule lives | the service or action class, or why there is no rule | `senior-code-craft` |
| M06 | The four async states | where loading, empty, error and unauthorised render | `senior-frontend-engineering` |
| M07 | A write that can repeat | the idempotency key or unique constraint, or why it cannot repeat | `senior-background-jobs` |
| M08 | Server-side validation | where it runs, named | `senior-app-security` |

## What a pass proves, and what it does not

A pass proves exactly three things: those eight patterns are absent from the scanned files, every
surviving hit carries an attributed waiver with a future expiry, and the eight manual rows were
answered. It does **not** prove the code is good, the design is sound, the change is secure, or that
an answer in the manual rows is *true*. The scanner reads text, not behaviour: it cannot see a
timeout that was never configured, a query inside a loop, or a transaction that was forgotten. Those
are the manual rows, and a false answer there passes the machine. If that limitation matters for a
decision, the decision needs a reviewer, not this exit code.

## Waivers - the only way a hit survives

A waiver is an **attributable claim that the pattern is correct in this context**. It is never a
record that there was no time to fix it. The file:

```json
{
  "version": 1,
  "waivers": [
    {
      "rule": "PD01",
      "path": "app/Console/Commands/ShowConfig.php",
      "line": 16,
      "reason": "Console command, not a request path: the dump is the operator output of a diagnostic command that ships for support triage.",
      "owner": "@lead",
      "created": "2026-12-10",
      "expires": "2027-06-10"
    }
  ]
}
```

- **Matched by `rule` + `path`.** `line` is for the reviewer and is not a match key, so moving code
  does not silently reopen a justified hit.
- **40 characters of reason, an owner, and a future expiry.** A waiver without an expiry is a
  permanent hole, so the gate refuses one.
- **Every waiver also needs a `### PD0N` section under `## Waivers` in the report.** A waiver that is
  invisible in the human artifact does not validate, and an orphan justification with no matching
  waiver entry does not either.

## Why a paragraph cannot pass this skill

The gate is the artifact, and prose has no path through it:

1. A hit survives only through `defaults-waivers.json`, which demands a reason, an owner and a
   future expiry. There is no "justified in the reply" channel; it does not exist.
2. The report must be present, must carry the marker, must answer all eight manual rows, and must
   not contain `{{`. **Copying the template fails** - copying is not answering.
3. `scanned 0 files` is exit `2`, so the empty run that would otherwise look like a clean tree is a
   hard error.
4. Exit codes are the only verdict. "All hits were pre-existing and out of scope" is not a verdict;
   it is a sentence, and no sentence changes an exit code.

A change is built when `-Root .` exits `0` on the changed tree. If you cannot run the scan, the
change is `PLANNED`, not built.

## Stop conditions

Stop, and report the stop, instead of guessing:

1. **The scan exits non-zero and a hit needs time you do not have.** Report `PLANNED` with
   `file:line`. Do not write a waiver to reach green; a waiver for an unfixed defect is a false
   statement in an artifact.
2. **A waiver needs a reason you cannot state without the owner** - a product decision, a licence, a
   retention rule. Ask. Do not invent a justification.
3. **A manual row needs a number nobody measured** - a page cap, a timeout, a batch size. Take it
   from the project's config or the owner. Never from imagination.
4. **`scanned 0 files`.** The root or the extension set is wrong, or the project is another stack.
   A vacuous pass is a lie.
5. **The layer is new and has no two neighbour files.** State the one-sentence pattern you are
   introducing, let `senior-code-craft` record it as `new_layer`, then run the gate.
6. **A hit is on `senior-app-security`'s non-dismissible list.** Stop. Only an edit clears it, and
   neither this report nor a waiver can.
7. **Two hits conflict**, so fixing one needs a design decision. Ask which design.

## Definition of done

- `check-defaults.ps1 -Root .` printed `RESULT PASS` and the shell recorded exit `0`. Paste the
  code, not an adjective.
- `defaults-report.md` exists, carries `<!-- defaults-report v1 -->`, answers 8/8 manual rows, and
  contains no `{{`.
- Every waiver has an owner and a future expiry, and every one appears under `## Waivers`.
- The scan's file count is not zero.
- Anything not done is `PLANNED` with a `file:line`.

## Failure modes, each with the check that catches it

| Failure | Caught by |
|---|---|
| Generator output shipped verbatim | PD01-PD08 on the unchanged file, plus M05 |
| Happy path only: no empty, no error, no unauthorised | M06 |
| Error swallowed to make a test pass | PD02, including the comment-only body |
| `any` to silence the compiler | PD03 |
| Log noise instead of a log line | PD01 |
| Config hardcoded "for now" | PD06, PD07 |
| No pagination | PD04, M03 |
| No transaction | M04 |
| A justified hit with no owner | exit `4` |
| A copied template presented as a report | exit `3` |
| "It works" as the bar | the gate |
| Two patterns for one problem | not this skill: `senior-code-craft` G1 |

## Verification

```powershell
# 1. the gate is not broken - expect SELFTEST PASS - 5/5 and exit 0
powershell -NoProfile -File <skill-base>/scripts/check-defaults.ps1 -SelfTest

# 2. this change - expect RESULT PASS and exit 0 (or a named stop condition)
powershell -NoProfile -File <skill-base>/scripts/check-defaults.ps1 -Root .
```

## Sources

Method only; no threshold, fee, licence or statistic is asserted anywhere in this skill. Each URL
below was fetched on 2026-12-10 and the quoted claim is what the page says.

- Twelve-Factor App, V. Build, release, run - <https://12factor.net/build-release-run>. "Strictly
  separate build and run stages", and the release combines the build with "the deploy's current
  config". That separation is why a debug switch belongs to run-stage config and never to the
  committed file, which is the shape of PD06.
- React, "Rendering lists" - <https://react.dev/learn/rendering-lists>. "Index as a key often leads
  to subtle and confusing bugs", and "do not generate keys on the fly, e.g. with
  `key={Math.random()}`". Those two sentences are exactly PD05's two alternatives.
- Laravel's mailing facade distinguishes a synchronous send from a queued form. **The exact method
  names were not verified against an installed version in this run**, so a fix must name the API
  from the project's own code rather than from this skill. PD08 detects the synchronous call, which
  is unambiguous in the source; it asserts nothing about the alternative's name.

Sibling skills carry their own sources: `senior-app-security` for the trust-boundary material,
`senior-frontend-engineering` for the rendering and async-state material. This skill does not
restate them and does not duplicate their citations.
