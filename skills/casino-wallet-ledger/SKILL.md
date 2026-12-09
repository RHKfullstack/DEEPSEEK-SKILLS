---
name: casino-wallet-ledger
description: Use when building a wallet, player balance, deposit or withdrawal flow, a bonus engine, or when balances must be explainable to a regulator or an auditor. Build a verifiable double-entry wallet - an exported evidence package, a withdrawal state machine and daily reconciliation that must balance.
---


# Casino Wallet and Ledger

A balance is a claim; the ledger is the evidence. A wallet is finished when the exported evidence
passes a mechanical check, not when a paragraph says "double-entry was applied".

**The one rule.** Every wallet delivers `wallet/wallet-package.json`, and it passes
`check-wallet.ps1` with exit 0. A balance update, a screenshot, a test name or a design note in its
place is a failed deliverable. <skill-base> is the `resourceBase.path` reported when this skill loads.

## Stop conditions

Stop the work — no "done" report, no partial reconciliation — when:

1. the currency code or its **minor-unit exponent** is unknown (`JPY` 0, `EUR` 2, `KWD` 3 are the
   instrument's facts, not a guess): money cannot be represented;
2. the ledger cannot be exported with a strictly gapless `sequence` inside the range declared in
   `source.sequence_from` / `source.sequence_to`, or corrections are `UPDATE`s on entry rows: the
   append-only claim is unproven;
3. a reported balance has no entries that derive it — the package fails `ledger.balances`;
4. a bonus has no `terms_version`, `effective_at` and source, or its five rules are not values: the
   contract is unknown, so every settlement is retroactive;
5. the PSP settlement file or the provider report for a reconciliation day is missing: that day is
   **not reconciled**; do not report it as reconciled and do not invent a tolerance;
6. the licence's player-funds / float limit is unknown: `player_float` cannot be checked, and the
   other checks do not make the wallet reconciled;
7. the KYC state cannot be read — `casino-compliance`'s `kyc-tiers.md` is not implemented, or the
   vendor is down: withdrawals hold in `pending_verification` and nothing is released;
8. a match can only be achieved by moving a balance: find the transaction, reverse it, and stop —
   an adjustment without a reversing entry is a cover-up;
9. any value in the package is `TODO`, `TBD`, `unknown` or a placeholder: the gate fails
   (`pkg.noTodo`), so there is nothing to report.

A stop is reported as a stop, with the missing artifact named. It is never replaced by an assumption.

## Required artifacts

| Path | What it is | Proven by |
|---|---|---|
| `wallet/wallet-package.json` | the launch evidence bundle: currency, accounts, transactions + entries, balances, bets, bonus terms/grants/wagers, withdrawals, reconciliation runs | `scripts/check-wallet.ps1`, exit 0 |
| `wallet/withdrawal-states.md` | the implemented state machine, copied from `templates/wallet/withdrawal-states.md` and marked with the code path that enforces it | reviewed; the gate checks the exported transitions |
| DB migration | `REVOKE UPDATE, DELETE, TRUNCATE` on the entry table, insert-only app role, unique idempotency index | reviewed; the gate cannot see the database |

Start from `templates/wallet/wallet-package.template.json` (every TODO must be replaced — the gate
refuses the copy) and `templates/wallet/withdrawal-states.md` (fill the enforcement column).

Coverage the gate requires (`pkg.coverage`): at least one `deposit`, `bet`, `settle` and `withdrawal`
transaction; one withdrawal that reached `paid` and one that ended `rejected`; and, when
`bonus_terms` exist, at least one grant. A package without the refusal path is not evidence.

Run the gate from the repository root:

```powershell
powershell -NoProfile -File <skill-base>/scripts/check-wallet.ps1 -Package wallet/wallet-package.json
```

Exit `0` = every check passed. Exit `1` = at least one `FAIL <check-id>` printed. Exit `2` = package
missing or unparseable. Prove the checker itself before trusting it:

```powershell
powershell -NoProfile -File <skill-base>/scripts/check-wallet.ps1 -SelfTest   # exit 0 = pass fixture passes, 4 fail fixtures fail with exit 1
```

## Phase 1 — Ledger core: signs, sequence, append-only

**Sign convention, stated once.** Each entry is an integer in minor units. `+` is a **debit**, `-` is
a **credit**. Every transaction's entries sum to exactly `0`. A balance is stated on its account's
**normal side**: asset and expense accounts `+SUM(entries)`; liability, revenue and equity accounts
`-SUM(entries)`. A player's withdrawable balance is the normal-side balance of their `player_cash`
account. The checker recomputes every balance with this rule, so the sign of a balance is not a
matter of opinion.

| Account type | Subtypes | Normal side |
|---|---|---|
| `liability` | `player_cash`, `player_bonus`, `game_liability` | credit (`-SUM`) |
| `asset` | `gateway_clearing`, `player_receivable` | debit (`+SUM`) |
| `revenue` | `house_revenue` | credit (`-SUM`) |
| `expense` | `bonus_expense` | debit (`+SUM`) |
| `equity` | `operator_equity` | credit (`-SUM`) |

Every transaction carries: `transaction_id`, `sequence` (gapless inside the exported range declared
in `source.sequence_from` / `source.sequence_to`), `occurred_at` (ISO-8601 UTC),
`kind`, `reference {type,id}`, `idempotency_key`, `reverses` (transaction id or null),
`actor {type,id}` (`user|system|psp|provider`), and `entries[]`. Entry: `{account_id, amount}`.
Allowed `kind`: `opening`, `deposit`, `deposit_reversal`, `bet`, `settle`, `void`, `bonus_grant`,
`bonus_forfeit`, `bonus_expiry`, `withdrawal`, `withdrawal_reversal`, `fx_conversion`, `correction`.
`fx_conversion` and a `correction` without `reverses` carry a `note` with the rate or reason source —
the gate rejects the transaction without it.

**Append-only is a database property, not a convention.** On PostgreSQL:

```sql
REVOKE UPDATE, DELETE, TRUNCATE ON ledger_entries FROM wallet_app;
GRANT INSERT, SELECT ON ledger_entries TO wallet_app;
```

plus a unique index on `(scope, idempotency_key)`, a `sequence` assigned only by the insert path, and
a trigger that rejects any `UPDATE`/`DELETE`. A correction is a new transaction with `reverses` set
to the transaction it undoes; `kind = correction` without `reverses` must carry a `note`. A cached
`balance` column is allowed only as a read model, written in the same transaction as the entries and
rebuildable from them — it is never the authority. Reading it, then writing it, is the lost update.

**EVIDENCE:** `wallet/wallet-package.json` transactions fill the declared `sequence_from..sequence_to`
range with no gaps;
`powershell -NoProfile -File <skill-base>/scripts/check-wallet.ps1 -Package wallet/wallet-package.json` → `ledger.*`
PASS, including `ledger.balances` (reported = derived for every account).

## Phase 2 — Money in: deposit, confirmation, chargeback

A deposit is credited only on the PSP's **confirmed** callback, never on the player's return URL.
The gateway clearing account carries the money while it is in flight: `gateway_clearing +amount`,
`player_cash -amount`; when the PSP settles to the operator's bank the counterpart entry closes the
clearing account. One callback = one transaction; the PSP reference is the idempotency key, and the
same key with a different amount is a `409`, never a second write.

A chargeback or PSP refund is `deposit_reversal`, references the deposit and sets `reverses` to it.
It is a new transaction; the deposit is never edited. When the cash balance covers it, that is the
whole entry. When it does not, the deposit is still not edited: a `correction` posts the covered part
against `player_cash` and the shortfall against `player_receivable` (an asset owned by the player), and
the account is frozen for deposits, bonuses and withdrawals until the receivable is settled. The
checker rejects a negative `player_cash` (`ledger.noNegativePlayer`), so a spent deposit cannot be
hidden inside the player balance.

**EVIDENCE:** `wallet/wallet-package.json` + `powershell -NoProfile -File <skill-base>/scripts/check-wallet.ps1 -Package wallet/wallet-package.json` → `ledger.legShapes`, `ledger.reversals` and `ledger.idempotency` PASS: the reversal is the exact negation on the same accounts and no key repeats.

## Phase 3 — Bet and settlement: one debit, one atomic settle

```text
bet     : player_cash +stake, game_liability -stake        reference bet id, key bet id
settle  : game_liability +stake, player_cash -win, house_revenue -(stake-win)
void    : exact negation of the bet, new transaction, reverses = bet transaction
```

The settle formula is the rule the checker enforces: the game-liability debit is exactly the stake,
`win + house = stake`, `win >= 0`. `win > stake` is legal — the house share is then negative and the
revenue account funds the win; that is a jackpot, not an error. A settle that credits the player
twice the stake while debiting the house still balances to zero and is **rejected**, because the
amounts do not obey the formula (`bets.settleAmounts`).

- The bet request carries an idempotency key scoped to the bet; a retry returns the stored response.
- Settlement is one transaction: all legs or none. Nothing is written before the outcome and the win
  amount are known, and a retry after a timeout is resolved by the idempotency key, not by a second
  settle.
- The wallet records the outcome reference (`outcome_ref`) the game/RNG service signed; it does not
  decide the outcome (`casino-rng-provably-fair`) nor compute the win from a paytable
  (`casino-game-math`).
- The balance precondition is on the **cash** account only, enforced inside the same database
  transaction that inserts the entries (`SELECT ... FOR UPDATE` on the wallet row or a serializable
  transaction), never read-then-write on a cached column.

An unsettled bet is money in `game_liability`. It stays in the package as a bet with state `open`, so
the money is visible instead of lost; the provider reconciliation (`provider_totals`, Phase 6)
surfaces a stake the provider does not recognise, and the exception queue carries its owner and
resolution. Nothing is settled by a timeout and nothing is written off silently.

**EVIDENCE:** `wallet/wallet-package.json` + `powershell -NoProfile -File <skill-base>/scripts/check-wallet.ps1 -Package wallet/wallet-package.json` → `bets.lifecycle`, `bets.settleAmounts` and `ledger.idempotency` PASS: every bet's state matches its transactions, and one key maps to one transaction.

## Phase 4 — Bonus engine: five rules, versioned, derived

The terms are data with a version, not constants in code. One `bonus_terms` entry per version:

| Rule | Required fields |
|---|---|
| Wagering requirement | `base` (`deposit|bonus|deposit_plus_bonus`), `multiplier` (integer ≥ 1) → `wagering_required = multiplier × base_amount` |
| Game contribution | `contribution_pct` map category → integer 0..100; every wager category must exist |
| Max bet while wagering | `max_bet {amount, currency}` |
| Max cashout | `max_cashout {amount, currency}` |
| Expiry and forfeiture | `expiry_days` (≥ 1), `on_expiry` (`forfeit|expire_to_house|extend`), `forfeit_on_withdrawal` (bool) |

Plus `bonus_id`, `terms_version`, `effective_at`, `source` (the published terms URL). Every grant
records the `terms_version` it was accepted under — a bonus judged by today's terms is a finding.

**The wager counter is derived, not stored.** Each wager row is `{bet_id, grant_id, category, stake,
weighted}`, where `weighted` is the stake times the category's contribution, rounded once according
to the terms' `rounding` (`floor` or `half_up`). Voided bets do **not** contribute. A grant's
`wagering_derived` must equal the sum of its wager rows; `wagering_complete` requires
`wagering_derived >= wagering_required`, and a grant still `active` must be below its requirement.

One bonus per **player**, not per account: a grant is keyed by `player_id`, never by an account or an
email address, so a second account cannot claim the same bonus; the identity behind `player_id` is the
KYC record `casino-compliance` owns, and device and instrument checks are review evidence. The ledger
tracks bonus funds in `player_bonus`, separate from cash, so a forfeit can void them. On a withdrawal
request with an active grant below its requirement, the grant is `forfeited` and a
`bonus_forfeit` transaction returns the remaining bonus to the expense account before the withdrawal
is approved.

**EVIDENCE:** `wallet/wallet-package.json` + `powershell -NoProfile -File <skill-base>/scripts/check-wallet.ps1 -Package wallet/wallet-package.json` → `bonus.terms`, `bonus.grants`, `bonus.wagering` and `bonus.forfeit` PASS: the five rules are values with a version and a source, and the checker recomputes the wager counter.

## Phase 5 — Withdrawals: the state machine `casino-compliance` plugs into

**The inbound contract.** `casino-compliance` owns the KYC decision: tier T0–T4, the state enum
`unverified | pending | verified | rejected | expired`, the blocking surfaces and the review SLA
(`skill:casino-compliance/templates/compliance/kyc-tiers.md`). It states that the withdrawal state machine itself belongs to
this skill. This phase is that machine: it **reads** the KYC state, never writes or loosens it, and a
vendor timeout is never a pass.

```text
requested ──> pending_verification ──> approved ──> processing ──> paid ──> reversed
    │                 │                    │             │
    ├──> rejected <───┘                    └──> cancelled│
    └──> cancelled                                       └──> rejected
```

The only allowed transitions are the arrows above. `requested` must record `amount`, `requested_at`,
`psp_idempotency_key`, and `kyc_checks[]` = `{at, state, tier, sla_hours, policy_ref}`. Every
transition records `{from, to, at, actor, reason}`, and a transition gated by KYC also records the
`kyc_check_at` it used.

- **Gate.** A transition to `approved` must cite a `verified` check that existed at that moment; the
  latest check up to the transition is the one used, so an old pass cannot survive a later rejection.
  A request whose latest check is `pending` goes to `pending_verification` — never to `approved` — and
  an approval after a hold longer than the check's `sla_hours` fails the gate as an SLA breach. A
  `rejected`, `expired` or `unverified` state ends in `rejected` (deposits and bets blocked by the
  compliance surface).
- **Money.** `paid` requires exactly one ledger `withdrawal` transaction for the amount (cash debit,
  gateway credit), referenced from `paid_transaction_id`. A second payout for one withdrawal is
  impossible: the PSP key and the transaction key are both unique.
- **Reversal.** A returned/charged-back payout is `withdrawal_reversal` with `reverses` set; the
  withdrawal goes to `reversed`, never back to `processing`.
- **Bonus.** Before `approved`, an active grant below its requirement is forfeited (Phase 4).

**EVIDENCE:** `wallet/wallet-package.json` + `powershell -NoProfile -File <skill-base>/scripts/check-wallet.ps1 -Package wallet/wallet-package.json` → `wd.stateMachine`, `wd.kycGate` and `wd.money` PASS: the full chain is present, each gated transition cites the check it used, and a package that approves on a `pending` check or pays twice fails.

## Phase 6 — Reconciliation: four checks, a tolerance, an exception queue

Each run is one record `{run_id, date, currency, checks[4], exceptions[]}`; two consecutive calendar
days are required before launch. The checks and where their tolerance comes from:

| `check_id` | internal | external | tolerance source |
|---|---|---|---|
| `player_float` | sum of `player_cash` + `player_bonus` normal balances | segregated player float / bank statement | the licence instrument's player-funds condition |
| `provider_totals` | settled bet GGR per game and currency | game provider's daily report | the provider contract |
| `psp_settlement` | ledger deposits/withdrawals the PSP confirmed | PSP settlement file | the PSP contract |
| `bonus_liability` | sum of `player_bonus` normal balances | bonus liability report | internal policy — exact, tolerance 0 |

`delta = internal - external` must equal that arithmetic identity and `|delta| <= tolerance`. A
non-zero delta needs an exception: `{exception_id, check_id, amount, transaction_ids[], status,
owner, resolution}` with `resolution` in `reversing_entry|provider_correction|open`. `transaction_ids`
must name real ledger transactions; "adjust the balance" is not a resolution, and the checker refuses
a resolved exception that does not point at a `correction` transaction.

**EVIDENCE:** `wallet/wallet-package.json` + `powershell -NoProfile -File <skill-base>/scripts/check-wallet.ps1 -Package wallet/wallet-package.json` → `recon.coverage`, `recon.tolerance` and `recon.ledgerMatch` PASS: two consecutive run dates, four checks each, and the latest run's `player_float` / `bonus_liability` internals equal the balances derived from the entries.

## Phase 7 — Wallet-side fraud signals only

The wallet records the signals its own rows prove, and the decision on each. A signal is a query over
this package, not a dashboard:

- **bonus abuse** — deposits at or below the bonus threshold followed by the maximum bonus and a
  withdrawal attempt below the wagering requirement;
- **reversal pattern** — repeated chargebacks or payout returns for one player or instrument;
- **instrument reuse** — the same payment instrument across more than one player, taken from the PSP
  instrument report; the review cites the deposit transactions it links, so the link is auditable.

Each fired signal is one `fraud_reviews` row: `{review_id, player_id, signal, transaction_ids[],
reviewed_at, reviewer, decision, note}` with `signal` in `bonus_abuse|instrument_reuse|
reversal_pattern` and `decision` in `no_action|bonus_voided|withdrawal_held|account_suspended|
referred_to_compliance`. The gate checks every row is complete and every transaction it names exists
in the ledger. Never auto-ban on one rule: a decision is a review record with a named reviewer, not a
flag set by a query. Collusion and account graphs belong to `game-backend`; sanctions, PEP and AML
belong to `casino-compliance`.

**EVIDENCE:** `fraud_reviews` in `wallet/wallet-package.json` + `powershell -NoProfile -File <skill-base>/scripts/check-wallet.ps1 -Package wallet/wallet-package.json` → `fraud.reviews` PASS: every row names a real transaction and a reviewer's decision.

## Siblings — what this skill does not model

| Ground | Owner |
|---|---|
| RNG, seeds, commit-reveal, fairness material, nonce uniqueness | `casino-rng-provably-fair` |
| Paytable, RTP, hit frequency, volatility, math pack, house edge | `casino-game-math` |
| Licence class, market matrix, KYC tiers, AML, retention, audit-trail export, float limit value | `casino-compliance` |
| Player-facing fraud, collusion, account graphs | `game-backend` |
| Auth, authz, PII, append-only admin log | `senior-app-security` |
| Schema shape, keys, indexes (review) | `senior-database-design` |
| Whether tests prove the change | `senior-test-adequacy` |
| Placement and deletion of artifacts | `organizer` |
| Final done/ship evidence block | `project-quality-chain` |

The wallet records the settlement instruction and its `outcome_ref`; it does not compute the outcome,
the win, or the house edge. It consumes the licence's float limit; it does not choose it.

## Anti-default table

| Default | The shipped answer | Caught by |
|---|---|---|
| `balance = balance + amount` | zero-sum entries; balance derived | `ledger.balances`, `ledger.entriesZeroSum` |
| `UPDATE` to fix a mistake | reversing transaction, DB revokes UPDATE/DELETE | `ledger.reversals` + migration review |
| Float money | integer minor units + currency exponent | `pkg.currency`, `ledger.entriesZeroSum` |
| Trusting a player return URL | credit only on confirmed PSP callback, key = PSP ref | `ledger.idempotency`, `ledger.reversals` |
| Retried request debits twice | unique `(scope, idempotency_key)` | `ledger.idempotency` |
| Bonus in the same balance as cash | `player_bonus` account, voidable | `bonus.forfeit`, `ledger.noNegativePlayer` |
| Wagering counter as a column | recomputed from wager rows | `bonus.wagering` |
| A timeout releases KYC | hold in `pending_verification`, SLA breach is a finding | `wd.kycGate` |
| Paying out twice on a PSP retry | `paid` once, unique key, reversal path | `wd.money` |
| Adjusting a balance to match the provider | reversing entry with real transaction ids | `recon.tolerance` |
| Reconciling "when needed" | two consecutive daily runs with 4 checks | `recon.coverage` |
| RTP/house-edge claims in the wallet | deleted — `casino-game-math` owns them | sibling table |

## Definition of done

- `check-wallet.ps1 -Package wallet/wallet-package.json` exits **0** with every check PASS.
- Every reported balance equals the balance derived from entries, for every account.
- One withdrawal reached `paid` through a KYC hold and a verified release, and a second one reached
  `rejected`; the ledger shows one payout transaction for the first.
- Bonus terms are versioned with a source and the derived counter matches the wager rows.
- Two consecutive reconciliation runs are in the package; every non-zero delta has an exception with
  real transaction ids or is still open and owned.
- The migration revoking `UPDATE`/`DELETE` on entries is in the diff (reviewed, not gate-checked).

## Failure mode → check

| Failure | Detected by |
|---|---|
| Lost update / cached balance drift | `ledger.balances`, `ledger.noNegativePlayer` |
| Non-idempotent bet or payout | `ledger.idempotency`, `wd.money` |
| Money-minting settle | `bets.settleAmounts` |
| Bonus withdrawable as cash | `bonus.forfeit` + separate `player_bonus` |
| Wagering counter drift | `bonus.wagering` |
| Withdrawal before KYC | `wd.kycGate` |
| Edited ledger row | gapless `sequence`, `ledger.reversals`, DB revokes |
| Reconciliation skipped or "adjusted" | `recon.coverage`, `recon.tolerance` |
| Missing provider/PSP file | Stop condition 5; `recon.coverage` |

## What this gate does not prove

It validates the exported evidence package, not the running database: a truthful export of a broken
system can pass if the export omits the broken rows. That is why the gapless sequence, the DB
privilege revocation and the export command recorded in `source.export_command` are review items as
well as gate inputs. It cannot prove the KYC vendor is honest, the PSP file is complete, or that the
operator's float is actually segregated — those are `casino-compliance` and audit territory.

## Sources

- GLI-19, *Standards for Interactive Gaming Systems*, v4.0 DRAFT dated 2026-07-07 (standard series:
  <https://gaminglabs.com/gli-standards/>) — player-account chapter referenced for account and
  audit-trail obligations; **clause-level requirements not read here — unverified**.
- The operator's licence instrument — the only source for the player-funds/float limit; its value is
  never invented by this skill.
- `casino-compliance` — market matrix, licence class, KYC tiers and the state enum this skill reads.
