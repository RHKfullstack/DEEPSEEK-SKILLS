<!--
  ADEQUACY.md - the artefact senior-test-adequacy requires. Copy it next to the change
  (or into .work/<run>/out/ADEQUACY.md) and fill every field.

  Two rules this file enforces on the person filling it:
  - every value is either a number that the gate recomputes from its own parts, or the exact
    command that produced it. "Looks fine" has nowhere to go.
  - `none` is a legal answer only for `survivors` and `caveats`. Anything else marked `none`,
    `n/a`, `TODO`, `unknown` or an ellipsis is refused by scripts/adequacy-gate.mjs.

  Check it with:
    node scripts/adequacy-gate.mjs --report <this file>

  The gate exits 0 only for a supported VERIFIED. Any other verdict is a non-zero exit that
  blocks the done claim, which is the point.
-->

# Test adequacy — <change title>

<!-- F1: fix the claim and what runs it -->
claim:
head_sha:
changed_source:
changed_tests:
runner:
test_count:

<!-- F2: falsify the change. revert_exit MUST be non-zero: the suite has to fail with the
     change reverted. If it returns 0 the tests do not verify the change and the gate refuses.
     restore_exit is the same suite after restoring the change; it must be 0. -->
revert_command:
revert_exit:
restore_exit:

<!-- F3: coverage on the changed lines only, never the repository total.
     changed_lines_percent must equal changed_lines_covered / changed_lines_total (1 decimal).
     coverage_threshold is THIS project's own bar - take it from the config that enforces it.
     Do not invent a number; if the project has none, state 0 and say so in caveats. -->
coverage_command:
changed_lines_total:
changed_lines_covered:
changed_lines_percent:
coverage_threshold:
branches_percent:

<!-- F4: the number that cannot be faked by writing more tests.
     mutation_report is the JSON path, relative to this file, produced by
       node scripts/mutation-probe.mjs --module <changed module> --cmd "<runner>" \
            --cwd <project dir> --out <this dir>/mutation-report.json
     The gate re-reads that JSON and refuses any total, score or repeat count that disagrees
     with it. mutation_score must equal mutants_killed / mutants_total (1 decimal).

     survivors is the word none when mutants_survived is 0. Otherwise it is a table with one
     row per survivor, and the verdict column is either equivalent or untested:
       | file:line | operator | original -> mutated | cause | verdict |
     An untested survivor is a behaviour no test distinguishes. It blocks VERIFIED. -->
mutation_report:
mutants_total:
mutants_killed:
mutants_survived:
equivalent_survivors:
mutation_score:
survivors: none

<!-- F5: determinism. repeat_runs/repeat_failures are re-read from the probe's baseline, so
     they cannot be typed independently. order_variant_command and env_variant_command are
     exact commands whose exit codes are recorded beside them; one order variation and one
     environment variation are the minimum. -->
repeat_runs:
repeat_failures:
order_variant_command:
order_variant_exit:
env_variant_command:
env_variant_exit:

<!-- F6: negative and boundary paths. One row per branch the change adds, naming the test that
     feeds the failing or boundary input. A row whose result is missing or partial blocks
     VERIFIED.
       | branch | negative test | pass|fail|missing|partial | -->
negative_paths:
| branch | negative test | result |
|---|---|---|
| | | |

<!-- F7: the suite's honesty mechanisms, counted not described. -->
skipped_or_xfail:
focused_only:
retry_only_passes:
snapshot_regenerated:

<!-- F8: the verdict. VERIFIED | VERIFIED_WITH_CAVEATS | UNVERIFIED | INADEQUATE
     Only VERIFIED passes the gate, and only when every check above holds. caveats is the word
     none or a sentence naming the limit the reader must know. -->
verdict:
caveats: none
