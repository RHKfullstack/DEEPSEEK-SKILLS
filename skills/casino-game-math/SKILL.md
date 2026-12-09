---
name: casino-game-math
description: "Use when building or reviewing a slot, crash, dice, roulette or card game, or a client asks for \"95% RTP\". Ships a math gate - ordered reel strips, exact enumeration with the cap applied, n from the model's own sigma, exit 1 on any number it cannot recompute."
---

# Casino Game Math

RTP is not a number you declare. It is a **property of an ordered model**, and it is proved by
enumeration: `Σ p·min(payout, cap) / bet`. A game that claims 96% and ships at 91% is a licensing
violation and a refund. A game that claims 96% and ships at 94.2% is the same violation with better
manners — and it happens whenever the reel model drops strip order (D4-1) or omits the cap term (D4-2).

**The rule that makes this skill impossible to satisfy with prose: every number in the math pack is
recomputed from `math/model.json` by a script. If the script does not reproduce it, it is not a number.**
The gate is `scripts/check-math-pack.ps1` (31 checks, exit 1). Nothing below is a suggestion about
format; it is the input contract of that script.

## Stop conditions — stop and ask, do not guess

1. No `math/model.json`. A paytable pasted into chat, a spreadsheet or a slide is not a model.
2. Reel strips given as per-symbol counts. Order decides adjacency and every line win: "the same multiset
   in a different order is a different game". Ask for the ordered strip.
3. No win cap. Without `min(payout, cap)` the RTP is unbounded and the gate refuses to score the pack.
4. Design RTP or acceptance tolerance with no named source. The tolerance comes from the lab contract in
   writing; **never invent it** and never substitute a value you were not given.
5. A paytable the shipped enumeration cannot express — multi-row windows, ways-pays, cascades, free-spin
   recursion — with no evaluator module and no exact recursion. Stop. Do not simulate instead of
   enumerating, and do not widen the template harness to guess.
6. The gate exits 1 on `math/rtp-result.json`. Stop; fix the model or the derivation, never the pack text.
7. Exact ≠ simulation beyond `3·SE`. Stop; the model or the harness is wrong and neither number ships.
8. A max-win claim above the theoretical max, or a cap claim whose `p_reach` is 0. Stop; the claim is
   unreachable and a regulator will ask for the outcome that pays it.
9. `n < (1.96·σ/tol)²`. Stop; add spins or get a wider tolerance accepted in writing. "We always do 10M"
   is not an answer — 10M proves ±1 point at σ≈6 and proves nothing at ±0.25.
10. Any `TODO`, `TBD`, `unknown` or `N/A` in a numeric field. The gate scans for these and fails.

## Phase 1 — The model (`math/model.json`)

One JSON file, conforming to `templates/math/game-model.schema.json`. Copy the template, do not retype
the shape from memory.

| Field | Rule |
|---|---|
| `unit` | `"round"`. One paid spin is one round; free spins are recorded in `accounting`, never counted as wagered rounds. |
| `accounting.free_spins` / `costed_rounds` / `bet_basis` | What the bet covers and what a free spin costs (zero). Counting a 10-spin feature as 10 wagered rounds changes RTP by tens of points. |
| `symbols` | id + kind (`regular`/`wild`/`scatter`/`bonus`). |
| `reels` | **Ordered arrays of symbol ids**, one array per reel. Never `{"A": 33, "B": 27}`. |
| `evaluation.mode` | `line` (fixed lines over ordered strips) or `distribution` (an explicit `{p, payout}` table — crash, dice, roulette, card). |
| `evaluation.lines` | One row index per reel. The shipped harness runs one-row strips (`game.rows: 1`), left-to-right, best-paying wild-substituted match per line. |
| `evaluation.paytable` | `{symbol, count, payout_bet_units}`. Payouts are **multiples of the total round bet**, never currency. |
| `bets` | One row per bet level. If the paytable differs per level, ship one model per level — do not claim per-level RTP from one paytable. |
| `cap` | `{amount_bet_units, enforcement}`. `enforcement` names where shipped code applies `min(sum(line_wins), cap)`. |
| `feature` | `null`, or `{kind, trigger_p, spins, retrigger_p, ev_bet_units, method}`. |
| `provenance.source` | Who wrote the model and under what rights. A rebranded third-party base cannot be certified. |

