# Review record

Fill in place. The gate refuses this file as it stands, which is the point: an unfilled record and a
review that did not happen are the same artefact.

record: 1
target: TODO commit sha or PR/MR URL
risk-class: TODO
verdict: TODO
verified: executed=TODO read_only=TODO unverifiable=TODO
diff-files: TODO

## Coverage
coverage: TODO-path -- what you read (whole function, line range), read|executed|unverified

## Residue
dismissal: TODO-check-id - why this pattern does not apply here (only for a dismissed residue check)

## Findings
finding: F1
locator: TODO-path:TODO-line
severity: TODO must fix | should fix | consider | nit | question
category: TODO correctness | failure | concurrency | security | data | tests | compatibility | design | performance | docs
claim: TODO one sentence: what is wrong
observed: TODO the command and its output, or the code path with its locator
falsifier: TODO what would change your mind
change: TODO the edit or the counter-example (required for must fix and should fix)

## Not verified
unverified: TODO what you could not check -- what would verify it

## How to use it

- One `finding:` block per review comment. The four fields a PR comment must carry are `locator`,
  `category`, `severity` and `falsifier`; this file is the ledger that keeps them countable.
- The values are closed vocabularies. The gate refuses anything else, so a typo cannot become a verdict.
- `verdict` and the findings must agree: any `must fix` forces `request-changes`, and `request-changes`
  needs at least one `must fix` (gate check R10).
- A dismissed residue check must appear under `## Residue` as `dismissal: <id> - <reason of 20+ chars>`
  AND be passed to the gate as `--dismiss <id>=<reason>` (gate check R15). The `=` is mandatory: a bare
  `--dismiss D3` is a usage error, exit 2, never a pass. A dismissal that is not in the record did not happen.
- Run `node scripts/review-gate.mjs all <this-file> --diff <patch> --repo .` before posting anything.
  Exit 0 is the only state in which the record may leave the reviewer's machine.

## Worked example of one finding (synthetic values, not a real finding)

    finding: F1
    locator: src/orders.js:11
    severity: must fix
    category: failure
    claim: the retry loop has no attempt bound and re-sends the charge on every decline
    observed: node --test tests/orders.test.js exits 1; src/orders.js:11 while (true) has no break on a decline
    falsifier: a bound enforced by the payments client that this loop actually honours
    change: cap at 3 attempts with backoff, then record a dead-letter row
