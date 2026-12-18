// Shared picture tools of character-from-picture: reading cut-out PNGs, the sheet canvas every view is placed on,
// CIE Lab colour, masks, blobs and the PNG text keys that mark a picture a program made.
import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { decodePng, encodePng } from "./png.mjs";

export { decodePng, encodePng };

// Every view of a character lives on one canvas: the same height from the top of the head to the feet, the feet
// on one line, the middle of the character in the middle. Part maps, renders and the gates all use it.
export const CANVAS = Object.freeze({ width: 768, height: 640, body: 576, feet: 608 });
export const VIEWS = Object.freeze(["front", "left", "right", "back"]);
// PNG text keys that only a program writes: Blender (Camera, RenderTime, Scene), this skill's own renders (Views),
// the likeness and sprite tools. A reference picture never has them.
export const MADE_KEYS = Object.freeze(["Camera", "RenderTime", "Render Time", "Scene", "Likeness", "Sprites", "Views", "Parts", "Film"]);

export class Usage extends Error {}

export const sha256 = (buf) => createHash("sha256").update(buf).digest("hex");
export const shaOf = (path) => sha256(readFileSync(path));

/** The tEXt keys of a PNG, read without decoding the picture. */
export function textKeys(buf) {
  const keys = [];
  let o = 8;
  while (o + 8 <= buf.length) {
    const len = buf.readUInt32BE(o), kind = buf.toString("latin1", o + 4, o + 8);
    if (kind === "tEXt" || kind === "iTXt" || kind === "zTXt") {
      const body = buf.subarray(o + 8, o + 8 + len), z = body.indexOf(0);
      keys.push(body.toString("latin1", 0, z < 0 ? body.length : z));
    }
    if (kind === "IEND") break;
    o += 12 + len;
  }
  return keys;
}
export const madeBy = (buf) => textKeys(buf).filter((k) => MADE_KEYS.includes(k));

/** Reads a PNG that must show a cut-out character on clear pixels. */
export function loadCutOut(path, what, { minClear = 0.04 } = {}) {
  if (!existsSync(path)) throw new Usage(`${what} ${path} does not exist`);
  const buf = readFileSync(path);
  let img;
  try { img = decodePng(buf); } catch (e) { throw new Usage(`${what} ${path} is not a PNG this gate can read (${e.message})`); }
  const { width, height, data } = img;
  let clear = 0, minX = width, minY = height, maxX = -1, maxY = -1;
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    if (data[(y * width + x) * 4 + 3] < 128) { clear++; continue; }
    if (x < minX) minX = x; if (x > maxX) maxX = x; if (y < minY) minY = y; if (y > maxY) maxY = y;
  }
  if (maxX < 0) throw new Usage(`${what} ${path} is empty`);
  if (clear / (width * height) < minClear) throw new Usage(`${what} ${path} is not cut out: the character must stand on transparent pixels`);
  return { width, height, data, box: { minX, minY, maxX, maxY }, sha256: sha256(buf), buf };
}

/** Places a cut-out on the sheet canvas: scaled to CANVAS.body tall, feet on CANVAS.feet, centred. Nearest-free:
 *  a box filter when it shrinks, bilinear when it grows, premultiplied. A picture already within 2 px of the
 *  canvas height is copied pixel for pixel on whole-pixel offsets, so its lines stay as sharp as they were drawn.
 *  Returns RGBA bytes and where it went. */
