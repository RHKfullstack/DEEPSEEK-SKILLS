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

## The successor sweep's record

`sink-retention.mjs` is a removal like any other, so it writes into the same artifact set and the
same checks read it back. For each run it purges it appends:

- a `MANIFEST.md` row — class `disposable`, safety class `S3`, disposition `purge`, and an evidence
  cell that quotes the measured newest file time and the window;
- a plan row in the sink's plan file — `action` `purge`, `undo` `none`, `bytes` the measured integer,
  `confirmed-by` `owner standing grant: sink retention (24 h)` and `confirmed-at` the day the owner
  granted it. A plan written by an agent with the seven plain columns gains the two confirmation
  columns, and its rows stay as they were;
- a journal line — `action` `purge`, `class` `S3`, `undo` `none`, with the same two confirmation
  fields, written before the removal runs.

So `P-CONFIRM`, `J-CONFIRM`, `J-UNPLANNED`, `P-MANIFEST-MISSING` and `P-MANIFEST-CLASS` all pass for a
swept sink, which `sink-retention-selftest.mjs` proves by running this gate on the swept fixture. The
confirmation fields of these rows are filled by the owner's standing grant and never by a per-item
confirmation; the gate cannot tell the two apart, and only this one class of row carries the grant.

Beside the artifact set the sweep writes `<project-root>/.work/retention-log.jsonl` (one line per
purged run, kept after every run is gone) and `<sink>/out/sink-retention-<YYYY-MM-DD>.md` (its
report). Neither is read by this gate: the log sits outside any sink, and the report is prose.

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

## Proving the successor sweep

    node <skill-base>/scripts/sink-retention-selftest.mjs --out <run-sink>/tmp/sink-retention-fixtures

Builds a project with one expired run and one run per keep reason (handoff, unfinished plan, pending
marker, `.keep` pin, `promote` row, protected quarantine file, recent, latest, a citation from a
project file, a tracked file, a junction), a sink with an agent-written seven-column plan, and the
usage and `--sink` refusal cases. It asserts that report mode writes nothing, that `--apply` removes only the expired run,
that the junction's target survives, that the manifest, plan, journal and project log hold the purge,
and that `organizer-gate.mjs` exits `0` on the swept sink. It also holds four keep-reason cases for a git repository inside a run (a `.git` directory, a `.git` file pointing at a linked worktree's gitdir, a `.GIT` spelling in another letter case, and a bare `mirror.git` directory), and refuses a `--sink` given as a junction into a run with exit `2` before writing any record or removing anything. It also proves that `--apply` with a named-but-missing dated `--sink` creates that sink and exits `0`, that an existing undated directory passed as `--sink` exits `2` and removes nothing, and that a dangling junction named as `--sink` exits `2` without a stack trace and removes nothing. It prints `RESULT: PASS - 29/29 checks
matched` and exits non-zero on any mismatch.
## The drive-wide junk explorer

`scripts/junk-explorer.mjs` (with `junk-scan.mjs`) scans whole roots, so its removals happen outside
the project that runs it and are not validated by `organizer-gate.mjs`. Its own record is the proof:

- The mandatory session-start sweep opens `<workspace>\.work\<YYYY-MM-DD>-session-start-<HHmm>\` and
  writes the explorer's three files into its `out\junk-explorer\`; the sink's `MANIFEST.md` lists
  them as `keep` rows with the command as evidence. The one-line cleanup status is shown to the
  owner before any project work and repeated in the final reply.
- `--out <dir>` receives `junk-report-<date>.md`, `junk-result-<date>.json` and
  `junk-journal-<date>.jsonl`.
- Each expired `.work` run is removed by `sink-retention.mjs` in its own project, so that project's
  manifest, plan, journal and `retention-log.jsonl` carry the normal purge rows; the explorer journal
  gets one `purge-work-runs` summary line per swept project.
- Each direct removal (TEMP entry, `~/.dsh/tmp` entry, generated project scratch folder, legacy dated
  `work/<run>` child) appends a `planned` line with path, bytes, files, newest time, rule and the two
  grant fields before `rmSync`, then a `result` line with `status: purged`, `failed` or `refused`.
- The automatic classes, the review-only stores and the guards are in `safety.md` section 2d.

Prove it with:

    node <skill-base>/scripts/junk-explorer-selftest.mjs --out <run-sink>/tmp/junk-explorer-fixtures

The harness builds fixture drives, TEMP and home folders under `--out` and checks report mode writes
nothing, old TEMP entries of any tool (files and folders) are removed, recent entries survive, old
generated project scratch and a legacy dated `work/<run>` child are removed while the `work/` parent
survives, links and their targets survive, review-only archives and attachments survive, and the
journal holds one planned and one result line per direct removal. It prints
`RESULT: PASS - 28/28 checks matched` and exits non-zero on any mismatch.
