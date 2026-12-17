import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

// One skill, one plugin. Added 2026-12-15: the owner of living characters in 2D games.
const BODY = readFileSync(new URL("./SKILL.md", import.meta.url), "utf8");
const BASE = fileURLToPath(new URL("./", import.meta.url)).replace(/[\\/]+$/, "");

export const name = "dsh-skill-game-living-2d";
export const inject = ["skills"];

export function apply(ctx) {
  ctx.effect(() =>
    ctx.skills.register({
      name: "game-living-2d",
      description:
        "Use when a 2D or cartoon game needs characters that live. Cuts the owner's own picture, or one they approved, into parts, keeps every pixel of it, puts bones in it, and makes it breathe, blink, walk, strike with its own weapon, take hits, fall and cheer in Phaser 4, with no 3D and no frame animation. Ships the rig tool, the motion runtime, a motion board the owner approves, and check-puppets.mjs, which refuses pictures that only slide.",
      whenToUse:
        "Use for every character, enemy, boss and pet of a 2D game, when 2D characters look stiff or only slide, or when the owner says 2D, cartoon or not 3D.",
      source: "dsh-skill-game-living-2d",
      resourceBase: { kind: "directory", path: BASE },
      content: BODY,
    }),
  );
}
