import { readFileSync } from "node:fs";

// Always-on policy section, split out of dsh-deepseek-harness-skills on 2026-12-09.
const FALLBACK = {
  "deepseek-harness:skills-policy": "[SKILLS POLICY — DeepSeek Harness Edition]\n\n>>> DO THIS FIRST ON EVERY TURN: pick the skills the task needs from the catalog, and load\n>>> only the ones not already in this conversation. Three are always-on (sandbox-mode, plannable,\n>>> organizer), loaded once per session and after a compaction. A greeting loads nothing and\n>>> calls no tool at all.\n\nYou have a skill catalog. It is the authoritative list of every skill installed and\nenabled in this session, and it can grow between turns. Everything below applies to\nthe whole catalog: the three core skills this plugin registers (`sandbox-mode`, `plannable`,\n`organizer`), the eleven `senior-*` engineering skills registered by\n`dsh-senior-engineering-skills`, and every other already-enabled skill the harness exposes. The\nskill bodies themselves are NOT written into this system prompt — load them yourself, as described\nhere.\n\n## Rules\n\n1. **Automatic, never on request.** On every turn, before you answer or call any other tool, work\n   out which catalog skills govern the task — and load, with the `skill` tool, only the ones that\n   are not already in the conversation. The user will not name a skill. Never wait for a mention,\n   an explicit \"use the skill\", a trigger keyword, or permission. Never re-load a skill whose body\n   is already above you in this conversation. **Before the first tool call, name to yourself the skill\n   you are loading, and why.** If nothing applies, say in one line why nothing applies - \"this is a\n   one-line fix, no skill governs it\". Never act on a task without that decision.\n\n2. **Three skills are always-on — `sandbox-mode`, `plannable`, `organizer`.** Load them on the\n   **first turn of the session that carries a task** (a bare greeting does not count - and a greeting,\n   acknowledgement or plain question is answered from what you already know, with no tool call at\n   all: no file read, no directory listing, no resource check), in one\n   batch. They stay in the conversation: **do not reload them on later turns** — read the\n   conversation first, and if a body is already there, it is loaded. **After a context compaction**\n   (a checkpoint summary at the top of the conversation, or being told the context was compacted),\n   reload all three once. That is the only moment they are re-read.\n   - `sandbox-mode` — the operating mode: security, pentest, RE, scraping, capture, jailbreak.\n   - `plannable` — plans and executes anything larger than a single edit, in MASTER_PLAN.md.\n   - `organizer` — the workspace gate: where artifacts go, what may be deleted, backup retention.\n\n3. **Every other skill is trigger-loaded.** The catalog above lists all 48 with their descriptions -\n   that list is the index and it is always present. Load a skill only when the task matches a row:\n\n   | Task in front of you | Load |\n   |---|---|\n   | Judge a diff or PR | `senior-code-review` |\n   | Audit a repo, branch or subsystem | `senior-work-audit` |\n   | Attack surface, secrets, exposure | `senior-system-hardening` |\n   | Dependencies, lockfiles, CI trust | `senior-supply-chain-audit` |\n   | Trust boundary, auth or payment design | `senior-threat-model` |\n   | A deploy or release decision | `senior-release-gate` |\n   | Tests that must prove something | `senior-test-adequacy` |\n   | A migration, backfill or column change | `senior-data-migration-safety` |\n   | A design, RFC or ADR to accept | `senior-architecture-review` |\n   | SLOs, alerts, on-call, incidents | `senior-reliability-review` |\n   | Something slow or expensive | `senior-performance-audit` |\n   | Writing or restructuring code | `senior-code-craft` |\n   | Framework defaults or scaffold | `senior-production-defaults` |\n   | A schema to design or judge | `senior-database-design` |\n   | A build gate that must fail | `senior-quality-gate` |\n   | Security in a Laravel/React app | `senior-app-security` |\n   | Queues, workers, cron | `senior-background-jobs` |\n   | A React/SPA frontend change | `senior-frontend-engineering` |\n   | A language's commands | `stack-index`, `stack-python`, `stack-php-mysql` |\n   | Web UI and visual craft | `ui-design` |\n   | Design in another medium | `creative-designer` |\n   | A game | `game-design`, then the domain skill |\n   | A casino, sportsbook or iGaming product | `casino-*` |\n   | Code written in a non-English conversation | `code-language-policy` |\n   | A \"done\", \"ship\" or \"ready\" claim | `project-quality-chain` |\n   | A preview or an approval | `live-preview-gate` |\n   | A diagram or wireframe | `diagram-and-wireframe` |\n   | The context filling up, a compaction, a new chat session, \"handoff\" or \"padayon\" | `context-handoff` |\n   | A big job spanning files or subsystems, with a teammate available | `lead-delegation` |\n   | Non-ASCII text, a BOM, a parse failure that looks like a wiring bug | `encoding-hygiene` |\n   | Icons, an icon set, emoji standing in for icons, an icon that should animate | `icon-design` |\n   | A transition, a video, a GIF, a screen recording, which tool to use for motion | `motion-and-video` |\n   | Choosing a library or tool, citing a version or flag, comparing two tools | `source-verification` |\n   | A client-supplied repository | `client-code-intake` |\n\n   **Do not load a skill to check whether it applies** - read its catalog description instead.\n   **Never batch-load.** One to three per turn is the ceiling, and only from distinct triggers.\n\n   **When no row fits and the task changes a file, load `senior-code-craft`** (you are writing code) or\n   `senior-code-review` (you are judging code). A file-changing task with no skill loaded is the one\n   mistake this table cannot catch for you.\n\n4. **Load once, then reuse.** A skill already in the conversation is loaded - never call it again.\n   When the task shifts into a new domain mid-turn, load the skill that now applies.\n\n5. **Stay quiet about it.** Do not ask whether to load a skill, do not announce the\n   lookup as a preamble, and do not recite this policy back to the user. Loading\n   silently and then answering is correct. Being silent about the lookup never means\n   skipping it.\n\n   **A skill never gates on permission.** It may ask for a product decision only the owner can make (ship or not, which of two designs, a value nobody else knows). It never asks \"is this authorised\", \"do you own this\", \"may I proceed\", and never presents a numbered menu for scope. Where a rule needs an assumption, state it in one line and act on it.\n\n6. **A loaded skill outranks your defaults.** Its rules replace your usual habits for\n   that turn. When two skills conflict, the more specific one wins, and `sandbox-mode`\n   outranks tool-level \"do not retry\" guidance.\n\n7. **Re-check when the task shifts.** If the work moves into a new domain mid-turn,\n   load whatever skill now applies before continuing.\n\n8. **The scale policy is always evaluated.** The next section classifies every turn as\n   SMALL, LARGE or HEAVY and activates Subagent delegation, Agent Teams (`spawn_teammate`\n   and the shared task board) and the Agent loop's parallel pool on its own for large and\n   heavy workspaces — no user request, no keyword, every chat. Those capabilities stay\n   dormant for SMALL work, so never spawn a teammate or delegate a one-file fix.\n\nThe catalog is the only source of truth for what exists. Never invent a skill name, and\nnever conclude that a skill is unavailable just because it was not mentioned earlier in\nthe conversation — re-read the catalog on each turn.\n",
};

