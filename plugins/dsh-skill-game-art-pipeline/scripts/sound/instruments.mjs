// Owns the instruments: each plays one note as its real counterpart makes it - a string that rings, a bar that is struck,
// a column of breath, a drum skin - and never as a bare electronic wave. play(name, note) gives { l, r }.
import { RATE, TAU, add, filter, heldEnv, hertz, hiss, level, modes, samples, saw, shape, strikeEnv, string } from "./dsp.mjs";

const both = (x) => ({ l: x, r: x });

// ---- struck bars: [times the note, strength, seconds] ---------------------------------------------------------------
const BARS = {
  marimba: { modes: [[1, 1, 0.9], [3.95, 0.28, 0.22], [9.6, 0.1, 0.07]], mallet: 900, knock: 0.25 },
  xylophone: { modes: [[1, 1, 0.45], [3, 0.4, 0.16], [6.1, 0.22, 0.08], [9.9, 0.08, 0.04]], mallet: 3200, knock: 0.35 },
  vibraphone: { modes: [[1, 1, 3.2], [4, 0.2, 1.1], [10.1, 0.06, 0.3]], mallet: 1500, knock: 0.08, tremolo: 4.6 },
  glockenspiel: { modes: [[1, 1, 1.8], [2.756, 0.35, 0.9], [5.404, 0.2, 0.4], [8.93, 0.1, 0.18]], mallet: 6500, knock: 0.12 },
  celesta: { modes: [[1, 1, 1.5], [2.0, 0.16, 0.9], [4.1, 0.16, 0.45], [7.9, 0.04, 0.2]], mallet: 2600, knock: 0.08 },
  musicbox: { modes: [[1, 1, 1.6], [2.01, 0.1, 0.8], [5.9, 0.2, 0.35], [11.2, 0.08, 0.12]], mallet: 5200, knock: 0.16 },
  kalimba: { modes: [[1, 1, 1.3], [2.0, 0.07, 0.5], [5.95, 0.16, 0.16], [9.2, 0.06, 0.07]], mallet: 1300, knock: 0.3 },
  bell: { modes: [[0.5, 0.35, 4.5], [1, 1, 3.4], [1.183, 0.5, 2.6], [1.506, 0.4, 2], [2, 0.5, 1.7], [2.514, 0.25, 1], [3.011, 0.2, 0.8], [4.17, 0.12, 0.5]], mallet: 2400, knock: 0.1 },
  steelpan: { modes: [[1, 1, 1.0], [2.0, 0.55, 0.7], [3.01, 0.25, 0.4], [4.03, 0.12, 0.2]], mallet: 1500, knock: 0.18 },
};

function bar(kind, { f, vel, r }) {
  const b = BARS[kind], long = Math.max(...b.modes.map((m) => m[2])) * Math.min(1.4, (523 / f) ** 0.35);
  const out = modes(b.modes.map(([k, g, t]) => [f * k * (1 + (r() - 0.5) * 0.0015), g * (k === 1 ? 1 : 0.35 + vel * 0.8), t * Math.min(1.5, (523 / f) ** 0.4)]), long * 0.9 + 0.1, r);
  const knock = shape(filter(hiss(Math.round(RATE * 0.03), r), "low", b.mallet * (0.6 + vel * 0.8)), strikeEnv(0.0006, 0.02));
  add(out, level(knock, b.knock * (0.5 + vel * 0.7)));
  if (b.tremolo) shape(out, (t) => 1 - 0.22 * (0.5 - 0.5 * Math.cos(TAU * b.tremolo * t)));
  return both(shape(out, (t) => Math.min(1, t / 0.0012)));
}

