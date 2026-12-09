---
name: stack-php-mysql
description: Use when the target is a Laravel, PHP, MySQL, Redis, Livewire/Blade or React/Vite project, or when a senior-* skill needs a concrete command for that stack, because this skill owns the PHP and MySQL command set and gates the evidence for it.
---

# Stack appendix — Laravel / PHP / MySQL / Redis / Vite on Windows

This file owns the concrete command set for a Laravel, PHP, MySQL, Redis, Livewire/Blade or
React/Vite target. `stack-index` routes that stack here by name; do not resolve a PHP or MySQL
command from `stack-index`, and do not re-derive one from a `senior-*` skill that cites PostgreSQL
or GitHub Actions. The commands are here; the review judgement belongs to the `senior-*` owner named
in each section.

## The rule that replaces "here is a command"

**A command quoted into a report is not evidence. A row in `COMMAND-EVIDENCE.md` is.**

A phase is `PASSED` only when its row carries an integer exit code *and* an output excerpt. It is
`UNAVAILABLE` / `NOT-APPLICABLE` / `MANUAL` otherwise, with a reason. That rule was a sentence
before this revision and nothing checked it; now three artifacts do:

| artifact | what it is | resolve against the skill base directory |
|---|---|---|
| `templates/COMMAND-EVIDENCE.template.md` | the table you must fill: `id \| command \| exists \| probe \| run \| exit \| evidence` | `templates/COMMAND-EVIDENCE.template.md` |
| `scripts/probe-stack-tools.ps1` | measures `Get-Command` / `Test-Path` for all twelve, so `exists` is transcribed from a measurement | `scripts/probe-stack-tools.ps1` |
| `scripts/check-command-evidence.ps1` | the gate: exits `1` on a claimed run with no receipt, a shell this host lacks, a two-command row, an unfilled placeholder, or a missing command id | `scripts/check-command-evidence.ps1` |

```powershell
# the skill loader prints the base directory beside this body; use it, do not guess a path
$SKILL = '<the base directory the skill loader reported>'

# 1. measure existence on THIS host, into the run sink -- never at the repo root
powershell -NoProfile -ExecutionPolicy Bypass -File "$SKILL\scripts\probe-stack-tools.ps1" -ProjectRoot C:\path\to\app

# 2. fill "$SKILL\templates\COMMAND-EVIDENCE.template.md" and save it as
#    .work\<YYYY-MM-DD>-<slug>\out\COMMAND-EVIDENCE.md

# 3. run the gate -- exit 0 is the only pass
powershell -NoProfile -ExecutionPolicy Bypass -File "$SKILL\scripts\check-command-evidence.ps1" `
  -EvidencePath .work\<YYYY-MM-DD>-<slug>\out\COMMAND-EVIDENCE.md
