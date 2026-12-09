# COMMAND-EVIDENCE — required artefact for `stack-php-mysql`

Copy this file to the run sink as `.work/<YYYY-MM-DD>-<slug>/out/COMMAND-EVIDENCE.md`, fill every
row for THIS host and THIS project, then run the gate:

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File scripts\check-command-evidence.ps1 `
  -EvidencePath .work\<run>\out\COMMAND-EVIDENCE.md
```

Promote it to `docs/evidence/COMMAND-EVIDENCE-<YYYY-MM-DD>.md` only when the owner wants it kept as a
report. The sink copy is the working one; the promoted copy is `keep` in the sink MANIFEST.

## Rules the gate enforces

1. **One row per command id, all twelve, every time.** An inapplicable command is dismissed with
   `NOT-APPLICABLE:` and a reason. It is never deleted — a deleted row is how "we checked everything"
   becomes a lie.
2. **`exists` is measured.** Paste the `Get-Command` / `Test-Path` output from
   `scripts/probe-stack-tools.ps1` into the `probe` cell. `yes` from memory is refused.
3. **`run=yes` needs a receipt:** a real integer in `exit` and an output excerpt of 20+ characters.
   A run claimed without a receipt is the defect this table exists to kill.
4. **`run=no` needs a marker:** `UNAVAILABLE:` (could not run), `NOT-APPLICABLE:` (nothing to check),
   or `MANUAL:` (a human read the output). `-`, `n/a` and `unknown` are refused.
5. **One command, one exit code.** No `;`, `&&` or `||` inside a `command` cell — split the row. A
   semicolon chain reports the last command's code and hides the first one's failure.
6. **This host's shell, not another host's.** `pwsh`, `sed`, `head`, `uniq`, `cmp`, `grep` and
   `sort -<flag>` are refused by name. The shell here is Windows PowerShell 5.1 (`powershell.exe`).
7. **No discarded or truncated output.** `Out-Null` and `Select-Object -First/-Last` in a `command`
   cell are refused: the first throws away the receipt, the second can end the child early and
   report `-1` instead of its real exit code.

**Only the first table in this file is read.** Put nothing above it and do not add a second table.

| id | command | exists | probe | run | exit | evidence |
|---|---|---|---|---|---|---|
| php-lint | `php -l <changed-file>` | `<yes\|no>` | `<paste probe output>` | `<yes\|no>` | `<n\|->` | `<20+ chars of real output, or a MARKER: reason>` |
| composer-validate | `composer validate --strict` | `<yes\|no>` | `<paste probe output>` | `<yes\|no>` | `<n\|->` | `TODO` |
| composer-audit | `composer audit` | `<yes\|no>` | `<paste probe output>` | `<yes\|no>` | `<n\|->` | `TODO` |
| artisan-probe | `php artisan about` | `<yes\|no>` | `<paste probe output>` | `<yes\|no>` | `<n\|->` | `TODO` |
| phpunit | `php vendor/bin/phpunit` | `<yes\|no>` | `<paste probe output>` | `<yes\|no>` | `<n\|->` | `TODO` |
| pest | `php vendor/bin/pest` | `<yes\|no>` | `<paste probe output>` | `<yes\|no>` | `<n\|->` | `TODO` |
| pint | `php vendor/bin/pint --test` | `<yes\|no>` | `<paste probe output>` | `<yes\|no>` | `<n\|->` | `TODO` |
| phpstan | `php vendor/bin/phpstan analyse --no-progress` | `<yes\|no>` | `<paste probe output>` | `<yes\|no>` | `<n\|->` | `TODO` |
| npm | `npm ci` | `<yes\|no>` | `<paste probe output>` | `<yes\|no>` | `<n\|->` | `TODO` |
| vite-build | `npm run build` | `<yes\|no>` | `<paste probe output>` | `<yes\|no>` | `<n\|->` | `TODO` |
| mysql | `mysql -e "SHOW CREATE TABLE <table>"` | `<yes\|no>` | `<paste probe output>` | `<yes\|no>` | `<n\|->` | `TODO` |
| redis-cli | `redis-cli CONFIG GET maxmemory*` | `<yes\|no>` | `<paste probe output>` | `<yes\|no>` | `<n\|->` | `TODO` |

## What a filled row looks like

Two shapes only. A command that ran, and a command that could not run — both are rows, and both are
worth a line in the report.

```
| php-lint | php -l app/Http/Controllers/OrderController.php | yes | Get-Command php -> C:\xampp\php\php.exe ; PHP 8.3.30 [exit 0] | yes | 0 | No syntax errors detected in app/Http/Controllers/OrderController.php |
| redis-cli | redis-cli CONFIG GET maxmemory* | no | Get-Command redis-cli -> not found on PATH | no | - | UNAVAILABLE: redis-cli is not installed on this host; maxmemory was not measured, do not claim the Redis ceiling was checked |
```

The second row is the honest shape of an `UNAVAILABLE`. It is longer than a "no", because the next
reader needs to know what was *not* established.

## Anti-patterns the gate refuses

| Written like this | Why it fails |
|---|---|
| `run=yes` with `exit=-` | R07: a claimed run with no exit code |
| `run=yes` with evidence `ok` | R07: a receipt shorter than 20 characters |
| `exists=yes` with probe `installed` | R05: existence asserted, not measured |
| `run=no` with evidence `-` | R08: no reason marker |
| `php artisan config:cache; php artisan route:cache` | R10: two commands, one exit code |
| `php -l x.php \| Select-Object -First 1` | R11: output truncated |
| `pwsh -File scripts/check.ps1` | R09: `pwsh` is not installed on this host |
| the id `example-row` left in the table | R03: not one of the twelve required ids |
