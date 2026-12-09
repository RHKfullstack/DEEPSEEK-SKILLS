# Gate report - paste this block into the reply

Every value below is copied from the gate's own output and the rendered brief. Nothing here is
remembered, and no line may be filled in before the command has run.

    ## Design gate - <artifact title>
    - record: <path to design-record.json>
    - command: node scripts/check-design-record.mjs <record> --json
    - exit: 0
    - checks: <n> passed, 0 failed, <n> warnings
    - exports: <file> <w>x<h> | effective <n>dpi | <colour profile>
    - computed: contrast <pair> = <ratio>:1; <dpi note>; <canvas note>
    - brief: <path to DESIGN-BRIEF.md>
    - judgement: <item>: <verdict> - <one-line evidence>   (all eleven applicable items)
    - accepted fails: <n> - <item>: <reason>
    - blocked: none

Rules for this block:

- `exit` is the real exit code: `0` pass, `1` fail, `2` blocked, `3` usage error. A `1`, `2` or `3`
  is reported as it is; it is never rounded up to "done".
- The judgement lines come from the record's `critique.items`, not from a fresh opinion.
- An accepted fail keeps its reason and appears even when everything else passes.
- If the record is blocked, drop the judgement lines and report `blocked: S<n> - <reason>`.
- Delete any line you cannot fill from real output rather than inventing a value.
