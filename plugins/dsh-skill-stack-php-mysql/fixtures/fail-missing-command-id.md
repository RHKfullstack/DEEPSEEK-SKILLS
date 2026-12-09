<!-- FIXTURE (pass) — a fully filled COMMAND-EVIDENCE table. Every probe and every exit code here
     was measured on this host on 2026-12-10 against the minimal app at
     .work\2026-12-10-skill-upgrades\plugins\047-stack-php-mysql\tmp\fixture-app.
     Purpose: prove check-command-evidence.ps1 exits 0 on a compliant table. -->

# COMMAND-EVIDENCE — FAIL fixture: one command id missing

Project: `tmp/fixture-app` (a PHP 8.3 checkout with a `composer.json` and no framework).
Eleven of the twelve required ids are present. The twelfth was silently dropped.

| id | command | exists | probe | run | exit | evidence |
|---|---|---|---|---|---|---|
| php-lint | `php -l OrderController.php` | yes | Get-Command php -> C:\xampp\php\php.exe ; PHP 8.3.30 [exit 0] | yes | 0 | No syntax errors detected in tmp/fixture-app/OrderController.php |
| composer-validate | `composer validate --strict` | yes | Get-Command composer -> C:\ProgramData\ComposerSetup\bin\composer.bat ; Composer version 2.9.7 [exit 0] | yes | 0 | ./composer.json is valid |
| composer-audit | `composer audit` | yes | Get-Command composer -> C:\ProgramData\ComposerSetup\bin\composer.bat ; Composer version 2.9.7 [exit 0] | no | - | UNAVAILABLE: the fixture has no composer.lock (Test-Path -> False), so there is nothing for composer audit to resolve against |
| artisan-probe | `php artisan about` | no | Test-Path tmp/fixture-app/artisan -> False | no | - | NOT-APPLICABLE: there is no artisan file at the fixture root, so no Laravel app is bootable here |
| phpunit | `php vendor/bin/phpunit` | no | Test-Path tmp/fixture-app/vendor/bin/phpunit -> False | no | - | NOT-APPLICABLE: vendor is absent, so there is no phpunit binary in this fixture |
| pest | `php vendor/bin/pest` | no | Test-Path tmp/fixture-app/vendor/bin/pest -> False | no | - | NOT-APPLICABLE: vendor is absent, so there is no pest binary in this fixture |
| pint | `php vendor/bin/pint --test` | no | Test-Path tmp/fixture-app/vendor/bin/pint -> False | no | - | NOT-APPLICABLE: vendor is absent, so there is no pint binary in this fixture |
| phpstan | `php vendor/bin/phpstan analyse --no-progress` | no | Test-Path tmp/fixture-app/vendor/bin/phpstan -> False | no | - | NOT-APPLICABLE: vendor is absent and there is no phpstan.neon in this fixture |
| npm | `npm ci` | yes | Get-Command npm -> C:\Program Files\nodejs\npm.ps1 | no | - | NOT-APPLICABLE: the fixture has no package-lock.json, and npm ci without a lockfile fails by design |
| vite-build | `npm run build` | yes | Get-Command npm -> C:\Program Files\nodejs\npm.ps1 | no | - | NOT-APPLICABLE: the fixture has no package.json and no vite.config, so there is no build script to run |
| mysql | `mysql -e "SHOW CREATE TABLE orders"` | no | Get-Command mysql -> not found on PATH | no | - | UNAVAILABLE: mysql is not on PATH on this host (the client exists at C:\xampp\mysql\bin\mysql.exe but no server was supplied) |
| example-row | `php -l some/other/file.php` | yes | Get-Command php -> C:\xampp\php\php.exe ; PHP 8.3.30 [exit 0] | yes | 0 | No syntax errors detected in some/other/file.php |

Expected: `GATE: FAIL`, exit 1, exactly 2 failures (both R03).
