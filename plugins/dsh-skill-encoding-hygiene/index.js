import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

// One skill, one plugin. Split from the pack on 2026-12-09; upgraded to a runnable gate on 2026-12-10.
// The gate itself lives in ./scripts/scan.mjs; ../tests/run-gate.mjs proves it.
const BODY = readFileSync(new URL("./SKILL.md", import.meta.url), "utf8");
const BASE = fileURLToPath(new URL("./", import.meta.url)).replace(/[\\/]+$/, "");

export const name = "dsh-skill-encoding-hygiene";
export const inject = ["skills"];

export function apply(ctx) {
  ctx.effect(() =>
    ctx.skills.register({
      name: "encoding-hygiene",
      description: "Use whenever writing files from a shell or script, when text shows a-circumflex-euro or a-dash, when a skill or config silently fails to parse, or when a validator reports a BOM. Ships a byte-level gate (scripts/scan.mjs) that fails the build on a BOM, invalid UTF-8 or a mojibake signature.",
      whenToUse: "Use whenever writing files from a shell or script, when text shows a-circumflex-euro or a-dash, when a config silently fails to parse, or before committing non-ASCII text.",
      source: "dsh-skill-encoding-hygiene",
      resourceBase: { kind: "directory", path: BASE },
      content: BODY,
    }),
  );
}
