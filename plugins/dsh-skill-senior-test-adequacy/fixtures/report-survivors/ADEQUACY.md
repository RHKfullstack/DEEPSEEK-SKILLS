# Test adequacy — pricing rules with one surviving mutant (refusal fixture)

claim: The pricing and access rules are correct except for the grade boundary at 80, which is claimed verified anyway.
head_sha: no-vcs:fixture directory, not a git checkout
changed_source: src/calc.mjs
changed_tests: test/calc.test.mjs, test/access.test.mjs
runner: node --test
test_count: 16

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
mutants_killed: 10
mutants_survived: 1
equivalent_survivors: 0
mutation_score: 90.9
survivors:
| file:line | operator | original -> mutated | cause | verdict |
|---|---|---|---|---|
| src/calc.mjs:12 | relational | > -> >= | the only test at the 80 boundary was deleted with the change | untested |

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
| score on the 90 boundary | grade: 90 is B | pass |
| score on the 80 boundary | none exists after the change | missing |

skipped_or_xfail: 0
focused_only: 0
retry_only_passes: 0
snapshot_regenerated: no

verdict: VERIFIED
caveats: none
