import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

// One skill, one plugin. Added 2026-12-10: the systems owner for idle and auto-battler RPGs.
const BODY = readFileSync(new URL("./SKILL.md", import.meta.url), "utf8");
const BASE = fileURLToPath(new URL("./", import.meta.url)).replace(/[\\/]+$/, "");

export const name = "dsh-skill-game-genre-idle-rpg";
export const inject = ["skills"];

export function apply(ctx) {
  ctx.effect(() =>
    ctx.skills.register({
      name: "game-genre-idle-rpg",
      description:
        "Use when building an idle, AFK or auto-battler RPG with hero teams, stages and bosses, gear and loot, pets, chests, offline income, quests and achievements. Ships a tested deterministic core, data-driven screens with living 2D or 3D characters, a data template, and check-rpg.mjs, which plays the chapters as a scripted player and refuses walls, bad pacing, weak bosses, currencies without a sink, broken saves and impossible or double-paying quests.",
      whenToUse:
        "Use when the game is an idle RPG, AFK RPG, auto-battler, hero collector or a chibi team RPG with stages, and before reporting such a game done.",
      source: "dsh-skill-game-genre-idle-rpg",
      resourceBase: { kind: "directory", path: BASE },
      content: BODY,
    }),
  );
}