export function onCanvas(img) {
  const { width: W, height: H, body, feet } = CANVAS, b = img.box, tall = b.maxY - b.minY + 1, exact = Math.abs(tall - body) <= 2;
  const k = exact ? 1 : body / tall, w = (b.maxX - b.minX + 1) * k;
  const ox = exact ? Math.round((W - w) / 2 - b.minX) : (W - w) / 2 - b.minX * k, oy = exact ? feet - (b.maxY + 1) : feet - body - b.minY * k;
  const out = Buffer.alloc(W * H * 4), src = img.data, IW = img.width, IH = img.height;
  const px = (x, y, acc, wgt) => {
    if (x < 0 || y < 0 || x >= IW || y >= IH) return;
    const o = (y * IW + x) * 4, a = src[o + 3] / 255;
    acc[0] += src[o] * a * wgt; acc[1] += src[o + 1] * a * wgt; acc[2] += src[o + 2] * a * wgt; acc[3] += a * wgt;
  };
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const acc = [0, 0, 0, 0];
    const x0 = (x - ox) / k, x1 = (x + 1 - ox) / k, y0 = (y - oy) / k, y1 = (y + 1 - oy) / k;
    if (x1 <= 0 || y1 <= 0 || x0 >= IW || y0 >= IH) continue;
    if (k <= 1) {
      for (let sy = Math.floor(y0); sy < Math.ceil(y1); sy++) for (let sx = Math.floor(x0); sx < Math.ceil(x1); sx++) {
        const wgt = (Math.min(sx + 1, x1) - Math.max(sx, x0)) * (Math.min(sy + 1, y1) - Math.max(sy, y0));
        if (wgt > 0) px(sx, sy, acc, wgt);
      }
      const area = (x1 - x0) * (y1 - y0);
      for (let c = 0; c < 4; c++) acc[c] /= area;
    } else {
      const fx = (x + 0.5 - ox) / k - 0.5, fy = (y + 0.5 - oy) / k - 0.5, ix = Math.floor(fx), iy = Math.floor(fy), tx = fx - ix, ty = fy - iy;
      px(ix, iy, acc, (1 - tx) * (1 - ty)); px(ix + 1, iy, acc, tx * (1 - ty)); px(ix, iy + 1, acc, (1 - tx) * ty); px(ix + 1, iy + 1, acc, tx * ty);
    }
    const a = acc[3], i = (y * W + x) * 4;
    if (a <= 0) continue;
    out[i] = Math.round(acc[0] / a); out[i + 1] = Math.round(acc[1] / a); out[i + 2] = Math.round(acc[2] / a); out[i + 3] = Math.round(a * 255);
  }
  return { width: W, height: H, data: out, fits: w <= W - 8, scale: k };
}

export function lab(r, g, b) {
  const lin = (c) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
  const R = lin(r / 255), G = lin(g / 255), B = lin(b / 255);
  const X = (R * 0.4124 + G * 0.3576 + B * 0.1805) / 0.95047, Y = R * 0.2126 + G * 0.7152 + B * 0.0722, Z = (R * 0.0193 + G * 0.1192 + B * 0.9505) / 1.08883;
  const f = (t) => (t > 0.008856 ? Math.cbrt(t) : 7.787 * t + 16 / 116);
  return [116 * f(Y) - 16, 500 * (f(X) - f(Y)), 200 * (f(Y) - f(Z))];
}
export const dE = (p, q) => Math.hypot(p[0] - q[0], p[1] - q[1], p[2] - q[2]);

/** The flat colours of a picture: k-means in Lab over every step-th pixel, seeded far apart. A drawn character is
 *  a few flat colours; this finds them, so antialiased edges fall to one side instead of bridging two areas. */
export function palette(planes, W, H, { k = 14, step = 2, rounds = 10, mask = null } = {}) {
  const pts = [];
  for (let y = 0; y < H; y += step) for (let x = 0; x < W; x += step) { const i = y * W + x; if (planes.m[i] && (!mask || mask[i])) pts.push([planes.L[i], planes.A[i], planes.B[i]]); }
  if (!pts.length) return [];
  const centres = [pts[Math.floor(pts.length / 2)]], near = new Float32Array(pts.length).fill(Infinity);
  while (centres.length < Math.min(k, pts.length)) {
    const c = centres[centres.length - 1]; let far = 0, at = 0;
    for (let i = 0; i < pts.length; i++) { near[i] = Math.min(near[i], dE(pts[i], c)); if (near[i] > far) { far = near[i]; at = i; } }
    if (far < 4) break; centres.push(pts[at]);
  }
  const owner = new Int32Array(pts.length);
  for (let round = 0; round < rounds; round++) {
    const sum = centres.map(() => [0, 0, 0, 0]);
    for (let i = 0; i < pts.length; i++) { let b = 0, bd = Infinity; centres.forEach((c, j) => { const d = dE(pts[i], c); if (d < bd) { bd = d; b = j; } }); owner[i] = b; const t = sum[b]; t[0] += pts[i][0]; t[1] += pts[i][1]; t[2] += pts[i][2]; t[3]++; }
    sum.forEach((t, j) => { if (t[3]) centres[j] = [t[0] / t[3], t[1] / t[3], t[2] / t[3]]; });
  }
  const count = centres.map(() => 0); for (const o of owner) count[o]++;
  return centres.map((c, j) => ({ lab: c, share: count[j] / pts.length }));
}
export const hex = (rgb) => "#" + rgb.map((c) => Math.round(Math.max(0, Math.min(255, c))).toString(16).padStart(2, "0")).join("");
export const rgbOf = (h) => { const s = h.replace("#", ""); return [0, 2, 4].map((i) => parseInt(s.slice(i, i + 2), 16)); };

