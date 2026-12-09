import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

// One skill, one plugin. The body ships beside this file; the gate lives in scripts/.
const BODY = readFileSync(new URL("./SKILL.md", import.meta.url), "utf8");
const BASE = fileURLToPath(new URL("./", import.meta.url)).replace(/[\\/]+$/, "");

export const name = "dsh-skill-senior-frontend-engineering";
export const inject = ["skills"];

export function apply(ctx) {
  ctx.effect(() =>
    ctx.skills.register({
      name: "senior-frontend-engineering",
      description: "Use when writing or reviewing a React/SPA/Vite change, when state ownership, async loading/empty/error states, effect dependencies, keys, accessibility or a bundle budget are in scope, or before claiming a frontend change is done - the evidence gate must exit 0.",
      whenToUse: "Use when writing or reviewing a React/SPA/Vite change, when state ownership, async loading/empty/error states, effect dependencies, keys, accessibility or a bundle budget are in scope, or before claiming a frontend change is done - the evidence gate must exit 0.",
      source: "dsh-skill-senior-frontend-engineering",
      resourceBase: { kind: "directory", path: BASE },
      content: BODY,
    }),
  );
}
