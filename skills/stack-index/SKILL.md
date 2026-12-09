---
name: stack-index
description: Use when a senior-* skill needs a concrete command for a stack that is not Laravel/PHP or Python, or when a language has no adapter - detect the stack from a real manifest and refuse unrun, uninstalled or unverified commands as gates.
---

# Stack Index

One job: detect the stack from a file that exists, then write a **route** in which every gate carries a
decided state. `stack-python` and `stack-php-mysql` own their command sets; this skill owns every other
language, the detection rule that proves the stack is present, and the honesty of every row.

Reference data is below. **A matrix row is never evidence** — only a route document with a state per gate
is, and only `state: "run"` counts as `PASSED`.

## Three owners — route to a sibling, never repeat it

| Owns this stack? | When the stack is | Load instead | What the route carries |
|---|---|---|---|
| no | Python, pytest, Django, Flask, FastAPI | `stack-python` | `owner: "stack-python"` + a `pointer` sentence. **No commands.** |
| no | PHP, Laravel, Blade, MySQL, Redis, Pest | `stack-php-mysql` | `owner: "stack-php-mysql"` + a `pointer` sentence. **No commands.** |
| no | React / Vite browser work | `senior-frontend-engineering` | `owner: "senior-frontend-engineering"` + a `pointer` sentence. **No commands.** |
| yes | everything else | this file | `owner: "stack-index"` + all 7 phase entries |

Why this is a hard rule and not etiquette: the duplicated PHP row in the previous revision said
`vendor/bin/phpunit` while `stack-php-mysql` says `php artisan test`. Two installed skills returning two
commands for one gate is a gate nobody has to obey. `R004` and `R018` in the checker refuse a route that
both delegates and repeats, so the split survives the next editor.

## A matrix row is never evidence

The failure this file exists to stop is a plausible command printed as a verified one. The previous
revision made it easy: it stamped `★4` ("documented, not run") on all 22 rows and let a senior gate
accept them. A lazy answer — copy one row — passed.

The rule that replaces it:

> A command is one of four states, and the state comes from the host, not from this file. A row below is a
> **lead**, never a result. Copying a row into a report does not move a gate.

## The four states — a closed set

| State | Means | What the checker requires |
|---|---|---|
| `run` | executed on this host, in this project, on this change | integer `exit`, `date` as `YYYY-MM-DD`, a `note` quoting the real output, and the executor present on PATH |
| `unverified` | the tool is installed here, the command has not been run | executor present on PATH; **no** `exit` value — an exit code turns it into a `run` claim |
| `missing` | the tool needed to run it is absent from this host | the install command in `note`; an absent tool must never be called "unrun" |
| `n/a` | the gate does not exist in this language | a reason in `note` naming the check that proved there is no such tool |

`passed`, `ok`, `done`, `green` are not states. `unverified` on a tool that is not installed is a
**defect**, not caution — the honest state there is `missing`.

## Detection first — no manifest, no route

The stack is whatever file is actually on disk. Run the check, paste the output into
`detection.evidence`, and name the file that matched in `detection.matched`.

