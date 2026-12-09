# kyc-tiers.md - who must be verified, before what

| Tier | Trigger | Documents | Blocking surfaces | Review SLA |
|---|---|---|---|---|
| T0 | first visit, before any real-money action | age + geo + sanctions screen | register, deposit | instant |
| T1 | first deposit above the market threshold | government ID + liveness | deposit, bet, withdrawal, bonus claim | 24 h |
| T2 | cumulative deposits above the market threshold | ID + address proof | withdrawal, bonus claim | 48 h |
| T3 | source of funds trigger (market value) | bank/payslip/statement per instrument | deposit above trigger, withdrawal | 72 h |
| T4 | enhanced due diligence on a hit or an adverse finding | full SoF + SoW + rationale | every money movement | per case |

State enum: `unverified | pending | verified | rejected | expired`.

Rules:

- **pending older than the SLA holds the withdrawal in `pending_verification`** — never release on a
  timeout, never treat a provider error as a pass;
- a `rejected` player cannot deposit, bet or claim a bonus; a `expired` player must re-verify before
  the next withdrawal;
- re-screen cadence: sanctions delta daily, PEP every 30 days, plus event triggers (name or address
  change, threshold crossing, adverse media);
- thresholds come from `markets.json` (`kyc_trigger`, `sof_threshold`), never invented by the team;
- the withdrawal gate lives in `casino-wallet-ledger`; this file supplies the state it must read.
