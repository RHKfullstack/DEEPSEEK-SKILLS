// Owns the room and the level: places notes left and right, lets them ring in one space, brings every sound to the same
// loudness and writes the file. A loop is folded: what still rings at the end is heard at the start, so there is no seam.
import { RATE, add, filter, rng, seedOf } from "./dsp.mjs";
import { play } from "./instruments.mjs";
import { read } from "./score.mjs";
import { make } from "./effects.mjs";

const PLACE = { hat: 0.3, openhat: 0.3, shaker: -0.35, tambourine: 0.4, triangle: 0.5, woodblock: -0.4, templeblock: 0.35, rim: -0.2, clap: 0.1, conga: -0.3, bongo: 0.3, tom: 0.2, frame: -0.15, bells: 0.4, harp: -0.3, marimba: 0.28, kalimba: 0.22, glockenspiel: 0.35, celesta: 0.3, musicbox: 0.2, guitar: -0.25, ukulele: 0.25, lute: -0.2, banjo: 0.3, koto: -0.2, pizzicato: 0.2, flute: 0.08, ocarina: 0, panflute: -0.08, whistle: 0.05, clarinet: -0.12, violin: -0.15, cello: 0.18, horn: -0.2, brass: 0.2 };
const WEIGHT = { strings: 0.34, staccato: 0.4, choir: 0.36, brass: 0.36, horn: 0.4, accordion: 0.26, cello: 0.46, violin: 0.42, bass: 1, flute: 0.34, ocarina: 0.34, panflute: 0.36, whistle: 0.3, clarinet: 0.34, kick: 0.62, taiko: 0.66, bigdrum: 0.7, tom: 0.45, frame: 0.45, snare: 0.36, hat: 0.1, openhat: 0.12, shaker: 0.13, tambourine: 0.13, cymbal: 0.2, swell: 0.2, triangle: 0.1, brush: 0.14, rim: 0.16, clap: 0.2, woodblock: 0.18, templeblock: 0.2, bells: 0.1, conga: 0.3, bongo: 0.26, glockenspiel: 0.24, musicbox: 0.34, celesta: 0.34, bell: 0.28 };
const DRY = { kick: 0.05, bass: 0.06, hat: 0.1, shaker: 0.12 };

/** A room: eight echoes that feed each other and lose their brightness, as walls do. size 0 a small room, 1 a cathedral. */
export function room(l, r, { size = 0.4, bright = 0.5 }) {
  const n = l.length, outL = new Float32Array(n), outR = new Float32Array(n), seconds = 0.35 + size * size * 3.4 + size * 0.6;
  const long = [1423, 1637, 1873, 2069, 2311, 2549, 2801, 3089].map((d) => Math.round(d * (0.55 + size * 0.75))), lines = long.map((d) => new Float32Array(d)), at = long.map(() => 0), lost = long.map(() => 0);
  const keep = long.map((d) => 10 ** ((-3 * d) / (RATE * seconds))), dull = 0.62 - bright * 0.45, v = new Float32Array(8), early = Math.round(RATE * (0.008 + 0.022 * size));
  for (let i = 0; i < n; i++) {
    let sum = 0;
    for (let k = 0; k < 8; k++) { const x = lines[k][at[k]]; lost[k] = x * (1 - dull) + lost[k] * dull; v[k] = lost[k] * keep[k]; sum += v[k]; }
    const a = i >= early ? l[i - early] : 0, b = i >= early ? r[i - early] : 0;
    for (let k = 0; k < 8; k++) { lines[k][at[k]] = v[k] - sum * 0.25 + (k % 2 ? b : a) * 0.5; if (++at[k] === long[k]) at[k] = 0; }
    outL[i] = v[0] + v[2] - v[4] + v[6]; outR[i] = v[1] - v[3] + v[5] + v[7];
  }
  return [outL, outR];
}

/** Loudness as people hear it (ITU-R BS.1770), in LUFS. */
export function loudness(sides) {
  const heard = sides.map((x) => filter(filter(x, "shelf", 1682, 0.707, 4), "high", 38, 0.5)), n = heard[0].length, block = Math.min(n, Math.round(0.4 * RATE)), hop = Math.max(1, Math.round(block / 4)), powers = [];
  for (let i = 0; i + block <= n; i += hop) { let e = 0; for (const x of heard) for (let k = i; k < i + block; k += 1) e += x[k] * x[k]; powers.push(e / block); }
  const db = (p) => -0.691 + 10 * Math.log10(p + 1e-12), mean = (a) => a.reduce((s, p) => s + p, 0) / Math.max(1, a.length);
  const loud = powers.filter((p) => db(p) > -70), line = db(mean(loud)) - 10;
  return { whole: db(mean(loud.filter((p) => db(p) > line))), most: db(Math.max(1e-12, ...powers)) };
}

