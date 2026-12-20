import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

// One skill, one plugin. Added 2026-12-14: games on a real engine, with the tools found before they are fetched.
// 1.5.0 (2026-12-18): characters and places are built in Blender after the owner's picture; Godot is the stage.
// 1.6.0 (2026-12-18): G14 compares the character as the game draws it (-- --likeness), not a Blender render.
// 1.7.0 (2026-12-18): G15 compares the place as the game draws it (-- --place) with the owner's picture of it.
// 1.8.0 (2026-12-18): characters come from character-from-picture (G16); Godot opens only for a game the owner asked for.
// 1.9.0 (2026-12-20): the rig check, the playtest loop and game feel; tool, browser and body detail moved to references/.
const BODY = readFileSync(new URL("./SKILL.md", import.meta.url), "utf8");
const BASE = fileURLToPath(new URL("./", import.meta.url)).replace(/[\\/]+$/, "");

export const name = "dsh-skill-game-engine-godot";
export const inject = ["skills"];

export function apply(ctx) {
  ctx.effect(() =>
    ctx.skills.register({
      name: "game-engine-godot",
      description:
        "Use when the owner asks for a 3D game whose characters must move like living bodies, in a browser or a Windows exe (2D games use game-living-2d). Each character comes from character-from-picture first, and its passed model is rigged, given clips and put on stage here. Blender builds the place, and Godot only puts things on stage. Has a tool finder, a design-sheet template and check-godot.mjs, which refuses a character or place unlike its reference, a model that never passed, and statues.",
      whenToUse:
        "Use when the owner asks for a 3D game, also in a browser, a real game engine, Godot, a game exe or a 3D place, and before downloading any game engine or 3D tool. Not for a character alone: that is character-from-picture, which opens no engine.",
      source: "dsh-skill-game-engine-godot",
      resourceBase: { kind: "directory", path: BASE },
      content: BODY,
    }),
  );
}