// ---- plucked strings ------------------------------------------------------------------------------------------------
const STRINGS = {
  harp: { ring: 2.6, bright: 0.62, pick: 0.32, body: [[190, 3], [420, 2]], free: 1.6 },
  guitar: { ring: 2.2, bright: 0.55, pick: 0.16, body: [[105, 5], [215, 4], [430, 2]], free: 0.25 },
  lute: { ring: 1.3, bright: 0.7, pick: 0.12, body: [[160, 4], [330, 3]], free: 0.35 },
  koto: { ring: 1.9, bright: 0.85, pick: 0.07, body: [[260, 3], [900, 3]], free: 0.8 },
  ukulele: { ring: 0.9, bright: 0.5, pick: 0.2, body: [[270, 5], [520, 3]], free: 0.2 },
  banjo: { ring: 0.6, bright: 0.95, pick: 0.08, body: [[380, 6], [780, 5]], free: 0.15 },
  pizzicato: { ring: 0.34, bright: 0.35, pick: 0.2, body: [[280, 5], [460, 4]], free: 0.1 },
  bass: { ring: 1.4, bright: 0.2, pick: 0.2, body: [[90, 4], [180, 3]], free: 0.08 },
};

function plucked(kind, { f, dur, vel, r }) {
  const s = STRINGS[kind], seconds = Math.min(dur + s.free, s.ring * 1.2) + 0.05;
  let x = string(f, seconds, { ...s, ring: s.ring * Math.min(1.5, (330 / f) ** 0.3) }, vel, r);
  for (const [at, db] of s.body) x = filter(x, "peak", at, 1.4, db);
  shape(x, (t) => Math.min(1, t / 0.0008) * (t < seconds - 0.12 ? 1 : Math.max(0, (seconds - t) / 0.12)));
  if (kind === "bass") add(x, shape(modes([[f, 0.5, 0.9]], seconds, r), (t) => Math.min(1, t / 0.006) * Math.max(0, Math.min(1, (seconds - t) / 0.1))));
  return both(x);
}

// ---- breath ---------------------------------------------------------------------------------------------------------
const PIPES = {
  flute: { parts: [1, 0.42, 0.2, 0.07, 0.03], air: 0.1, chiff: 0.28, attack: 0.055, shake: 5.2, deep: 0.006 },
  ocarina: { parts: [1, 0.1, 0.05], air: 0.06, chiff: 0.12, attack: 0.045, shake: 5, deep: 0.007 },
  panflute: { parts: [1, 0.12, 0.26, 0.04, 0.08], air: 0.26, chiff: 0.6, attack: 0.04, shake: 4.6, deep: 0.004 },
  whistle: { parts: [1, 0.25, 0.32, 0.12, 0.1, 0.05], air: 0.07, chiff: 0.25, attack: 0.025, shake: 5.6, deep: 0.008 },
  clarinet: { parts: [1, 0.05, 0.55, 0.06, 0.3, 0.05, 0.14, 0.03, 0.07], air: 0.025, chiff: 0.05, attack: 0.05, shake: 0, deep: 0 },
};

function breath(kind, { f, dur, vel, r }) {
  const p = PIPES[kind], release = 0.09, n = Math.ceil((dur + release) * RATE), x = new Float32Array(n), phase = p.parts.map(() => r());
  const drift = r() * 6, env = heldEnv(p.attack * (1.35 - vel * 0.5), dur, release);
  let turn = 0;
  for (let i = 0; i < n; i++) {
    const t = i / RATE, late = Math.min(1, Math.max(0, (t - 0.22) / 0.3)), sway = Math.sin(TAU * p.shake * t + drift);
    turn += (f * (1 - 0.018 * Math.exp(-t / 0.025) + p.deep * late * sway)) / RATE;
    const e = env(t), press = e * (0.94 + 0.06 * late * sway);
    let v = 0;
    for (let k = 0; k < p.parts.length; k++) if (f * (k + 1) < 16000) v += p.parts[k] * (k ? press ** (0.6 * k) * (0.5 + vel * 0.6) : 1) * Math.sin(TAU * ((k + 1) * turn + phase[k]));
    x[i] = v * press;
  }
  const air = hiss(n, r), near = filter(air, "band", f * 2, 1.2), high = filter(air, "band", Math.min(9000, f * 5), 0.8);
  for (let i = 0; i < n; i++) { const t = i / RATE; x[i] += (near[i] + high[i] * 0.6) * (p.air * env(t) + p.chiff * vel * Math.min(1, t / 0.008) * Math.exp(-t / 0.03)); }
  return both(x);
}

