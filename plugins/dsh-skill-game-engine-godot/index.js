import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

// One skill, one plugin. Added 2026-12-14: games on a real engine, with the tools found before they are fetched.
// 1.5.0 (2026-12-18): characters and places are built in Blender after the owner's picture; Godot is the stage.
// 1.6.0 (2026-12-18): G14 compares the character as the game draws it (-- --likeness), not a Blender render.
// 1.7.0 (2026-12-18): G15 compares the place as the game draws it (-- --place) with the owner's picture of it.
const BODY = readFileSync(new URL("./SKILL.md", import.meta.url), "utf8");
const BASE = fileURLToPath(new URL("./", import.meta.url)).replace(/[\\/]+$/, "");

export const name = "dsh-skill-game-engine-godot";
export const inject = ["skills"];

export function apply(ctx) {
  ctx.effect(() =>
    ctx.skills.register({
      name: "game-engine-godot",
      description:
        "Use when a 3D game's characters must move like living bodies, in a browser or a Windows exe, and when the owner's reference picture must become a 3D character (2D games use game-living-2d). Blender builds every character and place to copy the owner's picture, and Godot only puts them on stage. Has a tool finder, a design-sheet template that draws each character and the place as the game shows them, and check-godot.mjs, which refuses a character or place unlike its reference and statues.",
      whenToUse:
        "Use when the owner asks for a 3D game, also in a browser, for a 3D character in any style (cartoon, chibi, anime, realistic) that must look exactly like their picture, a real game engine, Godot, Blender, a glTF model or a game exe, and before downloading any game engine or 3D tool.",
      source: "dsh-skill-game-engine-godot",
      resourceBase: { kind: "directory", path: BASE },
      content: BODY,
    }),
  );
}
