# Organizer gate — the artifact checker

The detail behind `### The artifact set and the gate` in the skill body. Load this module when a run
produced a manifest, plan, journal or backup table and you need to know what will be checked, or when a
gate finding needs reading.

The gate is `scripts/organizer-gate.mjs` under this skill's resource base (`references/organizer/` in the
plugin package). One command, read-only, no dependency outside Node's standard library:

    node <skill-base>/scripts/organizer-gate.mjs --root <project-root>
    node <skill-base>/scripts/organizer-gate.mjs --sink <project-root>/.work/<YYYY-MM-DD>-<slug> --json
    node <skill-base>/scripts/organizer-gate.mjs --root <project-root> --strict

Exit `0` pass (warnings allowed), `1` one or more violations, `2` usage or I/O error. `--strict` makes
warnings fail: it is the conservative reading of the `.work/` dispute named in the skill body, for a run
where the owner wants the stricter rule applied.

With no `.work/` artifact set the gate prints `no artifact set` and exits `0`. It is never a
precondition for an ordinary conversation; a turn that creates no file never runs it. A `backups/`
directory that has files but no `BACKUPS.md` is still checked, because that artifact set does exist.

## What each check proves

Every finding carries a stable code. The code names the rule, not the symptom, so a fix is a rule fix.

### S — the sink (4 checks)

| code | proves |
|---|---|
| `S-NAME` | the sink directory is `YYYY-MM-DD-<slug>`, the date is real, the slug is lowercase `[a-z0-9-]` of 3–40 characters with no second date |
| `S-MANIFEST` | a sink that holds files has a `MANIFEST.md`; a sink with no artifact set is not an error |
| `S-GITIGNORE` | when the root is a git repository, `git check-ignore -q .work` succeeds |
| `S-ROOT-UNTRACKED` | warning: an untracked file sits at the project root; provenance is unknown, so it is reported, never removed |

### M — the manifest (9 checks)

| code | proves |
|---|---|
| `M-HEADER` | the table has exactly the five columns: `path | class | safety class | disposition | evidence` |
| `M-ARITY` | every row has one cell per column and a non-empty path |
| `M-CLASS` | the class is `disposable`, `keep` or `unsure`; `untracked-work` is rejected as a class |
| `M-SAFETY` | a `disposable` item carries S1–S3, a `keep` item carries `-`, the class/disposition pairs agree, an S1 item is never a `purge` and an S3 item is never a `quarantine` |
| `M-DISPOSITION` | the disposition is one of `keep`, `quarantine`, `purge`, `settle`, `report`, `promote`, and is allowed for that class |
| `M-EVIDENCE` | the evidence names a command, a path, a hash or an observation; `looked disposable`, `see above`, `-` and a blank are rejected |
| `M-DUPLICATE` | one row per path |
| `M-SCOPE` | the path is literal and resolves inside the project root |
| `M-UNMANIFESTED` | warning: a file under `raw/` or `tmp/` has a row, so the manifest is a census and not a sample |

### P — the plan (19 checks)

| code | proves |
|---|---|
| `P-MISSING` | a `quarantine`/`purge`/`settle` disposition has a plan at `out/plan-YYYY-MM-DD-<slug>.md` |
| `P-SECTIONS` | the `protected, not planned` and `unsure, deferred` sections exist, even when empty |
| `P-HEADER` | the seven required columns exist: `path | bytes | class | safety class | action | undo | evidence` |
| `P-ARITY` | every row has one cell per column |
| `P-CLASS` | every plan row is `disposable` — a `keep` or `unsure` item never enters a plan |
| `P-SAFETY` | every row is S1–S3; S0 is read-only and never planned |
| `P-ACTION` | the action is `move`, `purge` or `settle`, and matches the safety class |
| `P-UNDO` | S1 rows carry a runnable undo naming the target; an S2 purge carries the regenerating command; an S3 purge carries `none` |
| `P-CONFIRM` | an S3 purge carries `confirmed-by` and an ISO `confirmed-at`, and a plan with an S3 row has those two columns |
| `P-EVIDENCE` | the evidence names the command or observation that decided the class |
| `P-BYTES` | `bytes` is a measured integer or `-`; `892 MiB` is not an integer |
| `P-ABSOLUTE` | the path is absolute: the apply contract prints and compares a resolved path |
| `P-LITERAL` | the path contains no wildcard, variable or command substitution |
| `P-SINK-PROTECTED` | no plan row names the sink's record (`MANIFEST.md`, `raw/`, `logs/`, `quarantine/`) or another sink directory |
| `P-SINK-SCRATCH` | warning: a plan row names `tmp/` or `out/` of the run — disputed by the two sink rules; fails under `--strict` |
| `P-SETTLE-FRAMEWORK` | a settled directory is never `storage/framework/{cache,sessions,views}`, `storage/app/public` or `bootstrap/cache` |
| `P-MANIFEST-MISSING` | every plan row has a manifest row: the item was classified before it was planned |
| `P-MANIFEST-CLASS` | the manifest's class, safety class and disposition agree with the plan's class, safety class and action |
| `P-DUPLICATE` | one plan row per path |

