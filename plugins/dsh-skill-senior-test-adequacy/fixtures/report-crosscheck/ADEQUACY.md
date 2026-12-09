# Test adequacy — pricing and access rules in src/calc.mjs

claim: The five exported rules in src/calc.mjs return the documented value on every boundary, demonstrated by 11 killed mutants and 17 passing assertions.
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
changed_lines_percent: 100.0
coverage_threshold: 80
branches_percent: 100.0

mutation_report: mutation-report.json
mutants_total: 11
mutants_killed: 11
mutants_survived: 0
equivalent_survivors: 0
mutation_score: 100.0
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
| age below the 18 boundary | classify: 17 is a minor | pass |
| age on the 18 boundary | classify: 18 is an adult | pass |
| score on the 90 boundary | grade: 90 is B | pass |
| score on the 80 boundary | grade: 80 is C | pass |
| total on the 100 boundary, member | discount: 100 member is 5 | pass |
| total on the 100 boundary, non-member | discount: 100 non-member is 0 | pass |
| membership flag on | discount: 50 member is 5 | pass |
| membership flag off | discount: 50 non-member is 0 | pass |
| role that matches neither arm | access: other returns none | pass |

skipped_or_xfail: 0
focused_only: 0
retry_only_passes: 0
snapshot_regenerated: no

verdict: VERIFIED
caveats: none
