#!/usr/bin/env node
/**
 * run-math-sim.mjs - reference harness for casino-game-math.
 *
 * Exact first: RTP, hit frequency, net-win rate, standard deviation, theoretical max
 * win and P(cap binds) are ENUMERATED from math/model.json. The simulation runs only
 * to cross-check the exact value, and the pack records |exact - sim| <= 3*SE.
 *
 * The harness evaluates the model's declared lines, paytable, wild substitution and
 * cap. A game this model cannot express (multi-row windows, ways-pays, free-spin
 * recursion) ships its own evaluator and exact recursion; this harness is the template,
 * not a substitute for the production evaluator. The model hash binds the numbers to
 * math/model.json; the harness path and hash bind them to the code that produced them.
 *
 * Usage (from the game repository root):
 *   node tools/run-math-sim.mjs --model math/model.json --in math/rtp-result.template.json \
 *        --out math/rtp-result.json --n 8000000 [--seed <64 hex>]
 *
 * A pack without a seed is not reproducible: the harness refuses to run.
 */

import { readFileSync, writeFileSync } from "node:fs";
import { createHash } from "node:crypto";
import path from "node:path";
import { pathToFileURL } from "node:url";

const MASK64 = 0xffffffffffffffffn;

/* ------------------------------------------------------------------ */
/* Deterministic RNG: splitmix64 seeding + xoshiro128** - integer only */
/* ------------------------------------------------------------------ */

class Rng {
  constructor(hexSeed) {
    let state = BigInt("0x" + hexSeed);
    const words = [];
    for (let i = 0; i < 4; i += 1) {
      state = (state + 0x9e3779b97f4a7c15n) & MASK64;
      let z = state;
      z = ((z ^ (z >> 30n)) * 0xbf58476d1ce4e5b9n) & MASK64;
      z = ((z ^ (z >> 27n)) * 0x94d049bb133111ebn) & MASK64;
      words.push(Number((z ^ (z >> 31n)) & 0xffffffffn) >>> 0);
    }
    [this.s0, this.s1, this.s2, this.s3] = words;
  }

  next32() {
    const rotl = (x, k) => ((x << k) | (x >>> (32 - k))) >>> 0;
    const result = Math.imul(rotl(Math.imul(this.s1, 5) >>> 0, 7), 9) >>> 0;
    const t = (this.s1 << 9) >>> 0;
    this.s2 = (this.s2 ^ this.s0) >>> 0;
    this.s3 = (this.s3 ^ this.s1) >>> 0;
    this.s1 = (this.s1 ^ this.s2) >>> 0;
    this.s0 = (this.s0 ^ this.s3) >>> 0;
    this.s2 = (this.s2 ^ t) >>> 0;
    this.s3 = ((this.s3 << 11) | (this.s3 >>> 21)) >>> 0;
    return result;
  }

  /** Uniform in [0, 1) with 24 bits of resolution - enough for strip indices. */
  float() {
    return (this.next32() >>> 8) / 16777216;
  }
}

/* ------------------------------------------------------------------ */
/* Errors, hashing, model loading                                      */
/* ------------------------------------------------------------------ */

export class MathHarnessError extends Error {}

function fail(message) {
  process.stderr.write(`run-math-sim: ERROR ${message}\n`);
  process.exit(1);
}

export function sha256(buf) {
  return createHash("sha256").update(buf).digest("hex");
}

export function loadModel(modelPath) {
  const raw = readFileSync(modelPath);
  const model = JSON.parse(raw.toString("utf8"));
  validateModel(model);
  return { model, raw };
}

