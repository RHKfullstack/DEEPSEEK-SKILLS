<!--
  Delivery check — the completion artifact owned by `project-quality-chain`.

  Copy this file to the path `organizer` assigns for the run's output, replace every <placeholder> with
  a real value, then run:

      node <skill-base>/scripts/check-delivery.mjs <that path>

  It exits 1 while any placeholder or prose remains. That is the gate working, not a bug.
  Do not delete a row because the step does not apply: `release` may be N/A with a reason; the other
  five steps always apply to a change that ships code, config, schema or documents.
-->

## Delivery check

- Claim: <the object that changed and what is now true of it>
- Changed: <path/to/file.ext>, <path/to/test.ext>
- Scale: <SMALL|LARGE|HEAVY>
- Author: <agent or person that wrote the change>
- Not verified: <what was not verified> - <why>
- Verdict: <DONE|DONE WITH CAVEATS|NOT DONE>

| Step | Status | Command | Observed | Exit |
|---|---|---|---|---|
| preview | PASS | `<command that ran the preview gate>` | <what it printed>; owner approved <ISO-8601 timestamp> | 0 |
| convention | PASS | `<command that read the two convention files>` | read <n> files, <n> lines; copied <what> | 0 |
| defaults-grep | PASS | `<grep over the changed paths>` | <n> hits: <n> fixed, <n> justified, <n> pre-existing | 0 |
| gate | PASS | `<the project's own verification command>` | <n> passed, <n> failed, <n> warnings | 0 |
| audit | PASS | `<how the audit was invoked>` | VERIFIED (<self\|independent>, auditor <name>) - checked: <a>; <b> | - |
| release | N/A | - | not a deploy - <reason> | - |