/** Lab planes of a canvas picture: L, a, b per pixel, and which pixels are the character. */
export function labPlanes(img) {
  const N = img.width * img.height, L = new Float32Array(N), A = new Float32Array(N), B = new Float32Array(N), m = new Uint8Array(N);
  for (let i = 0; i < N; i++) {
    const o = i * 4; if (img.data[o + 3] < 128) continue;
    m[i] = 1; [L[i], A[i], B[i]] = lab(img.data[o], img.data[o + 1], img.data[o + 2]);
  }
  return { L, A, B, m };
}

export function morph(m, W, H, r, grow) {
  const out = new Uint8Array(W * H);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    let hit = !grow;
    for (let dy = -r; dy <= r && hit !== grow; dy++) for (let dx = -r; dx <= r; dx++) {
      if (dx * dx + dy * dy > r * r) continue;
      const X = x + dx, Y = y + dy, v = X >= 0 && Y >= 0 && X < W && Y < H ? m[Y * W + X] : 0;
      if (grow && v) { hit = true; break; }
      if (!grow && !v) { hit = false; break; }
    }
    out[y * W + x] = hit ? 1 : 0;
  }
  return out;
}
export const open = (m, W, H, r) => morph(morph(m, W, H, r, false), W, H, r, true);

/** Connected areas of a mask (4-neighbours), largest first. */
export function blobs(m, W, H, min = 1) {
  const seen = new Uint8Array(W * H), out = [];
  for (let i = 0; i < W * H; i++) {
    if (!m[i] || seen[i]) continue;
    const stack = [i]; seen[i] = 1;
    let n = 0, x0 = W, y0 = H, x1 = 0, y1 = 0; const members = [];
    while (stack.length) {
      const j = stack.pop(), x = j % W, y = (j / W) | 0; n++; members.push(j);
      if (x < x0) x0 = x; if (y < y0) y0 = y; if (x > x1) x1 = x; if (y > y1) y1 = y;
      for (const k of [j - 1, j + 1, j - W, j + W]) if (k >= 0 && k < W * H && m[k] && !seen[k] && Math.abs((k % W) - x) <= 1) { seen[k] = 1; stack.push(k); }
    }
    if (n >= min) out.push({ area: n, x: x0, y: y0, w: x1 - x0 + 1, h: y1 - y0 + 1, members });
  }
  return out.sort((a, b) => b.area - a.area);
}

/** Box mean of a per-pixel value over radius r, counted only where `inside` is set (summed-area tables). */
export function boxMean(v, inside, W, H, r) {
  const S = new Float64Array((W + 1) * (H + 1)), C = new Float64Array((W + 1) * (H + 1));
  for (let y = 0; y < H; y++) {
    let rs = 0, rc = 0;
    for (let x = 0; x < W; x++) {
      const i = y * W + x; if (inside[i]) { rs += v[i]; rc++; }
      S[(y + 1) * (W + 1) + x + 1] = S[y * (W + 1) + x + 1] + rs; C[(y + 1) * (W + 1) + x + 1] = C[y * (W + 1) + x + 1] + rc;
    }
  }
  const out = new Float32Array(W * H);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const x0 = Math.max(0, x - r), y0 = Math.max(0, y - r), x1 = Math.min(W, x + r + 1), y1 = Math.min(H, y + r + 1);
    const at = (T) => T[y1 * (W + 1) + x1] - T[y0 * (W + 1) + x1] - T[y1 * (W + 1) + x0] + T[y0 * (W + 1) + x0];
    const n = at(C); out[y * W + x] = n ? at(S) / n : 0;
  }
  return out;
}
export const pct = (arr, q) => { if (!arr.length) return 0; const s = Float64Array.from(arr).sort(); return s[Math.min(s.length - 1, Math.floor(q * s.length))]; };

/** Mirrors a canvas picture left to right. */
export function mirror(img) {
  const { width: W, height: H, data } = img, out = Buffer.alloc(W * H * 4);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) data.copy(out, (y * W + (W - 1 - x)) * 4, (y * W + x) * 4, (y * W + x) * 4 + 4);
  return { ...img, data: out };
}