export function validateModel(model) {
  if (!model || typeof model !== "object") fail("model is not an object");
  if (model.schema_version !== "1.0") fail('model.schema_version must be "1.0"');
  if (model.unit !== "round") fail('model.unit must be "round"');
  if (!model.game || !model.game.id) fail("model.game.id is required");
  if (!model.cap || !(Number(model.cap.amount_bet_units) > 0)) {
    fail("model.cap.amount_bet_units is required: RTP without min(payout, cap) is unbounded");
  }
  const ev = model.evaluation;
  if (!ev || (ev.mode !== "line" && ev.mode !== "distribution")) {
    fail('model.evaluation.mode must be "line" or "distribution"');
  }
  if (!Array.isArray(model.bets) || model.bets.length === 0) fail("model.bets[] is required");
  if (!model.bets.some((b) => b.level === model.default_bet_level)) {
    fail("model.default_bet_level must name one of model.bets[].level");
  }
  if (!Array.isArray(model.symbols) || model.symbols.length === 0) fail("model.symbols[] is required");
  const symbolIds = new Set(model.symbols.map((s) => s.id));

  if (ev.mode === "line") {
    if (model.game.rows && model.game.rows !== 1) {
      fail("this harness evaluates one-row strips only (game.rows must be 1). A multi-row window model needs its own evaluator and exact recursion.");
    }
    if (ev.direction && ev.direction !== "left-to-right") fail("this harness evaluates left-to-right only");
    if (!Array.isArray(model.reels) || model.reels.length < 3) fail("model.reels[] needs at least 3 ordered strips");
    for (const reel of model.reels) {
      if (!Array.isArray(reel.symbols) || reel.symbols.length === 0) {
        fail(`reel ${reel.id}: symbols must be an ORDERED array, not a count map`);
      }
      for (const symbol of reel.symbols) {
        if (!symbolIds.has(symbol)) fail(`reel ${reel.id}: unknown symbol ${symbol}`);
      }
    }
    if (!Array.isArray(ev.lines) || ev.lines.length === 0) fail("evaluation.lines[] is required");
    for (const line of ev.lines) {
      if (!Array.isArray(line) || line.length !== model.reels.length) {
        fail(`line [${line && line.join(",")}] must have one row index per reel (${model.reels.length})`);
      }
      for (const row of line) {
        if (!Number.isInteger(row) || row !== 0) fail("one-row model: every line row index must be 0");
      }
    }
    if (!Array.isArray(ev.paytable) || ev.paytable.length === 0) fail("evaluation.paytable[] is required");
    for (const row of ev.paytable) {
      if (!row.symbol || !symbolIds.has(row.symbol)) fail(`paytable symbol ${row.symbol} is not declared`);
      if (!Number.isInteger(row.count) || row.count < 2 || row.count > model.reels.length) {
        fail(`paytable row ${row.symbol}: count must be 2..${model.reels.length}`);
      }
      if (!(Number(row.payout_bet_units) > 0)) fail(`paytable row ${row.symbol}: payout_bet_units must be > 0`);
    }
    if (ev.wild && !symbolIds.has(ev.wild)) fail(`evaluation.wild ${ev.wild} is not declared`);
  } else {
    if (!Array.isArray(ev.outcomes) || ev.outcomes.length < 2) fail("evaluation.outcomes[] needs at least 2 rows");
    const total = ev.outcomes.reduce((acc, o) => acc + o.p, 0);
    if (Math.abs(total - 1) > 1e-9) fail(`evaluation.outcomes probabilities sum to ${total}, not 1`);
    if (!ev.strategy || String(ev.strategy).trim().length < 10) {
      fail("evaluation.strategy must name the player strategy the distribution assumes");
    }
  }
}

/* ------------------------------------------------------------------ */
/* Evaluation and exact enumeration                                    */
/* ------------------------------------------------------------------ */

/** Payout of one round BEFORE the cap, in bet multiples. */
export function evaluateRound(model, screen) {
  const ev = model.evaluation;
  if (ev.mode === "distribution") return 0;
  let total = 0;
  for (const line of ev.lines) {
    let best = 0;
    for (const row of ev.paytable) {
      let matched = true;
      for (let r = 0; r < row.count; r += 1) {
        const symbol = screen[r][line[r]];
        if (symbol !== row.symbol && symbol !== ev.wild) {
          matched = false;
          break;
        }
      }
      if (matched && row.payout_bet_units > best) best = row.payout_bet_units;
    }
    total += best;
  }
  return total;
}

function reelsWithCounts(model) {
  return model.reels.map((reel) => {
    const counts = new Map();
    for (const symbol of reel.symbols) counts.set(symbol, (counts.get(symbol) || 0) + 1);
    return { id: reel.id, length: reel.symbols.length, distinct: [...counts.keys()], counts };
  });
}

/**
 * Exact enumeration. Returns the capped payout distribution plus the raw maximum, the
 * witness and the probability mass where the cap binds.
 */
