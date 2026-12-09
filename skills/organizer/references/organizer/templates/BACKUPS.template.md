# BACKUPS — <scope root>

Retention budget: <number> <B|KB|MB|GB|KiB|MiB|GiB> per scope. State the number: without one,
"too many" is an opinion and nothing can be swept.

One row per backup, no blank cells. A backup with no row is an incomplete backup: if it is not in this
table it does not exist as a restore point and is not eligible for a retention decision either way.

| name | scope | created | bytes | sha256 | disposition | retention-role | superseded-by | verified | restore-evidence | next-review |
|---|---|---|---|---|---|---|---|---|---|---|
| root-ai-codebase-2026-11-24.zip | root-ai source tree | 2026-11-24 | 930000000 | 1122334455667788 | supersede | - | root-ai-codebase-2026-12-01.zip | 2026-11-25 | `unzip -p ... app/Http/Kernel.php \| sha256sum` matched 9f3c0a11 | 2027-02-24 |
| root-ai-codebase-2026-12-01.zip | root-ai source tree | 2026-12-01 | 935219200 | a1b2c3d4e5f60718 | keep | previous | - | 2026-12-02 | `unzip -p ... app/Http/Kernel.php \| sha256sum` matched 9f3c0a11 | 2027-03-01 |
| root-ai-codebase-2026-12-08.zip | root-ai source tree | 2026-12-08 | 941004800 | 0f9e8d7c6b5a4321 | keep | keep | - | never | - | 2027-03-08 |

## How to read this table

- `disposition` is exactly one of `keep`, `supersede`, `archive`, `remove`. Never blank.
- Two `keep` rows in one scope are correct while the newest copy has no restore drill: the verified copy
  is `previous`, the unverified newer copy is `keep`.
- A `supersede` or `remove` row exists only when a **newer verified** copy of the same scope exists, and
  it is removed at S3, confirmed per item, by name.
- `verified` is a date only when a drill restored at least one file and the hash matched; otherwise
  `never`. An untested backup is a hypothesis.
- `sha256` is the measured digest, first 8 to 64 hex characters; replace the placeholder above with the
  `Get-FileHash` / `sha256sum` output.
- Replace every example row above. The gate validates whatever rows remain.