/** Best left-right shift of mask b over mask a (by overlap), searched over +-range pixels. */
export function bestShift(a, b, W, H, range, yRange = 0) {
  let best = { dx: 0, dy: 0, iou: -1 };
  const step = 2;
  const score = (dx, dy) => {
    let i = 0, u = 0;
    for (let y = 0; y < H; y += step) for (let x = 0; x < W; x += step) {
      const A = a[y * W + x], X = x - dx, Y = y - dy, B = X >= 0 && Y >= 0 && X < W && Y < H ? b[Y * W + X] : 0;
      if (A && B) i++; if (A || B) u++;
    }
    return u ? i / u : 0;
  };
  for (let dy = -yRange; dy <= yRange; dy += 2) for (let dx = -range; dx <= range; dx += 2) { const v = score(dx, dy); if (v > best.iou) best = { dx, dy, iou: v }; }
  for (const dy of [best.dy - 1, best.dy, best.dy + 1]) for (const dx of [best.dx - 1, best.dx, best.dx + 1]) { const v = score(dx, dy); if (v > best.iou) best = { dx, dy, iou: v }; }
  return best;
}
export function shifted(m, W, H, dx, dy) {
  const out = new Uint8Array(W * H);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) { const X = x - dx, Y = y - dy; if (X >= 0 && Y >= 0 && X < W && Y < H) out[y * W + x] = m[Y * W + X]; }
  return out;
}
export function shiftedImg(img, dx, dy) {
  const { width: W, height: H, data } = img, out = Buffer.alloc(W * H * 4);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) { const X = x - dx, Y = y - dy; if (X >= 0 && Y >= 0 && X < W && Y < H) data.copy(out, (y * W + x) * 4, (Y * W + X) * 4, (Y * W + X) * 4 + 4); }
  return { ...img, data: out };
}
export const iouOf = (a, b) => { let i = 0, u = 0; for (let k = 0; k < a.length; k++) { i += a[k] & b[k]; u += a[k] | b[k]; } return u ? i / u : 1; };

/** A PNG with tEXt keys (the program that made it marks it, so it is never taken for a reference). */
export function encodeMarked(width, height, rgba, text) {
  const png = encodePng(width, height, rgba);
  const crcTable = (() => { const t = new Uint32Array(256); for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; } return t; })();
  const crc = (buf) => { let c = 0xffffffff; for (const b of buf) c = crcTable[(c ^ b) & 0xff] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
  const chunks = Object.entries(text).map(([k, v]) => {
    const body = Buffer.concat([Buffer.from("tEXt", "latin1"), Buffer.from(k, "latin1"), Buffer.from([0]), Buffer.from(String(v), "latin1")]);
    const len = Buffer.alloc(4); len.writeUInt32BE(body.length - 4); const c = Buffer.alloc(4); c.writeUInt32BE(crc(body));
    return Buffer.concat([len, body, c]);
  });
  const ihdrEnd = 8 + 8 + 13 + 4;
  return Buffer.concat([png.subarray(0, ihdrEnd), ...chunks, png.subarray(ihdrEnd)]);
}

/** Draws into an RGBA canvas. */
export function painter(W, H, bg = [236, 236, 240]) {
  const data = Buffer.alloc(W * H * 4);
  for (let i = 0; i < W * H; i++) data.set([...bg, 255], i * 4);
  const put = (x, y, rgb) => { x = Math.round(x); y = Math.round(y); if (x < 0 || y < 0 || x >= W || y >= H) return; data.set([rgb[0], rgb[1], rgb[2], 255], (y * W + x) * 4); };
  const over = (img, ox, oy) => {
    for (let y = 0; y < img.height; y++) for (let x = 0; x < img.width; x++) {
      const o = (y * img.width + x) * 4, a = img.data[o + 3] / 255; if (a <= 0) continue;
      const X = ox + x, Y = oy + y; if (X < 0 || Y < 0 || X >= W || Y >= H) continue;
      const d = (Y * W + X) * 4; for (let c = 0; c < 3; c++) data[d + c] = Math.round(img.data[o + c] * a + data[d + c] * (1 - a));
    }
  };
  const box = (x, y, w, h, rgb, t = 2) => { for (let k = 0; k < t; k++) { for (let X = x - k; X <= x + w + k; X++) { put(X, y - k, rgb); put(X, y + h + k, rgb); } for (let Y = y - k; Y <= y + h + k; Y++) { put(x - k, Y, rgb); put(x + w + k, Y, rgb); } } };
  const hline = (x0, x1, y, rgb, dash = 0) => { for (let x = x0; x <= x1; x++) if (!dash || ((x / dash) | 0) % 2 === 0) put(x, y, rgb); };
  return { W, H, data, put, over, box, hline, png: (text) => (text ? encodeMarked(W, H, data, text) : encodePng(W, H, data)) };
}
