#!/usr/bin/env node
// Owns procedural game audio: sound effects and looping music synthesized from oscillators, noise
// and envelopes, written as 16-bit WAV and, when ffmpeg is on PATH, encoded to OGG and MP3.
// The same arguments always give the same bytes, so the inventory can record the command as the
// asset's generator.
//
// Usage:
//   node make-audio.mjs --sfx <preset> --out <file.wav> [--seed 1] [--formats wav|ogg,mp3]
//   node make-audio.mjs --music <mood> --out <file.wav> [--bars 8] [--bpm N] [--seed 1] [--formats ogg,mp3]
//   node make-audio.mjs --list
// Presets: click hit crit death coin levelup skill heal whoosh. Moods: town battle boss menu.
// Exit: 0 written, 2 usage error, 3 ffmpeg failed.

import { mkdirSync, writeFileSync, rmSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { spawnSync } from "node:child_process";

const RATE = 44100;
const TAU = Math.PI * 2;

// ---- primitives -------------------------------------------------------------------------------

function rng(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const midi = (n) => 440 * 2 ** ((n - 69) / 12);
const wave = {
  sine: (p) => Math.sin(p * TAU),
  triangle: (p) => 1 - 4 * Math.abs((p % 1) - 0.5),
  square: (p) => ((p % 1) < 0.5 ? 1 : -1) * 0.6,
  pulse: (p) => ((p % 1) < 0.25 ? 1 : -1) * 0.5,
  saw: (p) => (2 * (p % 1) - 1) * 0.6,
};

/** Adds a tone into buf: frequency may glide from f0 to f1; attack/decay/sustain/release envelope. */
function tone(buf, { at, dur, f0, f1 = f0, shape = "sine", gain = 0.5, attack = 0.005, release = 0.05, vibrato = 0 }) {
  const start = Math.floor(at * RATE);
  const n = Math.floor(dur * RATE);
  let phase = 0;
  for (let i = 0; i < n && start + i < buf.length; i++) {
    const t = i / RATE;
    const k = i / n;
    const f = f0 * (f1 / f0) ** k * (1 + vibrato * Math.sin(t * TAU * 6));
    phase += f / RATE;
    const env = Math.min(1, t / attack) * Math.min(1, (dur - t) / release);
    buf[start + i] += wave[shape](phase) * gain * Math.max(0, env);
  }
}

/** Adds low-passed noise into buf; `cutoff` 0..1 (one-pole smoothing), decaying with `decay` seconds. */
function noise(buf, { at, dur, gain = 0.4, cutoff = 0.3, decay = dur, r }) {
  const start = Math.floor(at * RATE);
  const n = Math.floor(dur * RATE);
  let y = 0;
  for (let i = 0; i < n && start + i < buf.length; i++) {
    const t = i / RATE;
    y += cutoff * (r() * 2 - 1 - y);
    const env = Math.exp(-t / decay) * Math.min(1, (dur - t) / 0.01);
    buf[start + i] += y * gain * env;
  }
}

function normalize(buf, peak = 0.89) {
  let max = 0;
  for (const v of buf) max = Math.max(max, Math.abs(v));
  if (max > 0) for (let i = 0; i < buf.length; i++) buf[i] = (buf[i] / max) * peak;
  return buf;
}

function wav(buf) {
  const out = Buffer.alloc(44 + buf.length * 2);
  out.write("RIFF", 0);
  out.writeUInt32LE(36 + buf.length * 2, 4);
  out.write("WAVEfmt ", 8);
  out.writeUInt32LE(16, 16);
  out.writeUInt16LE(1, 20);
  out.writeUInt16LE(1, 22);
  out.writeUInt32LE(RATE, 24);
  out.writeUInt32LE(RATE * 2, 28);
  out.writeUInt16LE(2, 32);
  out.writeUInt16LE(16, 34);
  out.write("data", 36);
  out.writeUInt32LE(buf.length * 2, 40);
  for (let i = 0; i < buf.length; i++) out.writeInt16LE(Math.round(Math.max(-1, Math.min(1, buf[i])) * 32767), 44 + i * 2);
  return out;
}

// ---- sound effects ----------------------------------------------------------------------------

const SFX = {
  click: (b) => tone(b, { at: 0, dur: 0.06, f0: 1400, f1: 900, shape: "triangle", gain: 0.6, release: 0.04 }),
  hit: (b, r) => {
    noise(b, { at: 0, dur: 0.16, gain: 0.7, cutoff: 0.25, decay: 0.05, r });
    tone(b, { at: 0, dur: 0.18, f0: 190, f1: 55, shape: "sine", gain: 0.8, release: 0.08 });
  },
  crit: (b, r) => {
    SFX.hit(b, r);
    tone(b, { at: 0.03, dur: 0.32, f0: 880, f1: 860, shape: "square", gain: 0.25, release: 0.25 });
    tone(b, { at: 0.03, dur: 0.32, f0: 1320, f1: 1300, shape: "sine", gain: 0.25, release: 0.25 });
  },
  death: (b, r) => {
    tone(b, { at: 0, dur: 0.6, f0: 420, f1: 70, shape: "saw", gain: 0.5, release: 0.3 });
    noise(b, { at: 0.05, dur: 0.5, gain: 0.35, cutoff: 0.15, decay: 0.25, r });
  },
  coin: (b) => {
    tone(b, { at: 0, dur: 0.08, f0: midi(83), shape: "square", gain: 0.4, release: 0.02 });
    tone(b, { at: 0.07, dur: 0.22, f0: midi(88), shape: "square", gain: 0.4, release: 0.18 });
  },
  levelup: (b) => [72, 76, 79, 84].forEach((n, i) => tone(b, { at: i * 0.09, dur: i === 3 ? 0.4 : 0.12, f0: midi(n), shape: "pulse", gain: 0.45, release: i === 3 ? 0.3 : 0.05 })),
  skill: (b, r) => {
    tone(b, { at: 0, dur: 0.45, f0: 300, f1: 1200, shape: "triangle", gain: 0.5, release: 0.15, vibrato: 0.01 });
    noise(b, { at: 0.1, dur: 0.35, gain: 0.15, cutoff: 0.6, decay: 0.2, r });
  },
  heal: (b) => [67, 71, 74, 79].forEach((n, i) => tone(b, { at: i * 0.1, dur: 0.3, f0: midi(n), shape: "triangle", gain: 0.4, attack: 0.03, release: 0.2, vibrato: 0.006 })),
  whoosh: (b, r) => noise(b, { at: 0, dur: 0.35, gain: 0.6, cutoff: 0.08, decay: 0.35, r }),
};
const SFX_LEN = { click: 0.08, hit: 0.2, crit: 0.4, death: 0.65, coin: 0.3, levelup: 0.7, skill: 0.5, heal: 0.75, whoosh: 0.38 };

function makeSfx(preset, seed) {
  const buf = new Float32Array(Math.ceil(SFX_LEN[preset] * RATE));
  SFX[preset](buf, rng(seed));
  return normalize(buf);
}

// ---- music ------------------------------------------------------------------------------------

const MOODS = {
  town: { bpm: 96, root: 60, scale: [0, 2, 4, 5, 7, 9, 11], chords: [0, 4, 5, 3], lead: "pulse", drums: "soft" },
  battle: { bpm: 132, root: 57, scale: [0, 2, 3, 5, 7, 8, 10], chords: [0, 5, 2, 6], lead: "square", drums: "drive" },
  boss: { bpm: 140, root: 52, scale: [0, 1, 3, 5, 7, 8, 10], chords: [0, 1, 5, 4], lead: "saw", drums: "heavy" },
  menu: { bpm: 80, root: 62, scale: [0, 2, 4, 5, 7, 9, 11], chords: [0, 3, 5, 4], lead: "triangle", drums: "none" },
};

/** Notes of the triad on scale degree d, as MIDI numbers around the mood's root. */
function triad(m, d) {
  const at = (k) => m.root + m.scale[k % 7] + 12 * Math.floor(k / 7);
  return [at(d), at(d + 2), at(d + 4)];
}

function makeMusic(mood, { bars = 8, bpm, seed }) {
  const m = MOODS[mood];
  const beat = 60 / (bpm || m.bpm);
  const total = Math.round(bars * 4 * beat * RATE);
  const buf = new Float32Array(total);
  const r = rng(seed);
  const end = total / RATE;
  for (let bar = 0; bar < bars; bar++) {
    const chord = triad(m, m.chords[bar % m.chords.length]);
    const t0 = bar * 4 * beat;
    // pad: the chord held for the bar, soft attack, released before the bar line
    for (const n of chord) tone(buf, { at: t0, dur: 4 * beat - 0.01, f0: midi(n), shape: "triangle", gain: 0.12, attack: 0.15, release: 0.3 });
    // bass: root on every beat, an octave jump on beat 3
    for (let b = 0; b < 4; b++) tone(buf, { at: t0 + b * beat, dur: beat * 0.9, f0: midi(chord[0] - 24 + (b === 2 ? 12 : 0)), shape: m.drums === "heavy" ? "saw" : "triangle", gain: 0.35, release: 0.08 });
    // lead: eighth-note melody on chord and scale tones, with rests
    for (let e = 0; e < 8; e++) {
      if (r() < (m.drums === "none" ? 0.45 : 0.25)) continue;
      const pool = r() < 0.7 ? chord : chord.map((n) => n + 2);
      const n = pool[Math.floor(r() * pool.length)] + 12;
      tone(buf, { at: t0 + e * beat * 0.5, dur: beat * 0.45, f0: midi(n), shape: m.lead, gain: 0.16, release: 0.06, vibrato: 0.004 });
    }
    // drums
    if (m.drums !== "none") {
      for (let b = 0; b < 4; b++) {
        const t = t0 + b * beat;
        if (b % 2 === 0 || m.drums === "heavy") tone(buf, { at: t, dur: 0.16, f0: 150, f1: 45, gain: m.drums === "soft" ? 0.35 : 0.6, release: 0.08 });
        if (b % 2 === 1 && m.drums !== "soft") noise(buf, { at: t, dur: 0.14, gain: 0.35, cutoff: 0.5, decay: 0.05, r });
        for (let h = 0; h < 2; h++) noise(buf, { at: t + h * beat * 0.5, dur: 0.04, gain: m.drums === "soft" ? 0.06 : 0.12, cutoff: 0.95, decay: 0.015, r });
      }
    }
  }
  // the loop point is exact: nothing rings past the last sample, so a short fade keeps it click-free
  const fade = Math.floor(0.004 * RATE);
  for (let i = 0; i < fade; i++) {
    buf[i] *= i / fade;
    buf[total - 1 - i] *= i / fade;
  }
  if (end <= 0) throw new Error("empty loop");
  return normalize(buf, 0.85);
}

// ---- command line -----------------------------------------------------------------------------

function parse(argv) {
  const a = { seed: 1, bars: 8, bpm: 0, formats: "wav" };
  for (let i = 0; i < argv.length; i++) {
    const k = argv[i];
    if (k === "--list") a.list = true;
    else if (["--sfx", "--music", "--out", "--formats"].includes(k)) a[k.slice(2)] = argv[++i];
    else if (["--seed", "--bars", "--bpm"].includes(k)) a[k.slice(2)] = Number(argv[++i]);
    else return { error: `unknown argument ${k}` };
  }
  if (a.list) return a;
  if (!a.out || !/\.wav$/i.test(a.out)) return { error: "--out <file.wav> is required" };
  if (!!a.sfx === !!a.music) return { error: "give exactly one of --sfx <preset> or --music <mood>" };
  if (a.sfx && !SFX[a.sfx]) return { error: `unknown sfx preset "${a.sfx}"; one of ${Object.keys(SFX).join(", ")}` };
  if (a.music && !MOODS[a.music]) return { error: `unknown mood "${a.music}"; one of ${Object.keys(MOODS).join(", ")}` };
  if (!Number.isInteger(a.seed) || !Number.isInteger(a.bars) || a.bars < 2 || a.bars > 64) return { error: "--seed is an integer, --bars 2 to 64" };
  return a;
}

function main() {
  const a = parse(process.argv.slice(2));
  if (a.error) {
    console.error(`make-audio: ${a.error}`);
    process.exit(2);
  }
  if (a.list) {
    console.log(`sfx: ${Object.keys(SFX).join(" ")}\nmusic: ${Object.keys(MOODS).join(" ")}`);
    return;
  }
  const buf = a.sfx ? makeSfx(a.sfx, a.seed) : makeMusic(a.music, a);
  const out = resolve(a.out);
  mkdirSync(dirname(out), { recursive: true });
  writeFileSync(out, wav(buf));
  const written = [out];
  const formats = a.formats.split(",").map((f) => f.trim().toLowerCase());
  for (const f of formats.filter((x) => x !== "wav")) {
    const codec = { ogg: ["-c:a", "libvorbis", "-q:a", "5"], mp3: ["-c:a", "libmp3lame", "-q:a", "3"] }[f];
    if (!codec) {
      console.error(`make-audio: unknown format "${f}" (wav, ogg, mp3)`);
      process.exit(2);
    }
    const target = out.replace(/\.wav$/i, `.${f}`);
    const run = spawnSync("ffmpeg", ["-hide_banner", "-loglevel", "error", "-y", "-i", out, ...codec, target], { encoding: "utf8" });
    if (run.status !== 0) {
      console.error(`make-audio: ffmpeg could not write ${target}: ${(run.stderr || run.error?.message || "").trim()}`);
      process.exit(3);
    }
    written.push(target);
  }
  if (!formats.includes("wav")) {
    rmSync(out);
    written.shift();
  }
  console.log(`MAKE-AUDIO ${a.sfx ? `sfx=${a.sfx}` : `music=${a.music} bars=${a.bars}`} seconds=${(buf.length / RATE).toFixed(2)} -> ${written.join(", ")}`);
}

main();