```

Exit codes: **0** pass, **1** the table is wrong, **2** you called it wrong (no such file) and it did
not check anything. A `2` is fixed by correcting the path — never by writing a marker.

The list of the twelve command ids is `scripts/required-commands.json`. The gate counts against it, so
"we checked the main things" cannot pass: eleven of twelve exits `1` with
`R03 required command id is missing`.

**One command, one row, one exit code.** `;`, `&&` and `||` inside a `command` cell are refused
(`R10`). A literal pipe is written `\|` so it does not end the markdown cell.

The template is not a passing artifact: run the gate against
`templates/COMMAND-EVIDENCE.template.md` itself and it exits `1` with twelve `R12` failures. It has to
be filled, which is the whole point of shipping it.

**EVIDENCE:** `scripts/check-command-evidence.ps1` → exit 0 on `fixtures/pass/COMMAND-EVIDENCE.md`,
exit 1 on `fixtures/fail-claim-run-without-evidence.md` (3 failures), `fixtures/fail-banned-shell.md`
(4), `fixtures/fail-missing-command-id.md` (2), and on the unfilled template (12); exit 2 on a missing
path. Re-run it with `-EvidencePath <fixture>` before trusting this line.

## The shell you actually have

Measured 2026-12-10 on this host: Windows PowerShell **5.1.26100.9818**, Desktop edition. `pwsh` is
**not installed**. Every fence below is PowerShell 5.1 unless it says otherwise.

- **Absent, and refused by the gate by name (`R09`):** `pwsh`, `sed`, `head`, `uniq`, `cmp`, `grep`.
  `sort` resolves to the **`Sort-Object` alias**, so `sort -k1 -nr` fails with
  `NamedParameterNotFound` — the gate refuses `sort -<letter>` for that reason.
- **`$(seq 1 10)`** is expanded by PowerShell before any child process sees it. Use
  `1..10 | ForEach-Object { ... }`.
- **`Select-String` returns `MatchInfo`, not paths.** Pipe to `Select-Object -ExpandProperty Path`
  or filter with `Where-Object` when you want paths.
- **Capture the exit code before you touch the output:**

  ```powershell
  $out = & php -l app\Http\Controllers\OrderController.php 2>&1 | Out-String
  $code = $LASTEXITCODE          # capture here, not after any further pipeline
  ```

  Measured on this host: `php -l` on a broken file returns **255**, not 1. And a `;`-chain destroys
  it — `& php -l broken.php; & php -l good.php` reports `$LASTEXITCODE = 0` while the first command
  returned 255. That is why the gate refuses a two-command row rather than trusting the operator to
  split it.
- **`Set-Content -Encoding UTF8` writes a UTF-8 BOM on 5.1**, and a BOM breaks `composer.json`
  (`composer validate --strict` → *"BOM detected"*, exit 1), `package.json`, and JSON config.
  Write text without one:

  ```powershell
  [System.IO.File]::WriteAllText($path, $json, (New-Object System.Text.UTF8Encoding($false)))
  ```

  Measured: first bytes `239 187 191` → exit 1; first bytes `123 10 32` → `./composer.json is valid`,
  exit 0.
- `curl` is the `Invoke-WebRequest` alias in 5.1 — use `curl.exe` when you want curl semantics.
- Run artisan from the project root, never from `public/`; long paths and `vendor/` symlinks break
  otherwise.

## The twelve commands

Every id below appears in `COMMAND-EVIDENCE.md` on every run. When the precondition is absent the
row is `NOT-APPLICABLE:` or `UNAVAILABLE:` — it is never deleted.

| id | command | precondition | when the precondition fails |
|---|---|---|---|
| `php-lint` | `php -l <changed file>` | `php` on PATH | `UNAVAILABLE:` — no PHP interpreter |
| `composer-validate` | `composer validate --strict` | `composer.json` | `NOT-APPLICABLE:` — no manifest |
| `composer-audit` | `composer audit` | `composer.lock` | `UNAVAILABLE:` — nothing resolved to audit |
| `artisan-probe` | `php artisan about` | `./artisan` | `NOT-APPLICABLE:` — not a Laravel app |
| `phpunit` | `php vendor/bin/phpunit` | `vendor/bin/phpunit` | `NOT-APPLICABLE:` — not the runner |
| `pest` | `php vendor/bin/pest` | `vendor/bin/pest` | `NOT-APPLICABLE:` — not the runner |
| `pint` | `php vendor/bin/pint --test` | `vendor/bin/pint` | `UNAVAILABLE:` — tool not installed |
| `phpstan` | `php vendor/bin/phpstan analyse --no-progress` | `vendor/bin/phpstan` + `phpstan.neon` | `UNAVAILABLE:` — tool not installed |
| `npm` | `npm ci` | `package.json` + `package-lock.json` | `NOT-APPLICABLE:` — no frontend |
| `vite-build` | `npm run build` | a `build` script | `NOT-APPLICABLE:` — no build script |
| `mysql` | `mysql -e "SHOW CREATE TABLE <table>"` | client on PATH | `UNAVAILABLE:` — name the full path you tried |
| `redis-cli` | `redis-cli CONFIG GET maxmemory*` | `redis-cli` on PATH | `UNAVAILABLE:` — the php `redis` extension is not a CLI |

`pint` and `phpstan` are `--test` and a recorded level for one reason: a formatter that rewrites and
exits 0 is not a gate, and a level that does not pass today is disabled on day two. Record the level
that passes today in the evidence cell, then ratchet it. `--test` and `--no-progress` are what make
the exit code mean something.

## Verification and tests

Rows: `php-lint`, `phpunit` or `pest`, `pint`, `phpstan`.

```powershell
$out = & php vendor/bin/phpunit --fail-on-warning --fail-on-risky 2>&1 | Out-String
$code = $LASTEXITCODE
```

- Use the runner the project already has. Record the other as `NOT-APPLICABLE:`; do not install one
  to satisfy a checklist.
- **Coverage is `UNAVAILABLE` on this host unless proven otherwise.** `php artisan test --coverage`
  needs **PCOV or Xdebug**, and this host's PHP 8.3.30 lists neither in `php -m` (it does list
  `pdo_mysql, mysqli, mysqlnd, redis, gd, intl, sodium, zip, ...`). Probe with `& php -m` and record
  the result — do not report a coverage number you could not produce.
- **Diff-scoped coverage** (the `senior-test-adequacy` bar) has no `diff-cover` here. The honest
  shape is two artifacts and one decision: `--coverage-clover` into the run sink, then a row per
  changed file recording the covered/total lines read out of that XML. If that is too expensive,
  say `UNAVAILABLE:` and name the files nobody checked — a suite-wide 90 % is not the number the
  question asked for.
- Mutation testing: `php vendor/bin/infection --min-msi=60 --only-covered`. Not installed →
  `UNAVAILABLE:`.
- An HTML/JSON/Blade change is not verified by a PHP test. The browser row (`vite-build`, or a
  Playwright run) is mandatory; `senior-frontend-engineering` owns the review bar.

## Migrations and schema

Rows: `artisan-probe`, `mysql`.

```powershell
& php artisan migrate --pretend 2>&1 | Out-String ; $LASTEXITCODE   # the SQL, without touching
& php artisan migrate:status 2>&1 | Out-String
& php artisan migrate --force 2>&1 | Out-String                     # production only
```

`--pretend` prints the SQL; it does not prove the SQL is safe. The MySQL inspection queries replace
`pg_locks` / `pg_stat_activity`, and they need a client — `mysql` is **not on PATH on this host**
(measured: `Get-Command mysql` → not found; the binary exists at `C:\xampp\mysql\bin\mysql.exe`).
Pass the full path or the row is `UNAVAILABLE:`:

```sql
SHOW CREATE TABLE orders;                                  -- engine, collation, keys, row format
SHOW INDEX FROM orders;
SELECT * FROM information_schema.INNODB_TRX;               -- running transactions
SELECT * FROM information_schema.INNODB_LOCK_WAITS;        -- who blocks whom
SELECT * FROM performance_schema.events_statements_summary_by_digest
 ORDER BY SUM_TIMER_WAIT DESC LIMIT 10;                    -- where the time goes