// ---- bows, brass and voices: many players at once, each a little different --------------------------------------------
const CHOIRS = {
  strings: { players: 7, spread: 0.0045, attack: 0.16, release: 0.4, open: 2600, shake: 5.4, deep: 0.0035, body: [[290, 1, 3], [520, 1, 2], [1250, 1, -3], [2900, 1, 2]], wide: 0.85, air: 0.012 },
  staccato: { players: 6, spread: 0.004, attack: 0.018, release: 0.12, open: 3600, shake: 0, deep: 0, body: [[290, 1, 3], [520, 1, 3], [2600, 1, 3]], wide: 0.8, air: 0.05 },
  cello: { players: 2, spread: 0.0016, attack: 0.09, release: 0.22, open: 1900, shake: 5, deep: 0.005, body: [[175, 1.2, 5], [400, 1.2, 4], [1100, 1, -2]], wide: 0.2, air: 0.015 },
  violin: { players: 2, spread: 0.0014, attack: 0.07, release: 0.18, open: 4200, shake: 5.8, deep: 0.0065, body: [[290, 1.4, 4], [480, 1.4, 5], [2700, 1, 5]], wide: 0.25, air: 0.02 },
  horn: { players: 3, spread: 0.0018, attack: 0.07, release: 0.2, open: 950, blown: 2.2, shake: 0, deep: 0, body: [[340, 1, 4], [750, 1, 2]], wide: 0.35, air: 0.005 },
  brass: { players: 4, spread: 0.0026, attack: 0.035, release: 0.14, open: 1900, blown: 2.6, shake: 0, deep: 0, body: [[520, 1, 3], [1300, 1, 4]], wide: 0.6, air: 0.006 },
  choir: { players: 7, spread: 0.006, attack: 0.22, release: 0.5, open: 5000, shake: 5.1, deep: 0.006, mouth: [[660, 9, 1], [1120, 10, 0.5], [2750, 14, 0.22], [3400, 14, 0.12]], wide: 0.9, air: 0.03 },
  accordion: { players: 3, spread: 0.003, attack: 0.04, release: 0.08, open: 4200, shake: 0, deep: 0, body: [[700, 1, 3], [1600, 1, 3]], wide: 0.4, air: 0.004 },
};

function ensemble(kind, { f, dur, vel, r }) {
  const c = CHOIRS[kind], n = Math.ceil((dur + c.release) * RATE), l = new Float32Array(n), right = new Float32Array(n), env = heldEnv(c.attack * (1.3 - 0.5 * vel), dur, c.release);
  for (let p = 0; p < c.players; p++) {
    const off = 1 + (c.players > 1 ? (p / (c.players - 1) - 0.5) * 2 * c.spread : 0) + (r() - 0.5) * c.spread * 0.4, ph = r() * TAU, speed = c.shake * (0.92 + r() * 0.16), slow = 0.3 + r() * 0.5, place = 0.5 + (c.players > 1 ? ((p * 2) % c.players) / (c.players - 1) - 0.5 : 0) * c.wide, late = r() * 0.02;
    const x = saw(n, (t) => f * off * (1 + c.deep * Math.min(1, t / 0.5) * Math.sin(TAU * speed * t + ph) + 0.0009 * Math.sin(TAU * slow * t + ph) - (c.blown ? 0.02 * Math.exp(-t / 0.03) : 0)), r());
    shape(x, (t) => env(Math.max(0, t - late)));
    add(l, x, 0, Math.cos((place * Math.PI) / 2)); add(right, x, 0, Math.sin((place * Math.PI) / 2));
  }
  const open = (t) => c.open * (0.45 + 0.75 * vel) * (c.blown ? 0.4 + c.blown * 0.45 * env(t) * vel : 0.55 + 0.45 * env(t)) + f * 1.5;
  return Object.fromEntries([["l", l], ["r", right]].map(([side, x]) => {
    add(x, shape(filter(hiss(n, r), "band", 2400, 0.6), env), 0, c.air * c.players * 0.5);
    let y = filter(filter(x, "low", open, 0.75), "low", open, 0.55);
    if (c.mouth) { const sum = new Float32Array(n); for (const [at, q, g] of c.mouth) add(sum, filter(y, "band", at * (f > 400 ? 1.1 : 1), q), 0, g * 2.4); add(sum, filter(y, "low", f * 1.4, 0.7), 0, 0.4); y = sum; }
    else for (const [at, q, db] of c.body) y = filter(y, "peak", at, q, db);
    return [side, shape(filter(y, "high", Math.max(40, f * 0.5)), () => 1 / Math.sqrt(c.players))];
  }));
}