**Crash and card games** use `evaluation.mode: "distribution"`: the survival function `P(C ≥ m)` for each
cashout target becomes an explicit outcome row, and `evaluation.strategy` names the cashout rule the RTP
assumes. RTP belongs to strategy + distribution, never to the game alone.

`EVIDENCE: math/model.json — `powershell -File <skill>/scripts/check-math-pack.ps1 -PackDir math` (C02, C04–C08).

## Phase 2 — Exact first; the simulation is only a cross-check

**Enumerate.** Compute the distribution of the round payout exactly, then:

```text
raw_i        = sum over lines of the best-paying matching paytable row
payout_i     = min(raw_i, cap)          <- the cap term, once per round
RTP          = Σ p_i · payout_i / bet   (bet = 1 when payouts are bet multiples)
hit_freq     = Σ p_i [payout_i > 0]
net_win_rate = Σ p_i [payout_i > 1]
σ            = sqrt(Σ p_i · payout_i² − RTP²)
max_theory   = max raw_i                (the ceiling a max-win claim may not exceed)
P(cap binds) = Σ p_i [raw_i ≥ cap]
```

Simulation is required only as a **cross-check**, and it must agree with the exact value:

```text
SE(ŝ)      = ŝ / √n        ŝ = sample SD of payout IN BET UNITS
RTP_hat    = mean payout / bet             (bet = 1 for bet-unit models)
interval   = RTP_hat ± 1.96·SE
cross-check: |exact − RTP_hat| ≤ 3·SE
```

The `/bet` in the SE line is not decoration: a mean in currency with RTP in bet multiples gives an
interval five times too wide at a 0.20 bet, and the verdict flips (D4-4).

**Sample size is derived, not chosen.** With `tol` in RTP-fraction units (`0.01` = 1 RTP point):

```text
n ≥ (1.96 · σ / tol)²
```

| σ (payout SD, bet units) | ±0.50 pt (0.005) | ±0.25 pt (0.0025) | ±0.10 pt (0.001) |
|---|---|---|---|
| 6 | 5.53M | 22.1M | 138M |
| 10 | 15.4M | 61.5M | 384M |
| 20 | 61.5M | 246M | 1.54B |
| 40 | 246M | 983M | 6.15B |

At σ=20, a 10M-spin run is a ±1.24-point interval: a paytable that truly returns 94.76% passes roughly
half the time. That is why the gate recomputes the required n from the model's own σ and refuses a run
that is shorter — and why the acceptance test is not "the interval contains the design".

**Acceptance:** the whole interval must sit inside the design band:

```text
[low, high] ⊆ [design − tol, design + tol]
```

Containment of the design point is not equivalence. The gate fails on `C19 interval.inside`.

**Max win is a claim about reachability**, not about a sample. The claim is either the enumerated
theoretical max (`kind: "theoretical"`, with the witness vector that pays it) or the cap
(`kind: "cap"`, with `p_reach = P(cap binds) > 0`). An observed sample maximum is not a claim.

`EVIDENCE: math/rtp-result.json — the gate recomputes exact RTP, rates, σ, max, P(cap binds), required n, interval containment and delta ≤ 3·SE (C10–C15, C18–C21, C26–C28).`

## Phase 3 — The numbers players feel

All of these are recomputed by the gate, so define them exactly:

| Metric | Definition | Where |
|---|---|---|
| RTP | `Σ p·min(payout, cap)/bet` | `exact.rtp` |
| Hit frequency | rounds returning **anything** above zero | `exact.hit_frequency` |
| Net-win rate | rounds returning **more than the bet** | `exact.net_win_rate` |
| Volatility index | payout SD in bet units | `exact.sd_bet_units` = `metrics.volatility_index` |
| Top-1% RTP share | RTP contributed by the highest payouts covering ≥1% of probability | `metrics.top1pct_rtp_share` |
| Max win | theoretical max or cap, with witness and `p_reach` | `max_win` |
| Feature EV | `ev_bet_units` with `method` (enumeration/recursion/simulation) and retrigger probability | `feature` |

"High volatility" is not a label: it is the σ the gate recomputes. A game whose RTP sits in a 10,000×
jackpot and one that pays evenly at the same RTP are different products.

## Phase 4 — Harness and seed: reproducible or it did not happen

1. Copy `scripts/run-math-sim.mjs` into the game repo as `tools/run-math-sim.mjs` and commit it. The pack
   records that path and its sha256; the gate re-hashes the file on disk.
2. The seed block is 64 lowercase hex: `sha256("math-run:" + server_seed)`. **The seed contract is owned by
   `casino-rng-provably-fair`** — this skill consumes the derived value and records `rng`, `stream` and
   `nonce`; it does not re-derive commit-reveal.
3. Run from the repo root:

```powershell
node tools/run-math-sim.mjs --root . --model math/model.json `
  --in math/rtp-result.template.json --out math/rtp-result.json `
  --n <required n, rounded up> --seed <64 hex>
