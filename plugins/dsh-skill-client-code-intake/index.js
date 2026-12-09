import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

// One skill, one plugin. Upgraded to 1.1.0 on 2026-12-10: the intake record is now an artifact with
// a checker (scripts/check-provenance.ps1), a template pair under templates/, and fixtures that
// prove one passing and three failing records.
const BODY = readFileSync(new URL("./SKILL.md", import.meta.url), "utf8");
const BASE = fileURLToPath(new URL("./", import.meta.url)).replace(/[\\/]+$/, "");

const DESCRIPTION = "Use when a client hands over a repository or archive to modify, rebrand or port, before quoting the work. Ships a hashed rights instrument, a warranty and indemnity clause, and a PROVENANCE record the gate refuses until the holder is named inside it."

export const name = "dsh-skill-client-code-intake";
export const inject = ["skills"];

export function apply(ctx) {
  ctx.effect(() =>
    ctx.skills.register({
      name: "client-code-intake",
      description: DESCRIPTION,
      whenToUse:
        "Use when a client hands over a repository or source archive to modify, rebrand, port or " +
        "extend, before quoting the work, when the client cannot say who owns the code, or when a " +
        "provenance record has to be produced and checked before any work starts.",
      source: "dsh-skill-client-code-intake",
      resourceBase: { kind: "directory", path: BASE },
      content: BODY,
    }),
  );
}
