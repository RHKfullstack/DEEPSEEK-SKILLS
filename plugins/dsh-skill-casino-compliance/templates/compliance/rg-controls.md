# rg-controls.md - the controls, with the number and the test

| Control | Value in this market | Source | Test that proves it |
|---|---|---|---|
| Deposit limit, player-set | min / max per day-week-month | market row | decrease applies to the next transaction |
| Deposit limit decrease | immediate | instrument | same-session request blocks the larger deposit |
| Deposit limit increase | after cool-off (state the hours) | instrument | the larger amount is refused during cool-off |
| Loss / wager limit | daily, weekly, monthly | market row | counter resets per period, enforced server-side |
| Session reality check | interval (state minutes) + summary of time and net result | market row | popup fires at the interval, summary matches the ledger |
| Time-out | min 24 h, max per market; blocks play and marketing | instrument | login refused and promo send suppressed |
| Self-exclusion | min 6 months, max 5 years; irreversible during the term | instrument | **blocks play AND marketing**; cannot be lifted early |
| National register | the scheme in `exclusions.md` | scheme | register hit denies login |
| Age and vulnerability flags | young players, known vulnerability | policy | escalation path recorded |
| Staff training | named owner + training record | policy | owner and record exist as files |

Rules:

- every value carries its source; a value with no source is a guess and is rejected by review;
- every row names a test; a control without a test is decorative;
- **the self-exclusion test must assert both play and marketing** — the single most common audit
  finding in this domain;
- a limit that applies on the next session is the default bug, and fails here.