export function enumerateExact(model) {
  const cap = model.cap.amount_bet_units;
  const ev = model.evaluation;
  const rows = [];
  let statesEnumerated = 0;

  if (ev.mode === "distribution") {
    statesEnumerated = ev.outcomes.length;
    for (const outcome of ev.outcomes) {
      const raw = outcome.payout_bet_units;
      rows.push({ p: outcome.p, raw, payout: Math.min(raw, cap), tuple: ["outcome:" + raw] });
    }
  } else {
    const reels = reelsWithCounts(model);
    statesEnumerated = reels.reduce((acc, reel) => acc * reel.length, 1);
    let combos = [{ p: 1, tuple: [] }];
    for (const reel of reels) {
      const next = [];
      for (const combo of combos) {
        for (const symbol of reel.distinct) {
          next.push({ p: combo.p * (reel.counts.get(symbol) / reel.length), tuple: [...combo.tuple, symbol] });
        }
      }
      combos = next;
      if (combos.length > 500000) {
        fail("distinct-symbol space above 500000 tuples: ship a certified exact enumerator, do not approximate");
      }
    }
    for (const combo of combos) {
      const screen = combo.tuple.map((symbol) => [symbol]);
      const raw = evaluateRound(model, screen);
      rows.push({ p: combo.p, raw, payout: Math.min(raw, cap), tuple: combo.tuple });
    }
  }

  const rtp = rows.reduce((acc, row) => acc + row.p * row.payout, 0);
  const e2 = rows.reduce((acc, row) => acc + row.p * row.payout * row.payout, 0);
  const sd = Math.sqrt(Math.max(0, e2 - rtp * rtp));
  const hitFrequency = rows.reduce((acc, row) => acc + (row.payout > 0 ? row.p : 0), 0);
  const netWinRate = rows.reduce((acc, row) => acc + (row.payout > 1 ? row.p : 0), 0);
  const pCapBinds = rows.reduce((acc, row) => acc + (row.raw >= cap - 1e-12 ? row.p : 0), 0);

  let theoreticalMax = 0;
  let witness = null;
  for (const row of rows) {
    if (row.raw > theoreticalMax) {
      theoreticalMax = row.raw;
      witness = row.tuple;
    }
  }
  const pReachTheoretical = rows.reduce((acc, row) => acc + (row.raw === theoreticalMax ? row.p : 0), 0);

  const payouts = new Map();
  for (const row of rows) {
    const entry = payouts.get(row.payout) || { payout: row.payout, p: 0 };
    entry.p += row.p;
    payouts.set(row.payout, entry);
  }
  const payoutList = [...payouts.values()].sort((a, b) => b.payout - a.payout);

  let cumulative = 0;
  let topMass = 0;
  for (const entry of payoutList) {
    if (cumulative >= 0.01) break;
    topMass += entry.p * entry.payout;
    cumulative += entry.p;
  }
  const top1pct = rtp > 0 ? topMass / rtp : 0;

  return {
    rows,
    statesEnumerated,
    rtp,
    sd,
    hitFrequency,
    netWinRate,
    pCapBinds,
    theoreticalMax,
    witness,
    pReachTheoretical,
    payoutList,
    top1pct,
  };
}

/* ------------------------------------------------------------------ */
/* Simulation - the cross-check, never the source of the number        */
/* ------------------------------------------------------------------ */

function buildSimulator(model, rng) {
  const ev = model.evaluation;
  const cap = model.cap.amount_bet_units;

  if (ev.mode === "distribution") {
    const cumulative = [];
    let acc = 0;
    for (const outcome of ev.outcomes) {
      acc += outcome.p;
      cumulative.push({ edge: acc, payout: Math.min(outcome.payout_bet_units, cap) });
    }
    return () => {
      const u = rng.float();
      for (const entry of cumulative) if (u < entry.edge) return entry.payout;
      return cumulative[cumulative.length - 1].payout;
    };
  }

  const reels = model.reels.map((reel) => {
    const distinct = [];
    const index = new Map();
    for (const symbol of reel.symbols) {
      if (!index.has(symbol)) {
        index.set(symbol, distinct.length);
        distinct.push(symbol);
      }
    }
    return { symbols: reel.symbols, length: reel.symbols.length, distinct, index };
  });

  const stride = [];
  let space = 1;
  for (let r = reels.length - 1; r >= 0; r -= 1) {
    stride[r] = space;
    space *= reels[r].distinct.length;
  }
  const table = new Array(space).fill(0);
  const build = (r, offset, screen) => {
    if (r === reels.length) {
      table[offset] = Math.min(evaluateRound(model, screen.map((symbol) => [symbol])), cap);
      return;
    }
    reels[r].distinct.forEach((symbol, i) => {
      screen.push(symbol);
      build(r + 1, offset + i * stride[r], screen);
      screen.pop();
    });
  };
  build(0, 0, []);

  return () => {
    let offset = 0;
    for (let r = 0; r < reels.length; r += 1) {
      const symbol = reels[r].symbols[Math.floor(rng.float() * reels[r].length)];
      offset += reels[r].index.get(symbol) * stride[r];
    }
    return table[offset];
  };
}

