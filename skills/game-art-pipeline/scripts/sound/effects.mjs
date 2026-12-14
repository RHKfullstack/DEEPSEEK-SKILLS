// Owns the sound effects: a sound is built from what really happens - something swings through the air, something hits a
// material, bits fly off, a creature cries out. make(layers, seed, key) adds those layers together.
import { RATE, TAU, add, filter, hiss, level, modes, rng, samples, saw, shape, strikeEnv } from "./dsp.mjs";
import { play } from "./instruments.mjs";
import { noteNumber } from "./score.mjs";

// What things are made of: how their tones lie, how long they ring, and the noise of the touch. `base` is hertz at size 1.
const MATTER = {
  wood: { base: 310, ratios: [1, 2.57, 4.2, 6.1, 8.9], ring: 0.11, touch: ["low", 2600], noise: 0.5 },
  bark: { base: 190, ratios: [1, 1.9, 2.8, 4.4], ring: 0.06, touch: ["low", 1900], noise: 1.1 },
  bamboo: { base: 520, ratios: [1, 2.3, 3.9, 5.2], ring: 0.13, touch: ["band", 2400], noise: 0.4 },
  stone: { base: 620, ratios: [1, 1.71, 2.64, 3.9, 5.3, 7.1], ring: 0.07, touch: ["low", 4200], noise: 1.2 },
  metal: { base: 780, ratios: [1, 1.48, 2.11, 2.83, 3.61, 4.57, 5.9, 7.3], ring: 0.7, touch: ["high", 2600], noise: 0.35 },
  blade: { base: 1650, ratios: [1, 1.34, 1.93, 2.71, 3.37, 4.4], ring: 0.55, touch: ["high", 4200], noise: 0.4 },
  glass: { base: 1900, ratios: [1, 1.59, 2.31, 3.17, 4.2], ring: 0.35, touch: ["high", 5200], noise: 0.4 },
  crystal: { base: 1250, ratios: [1, 2.02, 2.97, 4.1, 5.4], ring: 1.1, touch: ["high", 6000], noise: 0.15 },
  shell: { base: 880, ratios: [1, 1.83, 3.1, 4.7], ring: 0.05, touch: ["band", 3100], noise: 0.9 },
  bone: { base: 980, ratios: [1, 2.2, 3.7], ring: 0.06, touch: ["band", 2600], noise: 0.5 },
  body: { base: 105, ratios: [1, 1.5, 2.2], ring: 0.12, touch: ["low", 900], noise: 1.5 },
  leaf: { base: 1500, ratios: [1, 1.7], ring: 0.02, touch: ["band", 4600], noise: 2.4 },
  slime: { base: 150, ratios: [1, 1.4], ring: 0.07, touch: ["low", 700], noise: 1.6 },
  earth: { base: 78, ratios: [1, 1.6, 2.3], ring: 0.2, touch: ["low", 520], noise: 2 },
  ice: { base: 1400, ratios: [1, 1.47, 2.6, 3.8], ring: 0.16, touch: ["high", 3800], noise: 0.9 },
};
export const MATERIALS = Object.keys(MATTER);

function hit({ on = "wood", size = 1, hard = 0.7, ring = 1 }, r) {
  const m = MATTER[on]; if (!m) throw new Error(`no material is called "${on}"; choose from ${MATERIALS.join(", ")}`);
  const f = m.base / size ** 0.8, life = m.ring * ring * size ** 0.4;
  const x = modes(m.ratios.map((k, i) => [f * k * (1 + (r() - 0.5) * 0.05), (0.35 + hard * 0.65) ** i * (0.6 + r() * 0.6), Math.max(0.015, life / k ** 0.5)]), life * 1.3 + 0.12, r);
  const [type, at] = m.touch, touch = shape(filter(hiss(Math.round(RATE * (0.05 + 0.05 * size)), r), type, at * (0.6 + hard * 0.7) / size ** 0.3), strikeEnv(0.0006, 0.018 + 0.03 * size));
  return add(x, level(touch, 0.55 * m.noise));
}

/** Something passing by: air pushed aside, loudest and highest when it is nearest. `sharp` 0 a branch, 1 a thin blade. */
function swing({ long = 0.3, from = 350, to = 1900, sharp = 0.4, peak = 0.55 }, r) {
  const n = Math.ceil(long * RATE), near = (t) => Math.exp(-(((t / long - peak) / 0.2) ** 2)), air = hiss(n, r), q = 0.7 + sharp * 5;
  const x = filter(air, "band", (t) => from + (to - from) * near(t), q); add(x, filter(air, "band", (t) => (from + (to - from) * near(t)) * 2.1, q * 1.4), 0, 0.35 * sharp + 0.1);
  return shape(x, (t) => near(t) ** 1.2 * Math.min(1, (long - t) / 0.03));
}

