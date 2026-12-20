import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

// One skill, one plugin. Split on 2026-12-09; upgraded to the artifact-gate form on 2026-12-10.
// 1.6.0 (2026-12-20): the reference server, the anti-default table and the sources moved to references/.
const BODY = readFileSync(new URL("./SKILL.md", import.meta.url), "utf8");
const BASE = fileURLToPath(new URL("./", import.meta.url)).replace(/[\\/]+$/, "");

const WHEN =
  "Use when building a game server, adding accounts or a shop, designing inventory or trading, sharding an MMO world, or reviewing a backend that will hold player value.";

export const name = "dsh-skill-game-backend";
export const inject = ["skills"];

export function apply(ctx) {
  ctx.effect(() =>
    ctx.skills.register({
      name: "game-backend",
      description: "Use when building a game server, adding accounts or a shop, or reviewing a backend that will hold player value. Ships an exported state package whose idempotency keys, mutation chains, audit joins and save versions a checker must accept.",
      whenToUse: WHEN,
      source: "dsh-skill-game-backend",
      resourceBase: { kind: "directory", path: BASE },
      content: BODY,
    }),
  );
}
