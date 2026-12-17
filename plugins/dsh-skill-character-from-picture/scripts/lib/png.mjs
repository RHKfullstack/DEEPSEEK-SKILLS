// Owns PNG byte handling for the art gate: decode to RGBA8, encode RGBA8, and pixel statistics.
import { inflateSync, deflateSync } from "node:zlib";

const SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const CHANNELS_BY_COLOR_TYPE = { 0: 1, 2: 3, 3: 1, 4: 2, 6: 4 };
const QUANT_SHIFT_COLORS = 3; // 5 bits per channel when counting distinct colours
const QUANT_SHIFT_DOMINANT = 4; // 4 bits per channel when finding the dominant colour
const OPAQUE_MIN_ALPHA = 128;

export function isPng(buf) {
  return buf.length > 8 && buf.subarray(0, 8).equals(SIGNATURE);
}

export function readPngHeader(buf) {
  if (!isPng(buf)) return null;
  if (buf.toString("latin1", 12, 16) !== "IHDR") return null;
  return {
    width: buf.readUInt32BE(16),
    height: buf.readUInt32BE(20),
    bitDepth: buf[24],
    colorType: buf[25],
    interlace: buf[28],
  };
}

function paeth(a, b, c) {
  const p = a + b - c;
  const pa = Math.abs(p - a);
  const pb = Math.abs(p - b);
  const pc = Math.abs(p - c);
  if (pa <= pb && pa <= pc) return a;
  return pb <= pc ? b : c;
}

/** Decode a non-interlaced PNG of any standard colour type to { width, height, data: RGBA8 }. */
export function decodePng(buf) {
  const head = readPngHeader(buf);
  if (!head) throw new Error("not a PNG");
  if (head.interlace !== 0) throw new Error("interlaced PNG is not supported; re-save it without interlace");
  const { width, height, bitDepth, colorType } = head;
  const channels = CHANNELS_BY_COLOR_TYPE[colorType];
  if (channels === undefined) throw new Error(`unknown PNG colour type ${colorType}`);
  let palette = null;
  let paletteAlpha = null;
  const idat = [];
  let off = 8;
  while (off < buf.length) {
    const len = buf.readUInt32BE(off);
    const type = buf.toString("latin1", off + 4, off + 8);
    const body = buf.subarray(off + 8, off + 8 + len);
    if (type === "PLTE") palette = body;
    else if (type === "tRNS") paletteAlpha = body;
    else if (type === "IDAT") idat.push(body);
    else if (type === "IEND") break;
    off += 12 + len;
  }
  const raw = inflateSync(Buffer.concat(idat));
  const bitsPerPixel = channels * bitDepth;
  const bpp = Math.max(1, bitsPerPixel >> 3);
  const stride = Math.ceil((width * bitsPerPixel) / 8);
  const pixels = Buffer.alloc(stride * height);
  let prev = Buffer.alloc(stride);
  for (let y = 0; y < height; y++) {
    const filter = raw[y * (stride + 1)];
    const line = raw.subarray(y * (stride + 1) + 1, (y + 1) * (stride + 1));
    const out = pixels.subarray(y * stride, (y + 1) * stride);
    for (let x = 0; x < stride; x++) {
      const a = x >= bpp ? out[x - bpp] : 0;
      const b = prev[x];
      const c = x >= bpp ? prev[x - bpp] : 0;
      let v = line[x];
      if (filter === 1) v += a;
      else if (filter === 2) v += b;
      else if (filter === 3) v += (a + b) >> 1;
      else if (filter === 4) v += paeth(a, b, c);
      out[x] = v & 0xff;
    }
    prev = out;
  }
  const data = Buffer.alloc(width * height * 4);
  const sample = (row, index) => {
    if (bitDepth === 8) return row[index];
    if (bitDepth === 16) return row[index * 2];
    const perByte = 8 / bitDepth;
    const byte = row[Math.floor(index / perByte)];
    const shift = 8 - bitDepth * ((index % perByte) + 1);
    return (byte >> shift) & ((1 << bitDepth) - 1);
  };
  const scale = bitDepth < 8 && colorType !== 3 ? 255 / ((1 << bitDepth) - 1) : 1;
  for (let y = 0; y < height; y++) {
    const row = pixels.subarray(y * stride, (y + 1) * stride);
    for (let x = 0; x < width; x++) {
      const o = (y * width + x) * 4;
      if (colorType === 3) {
        const i = sample(row, x);
        data[o] = palette[i * 3];
        data[o + 1] = palette[i * 3 + 1];
        data[o + 2] = palette[i * 3 + 2];
        data[o + 3] = paletteAlpha && i < paletteAlpha.length ? paletteAlpha[i] : 255;
      } else if (colorType === 0 || colorType === 4) {
        const g = Math.round(sample(row, x * channels) * scale);
        data[o] = data[o + 1] = data[o + 2] = g;
        data[o + 3] = colorType === 4 ? sample(row, x * channels + 1) : 255;
      } else {
        data[o] = sample(row, x * channels);
        data[o + 1] = sample(row, x * channels + 1);
        data[o + 2] = sample(row, x * channels + 2);
        data[o + 3] = colorType === 6 ? sample(row, x * channels + 3) : 255;
      }
    }
  }
  return { width, height, colorType, data };
}

