# Test adequacy — numbers that do not recompute (refusal fixture)

claim: The pricing and access rules are correct, demonstrated by a coverage and mutation score that were typed rather than measured.
head_sha: no-vcs:fixture directory, not a git checkout
changed_source: src/calc.mjs
changed_tests: test/calc.test.mjs, test/access.test.mjs
runner: node --test
test_count: 17

revert_command: Move-Item -LiteralPath src\calc.mjs -Destination src\calc.mjs.reverted; node --test; Move-Item -LiteralPath src\calc.mjs.reverted -Destination src\calc.mjs
revert_exit: 1
restore_exit: 0

coverage_command: node --test --experimental-test-coverage
changed_lines_total: 31
changed_lines_covered: 31
changed_lines_percent: 97.0
coverage_threshold: 80
branches_percent: 100.0

mutation_report: mutation-report.json
mutants_total: 11
mutants_killed: 11
mutants_survived: 0
equivalent_survivors: 0
mutation_score: 95.0
survivors: none

repeat_runs: 2
repeat_failures: 0
order_variant_command: node --test --test-concurrency=1 test/access.test.mjs test/calc.test.mjs
order_variant_exit: 0
env_variant_command: $env:TZ='Pacific/Kiritimati'; node --test
env_variant_exit: 0

negative_paths:
| branch | negative test | result |
|---|---|---|
| age on the 18 boundary | classify: 18 is an adult | pass |
| score on the 80 boundary | grade: 80 is C | pass |

skipped_or_xfail: 0
focused_only: 0
retry_only_passes: 0
snapshot_regenerated: no

verdict: VERIFIED
caveats: none
