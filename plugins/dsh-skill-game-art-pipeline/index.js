import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

// One skill, one plugin. Added 2026-12-10: the art and content owner for games.
// 1.4.0 (2026-12-18): places are built in Blender after the owner's picture (render_place.py, check-place.mjs, A20).
// 1.5.0 (2026-12-18): every character is built first with character-from-picture; Step 4c checks it once more in the game.
// 1.6.0 (2026-12-20): sound and the place check moved to references/.
const BODY = readFileSync(new URL("./SKILL.md", import.meta.url), "utf8");
const BASE = fileURLToPath(new URL("./", import.meta.url)).replace(/[\\/]+$/, "");

export const name = "dsh-skill-game-art-pipeline";
export const inject = ["skills"];

export function apply(ctx) {
  ctx.effect(() =>
    ctx.skills.register({
      name: "game-art-pipeline",
      description:
        "Use when a game needs characters, enemies, bosses, townspeople, props, effects or world scenes such as an arena, battle, city or map, or when a build shows shapes or one flat background where art should be. Generates concept art with generate_image from one art bible or cuts out the owner's own picture, holds every Blender-built character and place against the owner's reference picture, makes custom music and a sound of its own for every fighter, and gates the inventory.",
      whenToUse:
        "Use whenever a game needs art - characters, enemies, bosses, NPCs, props, effects, world layers and backgrounds for arenas, battles, towns, cities, maps or dungeons - whenever a game build draws entities with shapes or shows a static background, and whenever a game needs music or sound effects, or its sound is basic, repeated or does not fit.",
      source: "dsh-skill-game-art-pipeline",
      resourceBase: { kind: "directory", path: BASE },
      content: BODY,
    }),
  );
}
