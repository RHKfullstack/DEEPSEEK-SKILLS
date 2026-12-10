#!/usr/bin/env node
// Owns turning a generated video's soundtrack into a game music loop: cut, loudness-normalised to
// -16 LUFS, faded at both ends so the loop point does not click, and encoded to OGG and MP3.
// The video itself stays untouched as the raw proof of generation.
//
// Usage: node music-from-video.mjs --in <art/raw/id.mp4> --out <public/audio/id.ogg>
//          [--start 0] [--seconds <length>] [--formats ogg,mp3]
// Exit: 0 written, 2 usage error, 3 ffmpeg or ffprobe failed or the video has no audio.

import { mkdirSync, existsSync } from "node:fs";
import { dirname, resolve, extname } from "node:path";
import { spawnSync } from "node:child_process";

const FADE_IN = 0.05;
const FADE_OUT = 0.6;
const MIN_SECONDS = 8;

function parse(argv) {
  const a = { start: 0, seconds: 0, formats: "ogg,mp3" };
  for (let i = 0; i < argv.length; i++) {
    const k = argv[i];
    if (["--in", "--out", "--formats"].includes(k)) a[k.slice(2)] = argv[++i];
    else if (["--start", "--seconds"].includes(k)) a[k.slice(2)] = Number(argv[++i]);
    else return { error: `unknown argument ${k}` };
  }
  if (!a.in || !a.out) return { error: "--in <video> and --out <file.ogg> are required" };
  if (extname(a.out).toLowerCase() !== ".ogg") return { error: "--out names the .ogg file; the .mp3 is written beside it" };
  if (!(a.start >= 0) || !(a.seconds >= 0)) return { error: "--start and --seconds are seconds >= 0" };
  return a;
}

function run(cmd, args) {
  const r = spawnSync(cmd, args, { encoding: "utf8" });
  if (r.error) return { error: `${cmd} is not on PATH - install ffmpeg (winget install Gyan.FFmpeg)` };
  if (r.status !== 0) return { error: `${cmd} failed: ${(r.stderr || "").trim().split(/\r?\n/).pop()}` };
  return { out: r.stdout };
}

function main() {
  const a = parse(process.argv.slice(2));
  const stop = (code, msg) => {
    console.error(`music-from-video: ${msg}`);
    process.exit(code);
  };
  if (a.error) stop(2, a.error);
  const input = resolve(a.in);
  if (!existsSync(input)) stop(2, `${a.in} is not on disk`);
  const probe = run("ffprobe", ["-v", "error", "-show_entries", "format=duration:stream=codec_type", "-of", "json", input]);
  if (probe.error) stop(3, probe.error);
  const info = JSON.parse(probe.out);
  if (!(info.streams ?? []).some((s) => s.codec_type === "audio")) stop(3, "the video has no audio stream - generate it with a model that writes sound");
  const total = Number(info.format.duration);
  const length = a.seconds > 0 ? Math.min(a.seconds, total - a.start) : total - a.start;
  if (!(length >= MIN_SECONDS)) stop(3, `only ${length.toFixed(2)} s of audio after --start; a music loop needs ${MIN_SECONDS} s`);
  const filter = `loudnorm=I=-16:TP=-1.5:LRA=11,afade=t=in:st=0:d=${FADE_IN},afade=t=out:st=${(length - FADE_OUT).toFixed(3)}:d=${FADE_OUT}`;
  const ogg = resolve(a.out);
  mkdirSync(dirname(ogg), { recursive: true });
  const codecs = { ogg: ["-c:a", "libvorbis", "-q:a", "5"], mp3: ["-c:a", "libmp3lame", "-q:a", "3"] };
  const written = [];
  for (const f of a.formats.split(",").map((x) => x.trim().toLowerCase())) {
    if (!codecs[f]) stop(2, `unknown format "${f}" (ogg, mp3)`);
    const target = ogg.replace(/\.ogg$/i, `.${f}`);
    const r = run("ffmpeg", ["-hide_banner", "-loglevel", "error", "-y", "-ss", String(a.start), "-t", length.toFixed(3), "-i", input, "-vn", "-ac", "2", "-ar", "44100", "-af", filter, ...codecs[f], target]);
    if (r.error) stop(3, r.error);
    written.push(target);
  }
  console.log(`MUSIC-FROM-VIDEO seconds=${length.toFixed(2)} -> ${written.join(", ")}`);
}

main();
