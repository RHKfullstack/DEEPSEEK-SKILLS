> STATUS: UNFILLED — replace with `STATUS: FILLED-<YYYY-MM-DD>` and fill every `<angle-bracket>` field.
> Place the filled copy in the run sink (`organizer` owns the directory). One file per workstream.

# DELEGATION CONTRACT — W<n>

| Field | Value |
|---|---|
| Workstream | `W<n>` — `<one line, the owner's words>` |
| Delegator (Lead) | `<agent name as the runtime returned it>` |
| Delegate | `<agent name the spawn/subagent call returned — not "a worker">` |
| Spawned at | `<YYYY-MM-DD HH:MM>` |
| Delegate's remaining delegation levels | `<the number from the delegate's own runtime context>` |
| Auditor (who may not be the delegate) | `<agent name>` or `UNASSIGNED — audit owed` |
| Plan part (if `plannable` is active) | `<PART-XXX>` or `none` |

## Role limits for the delegate (state them; do not assume they are obvious)

- You may not delegate this work further if your remaining delegation levels read `0`.
- You may not audit this workstream. Self-audit is not an audit.
- You may not write outside the paths in this contract. A file you need and do not own is a report line,
  not an edit.
- `<any session-specific restriction: no `pnpm`, no profile edits, no network, …>`

## Goal

`<one paragraph. The outcome in the owner's terms, with the decision already made — not "investigate and
decide". If the brief needs a decision nobody has made, stop: that is an owner question, not a task.>`

## Constraints

- `<what must not change, the convention to follow, the version to target>`
- Do not touch: `<paths and globs, absolute>`
- Sibling-owned ground: `<areas this workstream must not edit because another owns them>`

## Write scope

Owned paths — every one appears in `WRITE-SCOPE-MAP.md` under this `W<n>`, and nowhere else:

```
<absolute path or directory prefix, one per line>
```

If this list needs a path another workstream owns: **stop**. Two writers on one path is one workstream, or
it is a defect in the plan. Report it; do not negotiate a shared write.

## Acceptance

- `<an observable result — a file exists, a command prints X, a page renders Y>`
- `<a failure case the work must handle, and the observable result for it>`
- `<the invariant that must still hold: no change to X, no new dependency, …>`

## Verify

```
<the exact command, absolute paths, no ellipsis>
```

Must `<exit 0 | print exactly: ...>`. Run it and paste the output; the exit code is a number, not an
adjective. A command the delegate cannot run is a stop condition.

## Return format — the delegate's reply is assembled from these lines

```
CHANGED:   <path> — <one line each>
VERIFY:    <command>  ->  exit <n>
OUTPUT:    <the tail of the real output, <= 10 lines, verbatim>
SCOPE:     none outside this contract   |   <path> — <why, unanswered>
AUDIT:     NOT SELF-AUDITED — owed to <delegator or named auditor agent>
NOT DONE:  <what you could not do and why>   |   none
```

At most `<20>` lines. No file bodies, no full logs — the Lead's context is the budget this split exists to
protect. The `AUDIT:` line is mandatory and is not satisfied by "tests pass".

## Refusal

Any of these means the contract is not sent: an empty field, a `<angle-bracket>` left in, a verify command
that cannot be run from the delegate's shell, an owned path that also appears under another `W` in the scope
map, or an "Acceptance" item that is a quality adjective ("clean", "robust", "production-ready") rather than
an observation.
