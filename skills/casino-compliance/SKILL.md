---
name: casino-compliance
description: "Use when a client says \"build a casino/sportsbook\", when choosing a licence or its class, when adding deposits, withdrawals or KYC, when a bonus has terms, or before a licensing application. Build a licence-ready iGaming product, not a compliance narrative."
---

# Casino Compliance

The licence is not paperwork collected at the end. It is a **set of features that must exist in the
build**: age verification before the first bet, a self-exclusion that actually blocks, a limit the
player cannot lift instantly, and an audit trail that answers "who changed this and when".

Building the game and adding compliance later is the default that fails an application. So is the
other default: answering "implement KYC, AML and responsible gambling" and calling it compliance.

**Every claim in this skill is an artifact with a source.** The gate is `scripts/check-compliance.ps1`:
it does not judge legal truth, it refuses an unsourced claim, an empty field and an unverified market.

## Shipped here

| Path | What it is |
|---|---|
| `templates/compliance/markets.template.json` | the machine-readable market matrix - copy to `compliance/markets.json` and fill from the instrument |
| `templates/compliance/*.md` | the seven artifacts: licence classes, KYC tiers, RG controls, exclusions, retention, audit map, sign-off, jurisdiction tests |
| `scripts/check-compliance.ps1` | the release gate: exits 1 on any missing field, unsourced market, unverified row, missing artifact |

`markets.json` is the single source of truth. The markdown artifacts are generated from it or
validated against it, so they cannot disagree.

## Phase 0 - Stop conditions, before anything

Do not write UI, schema or code until each of these is answered. If one cannot be answered, stop and
report it - do not pick a default.

| Missing | The response |
|---|---|
| market unnamed | return the market question list; build nothing |
| licence class unknown (B2C Type? B2B supply? operating? iGaming?) | stop - the class decides the feature set |
| no licence yet | demo build only: no deposits, no real money, no cash-out |
| product not permitted on the licence | the feature does not ship; not a flag |
| licence expired or suspended | deny every session, not a warning |
| geolocation unresolved | deny |
| KYC / geo vendor down | hold in `pending_verification`, never release |
| sanctions hit | block, open a case, do not auto-clear |

## Phase 1 - The market matrix, from the instrument

Copy the template, fill one row per market, and record where each row was read:

```powershell
Copy-Item templates/compliance/* compliance/ -Recurse
# fill compliance/markets.json from the licence instrument, then:
powershell -File scripts/check-compliance.ps1 -ComplianceDir compliance
```

Every field exists because it changes the build: `licence_class`, `b2b_b2c`, `products`, `min_age`,
`age_proof`, `player_funds_regime`, `kyc_trigger`, `sof_threshold`, `retention_years`,
`exclusion_scheme`, `advertising_ruleset`, `bonus_permitted`, `geo_check_points`,
`licence_number`, `licence_expiry`, `source_url`, `accessed_at`, `verified`.

**A row with `verified: false` fails the gate.** A market you cannot source is a market you cannot
claim - and an unlicensed market belongs in `blocked_markets`, not in `markets`.

Two corrections that matter more than any other line in this file:

- **Curaçao** is no longer a sub-licence commodity. The LOK (P.B. 2024 no. 157) took effect
  24 Dec 2024, the Orange Seal expired 15 Oct 2025, the **Curaçao Gaming Authority** licenses
  directly, and under Art 1.5(1) a licensee may not buy critical services from an **unregistered
  supplier**. A supplier you cannot register is a breach before launch.
- **The Philippines**: POGOs are banned, and PAGCOR's own licensee list states that gaming-venue
  licensees are not licensed for offshore gaming. International online play needs the separate
  **PAGCOR iGaming licence**. "PAGCOR licence, take international players" is wrong.

If a licence class is not named, `templates/compliance/licence-classes.md` is where you look first:
MGA issues a B2C Gaming Service Licence (Types 1-4) **and** a separate B2B Critical Gaming Supply
Licence, the UKGC splits operating / software / personal management, and Curaçao splits B2C and B2B.
A B2B supplier builds certification evidence, not player KYC.

## Phase 2 - KYC and AML, before the money moves

`templates/compliance/kyc-tiers.md` is the contract: T0 to T4, the documents, the **blocking
surfaces**, a five-state enum (`unverified | pending | verified | rejected | expired`), the review
SLA and the re-screen cadence.

- age and identity are verified **before the first real-money bet**; a self-declared date of birth is
  not verification;
- the withdrawal path reads the KYC state - `pending` older than the SLA holds the withdrawal in
  `pending_verification`, and a provider error never counts as a pass;
- thresholds come from `markets.json`, never invented by the team;
- the withdrawal state machine itself belongs to `casino-wallet-ledger`; this skill supplies the
  state it must read.

## Phase 3 - Responsible gambling, controls that work

`templates/compliance/rg-controls.md`: every control with the value, the source and the test name.

The two bugs that fail an audit: a limit that applies on the next session, and a self-exclusion that
blocks play but not marketing. Both are tested explicitly.

