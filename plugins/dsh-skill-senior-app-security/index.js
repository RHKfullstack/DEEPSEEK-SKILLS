import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

// One skill, one plugin. Split on 2026-12-09; upgraded to the artifact-gate form on 2026-12-10.
const BODY = readFileSync(new URL("./SKILL.md", import.meta.url), "utf8");
const BASE = fileURLToPath(new URL("./", import.meta.url)).replace(/[\\/]+$/, "");

const WHEN =
  "Use on any change touching auth, permissions, uploads, user input, or rendered HTML, and before shipping a login, API endpoint, or multi-tenant query.";

export const name = "dsh-skill-senior-app-security";
export const inject = ["skills"];

export function apply(ctx) {
  ctx.effect(() =>
    ctx.skills.register({
      name: "senior-app-security",
      description: "Use on any change touching auth, permissions, uploads, user input or rendered HTML, and before shipping a login, endpoint or multi-tenant query. Ships a 27-check scanner whose five blocker classes an artifact cannot clear; only a code fix closes them.",
      whenToUse: WHEN,
      source: "dsh-skill-senior-app-security",
      resourceBase: { kind: "directory", path: BASE },
      content: BODY,
    }),
  );
}
