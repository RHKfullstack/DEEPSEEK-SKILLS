# MANIFEST — <YYYY-MM-DD>-<slug>

Run sink: `.work/<YYYY-MM-DD>-<slug>/`
Project root: `<absolute path>`
Sink opened: `<ISO-8601 timestamp with offset>`

One row per artifact this run created or decided. `path` is relative to this sink, or absolute.
`class` is exactly one of `disposable`, `keep`, `unsure` — `untracked-work` is a reason for the
evidence column, never a fourth class. `disposition` is exactly one of the six below.
`evidence` names the command, path, hash or observation that decided the class; an adjective is not
evidence.

| path | class | safety class | disposition | evidence |
|---|---|---|---|---|
| raw/h01.txt | disposable | S3 | report | capture of `GET /login`; unreferenced by application code; removed with the run by the successor sweep |
| out/endpoints.tsv | keep | - | promote | promoted to `docs/login/endpoints.tsv` after review; keep in the sink |
| tmp/probe-login.mjs | disposable | S1 | quarantine | `node tmp/probe-login.mjs` wrote only into raw/; no config imports it |
| NUL.css | disposable | S3 | purge | created by the 2026-12-10 run, untracked, no generator; owner confirmed by name |

## Disposition vocabulary

| disposition | What it means | Required safety class | Journal |
|---|---|---|---|
| `keep` | stays where it is while its run is open; the successor sweep removes it with an expired run | `-` | no |
| `quarantine` | moved into `quarantine/` pending a keep/disposable decision | S1 | yes, with the undo command |
| `purge` | removed for good; S2 carries the regenerating command, S3 carries the confirmation | S2 or S3 | yes |
| `settle` | an empty directory removed, deepest first, after the plan's moves | S1 | yes, `inverse: {"op":"mkdir"}` |
| `report` | left in place and named in the closeout; nothing moved or removed | `-` on `unsure`; S1–S3 on `disposable` | no |
| `promote` | copied out of the sink into the project tree as a durable deliverable | `-` | no |

## Rules for this file

- Write the row **before** the artifact reaches a plan; a plan row with no manifest row fails the gate.
- A `keep` row carries `-` in the safety-class column: it is never planned for manual removal, so it has no gate; an expired run is removed with the whole run by the successor sweep.
- An `unsure` row stays on disk and names the check that would resolve it in the evidence column.
- After a purge the path no longer exists; the row stays, because the manifest is the record.
- A `keep` row protects an item only while its run is open. The successor sweep purges a run 24 hours
  after its newest file whatever its `keep` rows say. To keep an item past that, give it a `promote`
  row and copy it into the project tree, or pin the whole run with an empty `.keep` file in the run
  directory.
- Replace every example row above. The gate validates whatever rows remain.
