#!/usr/bin/env node
// build-treatments.mjs - derive the four treatments from one source drawing.
//
//   node scripts/build-treatments.mjs <set-dir> [icon-name ...]
//
// Reads icons/<name>/source.svg and writes outline.svg, solid.svg, duotone.svg and
// mono.svg beside it. The four files carry the *same geometry*; only paint differs.
// If the filled read of a shape is wrong (a ring becoming a disc), fix source.svg -
// never a derived file, which check-icon-set.mjs would reject as a redrawn treatment.
//
// No dependencies. Node >= 18.

import { readFileSync, writeFileSync, existsSync } from "node:fs";
import { join, resolve } from "node:path";
import { parseXml, describe, TREATMENTS, GEOMETRY_TAGS } from "./check-icon-set.mjs";

const stub = { warn() {}, fail() {}, ok() {} };

const GEOMETRY_ORDER = {
  path: ["d"],
  rect: ["x", "y", "width", "height", "rx", "ry"],
  circle: ["cx", "cy", "r"],
  ellipse: ["cx", "cy", "rx", "ry"],
  line: ["x1", "y1", "x2", "y2"],
  polyline: ["points"],
  polygon: ["points"],
};

function esc(v) {
  return String(v).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/"/g, "&quot;");
}

function geometryAttrs(el) {
  const order = GEOMETRY_ORDER[el.tag] ?? [];
  const out = {};
  for (const key of order) {
    if (el.attrs[key] !== undefined) out[key] = el.attrs[key];
  }
  // data-* is provenance of the drawing itself (shape class, freehand reason): carry it through,
  // or the derived file would fail S11 for a reason the source does not have.
  for (const [key, value] of Object.entries(el.attrs)) {
    if (key.startsWith("data-")) out[key] = value;
  }
  return out;
}

function serialize(el, extra = {}) {
  const attrs = { ...geometryAttrs(el), ...extra };
  const body = Object.entries(attrs)
    .map(([k, v]) => `${k}="${esc(v)}"`)
    .join(" ");
  return `<${el.tag} ${body}/>`;
}

function closedOf(el) {
  try {
    return describe(el).closed;
  } catch {
    return false;
  }
}

function subpathsOf(el) {
  if (el.tag !== "path") return 0;
  try {
    return describe(el).subpaths ?? 0;
  } catch {
    return 0;
  }
}

function readParts(file) {
  const src = readFileSync(file, "utf8");
  const root = parseXml(src, stub, file);
  const svg = root.children.find((n) => n.tag === "svg");
  if (!svg) throw new Error(`${file}: no <svg> root`);
  const parts = [];
  for (const child of svg.children) {
    if (["title", "desc", "metadata", "defs"].includes(child.tag)) continue;
    if (child.tag !== "g" || !child.attrs.id) {
      throw new Error(`${file}: every drawing element must sit inside <g id="...">`);
    }
    const shapes = [];
    const collect = (node) => {
      for (const c of node.children) {
        if (GEOMETRY_TAGS.includes(c.tag)) shapes.push(c);
        else collect(c);
      }
    };
    collect(child);
    parts.push({ id: child.attrs.id, shapes });
  }
  return parts;
}

function outlineBody(parts) {
  const lines = [];
  for (const part of parts) {
    lines.push(`  <g id="${esc(part.id)}">`);
    for (const shape of part.shapes) lines.push(`    ${serialize(shape)}`);
    lines.push("  </g>");
  }
  return lines;
}

function solidBody(parts) {
  const lines = [];
  for (const part of parts) {
    lines.push(`  <g id="${esc(part.id)}">`);
    for (const shape of part.shapes) {
      const closed = closedOf(shape);
      const extra = closed
        ? { fill: "currentColor", stroke: "none", ...(subpathsOf(shape) >= 2 ? { "fill-rule": "evenodd" } : {}) }
        : {};
      lines.push(`    ${serialize(shape, extra)}`);
    }
    lines.push("  </g>");
  }
  return lines;
}

function duotoneBody(parts) {
  const lines = [];
  for (const part of parts) {
    const closed = part.shapes.filter((s) => closedOf(s));
    if (closed.length) {
      lines.push(`  <g id="${esc(part.id)}--tint" data-pass="tint" fill="currentColor" fill-opacity="0.2" stroke="none">`);
      for (const shape of closed) lines.push(`    ${serialize(shape, { fill: "currentColor", stroke: "none" })}`);
      lines.push("  </g>");
    }
    lines.push(`  <g id="${esc(part.id)}">`);
    for (const shape of part.shapes) lines.push(`    ${serialize(shape)}`);
    lines.push("  </g>");
  }
  return lines;
}

function svgDoc(attrs, body) {
  const head = Object.entries(attrs)
    .map(([k, v]) => `${k}="${esc(v)}"`)
    .join(" ");
  return `<svg ${head}>\n${body.join("\n")}\n</svg>\n`;
}

function main() {
  const args = process.argv.slice(2);
  const setDir = args[0] ? resolve(args[0]) : null;
  if (!setDir) {
    console.error("usage: node scripts/build-treatments.mjs <set-dir> [icon-name ...]");
    process.exit(2);
  }
  const manifestFile = join(setDir, "icon-set.json");
  let manifest;
  try {
    manifest = JSON.parse(readFileSync(manifestFile, "utf8"));
  } catch (err) {
    console.error(`build-treatments: cannot read ${manifestFile}: ${err.message}`);
    process.exit(2);
  }
  const size = manifest?.grid?.size ?? 24;
  const width = manifest?.stroke?.width ?? 1.5;
  const monoWidth = manifest?.stroke?.monoWidth ?? Number(width) + 0.5;
  const viewBox = `0 0 ${size} ${size}`;
  const base = {
    xmlns: "http://www.w3.org/2000/svg",
    viewBox,
    fill: "none",
    stroke: "currentColor",
    "stroke-width": width,
    "stroke-linecap": "round",
    "stroke-linejoin": "round",
  };

  const wanted = args.slice(1);
  const icons = (manifest.icons ?? []).filter((i) => i?.provenance?.kind === "drawn-here" && (!wanted.length || wanted.includes(i.name)));
  if (!icons.length) {
    console.error("build-treatments: no drawn-here icons to build");
    process.exit(2);
  }
  let written = 0;
  for (const icon of icons) {
    const dir = join(setDir, "icons", icon.name);
    const source = join(dir, "source.svg");
    if (!existsSync(source)) {
      console.error(`build-treatments: ${icon.name}: source.svg is missing`);
      process.exitCode = 1;
      continue;
    }
    const parts = readParts(source);
    const docs = {
      outline: svgDoc(base, outlineBody(parts)),
      mono: svgDoc({ ...base, "stroke-width": monoWidth }, outlineBody(parts)),
      solid: svgDoc({ ...base, "fill-rule": "evenodd" }, solidBody(parts)),
      duotone: svgDoc(base, duotoneBody(parts)),
    };
    for (const treatment of TREATMENTS) {
      const out = join(dir, `${treatment}.svg`);
      writeFileSync(out, docs[treatment], "utf8");
      written++;
    }
    console.log(`${icon.name}: ${TREATMENTS.join(", ")} written from source.svg`);
  }
  console.log(`${written} file(s) derived from ${icons.length} source drawing(s).`);
}

main();
