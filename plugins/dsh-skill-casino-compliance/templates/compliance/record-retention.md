# record-retention.md - per record class, from the instrument, not from memory

"Five years" is a common floor, not a rule. The number comes from the licence in the market row.

| Record class | Years | Legal basis (market) | Encrypted at rest | Immutable | Deletion / anonymisation | Legal-hold override |
|---|---|---|---|---|---|---|
| Identity document | | | | | | |
| Verification result (pass/fail + method) | | | | | | |
| Transaction (deposit/withdrawal) | | | | | | |
| Game round + fairness material | | | | | | |
| Responsible-gambling action | | | | | | |
| Bonus grant + terms version | | | | | | |
| Complaint + resolution | | | | | | |
| Marketing consent | | | | | | |
| SAR / regulatory report | | | | | | |
| Admin action log | | | | | | |

Rules:

- **identity documents** and **verification results** are different classes with different limits;
  a market whose data-protection law forbids long document retention keeps the result, not the document;
- **immutable** means a named mechanism: append-only table, revoked UPDATE/DELETE, hash chain, WORM;
- **legal hold** outranks every deletion rule and is set by a named actor, logged.
