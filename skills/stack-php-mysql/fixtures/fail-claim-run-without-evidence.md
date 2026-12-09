<!-- FIXTURE (fail) — derived from fixtures/pass/COMMAND-EVIDENCE.md with exactly three rows broken.
     Planted violations, and the only ones:
       line with id php-lint          -> R07  run=yes with exit="-", a claimed run and no exit code
       line with id composer-validate -> R07  run=yes with evidence "ok", no receipt
       line with id phpstan           -> R12  probe cell is the unfilled placeholder TODO
     Purpose: prove the gate refuses a row that claims a run with no evidence. Expected exit 1. -->

# COMMAND-EVIDENCE — FAIL fixture: run claimed, no receipt

| id | command | exists | probe | run | exit | evidence |
|---|---|---|---|---|---|---|
| php-lint | `php -l OrderController.php` | yes | Get-Command php -> C:\xampp\php\php.exe ; PHP 8.3.30 [exit 0] | yes | - | No syntax errors detected in tmp/fixture-app/OrderController.php |
| composer-validate | `composer validate --strict` | yes | Get-Command composer -> C:\ProgramData\ComposerSetup\bin\composer.bat ; Composer version 2.9.7 [exit 0] | yes | 0 | ok |
| composer-audit | `composer audit` | yes | Get-Command composer -> C:\ProgramData\ComposerSetup\bin\composer.bat ; Composer version 2.9.7 [exit 0] | no | - | UNAVAILABLE: the fixture has no composer.lock (Test-Path -> False), so there is nothing for composer audit to resolve against |
| artisan-probe | `php artisan about` | no | Test-Path tmp/fixture-app/artisan -> False | no | - | NOT-APPLICABLE: there is no artisan file at the fixture root, so no Laravel app is bootable here |
| phpunit | `php vendor/bin/phpunit` | no | Test-Path tmp/fixture-app/vendor/bin/phpunit -> False | no | - | NOT-APPLICABLE: vendor is absent, so there is no phpunit binary in this fixture |
| pest | `php vendor/bin/pest` | no | Test-Path tmp/fixture-app/vendor/bin/pest -> False | no | - | NOT-APPLICABLE: vendor is absent, so there is no pest binary in this fixture |
| pint | `php vendor/bin/pint --test` | no | Test-Path tmp/fixture-app/vendor/bin/pint -> False | no | - | NOT-APPLICABLE: vendor is absent, so there is no pint binary in this fixture |
| phpstan | `php vendor/bin/phpstan analyse --no-progress` | no | TODO | no | - | NOT-APPLICABLE: vendor is absent and there is no phpstan.neon in this fixture |
| npm | `npm ci` | yes | Get-Command npm -> C:\Program Files\nodejs\npm.ps1 | no | - | NOT-APPLICABLE: the fixture has no package-lock.json, and npm ci without a lockfile fails by design |
| vite-build | `npm run build` | yes | Get-Command npm -> C:\Program Files\nodejs\npm.ps1 | no | - | NOT-APPLICABLE: the fixture has no package.json and no vite.config, so there is no build script to run |
| mysql | `mysql -e "SHOW CREATE TABLE orders"` | no | Get-Command mysql -> not found on PATH | no | - | UNAVAILABLE: mysql is not on PATH on this host (the client exists at C:\xampp\mysql\bin\mysql.exe but no server was supplied) |
| redis-cli | `redis-cli CONFIG GET maxmemory*` | no | Get-Command redis-cli -> not found on PATH | no | - | UNAVAILABLE: redis-cli is not installed on this host; the loaded php redis extension does not provide a CLI |

Expected: `GATE: FAIL`, exit 1, exactly 3 failures (R07, R07, R12).
