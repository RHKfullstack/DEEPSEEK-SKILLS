import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

// One skill, one plugin. Upgraded to an artifact gate on 2026-12-10:
// the preview is a record validated by scripts/preview-gate.mjs, not a paragraph.
const BODY = readFileSync(new URL("./SKILL.md", import.meta.url), "utf8");
const BASE = fileURLToPath(new URL("./", import.meta.url)).replace(/[\\/]+$/, "");

export const name = "dsh-skill-live-preview-gate";
export const inject = ["skills"];

const DESCRIPTION =
  "Use before any change with a running surface reaches production, and before reporting one complete - serve the change on 127.0.0.1, then validate a preview record with the bundled checker so the live URL, the screenshot hash and an approval that names a person and a time are proven instead of claimed.";

export function apply(ctx) {
  ctx.effect(() =>
    ctx.skills.register({
      name: "live-preview-gate",
      description: DESCRIPTION,
      whenToUse:
        "Use before writing to the production tree on any feature, UI, API, CLI, migration or docs change that has a running surface, and before reporting such a change complete.",
      source: "dsh-skill-live-preview-gate",
      resourceBase: { kind: "directory", path: BASE },
      content: BODY,
    }),
  );
}
