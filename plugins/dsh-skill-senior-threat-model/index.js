import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

// One skill, one plugin. Threat-model upgrade 2026-12-10: artifact gate added.
const BODY = readFileSync(new URL("./SKILL.md", import.meta.url), "utf8");
const BASE = fileURLToPath(new URL("./", import.meta.url)).replace(/[\\/]+$/, "");

export const name = "dsh-skill-senior-threat-model";
export const inject = ["skills"];

export function apply(ctx) {
  ctx.effect(() =>
    ctx.skills.register({
      name: "senior-threat-model",
      description:
        "Use when designing or changing a trust boundary - auth, payment, upload, tenancy, external API - or when asked to threat model. Ships one committed THREAT-MODEL and a checker that refuses an asset with no value, a control with no owner and a boundary nothing crosses.",
      whenToUse:
        "Use when designing or changing a system boundary, adding authentication, authorization, payment, file upload or multi-tenancy, when asked to threat model or map attack surface, and before implementation of anything security-relevant.",
      source: "dsh-skill-senior-threat-model",
      resourceBase: { kind: "directory", path: BASE },
      content: BODY,
    }),
  );
}
