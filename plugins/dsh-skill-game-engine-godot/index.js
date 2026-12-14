import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

// One skill, one plugin. Added 2026-12-14: games on a real engine, with the tools found before they are fetched.
const BODY = readFileSync(new URL("./SKILL.md", import.meta.url), "utf8");
const BASE = fileURLToPath(new URL("./", import.meta.url)).replace(/[\\/]+$/, "");

export const name = "dsh-skill-game-engine-godot";
export const inject = ["skills"];

export function apply(ctx) {
  ctx.effect(() =>
    ctx.skills.register({
      name: "game-engine-godot",
      description:
        "Use when a game's characters must move like living bodies, in a browser or as a Windows exe, and when a generated character picture must become a 3D character. Runs Godot 4 and Blender by command. The owner decides the style and approves a line-up picture first. Has a finder for installed tools, a template driven by the owner's design sheet, scripts that sculpt a character, a stage for browser games, and check-godot.mjs, which refuses statues, sliding feet, dead keys and the wrong style.",
      whenToUse:
        "Use when the owner asks for a game with characters, also a browser or online game, for a 3D game, a cartoon, chibi, anime or realistic game character, rigged or living characters, a real game engine, Godot, Blender, a glTF model or a game exe, and before downloading any game engine or 3D tool.",
      source: "dsh-skill-game-engine-godot",
      resourceBase: { kind: "directory", path: BASE },
      content: BODY,
    }),
  );
}