| Stack | Manifest | Lockfile / frozen rule |
|---|---|---|
| .NET (C#/F#) | `*.csproj`, `*.fsproj`, `*.sln` | `packages.lock.json`; `--locked-mode` |
| Java (Maven) | `pom.xml` | `pom.xml` itself is the lock; `-B` for CI output |
| Java / Kotlin (Gradle) | `build.gradle`, `build.gradle.kts`, `settings.gradle*` | `gradle.lockfile`; `--write-locks` only when changing deps |
| Node / TypeScript | `package.json` | `pnpm-lock.yaml`, `package-lock.json`, `yarn.lock`; `--frozen-lockfile` / `npm ci` |
| Go | `go.mod` | `go.sum`; `go mod verify` |
| Rust | `Cargo.toml` | `Cargo.lock`; `--locked` |
| Ruby | `Gemfile`, `*.gemspec` | `Gemfile.lock`; `bundle install --frozen` |
| C / C++ | `CMakeLists.txt`, `meson.build`, `Makefile` | `vcpkg.json`, `conanfile.txt`; no universal lock |
| Swift | `Package.swift` | `Package.resolved` |
| Scala | `build.sbt` | `project/plugins.sbt`; sbt resolves per run |
| Elixir | `mix.exs` | `mix.lock`; `mix deps.get --only prod` |
| Dart / Flutter | `pubspec.yaml` | `pubspec.lock`; `dart pub get` |
| R | `DESCRIPTION` | `renv.lock`; `renv::restore()` |
| Lua | `*.rockspec` | `luarocks.lock` when present |
| Perl | `Makefile.PL`, `cpanfile`, `dist.ini` | `cpanfile.snapshot` (Carton) |
| Haskell | `*.cabal`, `stack.yaml`, `cabal.project` | `cabal.project.freeze`, `stack.yaml.lock` |
| Clojure | `deps.edn`, `project.clj` | `deps.edn` pins; lein resolves per run |
| Shell | `*.sh` + the interpreter line | no manifest; there is no dependency step |
| PowerShell | `*.psd1` module manifest | `RequiredModules` in the manifest |

Check it, do not assume it:

```powershell
Get-ChildItem -Path . -Filter package.json -File
git ls-files | Select-String -Pattern '(^|/)(go\.mod|Cargo\.toml|pom\.xml|mix\.exs)$'
```

If nothing in this table matches, the stack is **NOT COVERED** — see Stop conditions. A guessed
manifest name is the same false positive as a guessed command.

## The command matrix — 8 gates, per language

`type-check` is the strictest non-executing gate the language has: a static type checker where one
exists, otherwise the parse/compile check. It is **never the same command as `build`** — `build` produces
a distributable artifact. Collapsing the two (the previous revision's `Type / build` column) silently
loses one of the two gates in every project.

`Here` is this host, probed 2026-12-10. `yes` = the toolchain that runs the row is installed here.
`partial` = the launcher is installed but at least one gate tool in the row needs a separate install
(Node's `npx`, PowerShell's PSScriptAnalyzer, the shell linters). `no` = the toolchain is absent.
**A row with `Here: no` is a lead, not a command** — record the phase `missing` until the toolchain is
installed and the tool's own `--help` confirms the subcommand.

| Language | Here | install | test | lint | type-check | build | coverage | audit |
|---|---|---|---|---|---|---|---|---|
| .NET (C#/F#) | yes | `dotnet restore` | `dotnet test` | `dotnet format --verify-no-changes` | `dotnet build -warnaserror` | `dotnet publish -c Release` | `dotnet test --collect:"XPlat Code Coverage"` | `dotnet list package --vulnerable` |
| Java (Maven) | no | `mvn -B dependency:go-offline` | `mvn -B test` | `mvn -B checkstyle:check` | `mvn -B compile` | `mvn -B package -DskipTests` | `mvn -B verify` (JaCoCo) | `mvn -B org.owasp:dependency-check-maven:check` |
| Java / Kotlin (Gradle) | no | `gradlew dependencies` | `gradlew test` | `gradlew ktlintCheck detekt` | `gradlew compileJava compileKotlin` | `gradlew build` | `gradlew jacocoTestReport` | `gradlew dependencyCheckAnalyze` |
| Node / TypeScript | partial | `pnpm install --frozen-lockfile` | `npm test` (`node --test` when the project declares it) | `npx eslint .` | `npx tsc --noEmit` | `npm run build` | `npx vitest run --coverage` | `npm audit --omit=dev` |
| Go | no | `go mod download` | `go test ./...` | `go vet ./...` | `go build ./...` | `go build -trimpath -o bin/ ./cmd/...` | `go test -coverprofile=cover.out ./...` | `govulncheck ./...` |
| Rust | no | `cargo fetch --locked` | `cargo test --locked` | `cargo clippy -- -D warnings` | `cargo check --locked` | `cargo build --release --locked` | `cargo llvm-cov` | `cargo audit` |
| Ruby | no | `bundle install --frozen` | `bundle exec rspec` | `bundle exec rubocop` | `bundle exec srb tc` (Sorbet, if configured) | `gem build *.gemspec` | SimpleCov via the spec run | `bundle exec bundler-audit check` |
| C / C++ | no | `cmake -B build -S .` | `ctest --test-dir build --output-on-failure` | `clang-tidy` over the compile DB | `cmake --build build -j` | `cmake --build build --config Release` | `gcovr -r .` | `osv-scanner -r .` (missing here) |
| Swift | no | `swift package resolve` | `swift test` | `swiftformat --lint .` | `swift build` | `swift build -c release` | `swift test --enable-code-coverage` | `osv-scanner -r .` (missing here) |
| Scala | no | `sbt update` | `sbt test` | `scalafmt --test` | `sbt compile` | `sbt package` | `sbt coverage test coverageReport` | `sbt dependencyCheck` |
| Elixir | no | `mix deps.get --only prod` | `mix test` | `mix format --check-formatted` | `mix compile --warnings-as-errors` | `mix release` | `mix test --cover` | `mix hex.audit` |
| Dart / Flutter | no | `dart pub get` | `dart test` | `dart format --output=none --set-exit-if-changed .` | `dart analyze` | `dart compile exe bin/main.dart` or `flutter build <target>` | `flutter test --coverage` | `osv-scanner -r .` (missing here) |
| R | no | `Rscript -e 'renv::restore()'` | `Rscript -e 'testthat::test_dir("tests")'` | `Rscript -e 'lintr::lint_dir()'` | `Rscript -e 'pkgload::load_all()'` | `R CMD build .` | `Rscript -e 'covr::package_coverage()'` | `Rscript -e 'oysteR::audit()'` |
| Lua | no | `luarocks install --only-deps` | `busted` | `luacheck .` | n/a — Lua has no static type checker; no such tool is claimed | n/a — nothing is compiled, `luac -p` only parses | `luacov` | `osv-scanner -r .` (missing here) |
| Perl | no | `cpanm --installdeps .` | `prove -lr t/` | `perlcritic` | `perl -c lib/Module.pm` (parse gate, not types) | n/a — nothing is built | `HARNESS_PERL_SWITCHES=-MDevel::Cover prove -lr t/` | `cpan-audit` |
| Haskell | no | `cabal build --only-dependencies` | `cabal test` | `hlint .` | `cabal build -Wall -Werror` | `cabal build` | `cabal test --enable-coverage` | `osv-scanner -r .` (missing here) |
| Clojure | no | `clojure -P` / `lein deps` | `lein test` | `clj-kondo --lint src` | `lein compile` | `lein uberjar` | `cloverage` | `lein nvd` (needs the `lein-nvd` plugin) |
| Shell | partial | n/a — a script has no per-project dependency step | `bats tests/` | `shellcheck -x $(git ls-files '*.sh')` | `bash -n script.sh` (parse gate) | n/a — nothing is built | `kcov` | n/a — no package manifest to audit |
| PowerShell | partial | n/a — dependencies are `RequiredModules` in the `*.psd1` | `Invoke-Pester -EnableExit` | `Invoke-ScriptAnalyzer -Path . -Severity Error` | `[scriptblock]::Create((Get-Content -Raw .\script.ps1))` | n/a — a script module is not built | `Invoke-Pester -CodeCoverage .\src\*.ps1` | n/a — no package manifest to audit |
| **Python** | — | **`stack-python`** | → | → | → | → | → | → |
| **PHP / Laravel** | — | **`stack-php-mysql`** | → | → | → | → | → | → |

Notes that are facts about this host, not opinions:

- `./gradlew` and `vendor/bin/*` are **project-relative wrappers**, not PATH tools. If the wrapper is not
  in the repo, the phase is `missing` — a missing wrapper is a different defect from a missing toolchain.
- `cargo clippy`, `cargo llvm-cov`, `cargo audit`, `govulncheck`, `cpan-audit`, `kcov`, `cloverage` and
  `lein-nvd` are **subcommands supplied by a separate install**, not by the language. Install them or the
  phase is `missing`. The same applies to `dotnet test --collect:"XPlat Code Coverage"`, which needs
  `coverlet.collector` in the test project, and to `mvn checkstyle:check` / `gradlew ktlintCheck detekt`,
  which are inert until the plugin is configured.
- `osv-scanner` is not installed on this host. Where an ecosystem has no audit tool, that is the
  fallback — and it is `missing` here too, so the phase is `UNAVAILABLE`. Do not invent a package-manager
  install line for it; cite the vendor's release page.
- `pwsh` is **absent** on this host; `powershell.exe` 5.1.26100 is what runs. Any command written for
  PowerShell 7 (`pwsh -File`, `??`, ternary) is `missing`, not "unverified".

## Host verification — what was actually run (2026-12-10)

This replaces the 2026-10-21 table, which recorded no exit codes.

| Command | Result | State |
|---|---|---|
| `$PSVersionTable.PSVersion` | `5.1.26100.9818` | run |
| `Get-Command pwsh` | not found | missing |
| `node --version` / `npm --version` / `pnpm --version` | `v24.15.0` / `11.12.1` / `12.4.2` | run |
| `node --test` in `scripts/fixtures/project-node` | `tests 1`, `pass 1`, `fail 0`, exit 0 | run |
| `dotnet --version` | `10.0.404` | run |
| `php --version` | `PHP 8.3.30 (cli)` — owned by `stack-php-mysql` | run |
| `python --version` | `Python 3.14.4` — owned by `stack-python` | run |
| `python -m pytest --version` | `No module named pytest` — `stack-python` records the consequence | run |
| `python -m ruff --version` | `No module named ruff` | run |
| `Get-Command Invoke-Pester` | present, Pester **3.4.0**, parameters include `-EnableExit`, `-CodeCoverage`, `-Script` | run |
| `Get-Module -ListAvailable PSScriptAnalyzer` | not found | missing |
| `[scriptblock]::Create` on a valid `.ps1` | no throw | run |
| `[scriptblock]::Create` on a truncated `.ps1` | throws `At line:1 char:17` | run |
| `Get-Command go\|cargo\|rustc\|ruby\|bundle\|mvn\|gradle\|gcc\|g++\|clang\|cmake\|ctest\|swift\|sbt\|scala\|elixir\|mix\|dart\|flutter\|Rscript\|lua\|luarocks\|perl\|prove\|cpanm\|cabal\|ghc\|clojure\|lein\|shellcheck\|bats\|osv-scanner` | all not found | missing |
| `Get-Command tsc\|eslint\|vitest` | not found on PATH; they are project dependencies, reached through `npx` | missing |

Re-run the probe commands on this host before quoting any of this in a new session — a version bump
invalidates the state, not the command.

## Write the route

One file per piece of work, in the run sink, next to the evidence the senior skill will cite:

```
.work/<run>/out/STACK_ROUTE.json
```

Start from `templates/stack-route.template.json`. It ships **deliberately invalid** — every field is a
`TODO`, and the checker refuses it until each one is replaced by a value you decided from a run. That is
the point: the template cannot be submitted.

`scripts/fixtures/pass-node-js.json` is the shape of a finished route.

## Run the gate

The checker's real path is the plugin directory this skill loads from:
`<skill-base>/scripts\check-stack-route.ps1`.

```powershell
powershell.exe -NoProfile -ExecutionPolicy Bypass `
  -File "<skill-base>/scripts\check-stack-route.ps1" `
  -Route .work\<run>\out\STACK_ROUTE.json -ProjectPath .
```

Run from the plugin directory, prove the gate itself still works:

```powershell
powershell.exe -NoProfile -ExecutionPolicy Bypass -File .\scripts\check-stack-route.ps1 `
  -Route .\scripts\fixtures\pass-node-js.json -ProjectPath .\scripts\fixtures\project-node
```

Exit `0` = PASS, `1` = findings printed as `FAIL <rule> [<where>] <message>`, `2` = usage or IO error.
`-Json` returns the same findings as an object. The rules that do the work:

| Rule | Refuses |
|---|---|
| `R001`-`R003` | wrong schema marker, empty language, an `owner` outside the four known skills |
| `R004`, `R018` | a sibling-owned stack (Python, PHP/Laravel, React/Vite) routed by this skill — the duplicate row |
| `R005` | a missing gate, an extra gate, or the typo `typecheck` instead of `type-check` |
| `R006` | a detection rule that matches nothing on disk: the stack is not present |
| `R007` | a `detection.evidence` field with no command behind it |
| `R008` | a phase object with no command, or a `state` outside the closed set |
| `R009` | `run` with no exit code, no date, or no quoted output |
| `R010` | `unverified` claimed for a tool that is not installed (should be `missing`), or `unverified` carrying an exit code |
| `R011` | `run` claimed for a command whose executor does not exist on this host — a run that cannot have happened |
| `R012` | `missing` with no install command |
| `R013` | `n/a` with no reason |

## Not covered — say so, do not invent

When no manifest matches, the stack is not in this file, or the project supplies no runner config:

1. Write the route with the phases you can decide and `missing` for the rest.
2. Report the phase `UNAVAILABLE`, with the exact command you could not run and the reason.
3. Name the four questions you could not answer: what resolves dependencies, what runs the tests, what
   rejects bad code without running it, what reports dependency risk.
4. Stop. A command lifted from a neighbouring language is the false positive this file exists to prevent.

## Stop conditions

Do any one of these and the work stops — it does not get a plausible substitute.

1. **No manifest from the detection table matches.** Record what you looked for in `detection.manifests`;
   the route is `NOT COVERED`. Do not proceed with a guessed stack.
2. **A phase's executor is not on PATH.** State `missing` plus the install command. Never `unverified` —
   that word is reserved for a tool that exists.
3. **The command you need is on a `Here: no` row.** It is a lead. Until the toolchain is installed and
   `--help` confirms the subcommand, the phase is `missing`.
4. **The project's own declared command cannot run here.** That is the finding. The matrix row is not a
   substitute for it — a substitute verifies a different project.
5. **A `run` state has no exit code and no date.** Then it did not run. Write `unverified` or `missing`.
6. **The stack belongs to a sibling skill.** Write `owner` and `pointer`, load that skill, and stop.
7. **The project declares commands that contradict each other** (a `Makefile` target and a CI step that
   run different test commands). Report the contradiction; do not pick one silently.

## How a senior-* skill consumes this

| Senior phase | What it reads from the route |
|---|---|
| `senior-test-adequacy` | `test`, `coverage` states — a `missing` coverage tool is not "coverage is fine" |
| `senior-supply-chain-audit` | `detection.lockfiles` + `audit` state + the frozen-install rule |
| `senior-release-gate` | the six gates on the candidate SHA; any `missing` is a no-go or an explicit accepted risk |
| `senior-work-audit` | the project's own declared command first; the route second, and only when the project declares none |
| `senior-performance-audit` | the language's profiler, not the database's, unless the database is the bottleneck |

The route is the artifact. A sentence saying a gate passed is not.
