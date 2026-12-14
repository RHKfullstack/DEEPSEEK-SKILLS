import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

// One skill, one plugin. Added 2026-12-10: the engine owner for browser games.
const BODY = readFileSync(new URL("./SKILL.md", import.meta.url), "utf8");
const BASE = fileURLToPath(new URL("./", import.meta.url)).replace(/[\\/]+$/, "");

export const name = "dsh-skill-game-engine-web";
export const inject = ["skills"];

export function apply(ctx) {
  ctx.effect(() =>
    ctx.skills.register({
      name: "game-engine-web",
      description:
        "Use when building a browser or HTML5 game, or when a game is one HTML file drawing shapes on a canvas. Builds on Phaser 4 with Vite, loads every texture from the art inventory, makes painted worlds move in layers, puts living 2D characters in them or menus over a living 3D stage, and proves it in headless Chrome with check-runtime.mjs.",
      whenToUse:
        "Use when building or fixing a browser, HTML5 or web 2D game, a game.html, a canvas game, an idle or auto-battler RPG, or any Phaser project, and before reporting a web game done.",
      source: "dsh-skill-game-engine-web",
      resourceBase: { kind: "directory", path: BASE },
      content: BODY,
    }),
  );
}
