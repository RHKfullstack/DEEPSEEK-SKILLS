# Gate report - paste this block into the reply

Every value below is copied from the gate's own output. Nothing is remembered, and no line is filled
in before the command has run. A reply that says "done" without this block is not done.

    ## UI gate - <screen name>
    - record: <path to ui-record.json>
    - command: node scripts/check-ui-record.mjs <record> --json
    - exit: 0
    - checks: <n> passed, 0 failed, <n> warnings
    - contrast: <fg> on <bg> = <ratio>:1 (<sizeClass>, needs <floor>)   (every declared pair)
    - shots: <file> <w>x<h> PNG, <n> colours | <file> <w>x<h> PNG, <n> colours
    - source: <n> files scanned - <n> raw colours, <n> off-scale values, <n> outline-card containers
    - states: <component> <kind> - <n>/<n> states, probes found
    - tap targets: <selector> <w>x<h>px (floor 44px)
    - judgement: <item>: <verdict> - <one-line evidence>   (all fourteen items)
    - accepted fails: <n> - <item>: <reason>
    - blocked: none

Rules for this block:

- `exit` is the real exit code: `0` pass, `1` fail, `2` blocked, `3` usage error. A `1`, `2` or `3`
  is reported as it is; it is never rounded up to "done".
- The judgement lines come from the record's `critique.items`, not from a fresh opinion.
- An accepted fail keeps its reason and appears even when everything else passes.
- Delete any line you cannot fill from real output rather than inventing a value.
- Attach the screenshot inline next to this block. A path is a caption, not a preview.