National schemes are in `templates/compliance/exclusions.md` - GAMSTOP (UK, an industry scheme, not
a state register), OASIS (DE), CRUKS (NL), Spelpaus (SE), ROFUS (DK), RGIAJ (ES), EPIS (BE),
BetStop (AU). The marketing check runs **at the send**, not as a filter on a list afterwards.

## Phase 4 - Accepting players: the jurisdiction gate

`templates/compliance/jurisdiction-gate-tests.md` is the allow/deny table the gate must pass:
licensed + permitted product -> allow; unpermitted product -> deny; unlicensed -> deny; null or
unknown geo -> deny; VPN/Tor -> deny; expired licence -> deny; self-excluded -> deny; register hit ->
deny; marketing to an excluded player -> suppress.

Checked **per session and per transaction**, server-side, never by a client flag. A refusal is logged
with the reason, the iso and the check point.

## Phase 5 - The audit trail

`templates/compliance/audit-map.md`: seven regulator questions, each with a **runnable query**, an
as-of mechanism, a retention period and an owner. A table name is not an answer.

The data models are owned elsewhere and must not be re-modelled: transactions and bonus grants ->
`casino-wallet-ledger`; bet/fairness material -> `casino-rng-provably-fair`; the append-only admin
log -> `senior-app-security`. This skill adds the regulatory delta: legal hold, report export,
retention per record class, and the as-of query.

`templates/compliance/record-retention.md`: per record class, the years, the legal basis, encryption
at rest, the immutability mechanism and the legal-hold override. Identity documents and verification
results are different classes with different limits.

## Phase 6 - Bonus terms and marketing

- terms before the claim, in plain language, with the five rules from `casino-wallet-ledger`;
- the **terms version is recorded on the grant** - a bonus judged by today's terms is a finding;
- advertising claims must be verifiable: an RTP claim needs the certification from
  `casino-game-math`, a "biggest" claim needs the dataset;
- affiliates are the operator's responsibility: compliance page, monitoring rule, takedown path;
- no marketing to an excluded player, enforced at the send.

## Phase 7 - Sign-off

`templates/compliance/sign-off.md` is the release artifact: requirement, artifact path, verifier,
date, status. Any `NOT MET` blocks real-money launch.

```powershell
powershell -File scripts/check-compliance.ps1 -ComplianceDir compliance
```

The gate checks: `markets.json` parses with at least one row; every required field present and not
`unknown`/`TODO`; every `source_url` http(s); every row `verified: true`; `min_age` 18-21; iso codes
unique; a non-empty `blocked_markets`; licence classes named; all eight artifacts present; seven
audit questions each with a query line; the sign-off has no `NOT MET`; the jurisdiction table has at
least nine allow/deny cases covering unlicensed, expired, unknown, self-excluded and product; at
least five national exclusion schemes; retention rows with year values and an immutability
mechanism.

## Anti-default

| Default | The shipped answer |
|---|---|
| "Add a casino UI" with no licence decision | Stop conditions, then `markets.json` |
| A matrix of questions | a matrix of sourced values, `verified: true` |
| A licence named by country | jurisdiction + instrument + **class** |
| "Implement KYC" | tiers T0-T4 with blocking surfaces and a state enum |
| KYC as a banner | a blocking state in the withdrawal path |
| Limits that apply tomorrow | immediate on decrease, cool-off on increase |
| Self-exclusion blocking login only | blocks play **and** marketing, tested |
| Bonus judged by current terms | terms version recorded at grant |
| Audit trail from application logs | a runnable query per regulator question, as-of |
| Compliance claimed in prose | `check-compliance.ps1` exits 1 |

## Definition of done

`check-compliance.ps1` exits 0 with its output pasted; every market row sourced and verified; the
jurisdiction gate passes all nine case kinds; the seven audit queries run; the sign-off has no
`NOT MET`.

## Siblings - do not duplicate

- transactions, bets, bonus wallet -> `casino-wallet-ledger`
- fairness material and the verifier -> `casino-rng-provably-fair`
- RTP certification and the math pack -> `casino-game-math`
- append-only admin log, PII handling, encryption -> `senior-app-security`
- identity columns and tenancy -> `senior-database-design`

## Sources

- [Malta Gaming Authority](https://www.mga.org.mt/) - licence classes, player funds, AML.
- [UK Gambling Commission](https://www.gamblingcommission.gov.uk/) - LCCP, social responsibility, self-exclusion.
- [Curaçao Gaming Authority](https://portal.cga.cw/) - LOK licensing and supplier registration (read 2026-12-10).
- [PAGCOR](https://www.pagcor.ph/) - licensing framework; the gaming-venue licensee list states the offshore restriction (read 2026-12-10).
- [GAMSTOP](https://www.gamstop.co.uk/) - industry multi-operator self-exclusion scheme.
- [BeGambleAware](https://www.begambleaware.org/) and [NCPG](https://www.ncpgambling.org/) - player-facing support to link, not paraphrase.
- [GLI standards](https://gaminglabs.com/gli-standards/) - GLI-19 interactive gaming audit-trail expectations.

Thresholds, retention years and fee figures must be taken from the instrument per market. This file
states the structure; it does not replace the licence text.