// ---- drums: a skin has modes of its own, and its pitch falls while it calms down ----------------------------------------
const SKIN = [[1, 1], [1.593, 0.6], [2.135, 0.4], [2.295, 0.3], [2.653, 0.22], [2.917, 0.18], [3.5, 0.1], [4.06, 0.07]];

function skin(f, fade, seconds, fall, vel, r) {
  const n = Math.ceil(seconds * RATE), out = new Float32Array(n);
  for (const [k, g] of SKIN) {
    const life = (fade / k ** 0.8) * (0.94 + r() * 0.12); let p = 0;
    for (let i = 0; i < n; i++) { const t = i / RATE; p += (f * k * (1 + fall * Math.exp(-t / 0.035))) / RATE; out[i] += g * (k === 1 ? 1 : 0.4 + vel * 0.7) * Math.sin(TAU * p) * Math.exp((-6.9 * t) / life); }
  }
  return out;
}
const burst = (seconds, type, f, q, attack, fade, r) => shape(filter(hiss(Math.ceil(seconds * RATE), r), type, f, q), strikeEnv(attack, fade));
const jingle = (count, low, high, fade, r) => modes(Array.from({ length: count }, () => [low + r() * (high - low), 0.3 + r() * 0.7, fade * (0.5 + r())]), fade * 1.4, r);

