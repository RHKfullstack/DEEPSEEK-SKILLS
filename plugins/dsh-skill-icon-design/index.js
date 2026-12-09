import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

// One skill, one plugin. Split out on 2026-12-09; upgraded to 1.1.0 with a runnable gate.
const BODY = readFileSync(new URL("./SKILL.md", import.meta.url), "utf8");
const BASE = fileURLToPath(new URL("./", import.meta.url)).replace(/[\\/]+$/, "");

const DESCRIPTION =
  "Use when a product needs its own icons, when emoji or a mixed library stands in for an icon system, when icons look muddy at 16px, or when a set needs outline/solid/duotone/mono variants. Build one 24px family and prove it with the bundled gate - exit 0 or it does not ship.";

export const name = "dsh-skill-icon-design";
export const inject = ["skills"];

export function apply(ctx) {
  ctx.effect(() =>
    ctx.skills.register({
      name: "icon-design",
      description: DESCRIPTION,
      whenToUse:
        "Use when a product needs its own icons, when emoji or a mixed library is standing in for an icon system, when icons look muddy at 16px, when a set needs outline/solid/duotone/mono variants, or when an icon must animate.",
      source: "dsh-skill-icon-design",
      resourceBase: { kind: "directory", path: BASE },
      content: BODY,
    }),
  );
}
