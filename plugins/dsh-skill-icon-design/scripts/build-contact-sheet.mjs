#!/usr/bin/env node
// build-contact-sheet.mjs - the row that makes "looks right" visible.
//
//   node scripts/build-contact-sheet.mjs <set-dir> [--out <file>]
//
// Writes one self-contained HTML page: every icon, every treatment, at 16, 24 and 48px,
// on a light and a dark surface. The SVGs are inlined so currentColor actually resolves
// against the surface colour - an <img src="...svg"> cannot do that.
//
// Default output is <set-dir>/out/contact-sheet.html; point --out at the run sink in a
// real project so a generated page never lands in the repository tree.
//
// No dependencies. Node >= 18.

import { readFileSync, writeFileSync, existsSync, mkdirSync } from "node:fs";
import { join, resolve, dirname } from "node:path";

const SIZES = [16, 24, 48];
const TREATMENTS = ["outline", "solid", "duotone", "mono"];
const THEMES = ["light", "dark"];

function inlineSvg(file, size) {
  let src = readFileSync(file, "utf8");
  src = src.replace(/^<\?xml[\s\S]*?\?>\s*/, "");
  src = src.replace(/<!--[\s\S]*?-->/g, "");
  const m = /<svg\b([^>]*)>([\s\S]*)<\/svg>/.exec(src);
  if (!m) throw new Error(`${file}: no <svg> element`);
  let attrs = m[1];
  attrs = attrs.replace(/\s(width|height)="[^"]*"/g, "");
  const vb = /viewBox="([^"]*)"/.exec(attrs);
  const viewBox = vb ? vb[1] : `0 0 ${size} ${size}`;
  return `<svg${attrs} viewBox="${viewBox}" width="${size}" height="${size}" aria-hidden="true">${m[2]}</svg>`;
}

function sample(icon, treatment, size, theme, dir) {
  const file = join(dir, "icons", icon, `${treatment}.svg`);
  const markup = inlineSvg(file, size);
  return `<span class="sample" data-sample data-icon="${icon}" data-treatment="${treatment}" data-size="${size}" data-theme="${theme}">${markup}</span>`;
}

function main() {
  const args = process.argv.slice(2);
  const setDir = args[0] ? resolve(args[0]) : null;
  let out = null;
  for (let i = 1; i < args.length; i++) if (args[i] === "--out") out = resolve(args[++i]);
  if (!setDir) {
    console.error("usage: node scripts/build-contact-sheet.mjs <set-dir> [--out <file>]");
    process.exit(2);
  }
  const manifest = JSON.parse(readFileSync(join(setDir, "icon-set.json"), "utf8"));
  out = out ?? join(setDir, "out", "contact-sheet.html");
  const icons = (manifest.icons ?? []).map((i) => i.name);

  const sections = [];
  for (const theme of THEMES) {
    sections.push(`<section class="surface ${theme}" data-theme="${theme}">`);
    sections.push(`<h2>${theme} surface</h2>`);
    for (const treatment of TREATMENTS) {
      sections.push(`<h3>${treatment}</h3>`);
      for (const size of SIZES) {
        sections.push(`<div class="row"><span class="rowlabel">${size}px</span>`);
        for (const icon of icons) {
          const file = join(setDir, "icons", icon, `${treatment}.svg`);
          if (!existsSync(file)) {
            sections.push(`<span class="missing" data-sample data-icon="${icon}" data-treatment="${treatment}" data-size="${size}" data-theme="${theme}">missing</span>`);
            continue;
          }
          sections.push(sample(icon, treatment, size, theme, setDir));
        }
        sections.push("</div>");
      }
    }
    sections.push("</section>");
  }

  const html = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<title>${manifest.name ?? "icon set"} - contact sheet</title>
<style>
  :root { font: 14px/1.4 system-ui, sans-serif; }
  body { margin: 0; padding: 24px; background: #fff; color: #111; }
  h1 { font-size: 18px; margin: 0 0 4px; }
  h2 { font-size: 15px; margin: 0 0 12px; }
  h3 { font-size: 12px; text-transform: uppercase; letter-spacing: .08em; margin: 20px 0 8px; opacity: .7; }
  p.note { margin: 0 0 20px; max-width: 70ch; }
  .surface { padding: 16px 20px 24px; margin: 0 0 16px; }
  .surface.light { background: #fff; color: #111; border-bottom: 1px solid #e6e6e6; }
  .surface.dark { background: #111; color: #f4f4f4; }
  .row { display: flex; align-items: center; gap: 24px; min-height: 56px; border-top: 1px solid currentColor; border-color: color-mix(in srgb, currentColor 12%, transparent); padding: 6px 0; }
  .rowlabel { width: 52px; font-size: 11px; opacity: .55; }
  .sample { display: inline-flex; align-items: center; justify-content: center; outline: 1px dashed color-mix(in srgb, currentColor 18%, transparent); }
  .missing { color: #c00; font-size: 11px; }
  .checklist { margin-top: 24px; padding: 16px; border: 1px solid #ddd; max-width: 70ch; }
  .checklist li { margin: 4px 0; }
</style>
</head>
<body>
<h1>${manifest.name ?? "icon set"} - contact sheet</h1>
<p class="note">Every icon in every treatment at 16, 24 and 48px on both surfaces. This page is a test surface,
not a proof: it exists so a person can see the family at the size it ships. Screenshot it at 100% zoom
(<code>--force-device-scale-factor=1</code>) before signing the set off.</p>
${sections.join("\n")}
<div class="checklist">
<strong>What to look at, in this order</strong>
<ol>
  <li>16px row: does every icon read without squinting? Icons that vanish or blur are redrawn for 16, not scaled.</li>
  <li>The row as a family: does any icon look heavier, lighter, or larger than its neighbours?</li>
  <li>Optical centre: does the row sit on one baseline, or do some shapes float high/low?</li>
  <li>Dark surface: does anything disappear or turn into a blob?</li>
  <li>Solid column: does each filled form still read as the same object as its outline?</li>
</ol>
</div>
</body>
</html>
`;

  mkdirSync(dirname(out), { recursive: true });
  writeFileSync(out, html, "utf8");
  const samples = (html.match(/data-sample/g) ?? []).length;
  console.log(`${out}`);
  console.log(`${samples} samples: ${icons.length} icons x ${TREATMENTS.length} treatments x ${SIZES.length} sizes x ${THEMES.length} surfaces`);
  if (out.startsWith(setDir)) {
    console.log("note: the sheet was written inside the set directory; move it to the run sink in a real project");
  }
}

main();
