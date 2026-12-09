> STATUS: UNFILLED — replace with `STATUS: FILLED-<YYYY-MM-DD>` and fill every `<angle-bracket>` field.
> One file per run, not per workstream: the invariant it proves is cross-workstream.

# WRITE-SCOPE MAP — `<run name>` — `<YYYY-MM-DD>`

One row per workstream. A path appears in exactly one row's **Owned** column; a path that must be written by
two workstreams means those two are one workstream. This file is the artifact the rule needs — the scale
policy fixes that scopes must be disjoint, this map is what proves it.

| W | Workstream | Writer (agent name) | Owned paths | Read-only paths | Gate command | Gate exit | Status |
|---|---|---|---|---|---|---|---|
| W1 | `<name>` | `<agent name>` | `<path>` | `<path>` | `<command>` | `<n>` | `<open / merged / audit-owed>` |
| W2 | `<name>` | `<agent name>` | `<path>` | `<path>` | `<command>` | `<n>` | `<…>` |

**Integration owner** (the only writer of the final diff, shared index and commit): `<agent name>`
**Never written by a delegate:** `<files the Lead owns — lockfile, index, migration order, this map>`

## Checks — run them, paste the exit codes, do not eyeball

**1. No path in two rows.** Reads the Owned columns and prints any duplicate:

```powershell
# fill $map once, at the top of your copy
$map = '<absolute path to this file>'
Select-String -Path $map -Pattern '^\| W\d+' |
  ForEach-Object { ($_.Line -split '\|')[4] } |
  ForEach-Object { $_ -split ',' } | ForEach-Object { $_.Trim() } |
  Where-Object { $_ } | Group-Object | Where-Object Count -gt 1
```

Expected: no output. Any line printed is a **stop** — that path has two writers.

Recorded result: `<command> -> exit <n>, output: <none | the duplicates>`

**2. Nothing was written outside the map.** Files changed since the run started, minus every owned prefix:

```powershell
# $start = the timestamp in the header above; drop -Force on PowerShell 5.1
Get-ChildItem -Path '<project root>' -Recurse -File -Force |
  Where-Object { $_.LastWriteTime -gt [datetime]'<YYYY-MM-DD HH:MM>' -and $_.FullName -notmatch '\\\.work\\' } |
  Select-Object -ExpandProperty FullName
```

Compare that list with the Owned column by eye once, or diff it mechanically. Every path not under an owned
prefix is a scope violation: name it, name the workstream, and ask the delegate — do not silently adopt it.

Recorded result: `<n> paths, <n> outside scope: <list or none>`

When the target *is* a git repository, `git status --porcelain` and `git diff --stat` are the better pair for
the same check; when it is not (this workspace is not), the filesystem listing above is the only honest one.

## Stop conditions for this artifact

- A path in two rows → **stop**, re-plan into one workstream. Do not "coordinate" a shared write.
- A changed path outside every owned prefix → **stop** and name it before any further integration work.
- A workstream with no gate command → **stop**; an unverified workstream is not a workstream, it is a hope.
- The map is being updated *after* the work started to legalise what was already written → the map is
  evidence, not a receipt. Re-scope explicitly and say so in the report.