SHOW VARIABLES LIKE 'slow_query_log';
```

Take the query for the next step **from that digest table or the slow log**, not from memory:

```sql
EXPLAIN ANALYZE SELECT ...;                                -- MySQL 8.0.18+; paste the plan into the row
```

Mark that row `MANUAL:` — a person reads the plan. A plan nobody read is not evidence.

Long locks: `ALTER TABLE` on MySQL 8 is mostly online, but a **type change, a column drop, or a
non-concurrent index add on a large table still rebuilds**. For big tables use
`pt-online-schema-change` (Percona) or `gh-ost` — both MySQL tools, not Postgres.

Two defaults that bite Laravel most: `utf8mb4_unicode_ci` on every text column, and `DECIMAL(12,2)`
for money — never `FLOAT`/`DOUBLE`, and not `INT` cents without a documented reason.

Expand/contract in Laravel terms: migration N adds a nullable column and writes to both → deploy →
migration N+1 removes the old column in a **later release**. A migration that renames or drops a
column in the same deploy as the code change is a contract violation, not a cleanup.
`senior-data-migration-safety` owns the ordering judgement; this file owns the SQL and the commands.

## Queues and background jobs

Rows: `artisan-probe`, plus `redis-cli` whenever Redis is the broker.

```powershell
& php artisan queue:work --tries=3 --backoff=10,60,300 2>&1 | Out-String   # --backoff list [unverified]
& php artisan queue:failed 2>&1 | Out-String
& php artisan queue:retry all 2>&1 | Out-String
& php artisan queue:restart 2>&1 | Out-String
& php artisan horizon:status 2>&1 | Out-String
```

`[unverified]` means the flag shape was not executed on this host — there is no app here. Run
`php artisan queue:work --help` before quoting it.

Evidence required per queue change (`senior-background-jobs` owns the review):

- **Idempotency** — the job checks an idempotency key or a unique index before its side effect.
  Duplicate delivery must not charge twice or send twice.
- **Retry shape** — `$tries`, `backoff()`, `$timeout`, `$failOnTimeout` set deliberately. Default
  infinite retry on a permanent error is a finding.
- **`failed_jobs`** — the table exists, someone watches it, and `queue:retry` is the drain path.
- **Deploy interaction** — `queue:restart` runs in the deploy, after the code swap. A worker on old
  code running a job whose payload changed is a finding.
- **Redis ceiling** — `maxmemory`, `maxmemory-policy`. `noeviction` with a full queue stops writes;
  `allkeys-lru` can evict queued jobs. The check is `redis-cli CONFIG GET maxmemory*`, and
  `redis-cli` is **not installed on this host** (measured: `Get-Command redis-cli` → not found), so
  write `UNAVAILABLE:` and say the ceiling was not measured. Never report it as checked.
- **Payload versioning** — a serialized job already on the queue when the class changes must still
  deserialize, or the deploy is a no-go.

## Transactions, isolation, concurrency

```php
DB::transaction(function () { ... }, attempts: 3);          // retries on deadlock
$order = Order::whereKey($id)->lockForUpdate()->first();    // SELECT ... FOR UPDATE
```

- MySQL default isolation is **REPEATABLE READ**. A non-locking read inside a transaction returns
  the snapshot from the first read — read-modify-write without `lockForUpdate()` loses updates.
- Anything that reads a row, decides, and writes it needs `lockForUpdate()`, an optimistic version
  column, or a unique constraint that makes the second writer fail loudly.
- Locks held across an HTTP/SMTP/queue call are a finding: external latency inside a transaction
  multiplies lock hold time.
- Deadlock (`SQLSTATE 40001`) is retryable, not a crash. One that surfaces to the user is a finding.
- Duplicate submits need an idempotency key or a unique index — not a disabled button.

## Auth: the two commands this file owns

Rows: `artisan-probe`.

```powershell
& php artisan about 2>&1 | Out-String            # driver, env, APP_DEBUG
& php artisan route:list --path=api 2>&1 | Out-String
```

The Laravel mechanisms that belong to this stack appendix: `Hash::make` defaults to bcrypt
(`'driver' => 'argon2id'` is the upgrade), every model sets `$fillable` (never `$guarded = []`),
authorization goes through a `Policy` + `$this->authorize()` or a `Gate` on every object read and
write, and tenant isolation is a global scope or a mandatory `where('tenant_id', ...)`.

Everything else about authentication, authorization, PII, session flags and rate limits is owned by
`senior-app-security`, and trust boundaries by `senior-threat-model`. Apply their rules; do not
re-derive them here.

## Deploy

Rows: `composer-validate`, `artisan-probe`, `mysql`.

```powershell
& php artisan down --retry=60
& composer install --no-dev --optimize-autoloader 2>&1 | Out-String
$code = $LASTEXITCODE      # check it before the next line, every line, every time
& php artisan migrate --force 2>&1 | Out-String
& php artisan config:cache 2>&1 | Out-String
& php artisan route:cache 2>&1 | Out-String
& php artisan view:cache 2>&1 | Out-String
& php artisan queue:restart 2>&1 | Out-String
& php artisan up
```

The previous revision put the three `:cache` calls on one line separated by `;`. Measured, that
reports the **last** command's exit code and hides a failed `config:cache` — a deploy that cannot
fail. One command per line, one exit code per line, one row when it matters.

Order matters: `config:cache` **after** the env is final (a stale cache ignores `.env` changes),
`queue:restart` **after** the code swap, `migrate` **before** new code serves traffic when the
migration is additive and **after** when it is destructive. `php artisan optimize:clear` is the
first diagnostic when "the config did not change". `senior-release-gate` owns the go/no-go.

## Secret scan

```powershell
Get-ChildItem -Recurse -File -Include *.php,*.env*,*.json,*.yml,*.js,*.ts |
  Where-Object { $_.FullName -notmatch '\\vendor\\|\\node_modules\\|\\.git\\' } |
  Select-String -Pattern 'sk-[A-Za-z0-9]{16,}|AKIA[0-9A-Z]{16}|-----BEGIN [A-Z ]*PRIVATE KEY|DB_PASSWORD=\S{4,}|APP_KEY=base64:' |
  Select-Object Path, LineNumber, Line