### J — the journal (15 checks)

| code | proves |
|---|---|
| `J-MISSING` | a `quarantine/` holding files has a journal |
| `J-NAME` | the journal file is `logs/journal-YYYY-MM-DD.jsonl` |
| `J-JSON` | every line parses as one JSON object |
| `J-FIELDS` | every line carries `ts`, `action`, `from`, `class`, `reason`, `undo` |
| `J-TS` | `ts` is ISO-8601 with an offset, so append order is comparable |
| `J-ACTION` | the action is `move`, `copy`, `rename`, `settle` or `purge` |
| `J-CLASS` | a reversible action is S1; a purge is S2 or S3 |
| `J-FROM` | `from` is an absolute literal path |
| `J-TO` | a `move` or `copy` has an absolute `to` |
| `J-QUARANTINE` | a move's `to` is inside the run's `quarantine/` |
| `J-SETTLE-PROTECTED` | a settle never names a framework-required directory or the sink |
| `J-UNPLANNED` | every journal action appears in the plan the user saw |
| `J-UNDO` | S1/S2 lines carry an executable undo that contains the resolved `from`; S3 lines carry `none` |
| `J-CONFIRM` | an S3 line records the confirmation that named it |
| `J-QUARANTINE-UNJOURNALLED` | every file in `quarantine/` is the destination of a journal line |

### B — backups (16 checks)

| code | proves |
|---|---|
| `B-MISSING` | a `backups/` directory with files has a `BACKUPS.md` |
| `B-HEADER` | the eleven columns of `backups.md` exist |
| `B-ARITY` | every row has one cell per column |
| `B-DISPOSITION` | the disposition is `keep`, `supersede`, `archive` or `remove`, never blank |
| `B-NAME` | the name carries an ISO-8601 date |
| `B-CREATED` | `created` is a real ISO date |
| `B-BYTES` | `bytes` is a measured integer |
| `B-SHA` | `sha256` is 8 to 64 hex characters (the table allows the short form) |
| `B-VERIFIED` | `verified` is an ISO date or `never` |
| `B-ROLE` | `retention-role` is `keep`, `previous` or `-`, with at most one `previous` per scope |
| `B-SCOPE-KEEP` | every scope has a `keep` row — a restore point exists |
| `B-FLOOR` | a `supersede` or `remove` row has a newer verified copy in the same scope; the only copy of a scope is never a removal candidate |
| `B-SUPERSEDED-BY` | a `supersede` row names the newer verified copy |
| `B-REMOVE-REASON` | warning: a `remove` row quotes why the copy is unusable or retired |
| `B-BUDGET` | warning: a retention budget is stated at the top |
| `B-BUDGET-EXCEEDED` | a scope over its stated budget has a plan in the same turn |

## What the gate deliberately does not check

An honest checker names its blind spots; otherwise a pass is over-trusted.

- **It does not decide a class.** It checks that one of three was chosen and that the evidence column
  names something. Whether `tmp/probe.mjs` is really disposable is a judgement the agent still makes.
- **It does not verify a person.** `confirmed-by` / `confirmed-at` prove a field exists and is dated,
  not that the owner said it. The two-phase rule in the skill body is still the human gate.
- **It does not prove an undo works.** It proves the command exists and names the target. The stage 5
  rehearsal and the restore of the first item are what make reversibility real.
- **It cannot see append-only history.** From one journal file it cannot tell that a line was edited;
  the rule stands, the check cannot enforce it.
- **It does not read `raw/` contents or judge captures.** Wrong captures are a correctness problem, not
  a workspace one.
- **It does not check `.gitignore` when git is absent**, does not follow junctions, and does not remove,
  move or write anything. Every check is S0.
- **It does not grade prose.** A plan can be written badly and pass. It cannot claim a class, a
  disposition, a confinement or a backup was justified when the artifact says `looked fine`.

## Reading a finding

    [E] P-UNDO  out\plan-2026-12-10-cleanup.md:14  an S1 move has no undo command; an S1 action without an undo is not reversible

- `[E]` fails the gate, `[W]` is reported and only fails under `--strict`.
- The code names the rule; the `file:line` is where the artifact disagrees with it.
- Fix the artifact, not the code. A gate that was edited until it passed is the defect the gate exists
  to catch: the run is not done until the set is valid and the check is unchanged.

## Proving the gate itself

    node <skill-base>/scripts/gate-selftest.mjs --out <run-sink>/tmp/organizer-gate-fixtures

Builds one complete correct set, one warning-only set, one no-artifact-set case and five broken sets
(manifest, plan, journal, backups, sink name), then asserts exit codes and expected finding codes. It
prints `RESULT: PASS - n/n cases matched` and exits non-zero on any mismatch. The fixtures are written
under the path given, so they land inside the organizer sink rather than at a project root.
