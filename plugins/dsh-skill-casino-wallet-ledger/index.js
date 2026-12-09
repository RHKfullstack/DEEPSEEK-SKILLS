import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

// One skill, one plugin. Split on 2026-12-09; upgraded to the artifact-gate form on 2026-12-10.
const BODY = readFileSync(new URL("./SKILL.md", import.meta.url), "utf8");
const BASE = fileURLToPath(new URL("./", import.meta.url)).replace(/[\\/]+$/, "");

const WHEN =
  "Use when building a wallet, player balance, deposit or withdrawal flow, a bonus engine, or when balances must be explainable to a regulator or an auditor.";

export const name = "dsh-skill-casino-wallet-ledger";
export const inject = ["skills"];

export function apply(ctx) {
  ctx.effect(() =>
    ctx.skills.register({
      name: "casino-wallet-ledger",
      description: "Use when building a wallet, player balance, deposit or withdrawal flow, a bonus engine, or when balances must be explainable to a regulator or an auditor. Build a verifiable double-entry wallet - an exported evidence package, a withdrawal state machine and daily reconciliation that must balance.",
      whenToUse: WHEN,
      source: "dsh-skill-casino-wallet-ledger",
      resourceBase: { kind: "directory", path: BASE },
      content: BODY,
    }),
  );
}