```

`Select-String` returns `MatchInfo`, so `Select-Object Path, LineNumber` reads its properties — that
part is correct. What the pattern cannot tell you is which hit is a leak: `DB_PASSWORD=` matches every
`.env.example` and every doc that quotes it. Triage before reporting:

| hit | class |
|---|---|
| a live-shaped value in a **tracked** file | finding — rotate, then remove from history |
| `APP_KEY=base64:` in `.env` (untracked, ignored) | expected — check `git check-ignore -v .env` and stop |
| `DB_PASSWORD=` with an empty or example value | noise — do not report |

`.env` is never committed, never in a build artifact, never in a log. `APP_KEY` rotation invalidates
every session and encrypted column — treat it as a data migration, not a config change.

## Frontend (Vite / Blade)

Rows: `npm`, `vite-build`.

```powershell
& npm ci 2>&1 | Out-String ; $code = $LASTEXITCODE     # ci, never install: install rewrites the lockfile
& npm audit --omit=dev 2>&1 | Out-String
& npm run build 2>&1 | Out-String
```

`vite` is not a global binary here (measured: `Get-Command vite` → not found); it is reached through
the project's `build` script, which is why the row is `npm run build`. `npx` exists, so
`npx vite-bundle-visualizer`, `npx lighthouse` and `npx @axe-core/cli` are available at the cost of a
download; record that cost in the evidence cell rather than claiming an offline run.
`senior-frontend-engineering` owns the review; a jsdom-style test never renders, so it does not
substitute for the browser row.

## Stop conditions

Stop and report the row as `UNAVAILABLE:`/`NOT-APPLICABLE:` with that reason — do not guess, and do
not substitute a command from another stack:

1. `Get-Command php` fails. No PHP, no PHP phase. Say so; do not fall back to a container "probably".
2. The project root has neither `artisan` nor `composer.json`. You are pointed at the wrong
   directory; find the root before running anything.
3. `php artisan` reports `Could not open input file: artisan`. Same cause, same stop.
4. `composer validate` reports **BOM detected**. Do not debug the JSON — it is valid. Re-save without
   a BOM and re-run.
5. Coverage is requested and `& php -m` lists neither `xdebug` nor `pcov`. The coverage row is
   `UNAVAILABLE:`; quote the `php -m` output as the reason.
6. `mysql` or `redis-cli` does not resolve. `UNAVAILABLE:` with the probe line. Never claim a lock,
   a ceiling or a schema was inspected.
7. A row would need two commands to answer. Stop and split it — the second command's exit code is
   not the first's.
8. A `senior-*` skill asks for `pg_locks`, `pg_stat_activity`, `EXPLAIN (ANALYZE, BUFFERS)` or a
   `gh-ost`/`pt-osc` substitution on a MySQL target. The MySQL equivalent is in *Migrations and
   schema*; do not translate SQL from memory.
9. The command is destructive against production (`migrate` without `--pretend`/`--force`,
   `queue:retry all`, `--force` on a shared database) and no rollback was named. Stop; that is the
   `senior-release-gate` decision to make, not this file's.
10. The gate exits `1` and the only way to green it is a marker you cannot substantiate. Stop and
    report the failure. A green table built on invented markers is worse than a red one.

## What was measured on this host, and when

Measured 2026-12-10 on Windows 10.0.26200 / Windows PowerShell 5.1.26100.9818. These are facts about
**this** machine, and the gate's probe output overwrites them for the target you are on.

**EVIDENCE:** `scripts/probe-stack-tools.ps1 -ProjectRoot <app>` — exit 0, and its stdout is the table
below; `Get-Command php, composer, npm, mysql, redis-cli, vite, pwsh` reproduces each `exists` cell.

| fact | evidence |
|---|---|
| `php` | `C:\xampp\php\php.exe`, PHP 8.3.30 ZTS, exit 0 |
| PHP extensions include | `pdo_mysql, mysqli, mysqlnd, redis, gd, intl, sodium, zip` (`& php -m`) |
| PHP extensions **absent** | `xdebug`, `pcov` → coverage is `UNAVAILABLE` |
| `php -l` on a broken file | exit **255**, `PHP Parse error` |
| `composer` | 2.9.7 at `C:\ProgramData\ComposerSetup\bin\composer.bat`; a `.bat` that writes its banner to stderr |
| `composer validate --strict` | exit 0 → `./composer.json is valid` (with no BOM) |
| `node` / `npm` | `%ProgramFiles%\nodejs\node.exe`, npm 11.12.1, both on PATH |
| `mysql` | **not on PATH**; `C:\xampp\mysql\bin\mysql.exe` exists |
| `redis-cli` | **not installed** |
| `vite` | **not installed** globally |
| `pwsh`, `sed`, `head`, `uniq`, `cmp`, `grep` | **absent**; `sort` is the `Sort-Object` alias |

## Unverified — do not inherit these

These appear above or in the previous revision and were **not** executed here: there is no Laravel
app, no `vendor/` and no MySQL client on PATH on this host. Check each before quoting it.

| claim | the check |
|---|---|
| `artisan test --coverage --min=80` accepts `--min` | `php artisan test --help` (Pest documents `--min`; the PHPUnit bridge may not) |
| `artisan db:show` / `db:table` exist "Laravel 11+" | `php artisan list db` |
| `queue:work --backoff=10,60,300` accepts a comma list | `php artisan queue:work --help` |
| `artisan horizon:supervisor` exists | `php artisan list horizon` |
| `npx lighthouse ... --preset=desktop --output=json` | install and run once; record the exit code |

## Which section to read for which skill

| senior-* skill | section |
|---|---|
| `senior-code-review` | *Transactions, isolation, concurrency*; *Queues and background jobs* |
| `senior-test-adequacy` | *Verification and tests*; *Frontend (Vite / Blade)* |
| `senior-data-migration-safety` | *Migrations and schema* |
| `senior-performance-audit` | *Migrations and schema* (the digest table, `EXPLAIN ANALYZE`); *Frontend (Vite / Blade)* |
| `senior-release-gate` | *Deploy*; *Stop conditions* |
| `senior-threat-model` | *Auth: the two commands this file owns*; *Secret scan* |
| `senior-supply-chain-audit` | the `composer-audit` and `npm` rows; *Secret scan* |
| `senior-work-audit` | *The rule that replaces "here is a command"*; *Deploy* |
| `senior-system-hardening` | *Secret scan*; *The shell you actually have* |
| `senior-reliability-review` | *Queues and background jobs* (`failed_jobs`, the Redis ceiling); *Deploy* |
| `senior-architecture-review` | *Transactions, isolation, concurrency*; *Migrations and schema* |
| `senior-frontend-engineering` | *Frontend (Vite / Blade)* |
| `senior-background-jobs` | *Queues and background jobs* |
| `senior-app-security` | *Auth: the two commands this file owns* (the principles are theirs) |
| `senior-database-design` | *Migrations and schema* (collation, `DECIMAL`, index shape) |
| `stack-index` | must route Laravel/PHP/MySQL/React here; it owns no PHP command of its own |

Every italic section name in that table matches a heading in this file. A row pointing at a section
that does not exist is a defect, not a shortcut.
