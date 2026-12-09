/**
 * make-media.mjs - regenerates the fixture renders used by the gate's proof runs.
 *
 * These are synthetic 8-bit RGB PNGs: a flat field plus one block, written only so the
 * dimension parser and the dpi arithmetic have real files to read. They are proof of the
 * checker, not examples of design. Run: node scripts/fixtures/make-media.mjs
 */
import { deflateSync } from "node:zlib";
import { mkdirSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, resolve } from "node:path";

const HERE = dirname(fileURLToPath(import.meta.url));
const OUT = resolve(HERE, "media");

const CRC = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c >>> 0;
  }
  return table;
})();

function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) c = CRC[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function chunk(type, data) {
  const t = Buffer.from(type, "ascii");
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(Buffer.concat([t, data])));
  return Buffer.concat([len, t, data, crc]);
}

function png(width, height, bg, block) {
  const stride = width * 3 + 1;
  const raw = Buffer.alloc(stride * height);
  const x0 = Math.round(width * 0.08);
  const x1 = Math.round(width * 0.92);
  const y0 = Math.round(height * 0.34);
  const y1 = Math.round(height * 0.52);
  for (let y = 0; y < height; y++) {
    const row = y * stride;
    raw[row] = 0;
    for (let x = 0; x < width; x++) {
      const p = row + 1 + x * 3;
      const inBlock = block && x >= x0 && x < x1 && y >= y0 && y < y1;
      const c = inBlock ? block : bg;
      raw[p] = c[0];
      raw[p + 1] = c[1];
      raw[p + 2] = c[2];
    }
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 2; // truecolour
  const sig = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  return Buffer.concat([sig, chunk("IHDR", ihdr), chunk("IDAT", deflateSync(raw, { level: 9 })), chunk("IEND", Buffer.alloc(0))]);
}

mkdirSync(OUT, { recursive: true });

const media = [
  ["postcard-148x105.png", 1748, 1240, [246, 242, 234], [178, 58, 46]],
  ["feed-1080x1080.png", 1080, 1080, [36, 31, 26], [246, 242, 234]],
  ["preview-1200x630.png", 1200, 630, [239, 232, 220], [178, 58, 46]],
];

for (const [name, width, height, bg, block] of media) {
  const buf = png(width, height, bg, block);
  writeFileSync(resolve(OUT, name), buf);
  console.log(`${name} ${width}x${height} ${buf.length} bytes`);
}
