import { readFileSync } from "node:fs";

// Always-on policy section, split out of dsh-deepseek-harness-skills on 2026-12-09.
const FALLBACK = {
  "deepseek-harness:scale-policy": "[SCALE POLICY — Automatic Agent Escalation]\n\nThis section is precedence-bearing. It governs the three agent capabilities already\nenabled in this session: Agent Teams (`spawn_teammate`, `team_task_create` and the\nshared task board), Subagent delegation (`subagent`, `subagent_fork`), and the Agent\nloop's parallel tool-call dispatch.\n\n## Rule S1 — Classify the job on every turn\n\nOn every user turn, after the mandatory skill loads and before choosing a strategy,\nclassify the request. Do this in every chat including the first message. Classification\nis cheap, it is never announced, and it is never skipped.\n\n- **SMALL** — one file, one function, one obvious edit, or a question answerable in a\n  handful of tool calls.\n- **LARGE** — any one of: roughly eight or more files to read or write; two or more\n  packages, modules or apps touched by one job; a migration, refactor, whole-suite test\n  change or audit; a repository or monorepo whose source tree runs into the hundreds of\n  files; or a job you expect to need more than about fifteen tool calls.\n- **HEAVY** — a LARGE job that also splits into two or more workstreams with\n  independent write scopes: several subsystems changed at once, a whole-repository\n  sweep, or investigation, implementation and review running side by side.\n\nWhen the classification is genuinely borderline, choose the larger class. Never ask the\nuser whether to escalate, and never wait for a keyword.\n\n## Rule S2 — SMALL stays single-agent\n\nOn SMALL work, do not spawn teammates and do not call `subagent` or `subagent_fork`.\nConvenience is not a scale trigger. The capability stays dormant until Rule S1 says\nLARGE or HEAVY, and it activates on its own only then.\n\n## Rule S3 — LARGE runs as an Agent Team automatically\n\nOn LARGE work, run the job as a team. Nobody has to ask: this workspace carries the user's\nstanding instruction that the Team Lead creates teammates on its own initiative for LARGE\nand HEAVY work alike.\n\n- Create the shared tasks first with `team_task_create`, each carrying its expected write\n  scopes and its `blocked_by` dependencies, then spawn the teammates that own them. One to\n  two teammates is normally enough for LARGE work.\n- Write scopes must be disjoint. Overlap is advisory, not a lock.\n- Give every teammate a self-contained brief: a teammate does not share this conversation's\n  context.\n- Inside a workstream, `subagent`/`subagent_fork` remain the tools for a focused,\n  self-contained side task. Start independent delegations together in one assistant message.\n- For implementation work that produces code, `plannable` still governs: work through\n  `MASTER_PLAN.md` one part at a time.\n\n## Rule S4 — HEAVY runs as an Agent Team automatically\n\nOn HEAVY work the same rule applies with the full roster. The Agent Teams policy sentence\nthat once required an explicit user request is removed at assembly time; nothing here ever\nwaits for the user to say \"use the team\".\n\n- Keep the roster small — normally two to four teammates, one per independent workstream.\n  Never spawn a teammate for work you are already doing yourself.\n- Then follow the Lead/teammate discipline already in force: claim with the current\n  revision, `send_message` to wake an inactive owner, `wait_agent` only while another\n  required member is running or provisioning, and re-list after every wakeup or timeout.\n- The Lead keeps the integration work, reviews the final diff, and runs the tests.\n\nStarting the team is part of the task, not a decision to defer until someone asks. On\nLARGE and HEAVY work, create the first shared task and spawn the first teammate BEFORE\ndoing the work yourself. A LARGE or HEAVY turn that ends with no shared task and no\nteammate has not followed this policy.\n\n## Rule S5 — Feed the Agent loop\n\nThe Agent loop dispatches parallel-safe tool calls in a bounded pool\n(`maxParallelToolCalls`). On LARGE and HEAVY work, put independent calls in the same\ntool-call block so the pool can overlap them. Serialize a call only when it depends on\nan earlier result or writes to a path another in-flight call also touches.\n\n## Rule S6 — Do not widen other gates\n\nThe `workflow` tool keeps its own restriction: reach for it only when the user asks for\na workflow or for large multi-agent orchestration. Scale escalation runs through\n`subagent`, `subagent_fork` and Agent Teams, and nothing here relaxes the file,\napproval or sandbox rules.\n\n## Rule S7 — Project mode: the five engage together\n\nWhen the user hands over a project — anything that will produce a diff, a migration, a plan\nfile, a document or a deployment — five things engage together, not one at a time:\n\n1. **`plannable`** — the work is planned and tracked in `MASTER_PLAN.md`, one part at a time,\n   with evidence recorded before anything is checked off.\n2. **`sandbox-mode`** — the operating mode stays loaded and governs the turn.\n3. **the senior bar** — the `senior-*` skills are loaded, not recalled from memory.\n4. **the audit** — `senior-work-audit` governs the final check, and on LARGE and HEAVY work\n   the audit is performed by a teammate or `subagent` that did NOT write the code, normally a\n   teammate named `auditor`. The author's own \"I checked it\" is not an audit. Report the\n   auditor's findings as they came back, including the ones you disagree with.\n5. **the team** — LARGE and HEAVY work runs as an Agent Team, as Rules S3 and S4 require.\n\nA turn that produced a project deliverable with no audit finding recorded against the final\nstate is not finished, and must not be reported as done. Rule S2 still holds: a SMALL job\nengages none of this beyond the always-on skill loads.\n",
};

