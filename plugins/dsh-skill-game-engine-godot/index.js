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
        "Use when building a 3D game, a Windows game exe, or any game whose characters must move like living bodies. Runs on Godot 4 and Blender from the command line. The owner decides the style (cartoon, chibi, realistic or any other) and approves a line-up picture first. Ships a finder for tools already installed, a template driven by the owner's design sheet, a Blender restyler, and check-godot.mjs, which refuses statues, sliding feet, dead keys and the wrong style.",
      whenToUse:
        "Use when the owner asks for a 3D game, a cartoon, chibi, anime or realistic game character, rigged or living characters, a real game engine, Godot, Blender, a glTF model or a game exe, and before downloading any game engine or 3D tool.",
      source: "dsh-skill-game-engine-godot",
      resourceBase: { kind: "directory", path: BASE },
      content: BODY,
    }),
  );
}