```

4. The harness refuses an empty, short or uppercase seed, a model with no cap, a `counts` strip, a
   non-enumerable mode, and a probabilities-don't-sum-to-1 distribution. It writes `exact`, `interval`,
   `convergence`, `top_payouts`, `per_level`, `max_win`, `exact_vs_sim` and both hashes.

`EVIDENCE: math/rtp-result.json + tools/run-math-sim.mjs — `powershell -File <skill>/scripts/verify-reproducibility.ps1 -PackDir math -OutDir <sink>/repro`
(same seed twice → identical bytes, hashes match disk, the 7 exact values re-enumerate identically; it also
prints `pack_sha256`).`

## Phase 5 — Certification pack

A lab asks questions; a JSON pointer answers them. Ship `certification/math-pack.json`:

```json
{
  "pack_id": "...",
  "pack_sha256": "<sha256 of math/rtp-result.json, printed by verify-reproducibility.ps1>",
  "model_sha256": "<sha256 of math/model.json>",
  "questions": [
    { "question": "What is the RTP and its derivation?", "pointer": "/exact/rtp" },
    { "question": "How was the cap applied?", "pointer": "/exact/cap" },
    { "question": "What sample size and tolerance?", "pointer": "/tolerance" },
    { "question": "What is the maximum win and can it be reached?", "pointer": "/max_win" },
    { "question": "Which engine produced these numbers?", "pointer": "/engine" }
  ]
}
```

The rendered `certification/math-pack.md` is the same mapping for humans. A report that cannot be
reproduced from the committed model is not submittable, and a `pack_sha256` that does not match the file
means the lab reviewed different bytes.

`EVIDENCE: certification/math-pack.json — the pointers resolve against math/rtp-result.json, and pack_sha256 equals the file hash printed in Phase 4.`

## The gate — run it before anyone sees the pack

```powershell
powershell -File <skill>/scripts/check-math-pack.ps1 -PackDir <repo>/math
```

`<skill>` is this skill's directory (its resource base). 31 checks, all recomputed independently in
PowerShell from the model — not read back from the pack. The ones that do the work:

| Check | Fails when |
|---|---|
| C05 reels.ordered | a strip is a count map, a symbol is undeclared, or the model is not enumerable |
| C07 cap.present | no cap, a non-positive cap, or no enforcement location |
| C10 exact.rtp | pack RTP ≠ `Σ p·min(payout,cap)/bet` within 1e-9 |
| C12/C13 exact.sd / top1pct | σ, volatility index, sigma_used or top-1% share not reproduced |
| C15 exact.cap_bind | `P(cap binds)` not reproduced |
| C18 n.required | run shorter than `(1.96·σ/tol)²` computed from the model |
| C19 interval.inside | the interval is not **entirely inside** `[design ± tol]` |
| C21 convergence | half-widths not `1.96·σ/√n`, last row below required n, or not the final run |
| C23/C24/C25 | model or harness hash does not match disk, path escapes the repo, commit not in history |
| C26/C27 maxwin | claim above the theoretical max, claim ≠ cap, `p_reach` = 0, or a witness that pays something else |
| C28 exact_vs_sim | `|exact − sim| > 3·SE` |
| C29 top_payouts | a payout observed < 30 times with no enumerated probability, or a payout that does not exist in the distribution |
| C30 per_level | per-level rows ≠ bet levels, or RTP equality claimed from overlapping CIs instead of a two-sample z |

Exit 0 = every asserted number recomputed. Exit 1 = at least one lie. `SKIP` means a prerequisite was
missing (the pack could not be evaluated); a skipped check never rescues a failing pack.

## Anti-default table

| Default | The shipped answer |
|---|---|
| "96% RTP" in the brief, no model | ordered model + enumerated RTP with the cap term |
| per-symbol counts as a reel model | ordered strips; the gate rejects counts |
| 10M spins as a universal sample size | `n ≥ (1.96σ/tol)²`, computed from the model's σ |
| "the interval contains the design" | the interval is inside `[design ± tol]` |
| RTP from one run, no exact value | exact first; simulation as a 3·SE cross-check |
| a separate simulator written for the report | the committed harness, hashed by the pack, re-run by the verifier |
| "High volatility" as a label | σ in bet units, recomputed |
| max win stated but not reachable | theoretical max or cap, with witness and `p_reach` |
| "95% at every level" from one paytable | per-level rows, equality by two-sample z |
| a cap in the design doc | `min(payout, cap)` in the shipped path, and `P(cap binds) > 0` |

## Definition of done

- `math/model.json` conforms to `templates/math/game-model.schema.json` and is enumerable.
- `math/rtp-result.json` conforms to `templates/math/rtp-result.schema.json`, seed is 64 hex, model and
  harness hashes match disk.
- `check-math-pack.ps1 -PackDir math` exits **0** with no FAIL.
- `verify-reproducibility.ps1` exits **0** and its `pack_sha256` is the one in `certification/math-pack.json`.
- The max-win claim is the theoretical max or the cap, with a witness and a recomputed `p_reach`.
- `certification/math-pack.md` maps every lab question to its JSON pointer.

## Siblings — do not duplicate

| Owner | Ground it owns | What this skill does instead |
|---|---|---|
| `casino-rng-provably-fair` | RNG, seed derivation, commit-reveal, fairness material | consumes `sha256("math-run:" + server_seed)`, records rng/stream/nonce, points at the owner |
| `casino-wallet-ledger` | bet/settlement transactions, bonus wallet, ledger | states the bet basis and the cap; the wallet enforces them |
| `casino-compliance` | market matrix, licence class, KYC tiers, retention | produces the math pack the submission cites; does not repeat compliance rules |
| `casino-game-design` | player experience, pacing, feature design | converts a chosen design into RTP, σ, top-1% share, bonus frequency |
| `senior-test-adequacy` | whether tests prove a change | this skill owns the math gate; the harness's own tests are that skill's call |
| `organizer` | artifact placement, deletion gate | writes only into the game repo and the run sink |
| `project-quality-chain` | the done/ship evidence block | supplies the gate exit code as the evidence line |

## Failure modes (each is now a gate failure, not a warning)

1. RTP computed on a different engine than ships — `engine.harness.sha256` + `model.sha256` mismatch.
2. Too few spins — `C18`.
3. CI never reported, or reported without `/bet` — `C20`/`C21`.
4. Feature modeled approximately with no method — `C31`.
5. Max win advertised but unreachable — `C26`/`C27`.
6. Denomination changes RTP silently — `C30`.
7. Unseeded or short seed — `C03`/`C22`.
8. Cap in the model but ignored in the RTP — `C10` + `C15` (a 0.34-point lie at cap 5000, exact to 1e-9).

## Sources

- [GLI standards](https://gaminglabs.com/gli-standards/) — lab submission scope for interactive gaming.
  Cite the revision you actually read; this skill does not name one.
- [eCOGRA](https://www.ecogra.org/) and [iTech Labs](https://www.itechlabs.com/) — certification bodies and
  their published test scopes. Their tolerance is contract text, not a web page: take it from the lab
  contract and record it in `tolerance.source`.
- [Wizard of Odds](https://wizardofodds.com/) — reference derivations and house edges for sanity checks.
  Unavailability of this site is not evidence of anything; verify locally.
