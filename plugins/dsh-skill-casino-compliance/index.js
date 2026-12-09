import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

// One skill, one plugin. Split on 2026-12-09; upgraded to the artifact-gate form on 2026-12-10.
const BODY = readFileSync(new URL("./SKILL.md", import.meta.url), "utf8");
const BASE = fileURLToPath(new URL("./", import.meta.url)).replace(/[\\/]+$/, "");

const WHEN =
  "Use when a client says \"build a casino/sportsbook\", when choosing a licence or its class, when adding deposits, withdrawals or KYC, when a bonus has terms, or before a licensing application.";

export const name = "dsh-skill-casino-compliance";
export const inject = ["skills"];

export function apply(ctx) {
  ctx.effect(() =>
    ctx.skills.register({
      name: "casino-compliance",
      description: WHEN + " Build a licence-ready iGaming product, not a compliance narrative.",
      whenToUse: WHEN,
      source: "dsh-skill-casino-compliance",
      resourceBase: { kind: "directory", path: BASE },
      content: BODY,
    }),
  );
}
