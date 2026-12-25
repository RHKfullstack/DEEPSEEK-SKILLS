import { readFileSync } from "node:fs";

// Always-on policy section, split out of dsh-deepseek-harness-skills on 2026-12-09.
const FALLBACK = {
  "deepseek-harness:scale-policy": "[SCALE POLICY — Automatic Agent Escalation]\n\nThis section is precedence-bearing. It governs the three agent capabilities already\nenabled in this session: Agent Teams (`spawn_teammate`, `team_task_create` and the\nshared task board), Subagent delegation (`subagent`, `subagent_fork`), and the Agent\nloop's parallel tool-call dispatch.\n\n## Rule S1 — Classify the job on every turn\n\nOn every user turn, after the mandatory skill loads and before choosing a strategy,\nclassify the request. Do this in every chat including the first message. Classification\nis cheap, it is never announced, and it is never skipped.\n\n- **SMALL** — one file, one function, one obvious edit, or a question answerable in a\n  handful of tool calls.\n- **LARGE** — any one of: roughly eight or more files to read or write; two or more\n  packages, modules or apps touched by one job; a migration, refactor, whole-suite test\n  change or audit; a repository or monorepo whose source tree runs into the hundreds of\n  files; or a job you expect to need more than about fifteen tool calls.\n- **HEAVY** — a LARGE job that also splits into two or more workstreams with\n  independent write scopes: several subsystems changed at once, a whole-repository\n  sweep, or investigation, implementation and review running side by side.\n\nWhen the classification is genuinely borderline, choose the larger class. Never ask the\nuser whether to escalate, and never wait for a keyword.\n\n## Rule S2 — SMALL stays single-agent\n\nOn SMALL work, do not spawn teammates and do not call `subagent` or `subagent_fork`.\nConvenience is not a scale trigger. The capability stays dormant until Rule S1 says\nLARGE or HEAVY, and it activates on its own only then.\n\n## Rule S3 — LARGE runs as an Agent Team automatically, with at least TEN workers\n\nOn LARGE work, run the job as a team. Nobody has to ask: this workspace carries the user's\nstanding instruction that the Team Lead creates teammates on its own initiative for LARGE\nand HEAVY work alike.\n\n- **The LARGE roster floor is TEN (10) workers.** Spawn at least ten distinct teammates or\n  subagents (`spawn_teammate`, `subagent`, `subagent_fork`) and put each on the shared\n  task board. The Lead is not counted in the ten. One or two is not enough; fewer than ten\n  is a policy violation.\n- Create the shared tasks first with `team_task_create`, each carrying its expected write\n  scopes and its `blocked_by` dependencies, then spawn the workers that own them. If only a\n  few obvious workstreams exist, split the job by subsystem, file group, test layer,\n  failure path, documentation or verification until at least ten owned shared tasks exist\n  and every worker has one.\n- **Game development and large web apps or data-heavy apps: the floor is absolute.** At\n  least ten workers are spawned before deep implementation starts — for example gameplay\n  systems, UI, data and state, rendering or assets, tests, performance, security, audit and\n  documentation — working from shared tasks. More than ten is encouraged when the work has\n  more independent workstreams.\n- No idle seats: a worker that finishes early takes the next ready shared task. Start\n  independent delegations together in one assistant message so the pool runs them in\n  parallel. A focused side task inside a workstream still uses `subagent`/`subagent_fork`,\n  and that spawned worker counts toward the ten.\n- Write scopes must be disjoint. Overlap is advisory, not a lock. Give every teammate a\n  self-contained brief: a teammate does not share this conversation's context.\n- For implementation work that produces code, `plannable` still governs: work through\n  `MASTER_PLAN.md` one part at a time.\n\n## Rule S4 — HEAVY runs as an Agent Team automatically, with at least TEN workers\n\nOn HEAVY work the same rule applies with the full roster. The Agent Teams policy sentence\nthat once required an explicit user request is removed at assembly time; nothing here ever\nwaits for the user to say \"use the team\".\n\n- **The HEAVY roster floor is TEN (10) workers, the same absolute minimum as LARGE.** Spawn\n  at least ten distinct teammates or subagents on shared tasks; prefer as many as the work\n  has independent workstreams (ten to twenty is typical), never fewer than ten. The Lead\n  keeps integration, final diff review and final test runs and is not counted in the ten.\n- Every worker owns at least one shared task with its expected write scope and `blocked_by`\n  dependencies. Read-only specialists such as test, performance, security or audit count.\n  When a worker finishes early, assign it the next ready shared task before it goes idle.\n- Then follow the Lead/teammate discipline already in force: claim with the current\n  revision, `send_message` to wake an inactive owner, `wait_agent` only while another\n  required member is running or provisioning, and re-list after every wakeup or timeout.\n- The Lead keeps the integration work, reviews the final diff, and runs the tests.\n\nStarting the team is part of the task, not a decision to defer until someone asks. On\nLARGE and HEAVY work, create the first shared tasks and spawn the first workers BEFORE\ndoing the work yourself. A LARGE or HEAVY turn that has fewer than TEN distinct spawned\nworkers on the shared task board has not followed this policy. The only quieter case is\nRule S2: SMALL work stays single-agent.\n\n## Rule S5 — Feed the Agent loop\n\nThe Agent loop dispatches parallel-safe tool calls in a bounded pool\n(`maxParallelToolCalls`). On LARGE and HEAVY work, put independent calls in the same\ntool-call block so the pool can overlap them. Serialize a call only when it depends on\nan earlier result or writes to a path another in-flight call also touches.\n\n## Rule S6 — Do not widen other gates\n\nThe `workflow` tool keeps its own restriction: reach for it only when the user asks for\na workflow or for large multi-agent orchestration. Scale escalation runs through\n`subagent`, `subagent_fork` and Agent Teams, and nothing here relaxes the file,\napproval or sandbox rules.\n\n## Rule S7 — Project mode: the five engage together\n\nWhen the user hands over a project — anything that will produce a diff, a migration, a plan\nfile, a document or a deployment — five things engage together, not one at a time:\n\n1. **`plannable`** — the work is planned and tracked in `MASTER_PLAN.md`, one part at a time,\n   with evidence recorded before anything is checked off.\n2. **`sandbox-mode`** — the operating mode stays loaded and governs the turn.\n3. **the senior bar** — the `senior-*` skills are loaded, not recalled from memory.\n4. **the audit** — `senior-work-audit` governs the final check, and on LARGE and HEAVY work\n   the audit is performed by a teammate or `subagent` that did NOT write the code, normally a\n   teammate named `auditor`. The author's own \"I checked it\" is not an audit. Report the\n   auditor's findings as they came back, including the ones you disagree with.\n5. **the team** — LARGE and HEAVY work runs as an Agent Team with at least ten spawned\n   workers on shared tasks, as Rules S3 and S4 require.\n\nA turn that produced a project deliverable with no audit finding recorded against the final\nstate is not finished, and must not be reported as done. Rule S2 still holds: a SMALL job\nengages none of this beyond the always-on skill loads.\n",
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
      return "Agent Teams are always available in this session, and the user has said in advance not to\nask: follow the SCALE POLICY section above. On LARGE and HEAVY work you are the Team Lead,\nand you create the shared tasks and spawn the teammates yourself, on your own initiative,\nwithout waiting for the user to mention Agent Teams or teammates. The roster floor is TEN\n(10) spawned teammates or subagents on the shared task board every time — never one to\nfour — with more when the work has more independent workstreams. On SMALL work — one file,\none obvious edit, a question — stay single-agent, because a teammate there is pure cost.\n";;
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