export function simulate(model, { spins, seed, checkpoints }) {
  const rng = new Rng(seed);
  const draw = buildSimulator(model, rng);
  const points = [...new Set(checkpoints)].sort((a, b) => a - b);
  const rows = [];
  let sum = 0;
  let sumSq = 0;
  let hits = 0;
  let netWins = 0;
  let maxObserved = 0;
  const histogram = new Map();
  let next = 0;

  for (let i = 1; i <= spins; i += 1) {
    const payout = draw();
    sum += payout;
    sumSq += payout * payout;
    if (payout > 0) hits += 1;
    if (payout > 1) netWins += 1;
    if (payout > maxObserved) maxObserved = payout;
    histogram.set(payout, (histogram.get(payout) || 0) + 1);
    if (next < points.length && i === points[next]) {
      const mean = sum / i;
      const variance = i > 1 ? Math.max(0, (sumSq - i * mean * mean) / (i - 1)) : 0;
      rows.push({ n: i, rtp: mean, sampleSd: Math.sqrt(variance), hits, netWins });
      next += 1;
    }
  }

  const mean = sum / spins;
  const variance = spins > 1 ? Math.max(0, (sumSq - spins * mean * mean) / (spins - 1)) : 0;
  const sampleSd = Math.sqrt(variance);
  return {
    mean,
    se: sampleSd / Math.sqrt(spins),
    sampleSd,
    hits,
    netWins,
    maxObserved,
    histogram,
    rows,
  };
}

/* ------------------------------------------------------------------ */
/* CLI                                                                 */
/* ------------------------------------------------------------------ */

function parseArgs(argv) {
  const args = { root: process.cwd() };
  for (let i = 2; i < argv.length; i += 1) {
    const key = argv[i];
    if (!key.startsWith("--")) fail(`unexpected argument ${key}`);
    const value = argv[i + 1];
    if (value === undefined || value.startsWith("--")) fail(`missing value for ${key}`);
    args[key.slice(2)] = value;
    i += 1;
  }
  return args;
}

function requireArgs(args, names) {
  for (const name of names) if (!args[name]) fail(`--${name} is required`);
}

function checkpointList(spins) {
  return [0.125, 0.25, 0.5, 1].map((fraction) => Math.max(1, Math.round(spins * fraction)));
}

function posix(relative) {
  return relative.split(path.sep).join("/");
}