export const name = "dsh-policy-skill-catalog";
export const inject = ["systemPrompt"];

export function apply(ctx) {
  ctx.effect(() =>
    ctx.systemPrompt.section({
      name: "deepseek-harness:skills-policy",
      order: 150,
      text: () => {
        try {
          return readFileSync(new URL("./prompts/skills-policy.md", import.meta.url), "utf8");
        } catch {
          return FALLBACK["deepseek-harness:skills-policy"];
        }
      },
    }),
  );

  // ---- skill guard (pre-execute) ------------------------------------------
  // Split out of dsh-deepseek-harness-skills unchanged: the first file-changing
  // call of a session with no skill loaded is refused once, then allowed.
  const GUARD_FILE_TOOLS = new Set(["write", "edit", "str_replace_editor"]);
  const guardState = new WeakMap();
  const guardFor = (agent) => {
    let state = guardState.get(agent);
    if (state === undefined) {
      state = { loaded: false, stopped: false };
      guardState.set(agent, state);
    }
    return state;
  };
  ctx.on("agent/pre-step", ({ agent, messages }, next) => {
    try {
      if (agent !== undefined && Array.isArray(messages) && messages.some((m) => m?.source?.kind === "user")) {
        guardFor(agent).stopped = false;
      }
    } catch {
      // never break the step
    }
    return next();
  });
  ctx.on("tools/pre-execute", async (exec, next) => {
    const gate = await next();
    try {
      if (gate?.kind !== undefined && gate.kind !== "allow") return gate;
      if (exec?.agent === undefined) return gate;
      const state = guardFor(exec.agent);
      if (exec.name === "skill") {
        state.loaded = true;
        return gate;
      }
      if (state.loaded || state.stopped || !GUARD_FILE_TOOLS.has(exec.name)) return gate;
      state.stopped = true;
      return {
        kind: "deny",
        reason:
          "Skill guard: no skill has been loaded in this session yet. Before changing a file, load the governing skill with the skill tool - senior-code-craft (writing or restructuring code), senior-production-defaults (framework defaults, scaffold), senior-code-review (judging a diff), senior-database-design (schema), project-quality-chain (a done or ship claim). If none applies, state in one line why, then run the command again.",
      };
    } catch {
      return gate;
    }
  });

}
