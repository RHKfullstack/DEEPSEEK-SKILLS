#!/usr/bin/env node
// Makes every sound of one game from its own sound design (content/sound.json) and the page on which the owner hears them.
// There are no presets: the design is written for this game, from the owner's words. The same design gives the same files.
//
//   node tools/sound/make.mjs --design content/sound.json [--only <id,id>] [--out public/audio] [--formats ogg,mp3]
//   node tools/sound/make.mjs --design content/sound.json --board .work/sound-board.html     the page the owner listens to
//   node tools/sound/make.mjs --list                                        instruments, drums, materials and layers
// Exit: 0 written, 1 a mistake in the design, 2 usage error, 3 ffmpeg failed.
import { createHash } from "node:crypto";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { RATE } from "./dsp.mjs";
import { DRUM_NAMES, TUNED } from "./instruments.mjs";
import { LAYER_NAMES, MATERIALS } from "./effects.mjs";
import { effect, loudness, song, wav } from "./mix.mjs";

const CODEC = { ogg: ["-c:a", "libvorbis", "-q:a", "5"], mp3: ["-c:a", "libmp3lame", "-q:a", "3"] };

/** What a sound is made from, as a short code. When it changes, the owner has to hear that sound again. */
export function codeOf(design, id) {
  const entry = design.music?.[id] ?? design.sfx?.[id], { loud, layers, tempo, beats, swing, sections, order, bed, room } = entry ?? {};
  return createHash("sha256").update(JSON.stringify([design.space, { loud, layers, tempo, beats, swing, sections, order, bed, room }])).digest("hex").slice(0, 16);
}

function write(sides, base, formats) {
  const file = `${base}.wav`; mkdirSync(dirname(file), { recursive: true }); writeFileSync(file, wav(sides));
  for (const f of formats) {
    if (f === "wav") continue;
    const run = spawnSync("ffmpeg", ["-hide_banner", "-loglevel", "error", "-y", "-i", file, "-map_metadata", "-1", "-fflags", "+bitexact", "-flags:a", "+bitexact", ...CODEC[f], `${base}.${f}`], { encoding: "utf8" });
    if (run.status !== 0) { console.error(`make: ffmpeg could not write ${base}.${f}: ${(run.stderr || run.error?.message || "").trim()}`); process.exit(3); }
  }
  if (!formats.includes("wav")) rmSync(file);
}

const safe = (t) => String(t ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);

