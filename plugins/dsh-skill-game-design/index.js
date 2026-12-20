import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

// One skill, one plugin. Split from the pack on 2026-12-09; upgraded to 1.1.0 on 2026-12-10
// with a design-pack gate (scripts/check-design.ps1), templates and verified fixtures.
// 1.2.0 (2026-12-20): the refusal table and the sources moved to references/.
const BODY = readFileSync(new URL("./SKILL.md", import.meta.url), "utf8");
const BASE = fileURLToPath(new URL("./", import.meta.url)).replace(/[\\/]+$/, "");

const DESCRIPTION =
  "Use when designing or reviewing game mechanics, when building a game from an engine template, " +
  "when balancing loot or progression, when adding multiplayer to a single-player design, or when " +
  "the ask is \"build a game\" and the design must pass a gate instead of the engine's default template.";

export const name = "dsh-skill-game-design";
export const inject = ["skills"];

export function apply(ctx) {
  ctx.effect(() =>
    ctx.skills.register({
      name: "game-design",
      description: DESCRIPTION,
      whenToUse: DESCRIPTION,
      source: "dsh-skill-game-design",
      resourceBase: { kind: "directory", path: BASE },
      content: BODY,
    }),
  );
}
