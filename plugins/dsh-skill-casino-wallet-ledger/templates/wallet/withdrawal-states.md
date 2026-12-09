# withdrawal-states.md - the state machine this skill owns

Copy this file to `wallet/withdrawal-states.md` and fill the **Enforced at** column with the code
path, a transition table name, or the database constraint that actually blocks the transition. A row
with no enforcement path is an unimplemented transition.

`casino-compliance` supplies the KYC decision this machine reads: tier T0-T4, the state enum
`unverified | pending | verified | rejected | expired`, the blocking surfaces and the review SLA
(`skill:casino-compliance/templates/compliance/kyc-tiers.md`). This machine never writes or loosens that state.

## Transition table

| From | To | Guard (must all hold) | Side effect | Enforced at |
|---|---|---|---|---|
| `requested` | `pending_verification` | latest KYC check is `pending` | start the SLA clock from the check's `at` | TODO |
| `requested` | `approved` | latest KYC check is `verified`; cash balance covers the amount; active bonus below requirement forfeited | forfeit transaction written first | TODO |
| `requested` | `rejected` | latest KYC check is `unverified`, `rejected` or `expired`; or a risk decision | none | TODO |
| `requested` | `cancelled` | player acted before any check | none | TODO |
| `pending_verification` | `approved` | a **new** `verified` check exists; the pending check is not older than its `sla_hours` | forfeit transaction written first | TODO |
| `pending_verification` | `rejected` | `rejected`/`expired` check, or SLA review decision | none | TODO |
| `pending_verification` | `cancelled` | player acted | none | TODO |
| `approved` | `processing` | payout request submitted to the PSP with `psp_idempotency_key` | one withdrawal transaction | TODO |
| `approved` | `cancelled` | player acted before submission | none | TODO |
| `processing` | `paid` | PSP confirms the payout | `paid_transaction_id` recorded; exactly once | TODO |
| `processing` | `rejected` | PSP declines or the payout is returned before confirmation | none | TODO |
| `paid` | `reversed` | PSP return / chargeback / recall | `withdrawal_reversal` transaction, `reverses` = paid transaction | TODO |

Terminal states: `rejected`, `cancelled`, `reversed`. `paid` is not terminal — it can be reversed.

## Invariants the gate checks

- The chain starts at `requested`, every `from` equals the previous `to`, and the final `to` equals
  `state` (`wd.stateMachine`).
- Every transition to `approved`, `processing` or `paid` cites the **latest** KYC check up to that
  moment, and that check is `verified` (`wd.kycGate`).
- A request whose latest check is `pending` cannot go straight to `approved`; the hold is
  `pending_verification`, and a hold longer than the check's `sla_hours` is an SLA breach.
- `paid` appears once, the payout transaction debits `player_cash` by exactly the withdrawal amount
  and credits `gateway_clearing` by the same amount (`wd.money`).
- An active grant below its wagering requirement is forfeited with a transaction whose `occurred_at`
  is at or before approval (`bonus.forfeit`).

## Implementation notes

- One row per transition, inserted with the state change in the same database transaction; the
  transition log is append-only like the ledger.
- The state column is a read model of the last transition, rebuilt from the log.
- A retry of the PSP call reuses `psp_idempotency_key`; it never creates a second `paid` or a second
  withdrawal transaction.
- The KYC vendor's error is never a state: it leaves the withdrawal in `pending_verification` with an
  incident, and the SLA clock keeps running.
