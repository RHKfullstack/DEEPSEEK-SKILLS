// Owns the small tools every sound is made with: random numbers that repeat, filters, envelopes, and adding one sound
// to another. Everything is a Float32Array at RATE samples a second.

export const RATE = 44100;
export const TAU = Math.PI * 2;
export const hertz = (n) => 440 * 2 ** ((n - 69) / 12);

export function rng(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** A number from a text, so a sound keeps its own luck when another one is added to the list. */
export function seedOf(text) {
  let h = 2166136261;
  for (const c of text) h = Math.imul(h ^ c.charCodeAt(0), 16777619);
  return h >>> 0;
}

export const samples = (seconds) => new Float32Array(Math.max(1, Math.ceil(seconds * RATE)));

export function hiss(n, r) {
  const out = new Float32Array(n);
  for (let i = 0; i < n; i++) out[i] = r() * 2 - 1;
  return out;
}

/** A two-pole filter. `freq` may be a number or a function of time in seconds. Types: low, high, band, peak, shelf (all above `freq`). */
export function filter(x, type, freq, q = 0.707, gainDb = 0) {
  const out = new Float32Array(x.length);
  let b0 = 1, b1 = 0, b2 = 0, a1 = 0, a2 = 0, x1 = 0, x2 = 0, y1 = 0, y2 = 0;
  const moving = typeof freq === "function";
  const A = 10 ** (gainDb / 40);
  for (let i = 0; i < x.length; i++) {
    if (i === 0 || (moving && i % 32 === 0)) {
      const f = Math.min(RATE * 0.45, Math.max(15, moving ? freq(i / RATE) : freq));
      const w = (TAU * f) / RATE, c = Math.cos(w), al = Math.sin(w) / (2 * q);
      let a0 = 1 + al;
      if (type === "low") { b1 = 1 - c; b0 = b2 = b1 / 2; }
      else if (type === "high") { b1 = -(1 + c); b0 = b2 = -b1 / 2; }
      else if (type === "band") { b0 = al; b1 = 0; b2 = -al; }
      else if (type === "shelf") { const k = 2 * Math.sqrt(A) * al; b0 = A * (A + 1 + (A - 1) * c + k); b1 = -2 * A * (A - 1 + (A + 1) * c); b2 = A * (A + 1 + (A - 1) * c - k); a0 = A + 1 - (A - 1) * c + k; a1 = 2 * (A - 1 - (A + 1) * c); a2 = A + 1 - (A - 1) * c - k; }
      else { a0 = 1 + al / A; b0 = 1 + al * A; b1 = -2 * c; b2 = 1 - al * A; }
      if (type !== "shelf") { a1 = -2 * c; a2 = type === "peak" ? 1 - al / A : 1 - al; }
      b0 /= a0; b1 /= a0; b2 /= a0; a1 /= a0; a2 /= a0;
    }
    const y = b0 * x[i] + b1 * x1 + b2 * x2 - a1 * y1 - a2 * y2;
    x2 = x1; x1 = x[i]; y2 = y1; y1 = y;
    out[i] = y;
  }
  return out;
}

/** Shapes a sound in place: level is a function of time in seconds. */
export function shape(x, level) {
  for (let i = 0; i < x.length; i++) x[i] *= level(i / RATE);
  return x;
}

/** Up in `attack`, then falling to a thousandth in `decay` seconds. */
export const strikeEnv = (attack, decay) => (t) => Math.min(1, t / Math.max(1e-4, attack)) * Math.exp((-6.9 * Math.max(0, t - attack)) / decay);
/** Up, held until `hold`, then down in `release`. */
export const heldEnv = (attack, hold, release) => (t) => {
  const up = Math.min(1, t / attack), down = t < hold ? 1 : Math.max(0, 1 - (t - hold) / release);
  return Math.sin((up * Math.PI) / 2) ** 2 * down * down;
};

export function add(to, x, at = 0, gain = 1) {
  const from = Math.round(at * RATE);
  for (let i = Math.max(0, -from); i < x.length && from + i < to.length; i++) to[from + i] += x[i] * gain;
  return to;
}

/** A vibrating body: each mode is [frequency, strength, seconds to fade]. A blow excites them all at once. */
export function modes(list, seconds, r) {
  const out = samples(seconds);
  for (const [f, g, fade] of list) {
    if (f > RATE * 0.45) continue;
    const w = (TAU * f) / RATE, k = 10 ** (-3 / (Math.max(0.01, fade) * RATE)), c = 2 * k * Math.cos(w), k2 = k * k;
    let y1 = Math.sin(r() * 0.04) * g, y2 = y1 * Math.cos(w) - g * Math.sin(w);      // starts near zero, so the blow does not click
    for (let i = 0; i < out.length; i++) { const y = c * y1 - k2 * y2; y2 = y1; y1 = y; out[i] += y; }
  }
  return out;
}

/** A string that is plucked: a burst of noise that runs round a loop as long as the note, and loses its edge on the way. */
export function string(f, seconds, { ring = 2, bright = 0.5, pick = 0.2 }, vel, r) {
  const out = samples(seconds), period = RATE / f, loss = 10 ** (-3 / (ring * f)), soft = 0.5 - bright * 0.42;
  const size = Math.ceil(period) + 4;
  let burst = filter(hiss(size, r), "low", 500 + 9000 * bright * (0.35 + vel * 0.65));
  const comb = Math.max(1, Math.round(pick * period));
  burst = burst.map((v, i) => v - burst[(i - comb + size) % size] * 0.9);
  const delay = period - soft - 1, whole = Math.floor(delay), part = delay - whole, all = (1 - part) / (1 + part);
  let at = 0, last = 0, px = 0, py = 0;
  const gap = Math.max(1, whole + 1), run = new Float32Array(gap);
  for (let i = 0; i < gap; i++) run[i] = burst[i % size];
  for (let i = 0; i < out.length; i++) {
    const x = run[at];
    const damped = (x * (1 - soft) + last * soft) * loss; last = x;
    const y = all * damped + px - all * py; px = damped; py = y;      // an all-pass tunes the loop between two samples
    run[at] = y; at = (at + 1) % gap;
    out[i] = x;
  }
  return out;
}

/** A saw wave without the harsh mirror tones of a plain one. `freq` is a function of time. */
export function saw(n, freq, phase = 0) {
  const out = new Float32Array(n);
  let p = phase;
  for (let i = 0; i < n; i++) {
    const d = freq(i / RATE) / RATE;
    p += d; if (p >= 1) p -= 1;
    let v = 2 * p - 1;
    if (p < d) { const t = p / d; v -= t + t - t * t - 1; } else if (p > 1 - d) { const t = (p - 1) / d; v -= t * t + t + t + 1; }
    out[i] = v;
  }
  return out;
}

export const peakOf = (x) => x.reduce((m, v) => Math.max(m, Math.abs(v)), 0);
export function level(x, peak) {
  const m = peakOf(x);
  if (m > 0) for (let i = 0; i < x.length; i++) x[i] *= peak / m;
  return x;
}
