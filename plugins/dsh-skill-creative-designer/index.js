import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

// One skill, one plugin. Split out on 2026-12-09; upgraded to the artifact gate on 2026-12-10.
const BODY = readFileSync(new URL("./SKILL.md", import.meta.url), "utf8");
const BASE = fileURLToPath(new URL("./", import.meta.url)).replace(/[\\/]+$/, "");

const DESCRIPTION = "Use when the ask is to design, art-direct or critique visual work outside the browser - print, PDF, slides, social, desktop or mobile screens. Ships a design record gate that reads real PNG bytes, computes WCAG contrast and effective print dpi, and exits 1 on a copied template."

const WHEN_TO_USE =
  "Use when the ask is to design, art-direct, rebuild or critique visual work in a medium other than a browser page, or when one design system must hold across several mediums.";

export const name = "dsh-skill-creative-designer";
export const inject = ["skills"];

export function apply(ctx) {
  ctx.effect(() =>
    ctx.skills.register({
      name: "creative-designer",
      description: DESCRIPTION,
      whenToUse: WHEN_TO_USE,
      source: "dsh-skill-creative-designer",
      resourceBase: { kind: "directory", path: BASE },
      content: BODY,
    }),
  );
}
