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
        "Use when a 3D game's characters must move like living bodies, in a browser or a Windows exe, and when a generated picture must become a 3D character (2D games use game-living-2d). Runs Godot 4 and Blender by command. The owner decides the style and approves a line-up picture first. Has a finder for installed tools, a template driven by a design sheet, scripts that sculpt a character, a stage for browser games, and check-godot.mjs, which refuses statues, sliding feet, dead keys and wrong styles. Version 1.4 adds a likeness-first path for turning an owner-approved drawing into an intact, cel-shaded 3D hero preview without slicing or generic restyling; outline hierarchy, cleaned-skin texture edits and honest preview-versus-rig labels are required.",
      whenToUse:
        "Use when the owner asks for a 3D game, also in a browser, for a 3D character in any style (cartoon, chibi, anime, realistic), a real game engine, Godot, Blender, a glTF model or a game exe, and before downloading any game engine or 3D tool.",
      source: "dsh-skill-game-engine-godot",
      resourceBase: { kind: "directory", path: BASE },
      content: BODY,
    }),
  );
}
