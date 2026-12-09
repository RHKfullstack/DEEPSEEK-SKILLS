#!/usr/bin/env node
/**
 * make-shots.mjs - build the fixture screenshots as real PNG bytes.
 *
 * No browser, no image library: this writes an RGB PNG by hand (IHDR + deflated
 * scanlines + IEND, CRC32 per chunk), so the gate in check-ui-record.mjs is parsing
 * a genuine PNG and not a stub. The pictures are layout blocks, not a rendering of a
 * real page - they exist so the gate's dimension, non-blank and colour-count checks
 * have something real to fail on.
 *
 * Usage: node scripts/fixtures/make-shots.mjs
 * Writes: scripts/fixtures/shots/{home-1440,home-390,blank-1440}.png
 */

import { deflateSync } from "node:zlib";
import { writeFileSync, mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const HERE = dirname(fileURLToPath(import.meta.url));
const OUT = join(HERE, "shots");

/* ---- CRC32 ---- */
const TABLE = (() => {
  const t = new Int32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c;
  }
  return t;
})();
function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) c = TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function chunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const body = Buffer.concat([Buffer.from(type, "ascii"), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(body), 0);
  return Buffer.concat([len, body, crc]);
}

const SIG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

/** paint(x, y) -> [r, g, b] */
function encodePng(width, height, paint) {
  const stride = width * 3;
  const raw = Buffer.alloc((stride + 1) * height);
  for (let y = 0; y < height; y++) {
    const row = y * (stride + 1);
    raw[row] = 0; // filter: none
    for (let x = 0; x < width; x++) {
      const [r, g, b] = paint(x, y);
      const o = row + 1 + x * 3;
      raw[o] = r & 255;
      raw[o + 1] = g & 255;
      raw[o + 2] = b & 255;
    }
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 2; // colour type: truecolour
  ihdr[10] = 0; // deflate
  ihdr[11] = 0; // adaptive filtering
  ihdr[12] = 0; // no interlace
  const idat = deflateSync(raw, { level: 9 });
  return Buffer.concat([SIG, chunk("IHDR", ihdr), chunk("IDAT", idat), chunk("IEND", Buffer.alloc(0))]);
}

/* ---- palette (the same values the pass fixture declares) ---- */
const C = {
  bg: [246, 245, 242],
  surface: [253, 252, 250],
  surface2: [238, 237, 232],
  border: [221, 217, 209],
  text: [29, 28, 26],
  muted: [95, 91, 83],
  accent: [156, 61, 31],
  onAccent: [253, 252, 250],
};

const inside = (x, y, rx, ry, rw, rh) => x >= rx && x < rx + rw && y >= ry && y < ry + rh;

/**
 * A page-shaped picture: header, headline, lead paragraph, two cards with rows,
 * a primary button. Proportions only, so the same function works at 1440 and 390.
 */
function pagePaint(width, height) {
  const pad = Math.round(width * 0.06);
  const headerH = Math.round(height * 0.08);
  const contentW = width - pad * 2;
  const cardTop = Math.round(height * 0.34);
  const cardH = Math.round(height * 0.3);
  const card2Top = cardTop + cardH + Math.round(height * 0.05);
  const btnY = card2Top + Math.round(height * 0.06);
  const btnH = Math.max(44, Math.round(height * 0.05));
  const btnW = Math.round(Math.min(220, contentW * 0.4));

  return (x, y) => {
    // header band
    if (inside(x, y, 0, 0, width, headerH)) {
      if (y > headerH - 2) return C.border;
      const mark = inside(x, y, pad, Math.round(headerH * 0.32), Math.round(width * 0.09), Math.round(headerH * 0.3));
      return mark ? C.text : C.surface;
    }
    // headline bar
    if (inside(x, y, pad, Math.round(height * 0.13), Math.round(contentW * 0.52), Math.round(height * 0.045))) return C.text;
    // lead lines
    for (let i = 0; i < 3; i++) {
      const ly = Math.round(height * (0.2 + i * 0.032));
      const lw = Math.round(contentW * (i === 2 ? 0.42 : 0.62));
      if (inside(x, y, pad, ly, lw, Math.max(6, Math.round(height * 0.011)))) return C.muted;
    }
    // card 1 with rows
    if (inside(x, y, pad, cardTop, contentW, cardH)) {
      const edge = y < cardTop + 2 || y > cardTop + cardH - 3 || x < pad + 2 || x > pad + contentW - 3;
      if (edge) return C.border;
      const rowY = cardTop + Math.round(cardH * 0.22);
      const rowH = Math.max(6, Math.round(height * 0.012));
      for (let i = 0; i < 3; i++) {
        const yy = rowY + i * Math.round(cardH * 0.22);
        if (inside(x, y, pad + Math.round(contentW * 0.04), yy, Math.round(contentW * 0.44), rowH)) return C.text;
        if (inside(x, y, pad + Math.round(contentW * 0.62), yy, Math.round(contentW * 0.22), rowH)) return C.muted;
      }
      return C.surface;
    }
    // card 2, flatter, surface-2
    if (inside(x, y, pad, card2Top, contentW, cardH)) {
      const rowH = Math.max(6, Math.round(height * 0.012));
      for (let i = 0; i < 4; i++) {
        const yy = card2Top + Math.round(cardH * (0.16 + i * 0.2));
        if (inside(x, y, pad + Math.round(contentW * 0.04), yy, Math.round(contentW * (0.5 - i * 0.06)), rowH)) return C.text;
      }
      return C.surface2;
    }
    // primary button
    if (inside(x, y, pad, btnY, btnW, btnH)) {
      const label = inside(x, y, pad + Math.round(btnW * 0.2), btnY + Math.round(btnH * 0.38), Math.round(btnW * 0.6), Math.max(5, Math.round(btnH * 0.24)));
      return label ? C.onAccent : C.accent;
    }
    return C.bg;
  };
}

const flat = (colour) => () => colour;

mkdirSync(OUT, { recursive: true });
const shots = [
  ["home-1440.png", 1440, 900],
  ["home-390.png", 390, 844],
];
for (const [name, w, h] of shots) {
  const buf = encodePng(w, h, pagePaint(w, h));
  writeFileSync(join(OUT, name), buf);
  console.log(`${name}  ${w}x${h}  ${buf.length} bytes`);
}
// A flat image: the "blank screenshot" a lazy run puts in the report.
const blank = encodePng(1440, 900, flat(C.bg));
writeFileSync(join(OUT, "blank-1440.png"), blank);
console.log(`blank-1440.png  1440x900  ${blank.length} bytes`);
