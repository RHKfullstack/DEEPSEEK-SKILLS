// Owns the written music: note names, chord names and rhythms become a list of notes with a time. A mistake in the score
// is an error with the bar it is in, never a silent wrong note.

const STEP = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 };
const CHORDS = { "": [0, 4, 7], m: [0, 3, 7], 7: [0, 4, 7, 10], maj7: [0, 4, 7, 11], m7: [0, 3, 7, 10], 6: [0, 4, 7, 9], m6: [0, 3, 7, 9], add9: [0, 4, 7, 14], madd9: [0, 3, 7, 14], sus2: [0, 2, 7], sus4: [0, 5, 7], dim: [0, 3, 6], dim7: [0, 3, 6, 9], aug: [0, 4, 8], 5: [0, 7], m7b5: [0, 3, 6, 10], 9: [0, 4, 7, 10, 14], maj9: [0, 4, 7, 11, 14], m9: [0, 3, 7, 10, 14] };
const LOUD = { X: 1, x: 0.78, o: 0.45 };

const pitchClass = (letter, sign) => (STEP[letter] + (sign === "#" ? 1 : sign === "b" ? -1 : 0) + 12) % 12;

/** "F#4" as a MIDI number; C4 is 60. */
export function noteNumber(name) {
  const m = /^([A-G])([#b]?)(-?\d)$/.exec(name);
  if (!m) throw new Error(`"${name}" is not a note; write it like F#4 or Bb3`);
  return STEP[m[1]] + (m[2] === "#" ? 1 : m[2] === "b" ? -1 : 0) + 12 * (Number(m[3]) + 1);
}

function chord(name) {
  const m = /^([A-G])([#b]?)([^/]*)(?:\/([A-G])([#b]?))?$/.exec(name);
  if (!m || !CHORDS[m[3]]) throw new Error(`"${name}" is not a chord; qualities are ${Object.keys(CHORDS).map((k) => k || "(major)").join(" ")}`);
  const root = pitchClass(m[1], m[2]);
  return { root, low: m[4] ? pitchClass(m[4], m[5]) : root, tones: CHORDS[m[3]].map((k) => (root + k) % 12) };
}

/** "Dm | Bb C | F" as [{ at, long, root, low, tones }], in beats; chords in one bar share it. */
function harmony(text, bars, beats, where) {
  const list = text.split("|").map((b) => b.trim()).filter(Boolean);
  if (bars % list.length) throw new Error(`${where}: ${list.length} bars of chords do not fill ${bars} bars`);
  return Array.from({ length: bars }, (_, i) => list[i % list.length].split(/\s+/).map((c, k, all) => ({ ...chord(c), at: i * beats + (k * beats) / all.length, long: beats / all.length }))).flat();
}

const nearest = (pc, centre) => { const n = centre - 6 + ((((pc - (centre - 6)) % 12) + 12) % 12); return n; };

/** The notes of one part of one section: { at, long, note, vel } in beats. */
function part(p, section, beats, where) {
  const { bars } = section, total = bars * beats, out = [];
  const chords = section.chords ? harmony(section.chords, bars, beats, where) : [];
  const at = (beat) => chords.findLast((c) => c.at <= beat + 1e-6);
  const centre = noteNumber(p.around ?? (p.as === "bass" ? "D2" : "C4"));
  const ladder = (c) => { const base = c.tones.map((t) => nearest(t, centre)).sort((a, b) => a - b); return (k) => base[(k - 1) % base.length] + 12 * Math.floor((k - 1) / base.length); };
  if (p.notes) {
    let beat = 0; const once = [];
    for (const token of p.notes.replaceAll("|", " ").trim().split(/\s+/)) {
      const m = /^([^:!]+)(?::([\d.]+))?(!?)$/.exec(token); if (!m) throw new Error(`${where}: cannot read "${token}"; write notes like D5:1 F#5:0.5 r:1`);
      const long = Number(m[2] ?? 1);
      if (m[1] !== "r") for (const n of m[1].split("+")) once.push({ at: beat, long, note: noteNumber(n), vel: m[3] ? 1 : beat % beats === 0 ? 0.86 : beat % 1 === 0 ? 0.78 : 0.7 });
      beat += long;
    }
    const times = p.repeat ?? 1;
    if (Math.abs(beat * times - total) > 0.01) throw new Error(`${where}: the melody lasts ${beat * times} beats; ${bars} bars of ${beats} are ${total}`);
    for (let i = 0; i < times; i++) out.push(...once.map((n) => ({ ...n, at: n.at + i * beat })));
    return out;
  }
  if (p.as !== undefined && !chords.length) throw new Error(`${where}: "${p.as}" needs the chords of the section`);
  if (p.as === "hold") { for (const c of chords) { const up = ladder(c); for (let k = 1; k <= c.tones.length; k++) out.push({ at: c.at, long: c.long * 0.98, note: up(k), vel: 0.7 }); } return out; }
  if (p.as === "broken") {
    const steps = String(p.pattern ?? "1 2 3 4 3 2").trim().split(/\s+/), each = p.each ?? 0.5;
    const perBar = Math.round(beats / each);
    for (let i = 0; i < bars * perBar; i++) { const b = i * each, s = steps[(i % perBar) % steps.length]; if (s !== "r") out.push({ at: b, long: each * 1.1, note: ladder(at(b))(Number(s)), vel: b % beats === 0 ? 0.8 : b % 1 === 0 ? 0.68 : 0.58 }); }
    return out;
  }
  const line = p.rhythm?.replace(/\s/g, ""); if (!line) throw new Error(`${where}: give the part "notes", or "as" hold / broken, or a "rhythm"`);
  const over = p.over ?? 1;
  for (let b = 0; b < bars; b += over) {
    const text = p.fill && b + over >= bars ? p.fill.replace(/\s/g, "") : line, each = (beats * over) / text.length;
    for (let i = 0; i < text.length; i++) {
      const s = text[i], beat = b * beats + i * each; if (s === "." || s === "-") continue;
      let k = i + 1; while (text[k] === "-") k++;
      const long = (k - i) * each, c = at(beat);
      if (p.as === "bass") { const root = nearest(s === "x" || s === "X" || s === "o" || s === "8" ? c.low : c.root, centre), up = { 5: 7, 8: 12, 3: ((c.tones[1] - c.root + 12) % 12) }[s] ?? 0; out.push({ at: beat, long: long * 0.92, note: root + up, vel: LOUD[s] ?? 0.74 }); }
      else if (p.as === "pulse") { const up = ladder(c); for (let n = 1; n <= c.tones.length; n++) out.push({ at: beat, long: long * 0.8, note: up(n), vel: LOUD[s] ?? 0.7 }); }
      else out.push({ at: beat, long, note: p.note ? noteNumber(p.note) : 60, vel: LOUD[s] ?? 0.7 });
    }
  }
  return out;
}

/** A whole piece: { beats, events: [{ play, at, long, note, vel, gain, pan, send, section }] }, times in beats. */
export function read(piece, id) {
  const beats = piece.beats ?? 4, events = []; let at = 0;
  for (const name of piece.order ?? Object.keys(piece.sections)) {
    const s = piece.sections[name]; if (!s) throw new Error(`${id}: the order names a section "${name}" that is not written`);
    s.parts.forEach((p, i) => {
      const notes = part(p, s, beats, `${id}, section ${name}, part ${i + 1} (${p.play})`), [from, to] = p.swell ?? [1, 1];
      for (const n of notes) events.push({ ...n, play: p.play, at: at + n.at, vel: Math.min(1, n.vel * (from + ((to - from) * n.at) / (s.bars * beats)) * (s.loud ?? 1)), gain: p.gain ?? 1, pan: p.pan, send: p.send, key: `${p.play}/${i}`, section: name });
    });
    at += s.bars * beats;
  }
  return { beats, total: at, events };
}
