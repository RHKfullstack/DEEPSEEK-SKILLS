#!/usr/bin/env node
// Owns the static art-and-content gate: the inventory, the art bible, every image's bytes, and the code scan.
//
// Usage:
//   node check-art.mjs --root <project> [--content content/game-content.json] [--json]
//   node check-art.mjs --root <project> --prompt <assetId>     print the canonical prompt for one asset
// Exit: 0 pass, 1 findings, 2 usage error or unreadable root.

import { readFileSync, existsSync, statSync, readdirSync, mkdirSync, writeFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { resolve, relative, join, extname, isAbsolute, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { decodePng, encodePng, isPng, imageStats, middleSpread } from "./lib/png.mjs";
import { codeOf } from "./sound/make.mjs";

const SCRIPTS = dirname(fileURLToPath(import.meta.url));

const SCHEMA_MAJOR = "1.";
const ID_RE = /^[a-z][a-z0-9_]{1,47}$/;
const HEX_RE = /^#[0-9a-fA-F]{6}$/;
const PLACEHOLDER_RE = /\b(TODO|TBD|FIXME|XXX|REPLACE|PLACEHOLDER|lorem|ipsum|dummy)\b|<[a-z][^>]*>/i;
const PLACEHOLDER_SKIP_KEYS = new Set(["prompt", "negative"]);
const STYLE_PREFIX_MIN = 80;
const PALETTE_MIN = 5;
const BIBLE_FIELD_MIN = 15;
const DESCRIPTION_MIN = 40;
const NOTE_MIN = 15;
const WAIVER_REASON_MIN = 20;
const CODE_FILE_MAX_BYTES = 1_000_000;

const KINDS = ["character", "npc", "enemy", "boss", "prop", "fx", "ui", "icon", "layer", "background", "music", "sfx"];
const AUDIO_KINDS = new Set(["music", "sfx"]);
const AUDIO_EXT = new Set([".ogg", ".mp3", ".wav", ".m4a"]);
const AUDIO_SECONDS = { sfx: [0.03, 5], music: [8, 600] };
const AUDIO_MIN_PEAK_DB = -20;
const AUDIO_MIN_MEAN_DB = { sfx: -40, music: -35 };
const KEYED = new Set(["character", "npc", "enemy", "boss", "prop", "fx", "ui", "icon", "layer"]);
const ACTOR_KINDS = new Set(["character", "npc", "enemy", "boss", "prop"]);
const WORLD_KINDS = new Set(["layer", "background"]);
const MUST_APPEAR_IN_SCENE = new Set(["character", "npc", "enemy", "boss", "layer", "background"]);
const PROCEDURAL_ALLOWED = new Set(["fx", "ui", "music", "sfx"]);
const SOURCES = ["generated", "in-house", "licensed", "procedural"];
const CODE_EXT = new Set([".js", ".mjs", ".cjs", ".ts", ".tsx", ".jsx", ".html", ".vue", ".svelte"]);
const SKIP_DIRS = new Set(["node_modules", "dist", "build", ".git", ".work", ".vite", "coverage", "android", "ios", "electron-dist"]);
const SOURCE_CODE_EXT = new Set([".py", ".js", ".mjs", ".cjs", ".ts", ".ps1", ".sh"]);

const MIN_SIDE = { character: 96, npc: 96, enemy: 96, boss: 192, prop: 64, fx: 32, ui: 32, icon: 48, layer: 960, background: 960 };
const MIN_BACKGROUND_HEIGHT = 540;
const MIN_COLOURS = { character: 96, npc: 96, enemy: 96, boss: 96, prop: 48, icon: 48, ui: 24, fx: 16, layer: 128, background: 128 };
const MIN_LUM_STDDEV = { character: 14, npc: 14, enemy: 14, boss: 14, prop: 10, icon: 10, ui: 6, fx: 4, layer: 10, background: 10 };
const MAX_MIDDLE_SPREAD = 26; // light against dark in the middle of a button or a panel, where the words go
const MAX_DOMINANT_SHARE = { character: 0.6, npc: 0.6, enemy: 0.6, boss: 0.6, prop: 0.7, icon: 0.7, layer: 0.7, background: 0.6 };
const MIN_TRANSPARENT = 0.1;
// A nine-slice panel or button is solid inside its rounded corners; the four clear corners prove the cut-out.
const MIN_TRANSPARENT_UI = 0.01;
const MIN_OPAQUE = 0.08;

const LIVING_KINDS = new Set(["character", "npc", "enemy", "boss"]);
const FIGHT_KINDS = new Set(["battle", "arena"]);
const FIGHTER_SOUNDS = ["swing", "attack", "voice"];
const STILL_WORDS_MIN = 8;
const SCENE_KINDS = ["battle", "arena", "hub", "town", "city", "map", "dungeon", "menu", "cutscene", "other"];
const AMBIENT_KINDS = ["tween", "particles", "spritesheet", "parallax", "path", "light", "filter", "tilescroll"];
const BATTLE_SCENES = new Set(["battle", "arena", "dungeon"]);
const SETTLEMENT_SCENES = new Set(["hub", "town", "city"]);
const MIN_AMBIENT = 3;
const MIN_AMBIENT_KINDS = 2;
const MIN_LAYERS = 3;
const MIN_ANIMATED = 3;
const MIN_SETTLEMENT_ACTORS = 2;

const PRIMITIVE_PATTERNS = [
  /\.add\.(rectangle|circle|ellipse|triangle|star|polygon|arc|isobox|isotriangle|grid|graphics)\s*\(/,
  /\.(fillRect|fillCircle|fillEllipse|fillTriangle|fillRoundedRect|fillPoints|strokeRect|strokeCircle|strokeRoundedRect)\s*\(/,
  /\.arc\s*\(/,
  /\.generateTexture\s*\(/,
  /\bnew\s+Phaser\.GameObjects\.(Rectangle|Arc|Ellipse|Triangle|Star|Polygon|Graphics)\b/,
  /\bnew\s+PIXI\.Graphics\b/,
];
const CODE_PLACEHOLDER_RE = /\b(placeholder|TODO|FIXME|XXX|lorem|ipsum|dummy|coming soon)\b/i;

const KIND_FRAMING = {
  character: "Single full-body character, three-quarter view, standing idle pose, the whole body inside the frame with a clear margin, centered",
  npc: "Single full-body townsperson, three-quarter view, natural idle pose, the whole body inside the frame with a clear margin, centered",
  enemy: "Single full-body enemy creature facing left, three-quarter view, ready-to-attack pose, the whole body inside the frame with a clear margin, centered",
  boss: "Single large boss enemy facing left, three-quarter view, imposing pose, the whole body inside the frame with a clear margin, centered",
  prop: "Single isolated object, the whole object inside the frame with a clear margin, centered",
  fx: "Single isolated visual effect element, centered, soft glowing edges",
  ui: "Single isolated game interface element, front view, centered",
  icon: "Single isolated item icon, centered, bold silhouette readable at small size",
  layer: "Wide horizontal parallax scene layer seen from the side, the layer content only, everything else is the flat background colour",
  background: "Wide full-bleed background painting seen from the side, no characters, no text, landscape 16:9 composition",
};

function parseArgs(argv) {
  const args = { root: null, content: "content/game-content.json", json: false, prompt: null };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--root") args.root = argv[++i];
    else if (a === "--content") args.content = argv[++i];
    else if (a === "--json") args.json = true;
    else if (a === "--prompt") args.prompt = argv[++i];
    else return { error: `unknown argument ${a}` };
  }
  if (!args.root) return { error: "--root <project> is required" };
  return args;
}

export function buildPrompt(bible, asset) {
  const parts = [
    bible.stylePrefix.trim().replace(/[.\s]+$/, ""),
    `Subject: ${asset.description.trim().replace(/[.\s]+$/, "")}`,
    KIND_FRAMING[asset.kind],
  ];
  if (KEYED.has(asset.kind)) {
    parts.push(
      `Background: one solid flat colour ${bible.keyColor.toLowerCase()} filling everything behind the subject, no gradient, no floor, no cast shadow on the background, the subject uses no ${bible.keyColor.toLowerCase()} anywhere`,
    );
  }
  parts.push(`Avoid: ${bible.negative.trim().replace(/[.\s]+$/, "")}`);
  return parts.join(". ") + ".";
}

function sha256(buf) {
  return createHash("sha256").update(buf).digest("hex");
}

/** Every fighter has a sound of its own, and what the synth made was designed for this game and heard by the owner. */
function checkSounds(root, scenes, byId, used, fail) {
  const fighters = new Set(scenes.filter((s) => s && FIGHT_KINDS.has(s.kind)).flatMap((s) => [...(s.actors ?? []), ...(s.spawns ?? [])])), taken = new Map(), loud = [...byId.values()].some((a) => AUDIO_KINDS.has(a.kind));
  for (const a of byId.values()) {
    const own = a.sounds ?? {};
    for (const [what, id] of Object.entries(own)) {
      if (!FIGHTER_SOUNDS.includes(what) || byId.get(id)?.kind !== "sfx") { fail("A17", `assets[${a.id}].sounds.${what}`, `"${id}" must be an sfx asset; the names are ${FIGHTER_SOUNDS.join(", ")}`); continue; }
      used.add(id);
      if (taken.has(id)) fail("A17", `assets[${a.id}].sounds.${what}`, `"${id}" is already the sound of ${taken.get(id)} - two fighters that sound alike are one fighter to the ear`);
      taken.set(id, a.id);
    }
    if (loud && fighters.has(a.id) && LIVING_KINDS.has(a.kind) && a.kind !== "npc") for (const what of ["attack", "voice"]) if (!own[what]) fail("A17", `assets[${a.id}].sounds.${what}`, "a fighter needs a sound made for its own weapon and material, and a voice of its own (kind npc for a pet that never fights)");
  }
  const made = [...byId.values()].filter((a) => AUDIO_KINDS.has(a.kind) && a.source === "procedural");
  if (!made.length) return;
  const file = join(root, "content/sound.json"), heard = join(root, ".work/sound-board.json");
  let design; try { design = JSON.parse(readFileSync(file, "utf8")); } catch (e) { return fail("A16", "content/sound.json", `the sound design of this game is missing or not JSON (${e.message}) - write it from the owner's words, see Step 4b`); }
  const said = (v) => typeof v === "string" && v.trim().length >= 12 && !PLACEHOLDER_RE.test(v);
  if (!said(design.owner?.words)) fail("A16", "content/sound.json owner.words", "what the owner asked the game to sound like, in their own words");
  if (!said(design.owner?.approved)) fail("A16", "content/sound.json owner.approved", "what the owner said after listening to the sound board. No program can hear whether music is good; only the owner can");
  const board = existsSync(heard) ? JSON.parse(readFileSync(heard, "utf8")).heard : null;
  if (!board) fail("A16", ".work/sound-board.json", "the owner never got a page to listen to: run tools/sound/make.mjs --board .work/sound-board.html");
  for (const a of made) {
    const entry = (a.kind === "music" ? design.music : design.sfx)?.[a.id], where = `assets[${a.id}]`;
    if (!entry) { fail("A16", where, `content/sound.json does not design this ${a.kind}; a preset that fits every game fits none`); continue; }
    if (board && board[a.id] !== codeOf(design, a.id)) fail("A16", where, "changed after the owner heard it, or never on the page: make the sound board again and ask");
    if (a.kind === "music") {
      const parts = Object.values(entry.sections ?? {});
      if (parts.length < 2) fail("A16", where, "one section that repeats is a ringtone; write at least two that differ");
      if (!parts.some((s) => s.parts?.some((p) => typeof p.notes === "string" && p.notes.trim().split(/\s+/).length >= 8))) fail("A16", where, "no written melody: a tune the player can hum is what a game is remembered by");
      if (!parts.some((s) => (s.parts?.length ?? 0) >= 4)) fail("A16", where, "never more than three parts play together; music needs a tune, a bass, harmony and something that moves");
    }
  }
}

/** Decodes an audio or video file with ffprobe and ffmpeg: its length and how loud it is. */
function measureAudio(file) {
  const probe = spawnSync("ffprobe", ["-v", "error", "-show_entries", "format=duration:stream=codec_type", "-of", "json", file], { encoding: "utf8" });
  if (probe.error) return { error: "ffprobe is not on PATH - install ffmpeg (winget install Gyan.FFmpeg) so audio can be checked" };
  let info;
  try {
    info = JSON.parse(probe.stdout);
  } catch {
    return { error: `ffprobe could not read it: ${(probe.stderr || "").trim().slice(0, 160)}` };
  }
  if (!(info.streams ?? []).some((st) => st.codec_type === "audio")) return { error: "has no audio stream" };
  const seconds = Number(info.format?.duration);
  const vol = spawnSync("ffmpeg", ["-hide_banner", "-nostats", "-i", file, "-vn", "-af", "volumedetect", "-f", "null", "-"], { encoding: "utf8" });
  if (vol.error) return { error: "ffmpeg is not on PATH - install ffmpeg so audio can be checked" };
  const db = (name) => Number((vol.stderr.match(new RegExp(`${name}: (-?[0-9.]+|-inf) dB`)) ?? [])[1] ?? -Infinity);
  if (vol.status !== 0) return { error: `ffmpeg could not decode it: ${vol.stderr.trim().split(/\r?\n/).pop()}` };
  return { seconds, peakDb: db("max_volume"), meanDb: db("mean_volume") };
}

function imageHeaderKind(buf) {
  if (isPng(buf)) return "png";
  if (buf.length > 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return "jpeg";
  if (buf.length > 12 && buf.toString("latin1", 0, 4) === "RIFF" && buf.toString("latin1", 8, 12) === "WEBP") return "webp";
  return null;
}

function walkStrings(value, path, visit) {
  if (typeof value === "string") visit(path, value);
  else if (Array.isArray(value)) value.forEach((v, i) => walkStrings(v, `${path}[${i}]`, visit));
  else if (value && typeof value === "object") {
    for (const [k, v] of Object.entries(value)) {
      if (PLACEHOLDER_SKIP_KEYS.has(k)) continue;
      walkStrings(v, path ? `${path}.${k}` : k, visit);
    }
  }
}

function listCodeFiles(root) {
  const out = [];
  const stack = [root];
  while (stack.length) {
    const dir = stack.pop();
    let entries;
    try {
      entries = readdirSync(dir, { withFileTypes: true });
    } catch {
      continue;
    }
    if (entries.some((e) => e.name.endsWith(".pck"))) continue; // an exported Godot game is built output
    for (const e of entries) {
      const full = join(dir, e.name);
      if (e.isDirectory()) {
        if (!SKIP_DIRS.has(e.name)) stack.push(full);
      } else if (CODE_EXT.has(extname(e.name).toLowerCase()) && !/\.min\.js$/i.test(e.name)) {
        if (statSync(full).size <= CODE_FILE_MAX_BYTES) out.push(full);
      }
    }
  }
  return out.sort();
}

export function checkArt(root, contentRel) {
  const findings = [];
  const fail = (code, where, msg) => findings.push({ code, where, msg });
  const insideRoot = (p) => {
    const full = resolve(root, p);
    const rel = relative(root, full);
    return !rel.startsWith("..") && !isAbsolute(rel) ? full : null;
  };

  const checkAudio = (a, full, where) => {
    const files = [[full, "file"]];
    if (a.alt !== undefined) {
      const altFull = typeof a.alt === "string" ? insideRoot(a.alt) : null;
      if (!altFull || !existsSync(altFull)) fail("A13", `${where}.alt`, `${a.alt} is not on disk`);
      else files.push([altFull, "alt"]);
    }
    for (const [f, field] of files) {
      if (!AUDIO_EXT.has(extname(f).toLowerCase())) {
        fail("A13", `${where}.${field}`, "must be .ogg, .mp3, .wav or .m4a");
        continue;
      }
      const m = measureAudio(f);
      if (m.error) {
        fail("A13", `${where}.${field}`, m.error);
        continue;
      }
      const [lo, hi] = AUDIO_SECONDS[a.kind];
      if (!(m.seconds >= lo && m.seconds <= hi)) fail("A13", `${where}.${field}`, `${m.seconds.toFixed(2)} s long; a ${a.kind} runs ${lo} to ${hi} s`);
      if (m.peakDb < AUDIO_MIN_PEAK_DB || m.meanDb < AUDIO_MIN_MEAN_DB[a.kind]) {
        fail("A13", `${where}.${field}`, `peak ${m.peakDb} dB, mean ${m.meanDb} dB - silent or nearly silent (needs a peak >= ${AUDIO_MIN_PEAK_DB} dB and a mean >= ${AUDIO_MIN_MEAN_DB[a.kind]} dB)`);
      }
    }
  };

  const contentPath = resolve(root, contentRel);
  if (!existsSync(contentPath)) {
    fail("A01", contentRel, "the inventory is missing. Copy templates/game-content.template.json and fill it for this game.");
    return { findings, summary: { assets: 0, scenes: 0 } };
  }
  let doc;
  try {
    doc = JSON.parse(readFileSync(contentPath, "utf8"));
  } catch (e) {
    fail("A01", contentRel, `not valid JSON: ${e.message}`);
    return { findings, summary: { assets: 0, scenes: 0 } };
  }
  if (typeof doc.schemaVersion !== "string" || !doc.schemaVersion.startsWith(SCHEMA_MAJOR)) {
    fail("A01", "schemaVersion", 'must be "1.0"');
  }
  if (typeof doc.game !== "string" || doc.game.trim().length < 2) fail("A01", "game", "the game's real title is required");

  walkStrings(doc, "", (path, s) => {
    if (PLACEHOLDER_RE.test(s)) fail("A02", path, `placeholder text "${s.slice(0, 60)}" - write the real decision`);
  });

  // ---- art bible
  const bible = doc.artBible || {};
  if (typeof bible.stylePrefix !== "string" || bible.stylePrefix.trim().length < STYLE_PREFIX_MIN) {
    fail("A03", "artBible.stylePrefix", `must be at least ${STYLE_PREFIX_MIN} characters: medium, rendering, proportions, line, lighting and mood in one sentence every prompt starts with`);
  }
  if (!Array.isArray(bible.palette) || bible.palette.length < PALETTE_MIN || !bible.palette.every((c) => HEX_RE.test(c))) {
    fail("A03", "artBible.palette", `needs at least ${PALETTE_MIN} #RRGGBB colours`);
  }
  for (const f of ["proportions", "outline", "lighting", "negative"]) {
    if (typeof bible[f] !== "string" || bible[f].trim().length < BIBLE_FIELD_MIN) {
      fail("A03", `artBible.${f}`, `must be at least ${BIBLE_FIELD_MIN} characters`);
    }
  }
  if (typeof bible.keyColor !== "string" || !HEX_RE.test(bible.keyColor)) {
    fail("A03", "artBible.keyColor", "must be a #RRGGBB colour no asset uses, e.g. #ff00ff");
  } else if (Array.isArray(bible.palette) && bible.palette.some((c) => c.toLowerCase() === bible.keyColor.toLowerCase())) {
    fail("A03", "artBible.keyColor", "is also a palette colour - keying would erase the art");
  }
  const bibleOk = !findings.some((f) => f.code === "A03");

  // ---- assets
  const assets = Array.isArray(doc.assets) ? doc.assets : [];
  if (assets.length === 0) fail("A04", "assets", "no assets - a game with no art is the placeholder this gate exists to refuse");
  const byId = new Map();
  const hashes = new Map();
  assets.forEach((a, i) => {
    const where = `assets[${a && a.id ? a.id : i}]`;
    if (!a || typeof a !== "object") return fail("A04", where, "not an object");
    if (typeof a.id !== "string" || !ID_RE.test(a.id)) fail("A04", `${where}.id`, "must match ^[a-z][a-z0-9_]{1,47}$ - it is also the engine texture key");
    else if (byId.has(a.id)) fail("A04", `${where}.id`, "duplicated");
    else byId.set(a.id, a);
    if (!KINDS.includes(a.kind)) return fail("A04", `${where}.kind`, `must be one of ${KINDS.join(", ")}`);
    if (typeof a.description !== "string" || a.description.trim().length < DESCRIPTION_MIN) {
      fail("A04", `${where}.description`, `must be at least ${DESCRIPTION_MIN} characters: who or what, outfit or material, colours, pose`);
    }
    if (!SOURCES.includes(a.source)) fail("A05", `${where}.source`, `must be one of ${SOURCES.join(", ")}`);

    // provenance
    if (a.source === "generated" && AUDIO_KINDS.has(a.kind)) {
      if (typeof a.model !== "string" || a.model.trim() === "") fail("A05", `${where}.model`, "the model that produced it (e.g. the generate_video model) is required");
      if (typeof a.prompt !== "string" || a.prompt.trim() === "") fail("A05", `${where}.prompt`, "the exact prompt sent to the model is required");
      else if (typeof a.description === "string" && !a.prompt.includes(a.description.trim().replace(/[.\s]+$/, ""))) fail("A05", `${where}.prompt`, "does not contain the asset description verbatim");
      const rawFull = typeof a.raw === "string" ? insideRoot(a.raw) : null;
      if (!rawFull || !existsSync(rawFull)) fail("A09", `${where}.raw`, "the untouched model output (the video or audio file) must be on disk");
      else {
        const m = measureAudio(rawFull);
        if (m.error) fail("A09", `${where}.raw`, m.error);
        a._rawHash = sha256(readFileSync(rawFull));
      }
    } else if (a.source === "generated") {
      if (typeof a.model !== "string" || a.model.trim() === "") fail("A05", `${where}.model`, "the image model that produced it is required");
      if (typeof a.prompt !== "string" || a.prompt.trim() === "") fail("A05", `${where}.prompt`, "the exact prompt sent to generate_image is required");
      else if (bibleOk) {
        if (!a.prompt.startsWith(bible.stylePrefix.trim().replace(/[.\s]+$/, ""))) {
          fail("A05", `${where}.prompt`, "does not start with artBible.stylePrefix - one style prefix keeps every asset in one style. Print the canonical prompt with --prompt " + a.id);
        }
        if (typeof a.description === "string" && !a.prompt.includes(a.description.trim().replace(/[.\s]+$/, ""))) {
          fail("A05", `${where}.prompt`, "does not contain the asset description verbatim");
        }
        if (KEYED.has(a.kind) && !a.prompt.toLowerCase().includes(bible.keyColor.toLowerCase())) {
          fail("A05", `${where}.prompt`, `a ${a.kind} is keyed, so the prompt must ask for the flat ${bible.keyColor} background`);
        }
      }
      if (typeof a.raw !== "string") fail("A09", `${where}.raw`, "the untouched model output path is required (art/raw/...)");
      else {
        const rawFull = insideRoot(a.raw);
        if (!rawFull || !existsSync(rawFull)) fail("A09", `${where}.raw`, `${a.raw} is not on disk`);
        else {
          const rb = readFileSync(rawFull);
          if (!imageHeaderKind(rb)) fail("A09", `${where}.raw`, "is not a PNG, JPEG or WebP image");
          a._rawHash = sha256(rb);
        }
      }
    } else if (a.source === "in-house") {
      if (typeof a.author !== "string" || a.author.trim().length < 2) fail("A05", `${where}.author`, "the person who drew it is required");
      const sp = typeof a.sourcePath === "string" ? insideRoot(a.sourcePath) : null;
      if (!sp || !existsSync(sp)) fail("A05", `${where}.sourcePath`, "the editable source file (.aseprite, .psd, .kra, .clip, .svg) must exist");
      else if (SOURCE_CODE_EXT.has(extname(sp).toLowerCase())) {
        fail("A05", `${where}.sourcePath`, "a script is not hand-drawn art - drawing code is `procedural`, which is refused for this kind");
      }
    } else if (a.source === "licensed") {
      if (typeof a.license !== "string" || a.license.trim() === "") fail("A05", `${where}.license`, "required");
      const manifest = insideRoot(a.licenseRecord || "assets/asset-manifest.json");
      if (!manifest || !existsSync(manifest)) fail("A05", `${where}.licenseRecord`, "the game-assets manifest that records this licence must exist");
    } else if (a.source === "procedural") {
      if (!PROCEDURAL_ALLOWED.has(a.kind)) {
        fail("A05", `${where}.source`, `procedural art is refused for a ${a.kind}: generate it with generate_image from the art bible`);
      }
      const gen = typeof a.generator === "string" ? insideRoot(a.generator) : null;
      if (!gen || !existsSync(gen)) fail("A05", `${where}.generator`, "the committed script that renders it must exist");
      else if (AUDIO_KINDS.has(a.kind) && (typeof a.command !== "string" || !a.command.includes(a.generator))) {
        fail("A05", `${where}.command`, `the exact command that rendered it, running ${a.generator}, is required`);
      }
    }

    // bytes
    const full = typeof a.file === "string" ? insideRoot(a.file) : null;
    if (!full) return fail("A06", `${where}.file`, "must be a path inside the project");
    if (!existsSync(full)) return fail("A06", `${where}.file`, `${a.file} is not on disk`);
    const buf = readFileSync(full);
    const hash = sha256(buf);
    if (hashes.has(hash)) fail("A08", `${where}.file`, `same bytes as ${hashes.get(hash)} - one image reused as two assets`);
    else hashes.set(hash, a.id);
    if (AUDIO_KINDS.has(a.kind)) return checkAudio(a, full, where);
    if (a._rawHash && KEYED.has(a.kind) && a._rawHash === hash) {
      fail("A09", `${where}.file`, "is byte-identical to the raw model output - it was never keyed to a transparent PNG");
    }
    if (!isPng(buf)) return fail("A06", `${where}.file`, "must be a PNG (run scripts/key_sprite.py, which always writes PNG)");
    let img;
    try {
      img = decodePng(buf);
    } catch (e) {
      return fail("A06", `${where}.file`, e.message);
    }
    const s = imageStats(img);
    const side = Math.max(s.width, s.height);
    if (side < MIN_SIDE[a.kind]) fail("A06", `${where}.file`, `${s.width}x${s.height} is below ${MIN_SIDE[a.kind]} px on its long side for a ${a.kind}`);
    if (a.kind === "background" && s.height < MIN_BACKGROUND_HEIGHT) fail("A06", `${where}.file`, `background height ${s.height} is below ${MIN_BACKGROUND_HEIGHT}`);
    if (KEYED.has(a.kind)) {
      if (s.transparentFrac < (a.kind === "ui" ? MIN_TRANSPARENT_UI : MIN_TRANSPARENT)) {
        fail("A07", `${where}.file`, `only ${(s.transparentFrac * 100).toFixed(1)}% transparent - a ${a.kind} must be a keyed cut-out, not a rectangle with a background`);
      }
      const clearCorners = s.cornerAlpha.filter((x) => x === 0).length;
      const needCorners = a.kind === "layer" ? 2 : 4;
      if (clearCorners < needCorners) fail("A07", `${where}.file`, `${clearCorners} of 4 corners are transparent; ${needCorners} required`);
    }
    if (s.opaqueFrac < MIN_OPAQUE) fail("A07", `${where}.file`, `only ${(s.opaqueFrac * 100).toFixed(1)}% of pixels are visible - the keying erased the subject`);
    if (s.distinctColours < MIN_COLOURS[a.kind] || s.lumStdDev < MIN_LUM_STDDEV[a.kind]) {
      fail("A07", `${where}.file`, `${s.distinctColours} colours, luminance spread ${s.lumStdDev.toFixed(1)} - flat shapes, not illustrated art (needs >= ${MIN_COLOURS[a.kind]} colours and spread >= ${MIN_LUM_STDDEV[a.kind]})`);
    }
    if (a.kind === "ui" && /button|panel/i.test(a.id)) {
      const restless = middleSpread(img);
      if (restless > MAX_MIDDLE_SPREAD) fail("A19", `${where}.file`, `the middle is restless (spread ${restless.toFixed(0)}, at most ${MAX_MIDDLE_SPREAD}): words on it cannot be read, and it is stretched to every size. Keep leaves, knots and rings in the corners and the middle one calm tone`);
    }
    if (MAX_DOMINANT_SHARE[a.kind] !== undefined && s.dominantShare > MAX_DOMINANT_SHARE[a.kind]) {
      fail("A07", `${where}.file`, `one colour covers ${(s.dominantShare * 100).toFixed(0)}% of the visible pixels - a filled shape, not a drawing`);
    }
  });

  // ---- scenes
  const scenes = Array.isArray(doc.scenes) ? doc.scenes : [];
  if (scenes.length === 0) fail("A10", "scenes", "at least one scene is required - the world is content, not an afterthought");
  const used = new Set();
  const sceneIds = new Set();
  scenes.forEach((sc, i) => {
    const where = `scenes[${sc && sc.id ? sc.id : i}]`;
    if (!sc || typeof sc !== "object") return fail("A10", where, "not an object");
    if (typeof sc.id !== "string" || !/^[A-Za-z][A-Za-z0-9_]{1,47}$/.test(sc.id)) fail("A10", `${where}.id`, "must be the engine scene key");
    else if (sceneIds.has(sc.id)) fail("A10", `${where}.id`, "duplicated");
    else sceneIds.add(sc.id);
    if (!SCENE_KINDS.includes(sc.kind)) return fail("A10", `${where}.kind`, `must be one of ${SCENE_KINDS.join(", ")}`);
    const isMenu = sc.kind === "menu";
    if (typeof sc.description !== "string" || sc.description.trim().length < DESCRIPTION_MIN) {
      fail("A10", `${where}.description`, `must be at least ${DESCRIPTION_MIN} characters: what the player sees and what moves`);
    }
    const layers = Array.isArray(sc.layers) ? sc.layers : [];
    const actors = Array.isArray(sc.actors) ? sc.actors : [];
    // A living scene is a 3D place with living characters (game-engine-godot): its layers and motion are in that world.
    const design = sc.living === undefined ? null : readLivingDesign(root, sc, where, byId, fail);
    const living = design !== null;
    const minLayers = isMenu ? 1 : living ? 0 : MIN_LAYERS;
    if (layers.length < minLayers) fail("A10", `${where}.layers`, `${layers.length} layer(s); a ${sc.kind} scene needs at least ${minLayers} (sky/far, middle, ground, foreground)`);
    let backgrounds = 0;
    for (const id of layers) {
      const a = byId.get(id);
      if (!a) fail("A10", `${where}.layers`, `"${id}" is not an asset id`);
      else if (!WORLD_KINDS.has(a.kind)) fail("A10", `${where}.layers`, `"${id}" is a ${a.kind}, not a layer or background`);
      else {
        used.add(id);
        if (a.kind === "background") backgrounds++;
      }
    }
    if (layers.length && backgrounds === 0) fail("A10", `${where}.layers`, "no background asset - the back of the scene is missing");
    // A20: where the game is played is a place built in Blender after the owner's picture, never a picture pasted in.
    if (!isMenu && !living) for (const id of layers) if (WORLD_KINDS.has(byId.get(id)?.kind)) checkPlaceLayer(root, byId.get(id), fail, placesSeen);
    const actorKinds = [];
    for (const id of actors) {
      const a = byId.get(id);
      if (!a) fail("A10", `${where}.actors`, `"${id}" is not an asset id`);
      else if (!ACTOR_KINDS.has(a.kind)) fail("A10", `${where}.actors`, `"${id}" is a ${a.kind}, not an actor`);
      else {
        used.add(id);
        actorKinds.push(a.kind);
      }
    }
    const spawns = sc.spawns === undefined ? [] : sc.spawns;
    if (!Array.isArray(spawns)) fail("A10", `${where}.spawns`, "must be a list of asset ids the scene puts on screen from game data");
    else {
      for (const id of spawns) {
        const a = byId.get(id);
        if (!a) fail("A10", `${where}.spawns`, `"${id}" is not an asset id`);
        else if (!ACTOR_KINDS.has(a.kind)) fail("A10", `${where}.spawns`, `"${id}" is a ${a.kind}, not an actor`);
        else used.add(id);
      }
    }
    if (sc.music !== undefined) {
      const m = byId.get(sc.music);
      if (!m || m.kind !== "music") fail("A10", `${where}.music`, `"${sc.music}" is not a music asset`);
      else used.add(m.id);
    }
    if (sc.altMusic !== undefined) {
      if (!Array.isArray(sc.altMusic)) fail("A10", `${where}.altMusic`, "must be a list of music asset ids the scene switches to from game data");
      else {
        for (const id of sc.altMusic) {
          const x = byId.get(id);
          if (!x || x.kind !== "music") fail("A10", `${where}.altMusic`, `"${id}" is not a music asset`);
          else used.add(id);
        }
      }
    }
    if (sc.sfx !== undefined) {
      if (!Array.isArray(sc.sfx)) fail("A10", `${where}.sfx`, "must be a list of sfx asset ids the scene plays");
      else {
        for (const id of sc.sfx) {
          const x = byId.get(id);
          if (!x || x.kind !== "sfx") fail("A10", `${where}.sfx`, `"${id}" is not an sfx asset`);
          else used.add(id);
        }
      }
    }
    if (BATTLE_SCENES.has(sc.kind)) {
      if (!actorKinds.includes("character")) fail("A10", `${where}.actors`, "a battle needs at least one player character");
      if (!actorKinds.some((k) => k === "enemy" || k === "boss")) fail("A10", `${where}.actors`, "a battle needs at least one enemy or boss");
    }
    if (SETTLEMENT_SCENES.has(sc.kind) && actorKinds.filter((k) => k === "npc" || k === "character").length < MIN_SETTLEMENT_ACTORS) {
      fail("A10", `${where}.actors`, `a ${sc.kind} needs at least ${MIN_SETTLEMENT_ACTORS} people in it`);
    }
    const ambient = Array.isArray(sc.ambient) ? sc.ambient : [];
    const minAmbient = isMenu ? 1 : living ? 0 : MIN_AMBIENT;
    if (ambient.length < minAmbient) fail("A10", `${where}.ambient`, `${ambient.length} ambient motion(s); at least ${minAmbient} - a world that does not move is a wallpaper`);
    const kindsSeen = new Set();
    const sceneAssets = new Set([...layers, ...actors, ...(Array.isArray(spawns) ? spawns : [])]);
    ambient.forEach((m, j) => {
      const mw = `${where}.ambient[${m && m.id ? m.id : j}]`;
      if (!m || !AMBIENT_KINDS.includes(m.kind)) return fail("A10", `${mw}.kind`, `must be one of ${AMBIENT_KINDS.join(", ")}`);
      kindsSeen.add(m.kind);
      if (!Array.isArray(m.targets) || m.targets.length === 0) fail("A10", `${mw}.targets`, "name the asset ids that move");
      else {
        for (const t of m.targets) {
          const a = byId.get(t);
          if (!a) fail("A10", `${mw}.targets`, `"${t}" is not an asset id`);
          else if (!sceneAssets.has(t) && a.kind !== "fx") fail("A10", `${mw}.targets`, `"${t}" is not in this scene's layers, actors or spawns`);
          else used.add(t);
        }
      }
      if (typeof m.note !== "string" || m.note.trim().length < NOTE_MIN) fail("A10", `${mw}.note`, `say what moves and how, at least ${NOTE_MIN} characters`);
    });
    if (!isMenu && !living && kindsSeen.size < MIN_AMBIENT_KINDS) fail("A10", `${where}.ambient`, `only ${kindsSeen.size} kind(s) of motion; use at least ${MIN_AMBIENT_KINDS} (e.g. parallax + particles + tween)`);
    const minAnimated = isMenu ? 1 : MIN_ANIMATED;
    if (!Number.isInteger(sc.minAnimated) || sc.minAnimated < minAnimated) {
      fail("A10", `${where}.minAnimated`, `an integer >= ${minAnimated}: how many objects the runtime gate must see moving`);
    }
  });
  const stiff = new Set(scenes.filter((s) => s && s.kind !== "menu" && s.living === undefined).flatMap((s) => [...(Array.isArray(s.actors) ? s.actors : []), ...(Array.isArray(s.spawns) ? s.spawns : [])]).filter((id) => LIVING_KINDS.has(byId.get(id)?.kind) && byId.get(id).puppet === undefined && byId.get(id).sprites === undefined));
  if (stiff.size && !(typeof bible.stillCharacters === "string" && bible.stillCharacters.trim().length >= STILL_WORDS_MIN)) {
    fail("A15", [...stiff].slice(0, 12).join(", "), "flat pictures that slide about. A picture is the concept; the character in the game lives. A 2D game gets a Blender model of the owner's picture filmed into a sprite sheet (skill game-living-2d, then `sprites` in the asset), a 3D game gets a body (skill game-engine-godot, then `living` in the scene). 2D does not mean still. Only if the owner asked for characters that do not move, quote their words in artBible.stillCharacters");
  }
  for (const a of assets) if (a && a.puppet !== undefined) checkPuppet(root, a, fail);
  for (const a of assets) if (a && a.sprites !== undefined) checkSprites(root, a, fail);
  checkSounds(root, scenes, byId, used, fail);
  for (const a of assets) {
    if (a && MUST_APPEAR_IN_SCENE.has(a.kind) && byId.get(a.id) === a && !used.has(a.id)) {
      fail("A11", `assets[${a.id}]`, "is in no scene - art that never appears is not content");
    }
    if (a && AUDIO_KINDS.has(a.kind) && byId.get(a.id) === a && !used.has(a.id)) {
      fail("A11", `assets[${a.id}]`, `no scene lists it in its ${a.kind === "music" ? "music or altMusic" : "sfx"} - a sound nothing plays`);
    }
    if (a && a.kind === "fx" && byId.get(a.id) === a && !used.has(a.id)) {
      fail("A11", `assets[${a.id}]`, "an fx asset must be the target of at least one ambient motion");
    }
  }

  // ---- code scan
  const waivers = Array.isArray(doc.codeWaivers) ? doc.codeWaivers : [];
  const waiverKeys = new Map();
  waivers.forEach((w, i) => {
    const where = `codeWaivers[${i}]`;
    if (!w || typeof w.file !== "string" || !Number.isInteger(w.line)) return fail("A12", where, "needs file and line");
    if (typeof w.reason !== "string" || w.reason.trim().length < WAIVER_REASON_MIN) fail("A12", `${where}.reason`, `at least ${WAIVER_REASON_MIN} characters`);
    waiverKeys.set(`${w.file.replace(/\\/g, "/")}:${w.line}`, { used: false, where });
  });
  let codeFiles = 0;
  for (const file of listCodeFiles(root)) {
    codeFiles++;
    const rel = relative(root, file).replace(/\\/g, "/");
    const lines = readFileSync(file, "utf8").split(/\r?\n/);
    lines.forEach((line, idx) => {
      const n = idx + 1;
      const hit = PRIMITIVE_PATTERNS.some((re) => re.test(line))
        ? "draws a primitive shape"
        : CODE_PLACEHOLDER_RE.test(line)
          ? "carries placeholder wording"
          : null;
      if (!hit) return;
      const w = waiverKeys.get(`${rel}:${n}`);
      if (w) {
        w.used = true;
        return;
      }
      fail("A12", `${rel}:${n}`, `${hit}: ${line.trim().slice(0, 100)} - use an inventory texture, or waive this exact line with a reason (health bar fill, hit box debug off in build)`);
    });
  }
  for (const [key, w] of waiverKeys) if (!w.used) fail("A12", w.where, `waiver ${key} matches no hit - stale waivers hide new ones`);
  if (codeFiles === 0) fail("A12", ".", "no source files found - the code scan cannot pass on an empty tree");

  return { findings, summary: { assets: assets.length, scenes: scenes.length, codeFiles } };
}

/** A18: the living 2D body of a picture is there, is this one's, and was made from the picture that ships. */
function checkPuppet(root, a, fail) {
  const where = `assets[${a.id}].puppet`;
  const path = typeof a.puppet === "string" ? resolve(root, a.puppet) : "";
  if (!path.endsWith(".json") || !existsSync(path) || !existsSync(path.replace(/json$/, "png"))) return fail("A18", where, "must be the .json that rig2d.py wrote, with its .png beside it (skill game-living-2d)");
  let body;
  try {
    body = JSON.parse(readFileSync(path, "utf8"));
  } catch (e) {
    return fail("A18", where, `not valid JSON: ${e.message}`);
  }
  if (body.id !== a.id) return fail("A18", where, `is the body of "${body.id}"`);
  const file = typeof a.file === "string" ? resolve(root, a.file) : "";
  if (existsSync(file) && body.sha !== sha256(readFileSync(file)).slice(0, 16)) fail("A18", where, "was made from another picture - run rig2d.py again and look at its check picture");
}

const MADE_KEYS = ["Camera", "RenderTime", "Render Time", "Scene", "Likeness", "Sprites"]; // text programs write into the pictures they make
const placesSeen = new Set();

/** The keys of a PNG's text chunks. Blender writes Camera, Scene and RenderTime into every picture it renders. */
function pngTextKeys(buf) {
  const keys = [];
  for (let at = 8; at + 8 <= buf.length; ) {
    const len = buf.readUInt32BE(at);
    const kind = buf.toString("latin1", at + 4, at + 8);
    if (kind === "tEXt" || kind === "iTXt" || kind === "zTXt") {
      const body = buf.subarray(at + 8, at + 8 + len);
      keys.push(body.toString("latin1", 0, Math.max(0, body.indexOf(0))));
    }
    if (kind === "IEND") break;
    at += 12 + len;
  }
  return keys;
}

/** Runs check-place.mjs and returns its report, or null with the reason. */
function placeReport(reference, render, out, name) {
  const run = spawnSync(process.execPath, [join(SCRIPTS, "check-place.mjs"), "--reference", reference, "--render", render, "--out", out, "--name", name, "--json"], { encoding: "utf8" });
  try {
    return { report: JSON.parse(run.stdout) };
  } catch {
    return { why: `${run.stderr}${run.stdout}`.trim().split(/\r?\n/).pop() };
  }
}
const tally = (problems) => { const c = {}; for (const p of problems) c[p.code] = (c[p.code] ?? 0) + 1; return Object.entries(c).map(([k, v]) => `${k} x${v}`).join(", "); };

/** A20: a world layer is a layer Blender rendered of a place, and that place is the place in the owner's picture. */
function checkPlaceLayer(root, a, fail, seen) {
  const at = `assets[${a.id}].place`;
  if (typeof a.place !== "string") return fail("A20", at, `"${a.id}" is a picture pasted in as the world. Build the place in Blender after the owner's picture of it, render its layers with render_place.py, and set place on this asset`);
  const path = resolve(root, a.place);
  if (!path.endsWith(".json") || !existsSync(path)) return fail("A20", at, "must be the .json that render_place.py wrote");
  let place;
  try {
    place = JSON.parse(readFileSync(path, "utf8"));
  } catch (e) {
    return fail("A20", at, `not valid JSON: ${e.message}`);
  }
  if (place.tool !== "render_place.py") return fail("A20", at, "was not written by render_place.py");
  const entry = (place.layers ?? []).find((l) => l.id === a.id);
  if (!entry) return fail("A20", at, `the place "${place.id}" has no layer called ${a.id}`);
  const file = typeof a.file === "string" ? resolve(root, a.file) : "";
  if (!existsSync(file) || sha256(readFileSync(file)) !== entry.sha256) fail("A20", `assets[${a.id}].file`, "is not the layer Blender rendered: it changed after render_place.py, or it is another picture");
  if (seen.has(path)) return;
  seen.add(path);
  const pw = `place ${place.id}`;
  const model = place.model ? resolve(root, place.model) : "";
  if (!model || !existsSync(model)) fail("A20", pw, `the Blender place ${place.model} is not on disk`);
  else if (sha256(readFileSync(model)) !== place.sha256) fail("A20", pw, `${place.model} changed after it was rendered - run render_place.py again`);
  const ref = place.reference ? resolve(root, place.reference) : "";
  if (!ref || !existsSync(ref)) return fail("A20", pw, "names no reference on disk: the owner's picture of this place is what it is held against");
  const given = typeof place.reference_given === "string" ? place.reference_given.trim() : "";
  if (given.length < 8 || /^REPLACE/i.test(given)) return fail("A20", pw, "reference_given is empty: write what the owner said when they gave this picture. A picture they never gave is no reference");
  const made = pngTextKeys(readFileSync(ref)).filter((k) => MADE_KEYS.includes(k));
  if (made.length) return fail("A20", pw, `${place.reference} is a picture a program made (${made.join(", ")}): only the owner's picture is the reference`);
  const view = place.view?.file ? resolve(root, place.view.file) : "";
  if (!view || !existsSync(view) || sha256(readFileSync(view)) !== place.view.sha256) return fail("A20", pw, "its whole view is missing or changed after render_place.py");
  if (!pngTextKeys(readFileSync(view)).some((k) => k === "RenderTime" || k === "Camera")) return fail("A20", pw, "its view was not rendered by Blender");
  const out = join(root, ".work", "place-check", String(place.id));
  const held = placeReport(ref, view, out, String(place.id));
  if (!held.report) return fail("A20", pw, `check-place could not judge: ${held.why}`);
  if (!held.report.pass) fail("A20", pw, `not the place in the owner's picture: ${held.report.problems.length} problems (${tally(held.report.problems)}) - look at ${held.report.picture} and ${held.report.details?.picture ?? "details.png"}, fix the place in Blender and render it again`);
  // The layers stack back into the view, so the game shows the place that was held against the picture.
  const pictures = (place.layers ?? []).map((l) => resolve(root, l.file)).filter((f) => existsSync(f)).map((f) => decodePng(readFileSync(f)));
  const v = decodePng(readFileSync(view));
  if (pictures.length !== (place.layers ?? []).length || pictures.some((p) => p.width !== v.width || p.height !== v.height)) return fail("A20", pw, "a layer is missing or not the size of the view");
  const stack = Buffer.alloc(v.width * v.height * 4);
  for (const p of pictures) for (let i = 0; i < stack.length; i += 4) {
    const k = p.data[i + 3] / 255;
    for (let c = 0; c < 3; c++) stack[i + c] = Math.round(p.data[i + c] * k + stack[i + c] * (1 - k));
    stack[i + 3] = Math.max(stack[i + 3], p.data[i + 3]);
  }
  mkdirSync(out, { recursive: true });
  const stacked = join(out, "stacked.png");
  writeFileSync(stacked, encodePng(v.width, v.height, stack));
  const same = placeReport(view, stacked, join(out, "stacked"), `${place.id} layers`);
  const apart = same.report ? same.report.problems.filter((p) => p.code === "W1" || p.code === "W3" || p.code === "W5") : [];
  if (!same.report || apart.length) fail("A20", pw, `its layers do not stack into its view (${same.report ? tally(apart) : same.why}): render them again with render_place.py`);
}

/** A18: the sprite sheet of a character is there, is this one's, and was filmed by render_sprites.py. */
function checkSprites(root, a, fail) {
  const where = `assets[${a.id}].sprites`;
  const path = typeof a.sprites === "string" ? resolve(root, a.sprites) : "";
  if (!path.endsWith(".json") || !existsSync(path) || !existsSync(path.replace(/json$/, "png"))) return fail("A18", where, "must be the .json that render_sprites.py wrote, with its .png beside it (skill game-living-2d)");
  let sheet;
  try {
    sheet = JSON.parse(readFileSync(path, "utf8"));
  } catch (e) {
    return fail("A18", where, `not valid JSON: ${e.message}`);
  }
  if (sheet.tool !== "render_sprites.py") return fail("A18", where, "was not filmed by render_sprites.py: a sheet comes from the Blender model, never from a paint program or the image model");
  if (sheet.id !== a.id) fail("A18", where, `is the sheet of "${sheet.id}"`);
}

/** The design sheet of the 3D stage a scene is played on, checked against the scene; {} when it cannot be read. */
function readLivingDesign(root, sc, where, byId, fail) {
  const path = typeof sc.living === "string" ? resolve(root, sc.living) : null;
  if (!path || !path.endsWith(".json") || !existsSync(path)) {
    fail("A14", `${where}.living`, "must be the path of the Godot project's design.json, e.g. stage3d/design.json");
    return {};
  }
  let design;
  try {
    design = JSON.parse(readFileSync(path, "utf8"));
  } catch (e) {
    fail("A14", `${where}.living`, `not valid JSON: ${e.message}`);
    return {};
  }
  const onDisk = (model) => typeof model === "string" && existsSync(join(path, "..", model.replace(/^res:\/\//, "")));
  const people = [...new Set([...(Array.isArray(sc.actors) ? sc.actors : []), ...(Array.isArray(sc.spawns) ? sc.spawns : [])])].filter((id) => LIVING_KINDS.has(byId.get(id)?.kind));
  const flat = people.filter((id) => !onDisk(design.cast?.[id]?.model));
  if (flat.length) fail("A14", `${where}.living`, `still only a picture: ${flat.join(", ")} - give each one an entry of the same name in cast, with a 3D model made by game-engine-godot's sculpt.py`);
  if (!onDisk(design.stage?.model)) fail("A14", `${where}.living`, "the design names no 3D place (stage.model) that is on disk");
  return design;
}

function main() {
  const args = parseArgs(process.argv.slice(2));
  if (args.error) {
    console.error(`usage error: ${args.error}`);
    process.exit(2);
  }
  const root = resolve(args.root);
  if (!existsSync(root) || !statSync(root).isDirectory()) {
    console.error(`usage error: ${root} is not a directory`);
    process.exit(2);
  }
  if (args.prompt) {
    const doc = JSON.parse(readFileSync(resolve(root, args.content), "utf8"));
    const asset = (doc.assets || []).find((a) => a.id === args.prompt);
    if (!asset) {
      console.error(`usage error: no asset "${args.prompt}" in ${args.content}`);
      process.exit(2);
    }
    console.log(buildPrompt(doc.artBible, asset));
    process.exit(0);
  }
  const { findings, summary } = checkArt(root, args.content);
  if (args.json) console.log(JSON.stringify({ findings, summary }, null, 2));
  else {
    for (const f of findings) console.log(`FAIL ${f.code} ${f.where}: ${f.msg}`);
    console.log(`CHECK-ART assets=${summary.assets} scenes=${summary.scenes} codeFiles=${summary.codeFiles ?? 0} findings=${findings.length} -> ${findings.length ? "FAIL" : "PASS"}`);
  }
  process.exit(findings.length ? 1 : 0);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main();