/** A whip or a vine: the tip breaks the sound barrier. */
function crack({ bright = 0.8 }, r) {
  const x = samples(0.22), edge = Math.round(0.0011 * RATE);
  for (let i = 0; i < edge; i++) x[i] = Math.sin((TAU * i) / edge) * 1.4;
  add(x, shape(filter(hiss(x.length, r), "high", 1400 + 2600 * bright, 0.8), (t) => Math.exp(-t / 0.009) + 0.16 * Math.exp(-t / 0.05)));
  return x;
}

/** A weight that lands: a low push that falls in pitch. */
function thump({ deep = 70, long = 0.35, drop = 1.4 }) {
  const x = samples(long); let p = 0;
  for (let i = 0; i < x.length; i++) { const t = i / RATE; p += (deep * (1 + drop * Math.exp(-t / 0.028))) / RATE; x[i] = Math.sin(TAU * p) * Math.min(1, t / 0.002) * Math.exp((-5.5 * t) / long); }
  return x;
}

/** Many small touches: leaves that rustle, gravel, splinters, petals. */
function scatter({ of = "leaf", count = 26, long = 0.45, early = 1.6, size = 0.35 }, r) {
  const x = samples(long + 0.3);
  for (let i = 0; i < count; i++) add(x, hit({ on: of, size: size * (0.6 + r() * 0.9), hard: 0.3 + r() * 0.7 }, r), long * r() ** early, (0.25 + r() * 0.75) * (1 - 0.5 * (i / count)));
  return x;
}

/** Soft wet things: bubbles that rise in pitch as they close, in a low slosh. */
function squelch({ long = 0.3, size = 1, count = 9 }, r) {
  const x = samples(long + 0.15);
  for (let i = 0; i < count; i++) {
    const f = (260 + r() * 620) / size, d = 0.02 + r() * 0.05, b = samples(d); let p = 0;
    for (let k = 0; k < b.length; k++) { const t = k / b.length; p += (f * (1 + 1.1 * t)) / RATE; b[k] = Math.sin(TAU * p) * Math.sin(Math.PI * t) ** 1.5; }
    add(x, b, long * r(), 0.3 + r() * 0.6);
  }
  return add(x, shape(filter(hiss(x.length, r), "low", (t) => 300 + 900 * Math.abs(Math.sin((TAU * t * 2.2) / long)), 2.5), (t) => Math.sin(Math.min(1, t / long) * Math.PI) ** 0.8), 0, 1.5);
}

/** Wings: the beat of the wings is the note. `swarm` is how many fly. */
function buzz({ beat = 190, long = 0.5, swarm = 1, dive = 0.2 }, r) {
  const n = Math.ceil(long * RATE), x = new Float32Array(n);
  for (let k = 0; k < swarm; k++) {
    const b = beat * (1 + (r() - 0.5) * 0.16), ph = r() * TAU, sway = 5 + r() * 8, late = swarm > 1 ? r() * 0.15 * long : 0;
    const w = saw(n, (t) => b * (1 + dive * Math.sin(Math.PI * (t / long)) + 0.03 * Math.sin(TAU * sway * t + ph)), r());
    add(x, shape(w, (t) => (0.75 + 0.25 * Math.sin(TAU * sway * 1.7 * t + ph)) * Math.sin(Math.PI * Math.max(0, Math.min(1, (t - late) / (long - late)))) ** 0.7));
  }
  return filter(filter(filter(x, "high", 220), "peak", beat * 5.2, 1.6, 9), "low", 5200);
}

