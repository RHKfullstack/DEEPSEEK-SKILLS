import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

// One skill, one plugin. Added 2026-12-15: the owner of living characters in 2D games.
// 1.2.0 (2026-12-18): 2D characters go through Blender (render_sprites.py, sprite sheets, likeness gate P09-P13).
// 1.3.0 (2026-12-18): sheets are filmed only from a model character-from-picture passed (P14).
// 1.4.0 (2026-12-20): the rig check before filming, and the playtest loop after the gates.
const BODY = readFileSync(new URL("./SKILL.md", import.meta.url), "utf8");
const BASE = fileURLToPath(new URL("./", import.meta.url)).replace(/[\\/]+$/, "");

export const name = "dsh-skill-game-living-2d";
export const inject = ["skills"];

export function apply(ctx) {
  ctx.effect(() =>
    ctx.skills.register({
      name: "game-living-2d",
      description:
        "Use when a 2D or cartoon game needs characters that live. Each one goes through Blender. A model is built after the owner's picture until it passes check-likeness, then filmed from the side, cel-shaded with an ink line, into a sprite sheet with every clip, skill and story pose. Ships render_sprites.py, the Phaser body, a motion board the owner approves, and check-puppets.mjs, which films the model again and refuses sheets unlike the owner's picture.",
      whenToUse:
        "Use for every character, enemy, boss and pet of a 2D game, for their skills and story poses, when 2D characters look stiff or only slide, or when the owner says 2D, cartoon or not 3D.",
      source: "dsh-skill-game-living-2d",
      resourceBase: { kind: "directory", path: BASE },
      content: BODY,
    }),
  );
}