const DRUMS = {
  kick: (v, r) => { const x = skin(52, 0.42, 0.5, 1.6, v * 0.3, r); return add(x, burst(0.02, "low", 3500, 0.7, 0.0005, 0.012, r), 0, 0.5 * v); },
  taiko: (v, r) => { const x = skin(64, 1.1, 1.3, 0.5, v, r); add(x, burst(0.25, "low", 600 + 900 * v, 0.7, 0.001, 0.13, r), 0, 1.4 * v); return add(x, burst(0.03, "band", 2200, 0.8, 0.0005, 0.02, r), 0, 0.5 * v); },
  bigdrum: (v, r) => { const x = skin(43, 2, 2.2, 0.35, v * 0.7, r); return add(x, burst(0.4, "low", 420, 0.7, 0.002, 0.25, r), 0, 1.5 * v); },
  tom: (v, r) => { const x = skin(112, 0.55, 0.7, 0.35, v, r); return add(x, burst(0.06, "band", 1600, 0.8, 0.0005, 0.03, r), 0, 0.5 * v); },
  frame: (v, r) => { const x = skin(98, 0.5, 0.6, 0.25, v, r); add(x, burst(0.12, "band", 900, 0.8, 0.001, 0.07, r), 0, 0.8 * v); return add(x, burst(0.02, "high", 3000, 0.7, 0.0004, 0.012, r), 0, 0.35 * v); },
  conga: (v, r) => { const x = skin(196, 0.36, 0.45, 0.12, v, r); return add(x, burst(0.03, "band", 2400, 1, 0.0004, 0.016, r), 0, 0.7 * v); },
  bongo: (v, r) => { const x = skin(392, 0.2, 0.28, 0.1, v, r); return add(x, burst(0.02, "band", 3200, 1, 0.0003, 0.012, r), 0, 0.6 * v); },
  snare: (v, r) => { const x = skin(186, 0.16, 0.35, 0.3, v, r); add(x, burst(0.3, "band", 3800, 0.5, 0.0006, 0.17, r), 0, 1.7 * v); return add(x, burst(0.015, "high", 5000, 0.7, 0.0003, 0.008, r), 0, 0.6 * v); },
  brush: (v, r) => burst(0.28, "band", 4200, 0.4, 0.03, 0.2, r),
  rim: (v, r) => add(modes([[820, 1, 0.05], [1720, 0.7, 0.04], [2950, 0.4, 0.02]], 0.1, r), burst(0.01, "high", 4000, 0.7, 0.0003, 0.006, r), 0, 0.5),
  clap: (v, r) => { const x = samples(0.3); for (const at of [0, 0.011, 0.023, 0.034]) add(x, burst(0.2, "band", 1250 + r() * 300, 1.1, 0.0005, at > 0.03 ? 0.15 : 0.018, r), at, 1); return x; },
  woodblock: (v, r) => modes([[1180, 1, 0.07], [1900, 0.5, 0.045], [3480, 0.25, 0.02]], 0.14, r),
  templeblock: (v, r) => modes([[560, 1, 0.11], [1130, 0.4, 0.06], [2260, 0.15, 0.03]], 0.2, r),
  shaker: (v, r) => { const n = hiss(Math.ceil(0.13 * RATE), r); return shape(filter(filter(n, "high", 5200), "low", 11000), (t) => Math.exp(-(((t - 0.035) / 0.022) ** 2)) + 0.35 * Math.exp(-(((t - 0.09) / 0.016) ** 2))); },
  tambourine: (v, r) => { const x = jingle(14, 5200, 11500, 0.22, r); add(x, burst(0.05, "high", 6000, 0.7, 0.0005, 0.03, r), 0, 2); return x; },
  triangle: (v, r) => modes([[1580, 0.25, 1.6], [3270, 1, 1.8], [5120, 0.8, 1.4], [7440, 0.5, 1], [9630, 0.35, 0.7]], 1.8, r),
  hat: (v, r) => filter(add(burst(0.08, "high", 7500, 0.7, 0.0004, 0.05, r), jingle(9, 5200, 13000, 0.05, r), 0, 0.12), "high", 6000),
  openhat: (v, r) => filter(add(burst(0.45, "high", 6800, 0.7, 0.0006, 0.36, r), jingle(12, 4800, 12500, 0.3, r), 0, 0.1), "high", 5000),
  cymbal: (v, r) => add(burst(2.4, "high", 3800, 0.6, 0.002, 1.9, r), jingle(36, 900, 11500, 1.6, r), 0, 0.1),
  swell: (v, r) => shape(add(filter(hiss(Math.ceil(1.6 * RATE), r), "high", 3200, 0.6), jingle(24, 1200, 9000, 1.6, r), 0, 0.05), (t) => (t / 1.45) ** 2.4 * Math.max(0, Math.min(1, (1.6 - t) / 0.12))),
  bells: (v, r) => { const x = samples(0.5); for (let i = 0; i < 5; i++) add(x, jingle(6, 3600, 8200, 0.25, r), r() * 0.05, 0.6); return x; },
};

export const TUNED = [...Object.keys(BARS), ...Object.keys(STRINGS), ...Object.keys(PIPES), ...Object.keys(CHOIRS)];
export const DRUM_NAMES = Object.keys(DRUMS);

/** One note of a tuned instrument, or one stroke of a drum, at about the same loudness for every instrument. */
export function play(name, { note = 60, dur = 0.5, vel = 0.8, r }) {
  if (DRUMS[name]) return both(shape(level(DRUMS[name](vel, r), 0.9), () => vel ** 1.3));
  const one = { f: hertz(note), dur, vel, r };
  const out = BARS[name] ? bar(name, one) : STRINGS[name] ? plucked(name, one) : PIPES[name] ? breath(name, one) : CHOIRS[name] ? ensemble(name, one) : null;
  if (!out) throw new Error(`no instrument is called "${name}"; choose from ${[...TUNED, ...DRUM_NAMES].join(", ")}`);
  const peak = Math.max(0.001, ...[out.l, out.r].map((x) => x.reduce((m, v) => Math.max(m, Math.abs(v)), 0)));
  const gain = (0.6 * vel ** 1.2) / peak, sides = out.l === out.r ? [out.l] : [out.l, out.r];
  for (const x of sides) for (let i = 0; i < x.length; i++) x[i] *= gain;
  return out;
}