/** A creature calls out. `from` and `to` in hertz; `mouth` opens from oo (0) to aa (1); `rough` adds a growl. */
function cry({ from = 520, to = 300, long = 0.28, mouth = 0.6, rough = 0.1, bend = 0.3, shake = 0 }, r) {
  const n = Math.ceil(long * RATE), pitch = (t) => from * (to / from) ** (t / long) * (1 + bend * Math.sin(Math.PI * Math.min(1, t / (long * 0.55))) * 0.5 + shake * Math.sin(TAU * 13 * t));
  const x = saw(n, (t) => pitch(t) * (1 + rough * 0.25 * (r() - 0.5)), r()); if (rough) shape(x, (t) => 1 - rough * 0.6 * (0.5 + 0.5 * Math.sin(TAU * (28 + 20 * rough) * t)));
  add(x, hiss(n, r), 0, 0.05 + rough * 0.25);
  const open = (t) => mouth * Math.sin(Math.PI * Math.min(1, 0.15 + (t / long) * 0.85)), big = (from / 520) ** 0.45, out = samples(long);
  add(out, filter(x, "band", (t) => (340 + 620 * open(t)) * big, 5)); add(out, filter(x, "band", (t) => (820 + 900 * open(t)) * big, 7), 0, 0.7); add(out, filter(x, "band", 2900 * big, 8), 0, 0.3); add(out, filter(x, "low", from * 1.2, 0.8), 0, 0.25);
  return shape(out, (t) => Math.min(1, t / 0.012) * Math.min(1, (long - t) / (long * 0.45)) ** 1.2);
}

/** Magic in the key of the game: grains of a soft instrument that climb or fall. */
function sparkle({ notes = "D6 F#6 A6 D7", with: name = "celesta", long = 0.6, count = 12, way = "up" }, r) {
  const tones = notes.trim().split(/\s+/).map(noteNumber), x = samples(long + 1.2);
  for (let i = 0; i < count; i++) { const k = i / Math.max(1, count - 1), at = way === "down" ? 1 - k : way === "free" ? r() : k; add(x, play(name, { note: tones[Math.min(tones.length - 1, Math.floor(at * tones.length))] + (r() < 0.2 ? 12 : 0), dur: 0.25, vel: 0.35 + r() * 0.5, r }).l, long * k + r() * 0.02, 0.8); }
  return x;
}

/** A breath of air or energy that swells and opens. */
function rise({ long = 0.6, from = 300, to = 3200, q = 1.6, fall = 0.25 }, r) {
  const top = long * (1 - fall);
  return shape(filter(hiss(Math.ceil(long * RATE), r), "band", (t) => from * (to / from) ** Math.min(1, t / top), q), (t) => (t < top ? (t / top) ** 1.8 : Math.max(0, 1 - (t - top) / (long - top)) ** 1.5));
}

/** The ground itself: a long low roll. */
function rumble({ long = 0.9, deep = 55 }, r) {
  return shape(filter(filter(hiss(Math.ceil(long * RATE), r), "low", deep * 2.4, 1.2), "low", deep * 4, 0.8), (t) => Math.min(1, t / 0.02) * Math.exp((-4 * t) / long) * (0.7 + 0.3 * Math.sin(TAU * 17 * t)));
}

/** Notes of an instrument: coins, buttons and rewards that belong to the music. "D5:0.1 A5:0.3" is note:seconds. */
function tune({ play: name = "marimba", notes, overlap = 0.25 }, r) {
  let at = 0; const out = samples(8); let end = 0;
  for (const token of notes.trim().split(/\s+/)) {
    const [names, secs = "0.2"] = token.split(":"), long = Number(secs);
    if (names !== "r") for (const one of names.split("+")) { const x = play(name, { note: noteNumber(one), dur: long + overlap, vel: 0.85, r }).l; add(out, x, at); end = Math.max(end, at + x.length / RATE); }
    at += long;
  }
  return out.slice(0, Math.ceil(Math.min(8, end) * RATE));
}

const LAYERS = { hit, swing, crack, thump, scatter, squelch, buzz, cry, sparkle, rise, rumble, tune };
export const LAYER_NAMES = Object.keys(LAYERS);

/** Adds the layers up. Each has `do`, its own words, and `at` (seconds), `gain`, `low`/`high` (cut what lies above or below). */
export function make(layers, seed) {
  const parts = layers.map((l, i) => {
    if (!LAYERS[l.do]) throw new Error(`no layer is called "${l.do}"; choose from ${LAYER_NAMES.join(", ")}`);
    let x = level(LAYERS[l.do](l, rng(seed + i * 7919)), 1);
    if (l.low) x = filter(x, "low", l.low); if (l.high) x = filter(x, "high", l.high);
    return [x, l.at ?? 0, l.gain ?? 0.7];
  });
  const out = new Float32Array(Math.ceil(Math.max(...parts.map(([x, at]) => at * RATE + x.length))));
  for (const [x, at, g] of parts) add(out, x, at, g);
  return out;
}