/** One page with everything the game plays: the owner listens, says yes, or names what has to change. */
function board(design, file, out, root) {
  const src = (id) => { const f = ["ogg", "mp3", "wav"].map((e) => join(out, `${id}.${e}`)).find((p) => existsSync(p)); if (!f) { console.error(`make: ${id} has no file yet; make the sounds first`); process.exit(1); } return relative(dirname(file), f).replaceAll("\\", "/"); };
  const inventory = existsSync(join(root, "content/game-content.json")) ? JSON.parse(readFileSync(join(root, "content/game-content.json"), "utf8")) : { assets: [] };
  const face = (who) => { const a = inventory.assets.find((x) => x.id === who); return a?.file && existsSync(join(root, a.file)) ? `<img src="${safe(relative(dirname(file), join(root, a.file)).replaceAll("\\", "/"))}" alt="">` : ""; };
  const row = (id, s, loop) => `<li><button data-src="${safe(src(id))}"${loop ? " data-loop" : ""}>&#9654;</button><div><b>${safe(s.name ?? id)}</b><p>${safe(s.about)}</p><code>${safe(id)}</code></div></li>`;
  const groups = new Map(); for (const [id, s] of Object.entries(design.sfx ?? {})) groups.set(s.who ?? "", [...(groups.get(s.who ?? "") ?? []), [id, s]]);
  const people = [...groups].filter(([w]) => w).map(([who, list]) => `<section><h3>${face(who)}${safe(who)}</h3><ul>${list.map(([id, s]) => row(id, s)).join("")}</ul></section>`).join("");
  const words = design.owner?.words ?? "";
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, `<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>${safe(design.title)} - sounds</title><style>
body{margin:0 auto;max-width:1180px;padding:28px 20px 80px;background:#14171c;color:#e9edf2;font:16px/1.5 "Segoe UI",system-ui,sans-serif}h1{margin:0 0 4px;font-size:30px}h2{margin:38px 0 10px;font-size:20px}h3{margin:0 0 8px;font-size:15px;display:flex;align-items:center;gap:10px}h3 img{height:56px}blockquote{margin:12px 0;padding:10px 16px;border-left:3px solid #7fb069;background:#1c2128}
ul{list-style:none;margin:0;padding:0}li{display:flex;gap:12px;align-items:center;padding:8px 0}p{margin:2px 0;color:#aab4c0;font-size:14px}code{color:#6f7b88;font-size:12px}button{flex:none;width:46px;height:46px;border:0;border-radius:50%;background:#7fb069;color:#10140f;font-size:17px;cursor:pointer}button.on{background:#f2b950}button:focus-visible{outline:3px solid #fff}.people{display:grid;grid-template-columns:repeat(auto-fill,minmax(330px,1fr));gap:14px}section{background:#1c2128;border-radius:12px;padding:14px 16px}</style>
<h1>${safe(design.title)}</h1><p>Press a button to listen. Music loops until you press it again. Say yes in the chat, or name the sounds to change.</p>${words ? `<blockquote>${safe(words)}</blockquote>` : ""}
<h2>Music</h2><ul>${Object.entries(design.music ?? {}).map(([id, s]) => row(id, s, true)).join("")}</ul><h2>Who makes which sound</h2><div class="people">${people}</div><h2>The rest</h2><ul>${(groups.get("") ?? []).map(([id, s]) => row(id, s)).join("")}</ul>
<script>let now,btn;document.addEventListener("click",(e)=>{const b=e.target.closest("button");if(!b)return;const same=b===btn&&now&&!now.paused&&b.hasAttribute("data-loop");if(now&&(b.hasAttribute("data-loop")||!now.loop)){now.pause();btn.classList.remove("on")}if(same)return;const a=new Audio(b.dataset.src);a.loop=b.hasAttribute("data-loop");if(a.loop)a.volume=.7;a.onended=()=>b.classList.remove("on");a.play();b.classList.add("on");if(a.loop||!now||!now.loop||now.paused){now=a;btn=b}})</script></html>`);
  const ids = [...Object.keys(design.music ?? {}), ...Object.keys(design.sfx ?? {})];
  writeFileSync(file.replace(/\.html$/i, ".json"), JSON.stringify({ heard: Object.fromEntries(ids.map((id) => [id, codeOf(design, id)])) }, null, 2));
  console.log(`SOUND-BOARD sounds=${ids.length} -> ${file}`);
}

function main(argv) {
  const value = (k) => { const i = argv.indexOf(k); return i < 0 ? undefined : argv[i + 1]; };
  if (argv.includes("--list")) { console.log(`tuned: ${TUNED.join(" ")}\ndrums: ${DRUM_NAMES.join(" ")}\nlayers: ${LAYER_NAMES.join(" ")}\nmaterials: ${MATERIALS.join(" ")}`); return 0; }
  const path = value("--design"), known = ["--design", "--only", "--out", "--formats", "--board", "--root"], odd = argv.find((a, i) => a.startsWith("--") ? !known.includes(a) : !known.includes(argv[i - 1]));
  if (odd || !path || !existsSync(path)) { console.error(odd ? `make: unknown argument ${odd}` : "make: --design <content/sound.json> is required and must exist"); return 2; }
  const design = JSON.parse(readFileSync(path, "utf8")), root = resolve(value("--root") ?? "."), out = resolve(root, value("--out") ?? "public/audio");
  if (argv.includes("--board")) { board(design, resolve(value("--board")), out, root); return 0; }
  const formats = (value("--formats") ?? "ogg,mp3").split(","), only = value("--only")?.split(","), bad = formats.find((f) => f !== "wav" && !CODEC[f]) ?? only?.find((id) => !design.music?.[id] && !design.sfx?.[id]);
  if (bad) { console.error(`make: "${bad}" is neither a format (wav, ogg, mp3) nor a sound in ${path}`); return 2; }
  const space = { size: 0.4, wet: 0.3, bright: 0.5, ...design.space };
  for (const [kind, list] of [["music", design.music ?? {}], ["sfx", design.sfx ?? {}]]) for (const [id, s] of Object.entries(list)) {
    if (only && !only.includes(id)) continue;
    let sides; try { sides = kind === "music" ? song(s, id, space) : effect(s, id, space); } catch (e) { console.error(`make: ${id}: ${e.message}`); return 1; }
    write(sides, join(out, id), formats); console.log(`${kind.padEnd(5)} ${id.padEnd(30)} ${(sides[0].length / RATE).toFixed(2).padStart(6)} s  ${loudness(sides).whole.toFixed(1)} LUFS`);
  }
  return 0;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) process.exit(main(process.argv.slice(2)));