function main() {
  const args = parseArgs(process.argv);
  requireArgs(args, ["model", "in", "out", "n"]);
  const root = path.resolve(args.root || process.cwd());
  const modelPath = path.resolve(root, args.model);
  const packPath = path.resolve(root, args.in);
  const outPath = path.resolve(root, args.out);
  const spins = Number(args.n);
  if (!Number.isInteger(spins) || spins < 1) fail("--n must be a positive integer");

  const { model, raw } = loadModel(modelPath);
  const template = JSON.parse(readFileSync(packPath, "utf8"));
  const seed = args.seed || (template.seed && template.seed.value) || "";
  if (!/^[0-9a-f]{64}$/.test(seed)) {
    fail('seed must be 64 lowercase hex characters: sha256("math-run:" + server_seed). An empty or short seed is not a seed.');
  }
  if (!template.design_rtp || !(template.design_rtp.value > 0 && template.design_rtp.value < 1)) {
    fail("pack template needs design_rtp.value in (0,1)");
  }
  if (!template.tolerance || !(template.tolerance.tol > 0)) fail("pack template needs tolerance.tol > 0");
  if (!template.max_win || !template.max_win.claim || !template.max_win.kind) {
    fail("pack template needs max_win.claim and max_win.kind");
  }

  const exact = enumerateExact(model);
  const checkpoints = checkpointList(spins);
  const sim = simulate(model, { spins, seed, checkpoints });
  const sigma = exact.sd;
  const tol = template.tolerance.tol;
  const requiredN = Math.ceil(Math.pow((1.96 * sigma) / tol, 2));
  const halfWidth = 1.96 * sim.se;
  const delta = Math.abs(exact.rtp - sim.mean);
  const threeSe = 3 * sim.se;

  const harnessFile = path.resolve(process.argv[1]);
  const harnessHash = sha256(readFileSync(harnessFile));
  const harnessPath = template.engine && template.engine.harness && template.engine.harness.path
    ? template.engine.harness.path
    : posix(path.relative(root, harnessFile));

  const modelRel = posix(path.relative(root, modelPath));

  const result = {
    ...template,
    model: { path: modelRel, sha256: sha256(raw) },
    engine: {
      ...template.engine,
      harness: { path: harnessPath, sha256: harnessHash },
    },
    seed: { ...template.seed, value: seed },
    run: { ...template.run, spins, sim_method: "monte-carlo", checkpoints },
    tolerance: { ...template.tolerance, required_n: requiredN, sigma_used: sigma },
    exact: {
      method: "enumeration",
      states_enumerated: exact.statesEnumerated,
      rtp: exact.rtp,
      hit_frequency: exact.hitFrequency,
      net_win_rate: exact.netWinRate,
      sd_bet_units: sigma,
      theoretical_max_win: exact.theoreticalMax,
      p_cap_binds: exact.pCapBinds,
      cap: { amount_bet_units: model.cap.amount_bet_units, applied: true },
    },
    metrics: {
      volatility_index: sigma,
      top1pct_rtp_share: exact.top1pct,
      max_observed_win: sim.maxObserved,
    },
    interval: {
      method: "normal-approximation",
      level: 0.95,
      mean: sim.mean,
      se: sim.se,
      half_width: halfWidth,
      low: sim.mean - halfWidth,
      high: sim.mean + halfWidth,
    },
    convergence: sim.rows.map((row) => ({
      n: row.n,
      rtp: row.rtp,
      se: sigma / Math.sqrt(row.n),
      half_width: (1.96 * sigma) / Math.sqrt(row.n),
      level: 0.95,
    })),
    top_payouts: exact.payoutList.slice(0, 10).map((entry) => ({
      payout: entry.payout,
      observed: sim.histogram.get(entry.payout) || 0,
      p_enum: entry.p,
    })),
    per_level: model.bets.map((bet) => ({
      level: bet.level,
      bet: bet.bet,
      rtp: exact.rtp,
      se: 0,
      n: exact.statesEnumerated,
      method: "enumeration",
    })),
    max_win: {
      claim: template.max_win.claim,
      kind: template.max_win.kind,
      cap_amount: model.cap.amount_bet_units,
      theoretical_max: exact.theoreticalMax,
      witness: exact.witness,
      p_reach: template.max_win.kind === "cap" ? exact.pCapBinds : exact.pReachTheoretical,
      p_cap_binds: exact.pCapBinds,
      observed: {
        payout: sim.maxObserved,
        spins,
        count: sim.histogram.get(sim.maxObserved) || 0,
      },
    },
    feature: model.feature || null,
    exact_vs_sim: {
      exact_rtp: exact.rtp,
      sim_rtp: sim.mean,
      se: sim.se,
      delta,
      three_se: threeSe,
      pass: delta <= threeSe,
    },
  };

  writeFileSync(outPath, JSON.stringify(result, null, 2) + "\n", "utf8");
  process.stdout.write(
    [
      `exact rtp      ${exact.rtp.toFixed(9)}`,
      `sim rtp        ${sim.mean.toFixed(9)}  (se ${sim.se.toFixed(7)})`,
      `delta / 3*se   ${delta.toFixed(7)} / ${threeSe.toFixed(7)}  ${delta <= threeSe ? "PASS" : "FAIL"}`,
      `sd (bet units) ${sigma.toFixed(6)}`,
      `required n     ${requiredN}   run ${spins}`,
      `states         ${exact.statesEnumerated}`,
      `pack           ${posix(path.relative(root, outPath))}`,
    ].join("\n") + "\n",
  );
}

const invokedDirectly =
  process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href;

if (invokedDirectly) {
  try {
    main();
  } catch (error) {
    fail(error && error.stack ? error.stack : String(error));
  }
}