/** Soft against a ceiling of -1 dB: quiet parts are untouched, peaks are rounded. No memory, so a loop stays a loop. */
const round = (v) => { const a = Math.abs(v); return a < 0.6 ? v : Math.sign(v) * (0.6 + 0.29 * Math.tanh((a - 0.6) / 0.29)); };
function bring(sides, db, target) { const g = 10 ** ((target - db) / 20); for (const x of sides) for (let i = 0; i < x.length; i++) x[i] = round(x[i] * g); return sides; }

/** A piece of music as a seamless loop. */
export function song(piece, id, space) {
  const score = read(piece, id), beat = 60 / piece.tempo, n = Math.round(score.total * beat * RATE), tail = Math.round(6 * RATE), L = new Float32Array(n + tail), R = new Float32Array(n + tail), wetL = new Float32Array(n + tail), wetR = new Float32Array(n + tail), swing = piece.swing ?? 0;
  const put = (x, at, gain, pan, send) => {
    const a = Math.cos(((pan + 1) * Math.PI) / 4) * Math.SQRT2 * gain, b = Math.sin(((pan + 1) * Math.PI) / 4) * Math.SQRT2 * gain;
    add(L, x.l, at, a); add(R, x.r, at, b); add(wetL, x.l, at, a * send); add(wetR, x.r, at, b * send);
  };
  for (const e of score.events) {
    const r = rng(seedOf(`${id}|${e.key}|${e.at}|${e.note}`)), off = e.at % 1; // late off-beats are the swing; small errors of time and force are the hands
    const late = swing && Math.abs(off - 0.5) < 0.01 ? swing / 3 : 0, at = Math.max(0, (e.at + late) * beat + (r() - 0.5) * 0.012);
    put(play(e.play, { note: e.note, dur: e.long * beat, vel: Math.max(0.1, Math.min(1, e.vel * (0.93 + r() * 0.14))), r }), at, (WEIGHT[e.play] ?? 0.5) * e.gain, e.pan ?? PLACE[e.play] ?? 0, e.send ?? DRY[e.play] ?? 0.3);
  }
  for (const [i, b] of (piece.bed ?? []).entries()) { // the place itself: birds, leaves, a creak, scattered through the loop
    const r = rng(seedOf(`${id}|bed|${i}`)), seconds = n / RATE;
    for (let t = r() * b.every; t < seconds; t += b.every * (0.6 + r() * 0.8)) { const x = make(b.layers, seedOf(`${id}|bed|${i}|${t.toFixed(2)}`)); put({ l: x, r: x }, t, (b.gain ?? 0.1) * (0.6 + r() * 0.4), (r() - 0.5) * 1.6, 0.5); }
  }
  const [a, b] = room(wetL, wetR, space), wet = space.wet ?? 0.3;
  const sides = [[L, a], [R, b]].map(([dry, w]) => { add(dry, w, 0, wet * 2.2); for (let i = 0; i < tail; i++) dry[i % n] += dry[n + i]; return dry.slice(0, n); });
  return bring(sides, loudness(sides).whole, piece.loud ?? -16);
}

/** One sound effect, in the same room as the music but nearer. */
export function effect(sound, id, space) {
  const x = make(sound.layers, seedOf(id)), tail = Math.round((0.12 + (sound.room ?? 0.25) * 1.2) * RATE), l = new Float32Array(x.length + tail), r = new Float32Array(x.length + tail), near = rng(seedOf(`${id}|side`));
  add(l, x); add(r, x);
  const [a, b] = room(l, r, { ...space, size: Math.min(0.5, space.size ?? 0.4) }), wet = (sound.room ?? 0.25) * (0.9 + near() * 0.2);
  add(l, a, 0, wet * 1.6); add(r, b, 0, wet * 1.6);
  let end = l.length - 1; const still = 0.0012 * Math.max(...[l, r].map((s) => s.reduce((m, v) => Math.max(m, Math.abs(v)), 0)));
  while (end > 0 && Math.abs(l[end]) < still && Math.abs(r[end]) < still) end--;
  const cut = Math.min(l.length, end + 1), fade = Math.min(cut, Math.round(0.02 * RATE)), sides = [l.slice(0, cut), r.slice(0, cut)];
  for (const s of sides) for (let i = 0; i < fade; i++) s[cut - 1 - i] *= i / fade;
  return bring(sides, loudness(sides).most, sound.loud ?? -15);
}

export function wav(sides) {
  const n = sides[0].length, out = Buffer.alloc(44 + n * 4);
  out.write("RIFF", 0); out.writeUInt32LE(36 + n * 4, 4); out.write("WAVEfmt ", 8); out.writeUInt32LE(16, 16); out.writeUInt16LE(1, 20); out.writeUInt16LE(2, 22);
  out.writeUInt32LE(RATE, 24); out.writeUInt32LE(RATE * 4, 28); out.writeUInt16LE(4, 32); out.writeUInt16LE(16, 34); out.write("data", 36); out.writeUInt32LE(n * 4, 40);
  for (let i = 0; i < n; i++) for (let k = 0; k < 2; k++) out.writeInt16LE(Math.round(Math.max(-1, Math.min(1, sides[k][i])) * 32767), 44 + i * 4 + k * 2);
  return out;
}