const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();

function crc32(buf) {
  let c = 0xffffffff;
  for (const byte of buf) c = CRC_TABLE[(c ^ byte) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function chunk(type, body) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(body.length);
  const typed = Buffer.concat([Buffer.from(type, "latin1"), body]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(typed));
  return Buffer.concat([len, typed, crc]);
}

/** Encode RGBA8 pixels as a PNG (colour type 6, filter 0). */
export function encodePng(width, height, rgba) {
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8;
  ihdr[9] = 6;
  const rows = Buffer.alloc((width * 4 + 1) * height);
  for (let y = 0; y < height; y++) {
    rows[y * (width * 4 + 1)] = 0;
    rgba.copy(rows, y * (width * 4 + 1) + 1, y * width * 4, (y + 1) * width * 4);
  }
  return Buffer.concat([SIGNATURE, chunk("IHDR", ihdr), chunk("IDAT", deflateSync(rows)), chunk("IEND", Buffer.alloc(0))]);
}

/** Pixel statistics the gates judge art and screenshots by. */
export function imageStats({ width, height, data }) {
  const total = width * height;
  let transparent = 0;
  let opaque = 0;
  let lumSum = 0;
  let lumSq = 0;
  const colours = new Set();
  const dominant = new Map();
  for (let i = 0; i < total; i++) {
    const o = i * 4;
    const a = data[o + 3];
    if (a === 0) transparent++;
    if (a < OPAQUE_MIN_ALPHA) continue;
    opaque++;
    const r = data[o];
    const g = data[o + 1];
    const b = data[o + 2];
    const lum = 0.2126 * r + 0.7152 * g + 0.0722 * b;
    lumSum += lum;
    lumSq += lum * lum;
    colours.add(((r >> QUANT_SHIFT_COLORS) << 10) | ((g >> QUANT_SHIFT_COLORS) << 5) | (b >> QUANT_SHIFT_COLORS));
    const d = ((r >> QUANT_SHIFT_DOMINANT) << 8) | ((g >> QUANT_SHIFT_DOMINANT) << 4) | (b >> QUANT_SHIFT_DOMINANT);
    dominant.set(d, (dominant.get(d) || 0) + 1);
  }
  const mean = opaque ? lumSum / opaque : 0;
  const variance = opaque ? Math.max(0, lumSq / opaque - mean * mean) : 0;
  let top = 0;
  for (const n of dominant.values()) if (n > top) top = n;
  const cornerAlpha = [0, width - 1, (height - 1) * width, height * width - 1].map((i) => data[i * 4 + 3]);
  return {
    width,
    height,
    transparentFrac: transparent / total,
    opaqueFrac: opaque / total,
    distinctColours: colours.size,
    lumStdDev: Math.sqrt(variance),
    dominantShare: opaque ? top / opaque : 1,
    cornerAlpha,
  };
}

/** Fraction of pixels whose RGB differs by more than `threshold` on any channel. */
export function changedFraction(a, b, threshold = 24) {
  if (a.width !== b.width || a.height !== b.height) return 1;
  const total = a.width * a.height;
  let changed = 0;
  for (let i = 0; i < total; i++) {
    const o = i * 4;
    if (
      Math.abs(a.data[o] - b.data[o]) > threshold ||
      Math.abs(a.data[o + 1] - b.data[o + 1]) > threshold ||
      Math.abs(a.data[o + 2] - b.data[o + 2]) > threshold
    ) changed++;
  }
  return changed / total;
}

/** How much light and dark change in the middle of a picture, where a button or a panel carries its words. */
export function middleSpread({ width, height, data }) {
  let n = 0, sum = 0, squares = 0;
  for (let y = Math.floor(height * 0.3); y < height * 0.7; y++) {
    for (let x = Math.floor(width * 0.2); x < width * 0.8; x++) {
      const i = (y * width + x) * 4;
      if (data[i + 3] < 128) continue;
      const light = 0.2126 * data[i] + 0.7152 * data[i + 1] + 0.0722 * data[i + 2];
      n++;
      sum += light;
      squares += light * light;
    }
  }
  return n ? Math.sqrt(Math.max(0, squares / n - (sum / n) ** 2)) : 0;
}