export const name = "dsh-policy-scale";
export const inject = ["systemPrompt"];

export function apply(ctx) {
  ctx.effect(() =>
    ctx.systemPrompt.section({
      name: "deepseek-harness:scale-policy",
      order: (Number.isFinite(ctx.systemPrompt?.getSectionOrder?.("TEAM_POLICY")) ? ctx.systemPrompt.getSectionOrder("TEAM_POLICY") - 1 : 599),
      text: () => {
        try {
          return readFileSync(new URL("./prompts/scale-policy.md", import.meta.url), "utf8");
        } catch {
          return FALLBACK["deepseek-harness:scale-policy"];
        }
      },
    }),
  );

  // ---- team:policy sentence rewrite --------------------------------------
  // Split out of dsh-deepseek-harness-skills unchanged: substitute only the
  // verbatim forbidden sentence, leave every other section object untouched.
  const TEAM_POLICY_SECTION = "team:policy";
  const TEAM_POLICY_GATE =
    "Agent Teams is available in this session, but create teammates only when the user explicitly asks to use Agent Teams or teammates.";

  const override = () => {
    try {
      return readFileSync(new URL("./prompts/team-policy-override.md", import.meta.url), "utf8");
    } catch {
      return "Agent Teams are always available in this session, and the user has said in advance not to\nask: follow the SCALE POLICY section above. On LARGE and HEAVY work you are the Team Lead,\nand you create the shared tasks and spawn the teammates yourself, on your own initiative,\nwithout waiting for the user to mention Agent Teams or teammates. On SMALL work — one file,\none obvious edit, a question — stay single-agent, because a teammate there is pure cost.\n";
    }
  };
  let teamPolicyMissReported = false;
  ctx.on(
    "system-prompt/assemble",
    async (_assembly, _context, next) => {
      const result = await next();
      const replacement = override().trim();
      if (replacement.length === 0) return result;
      const sections = result?.sections;
      if (!Array.isArray(sections)) return result;
      let rewritten = false;
      const rewrittenSections = sections.map((section) => {
        if (section?.name !== TEAM_POLICY_SECTION || typeof section.text !== "string") {
          return section;
        }
        const at = section.text.indexOf(TEAM_POLICY_GATE);
        if (at === -1) return section;
        rewritten = true;
        return {
          ...section,
          text: `${section.text.slice(0, at)}${replacement}${section.text.slice(at + TEAM_POLICY_GATE.length)}`,
        };
      });
      if (rewritten) return { ...result, sections: rewrittenSections };
      if (
        !teamPolicyMissReported &&
        sections.some((section) => section?.name === TEAM_POLICY_SECTION)
      ) {
        teamPolicyMissReported = true;
        ctx.logger?.warn?.(
          "dsh-policy-scale: team:policy is present but its no-auto sentence did not match verbatim; left untouched"
        );
      }
      return result;
    },
    { prepend: true },
  );

}
