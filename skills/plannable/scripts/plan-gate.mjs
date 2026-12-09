#!/usr/bin/env node
/**
 * plan-gate.mjs — the Plannable draft/evidence gate.
 *
 * Refuses a plan that `plannable verify` still passes: generic draft wording, unfilled
 * placeholders, file lists that name no file, verification lines that run no command,
 * acceptance criteria with no failure case, evidence with no command and no observed
 * result, and a plan that does not live in the run sink.
 *
 * `plannable verify` stays the authority for PlannablePlan structure, part/state/scenario
 * matching and the evidence marker. This gate is the authority for draft and evidence
 * content. Run both.
 *
 * Usage:
 *   node scripts/plan-gate.mjs "<plan-dir>" [--project "<project-root>"] [--json]
 *
 * Exit codes: 0 pass · 1 findings · 2 usage error.
 */

import { existsSync, readFileSync, statSync } from "node:fs";
import { isAbsolute, join, relative, resolve, sep } from "node:path";

const USAGE =
  'Usage: node scripts/plan-gate.mjs "<plan-dir>" [--project "<project-root>"] [--json]';

const findings = [];
const warnings = [];

/** Record a finding that fails the gate. */
function fail(code, file, line, message) {
  findings.push({ code, file, line, message });
}

/** Record a warning that does not change the exit code. */
function warn(code, file, line, message) {
  warnings.push({ code, file, line, message });
}

/** Normalise a line for equality comparisons. */
function norm(value) {
  return value
    .replace(/^[-*+]\s+/, "")
    .replace(/^\d+[.)]?\s+/, "")
    .replace(/^\[[a-z0-9_.]+\]\s*/i, "")
    .replace(/[.。]\s*$/, "")
    .replace(/\s+/g, " ")
    .trim()
    .toLowerCase();
}

/** Parse a MASTER_PLAN.md phase row and its three sub-rows. */
function parseMasterParts(lines) {
  const parts = [];
  for (let index = 0; index < lines.length; index += 1) {
    const match = lines[index].match(/^- \[( |x|X)\] Part (\d+):\s*Read `([^`]+)`/);
    if (!match) continue;

    const readRow = (pattern) => {
      for (let offset = 1; offset <= 4; offset += 1) {
        const line = lines[index + offset];
        if (line === undefined) break;
        const found = line.match(pattern);
        if (found) return { value: found[1].trim(), line: index + offset + 1 };
      }
      return null;
    };

    parts.push({
      number: Number(match[2]),
      path: match[3].trim(),
      status: match[1].toLowerCase() === "x" ? "complete" : "pending",
      line: index + 1,
      scenario: readRow(/Scenario:\s*(.+)$/),
      outcome: readRow(/Outcome:\s*(.+)$/),
      evidence: readRow(/Evidence:\s*(recorded|pending)/i)
    });
  }
  return parts;
}

/** Parse the `- actor ...` items of one `@PlannablePlan` block, with line numbers. */
function parseBlock(lines, name) {
  const start = lines.findIndex((line) => line.trim() === `${name}:`);
  if (start === -1) return null;

  const items = [];
  for (let index = start + 1; index < lines.length; index += 1) {
    const trimmed = lines[index].trim();
    if (/^[A-Z][A-Z_]*:$/.test(trimmed) || /^[A-Z][A-Z_]*\s*=/.test(trimmed)) break;
    if (trimmed) items.push({ text: trimmed, line: index + 1 });
  }
  return items;
}

/** Parse a `FIELD=value` line. */
function parseField(lines, field) {
  const pattern = new RegExp(`^${field}\\s*=\\s*(.+)$`);
  for (let index = 0; index < lines.length; index += 1) {
    const match = lines[index].match(pattern);
    if (match) return { value: match[1].trim(), line: index + 1 };
  }
  return null;
}

/** Parse `### PART-nnn` evidence sections. */
function parseEvidenceSections(lines) {
  const sections = [];
  for (let index = 0; index < lines.length; index += 1) {
    const match = lines[index].match(/^###\s+(PART-\d{3})\b/i);
    if (!match) continue;

    const summary = [];
    const artifacts = [];
    let inArtifacts = false;
    let end = lines.length;
    for (let cursor = index + 1; cursor < lines.length; cursor += 1) {
      if (/^###\s+/.test(lines[cursor])) {
        end = cursor;
        break;
      }
      const trimmed = lines[cursor].trim();
      if (/^Artifacts:\s*$/i.test(trimmed)) {
        inArtifacts = true;
        continue;
      }
      if (!trimmed) continue;
      if (inArtifacts) artifacts.push({ text: trimmed.replace(/^-\s*/, ""), line: cursor + 1 });
      else summary.push({ text: trimmed, line: cursor + 1 });
    }
    sections.push({ id: match[1].toUpperCase(), line: index + 1, summary, artifacts, end });
    index = end - 1;
  }
  return sections;
}

const STRICT_COMMANDS = new Set([
  "npm", "npm.cmd", "npx", "pnpm", "yarn", "bun", "node", "deno", "tsx", "tsc",
  "python", "python3", "pytest", "php", "composer", "artisan", "phpunit",
  "dotnet", "cargo", "rustc", "pwsh", "powershell", "curl", "wget", "git",
  "docker", "docker-compose", "kubectl", "terraform", "psql", "mysql", "sqlite3",
  "redis-cli", "jq", "rg", "plannable", "playwright", "cypress", "vitest", "jest"
]);

// Tokens that are also ordinary English words: a command only with arguments.
const LOOSE_COMMANDS = new Set(["make", "go", "sh", "bash", "zsh", "py", "pip", "mvn", "gradle", "uv", "poetry"]);
const GOALS = new Set(["test", "tests", "build", "lint", "run", "check", "verify", "typecheck", "install", "ci", "all"]);

/** True when an artifact/verification line names a runnable command. */
function looksLikeCommand(text) {
  const stripped = text.replace(/^-\s*/, "").trim();
  if (!stripped) return false;
  if (/`[^`]+`/.test(stripped)) return true;

  const parts = stripped.split(/\s+/);
  const first = parts[0].replace(/[:(]$/, "").toLowerCase();
  const rest = parts.slice(1).join(" ");

  if (STRICT_COMMANDS.has(first)) return true;
  if (/^(get|set|test|invoke|select|new|remove|copy|move)-[a-z]+$/i.test(first)) return true;
  if (/^[A-Za-z0-9_.-]+\.(ps1|mjs|js|ts|py|sh|cmd|bat|exe)$/i.test(first)) return true;
  if (/^[a-z]:[\\/]/i.test(stripped) || /^\.?[\\/]/.test(stripped)) return true;

  if (LOOSE_COMMANDS.has(first)) {
    const goal = rest.split(/\s+/)[0]?.toLowerCase();
    return (
      GOALS.has(goal) ||
      /(^|\s)--?[A-Za-z][\w-]*/.test(rest) ||
      /[\\/]/.test(rest) ||
      /\.[a-z0-9]{1,6}\b/i.test(rest)
    );
  }

  return false;
}

/** A manual verification line: `manual: <what is observed>` with enough detail to act on. */
function isManualCheck(text) {
  const stripped = text.replace(/^-\s*/, "").trim();
  const match = stripped.match(/^manual:\s*(.+)$/i);
  return Boolean(match && match[1].trim().split(/\s+/).length >= 5);
}

const DRAFT_PATTERNS = [
  [/User creates an item|User manages an existing item|User reviews item status/i, "generic fallback wording"],
  [/Item creation works|Item management works|Item review works/i, "generic part outcome"],
  [/^###\s+SCN-\d+:\s*User (creates|manages an existing|reviews)\b/i, "generic scenario title"],
  [/^OUT=.*\b(creation|management|review) works\s*$/i, "generic part outcome"],
  [/^\s*-\s*Outcome:.*\b(creation|management|review) works\s*$/i, "generic master outcome"],
  [/^\s*-\s*User (creates|manages an existing|reviews)\b/i, "template subject phrasing"],
  [/\bUser can create .+ for .+ and see it immediately\b/i, "generic scenario outcome"],
  [/\bUser can update or act on an existing /i, "generic scenario outcome"],
  [/\bUser can understand which .+ are active, complete, blocked, or need attention\b/i, "generic scenario outcome"],
  [/\bA user can create .+\.?$/i, "generic acceptance criterion"],
  [/\bThe created .+ is visible after completion\b/i, "generic acceptance criterion"],
  [/\bBasic empty and invalid states are handled\b/i, "generic acceptance criterion"],
  [/\bIdentify the fields, state, or content needed for\b/i, "generic task"],
  [/\bBuild the create-.+ workflow\b/i, "generic task"],
  [/\bShow the saved .+ in the main experience\b/i, "generic task"],
  [/\bHandle empty, loading, validation, and error states\b/i, "generic task"],
  [/\bIdentify and run project-specific checks\b/i, "unknown verification placeholder"],
  [/\bpath\/to\//i, "example path instead of a real file"],
  [/\byour[- ](file|path|project|app)\b/i, "example path instead of a real file"],
  [/\bREPLACE\b/, "unreplaced template marker"],
  [/\{\{[^}]*\}\}/, "unreplaced template variable"]
];
const PLACEHOLDER_PATTERNS = [
  [/^\?\s/, "unfilled `?` placeholder"],
  [/\bTBD\b/, "TBD placeholder"],
  [/\bTODO\b/, "TODO placeholder"],
  [/\bidentify\b/i, "`identify` placeholder instead of a command"],
  [/\bfigure out\b/i, "`figure out` placeholder instead of a command"]
];

const FAILURE_TOKENS =
  /\b(invalid|empty|error|fail(?:s|ed|ure)?|reject(?:s|ed)?|refus(?:e|es|ed)|denied|unauthori[sz]ed|forbidden|missing|timeout|timed out|offline|expired|conflict|not found|wrong|corrupt|crash|rollback|mismatch|409|401|403|404|422|500)\b/i;

const PATH_LIKE = /[\\/]|\.[A-Za-z0-9]{1,8}\b/;

function checkPart(planDir, part) {
  const file = part.path;
  const absolute = join(planDir, file);
  if (!existsSync(absolute) || !statSync(absolute).isFile()) {
    fail("part-missing", file, part.line, `MASTER_PLAN.md references ${file}, which does not exist`);
    return;
  }

  const content = readFileSync(absolute, "utf8");
  const lines = content.split(/\r?\n/);
  const label = `part ${part.number}`;

  if (!content.trimStart().startsWith("@PlannablePlan v0.1")) {
    fail("part-header", file, 1, `${label} is missing the @PlannablePlan v0.1 header`);
  }
  for (const field of ["ID", "PH", "SCN", "OUT"]) {
    if (!parseField(lines, field)) fail("part-field", file, 1, `${label} is missing the required field ${field}=`);
  }

  const blocks = {};
  for (const name of ["G", "CTX", "C", "F", "T", "AC", "V", "DONE", "S"]) {
    blocks[name] = parseBlock(lines, name);
  }
  for (const name of ["T", "AC", "V", "S", "DONE"]) {
    if (!blocks[name] || blocks[name].length === 0) {
      fail("part-block", file, 1, `${label} has an empty or missing ${name}: block`);
    }
  }
  if (!blocks.G || blocks.G.length === 0) {
    warn("part-goal-missing", file, 1, `${label} has no G: goal block (valid for PlannablePlan v0.1, required by this skill)`);
  }
  if (!blocks.CTX || blocks.CTX.length === 0) {
    warn("part-context-missing", file, 1, `${label} has no CTX: block; the next agent loses the phase context`);
  }

  // Draft wording and unreplaced placeholders, anywhere in the part.
  for (let index = 0; index < lines.length; index += 1) {
    for (const [pattern, reason] of DRAFT_PATTERNS) {
      if (pattern.test(lines[index])) {
        fail("draft-wording", file, index + 1, `${reason}: ${lines[index].trim().slice(0, 120)}`);
      }
    }
  }

  // F: the part must name the files it edits.
  if (!blocks.F || blocks.F.length === 0) {
    fail("files-unnamed", file, 1, `${label} has an empty or missing F: block; name the files this part edits`);
  } else {
    const named = blocks.F.filter((item) => PATH_LIKE.test(item.text));
    let perLine = 0;
    for (const item of blocks.F) {
      if (item.text.replace(/^-\s*/, "").startsWith("?")) {
        perLine += 1;
        fail("files-unnamed", file, item.line, `F still holds the draft placeholder: ${item.text.slice(0, 100)}`);
      } else if (!PATH_LIKE.test(item.text)) {
        perLine += 1;
        fail("files-unnamed", file, item.line, `F entry names no file path: ${item.text.slice(0, 100)}`);
      }
    }
    if (named.length === 0 && perLine === 0) {
      fail("files-unnamed", file, inPartLine(blocks.F), `${label} lists no file path in F:`);
    }
  }

  // V: at least one runnable command or one detailed manual check, no placeholders.
  if (blocks.V && blocks.V.length > 0) {
    let commands = 0;
    let manuals = 0;
    for (const item of blocks.V) {
      if (looksLikeCommand(item.text)) commands += 1;
      if (isManualCheck(item.text)) manuals += 1;
      for (const [pattern, reason] of PLACEHOLDER_PATTERNS) {
        if (pattern.test(item.text)) {
          fail("verify-placeholder", file, item.line, `${reason}: ${item.text.slice(0, 110)}`);
        }
      }
    }
    if (commands === 0 && manuals === 0) {
      fail(
        "verify-not-runnable",
        file,
        inPartLine(blocks.V),
        `${label} has no V line that runs a command and no \`manual: <observed check>\` line`
      );
    }
  }

  // AC: observable, not a copy of T, and carrying at least one failure case.
  if (blocks.AC && blocks.AC.length > 0) {
    const tasks = new Set((blocks.T ?? []).map((item) => norm(item.text)));
    for (const item of blocks.AC) {
      if (tasks.has(norm(item.text))) {
        fail("acceptance-copies-task", file, item.line, `AC repeats a task: ${item.text.slice(0, 110)}`);
      }
    }
    if (!blocks.AC.some((item) => FAILURE_TOKENS.test(item.text))) {
      fail(
        "acceptance-no-failure-case",
        file,
        inPartLine(blocks.AC),
        `${label} has no failure/edge case in AC: add the invalid, empty, denied or error path`
      );
    }
  }
}

/** First line number of a block, for findings that belong to the block as a whole. */
function inPartLine(items) {
  return items[0]?.line ?? 1;
}

function checkMaster(planDir, masterContent) {
  const lines = masterContent.split(/\r?\n/);
  const parts = parseMasterParts(lines);

  if (parts.length === 0) {
    fail("master-parts", "MASTER_PLAN.md", 1, "no `- [ ] Part n: Read ...` rows found");
    return parts;
  }

  for (const part of parts) {
    if (!part.scenario) fail("master-row", "MASTER_PLAN.md", part.line, `Part ${part.number} has no Scenario: row`);
    if (!part.outcome) fail("master-row", "MASTER_PLAN.md", part.line, `Part ${part.number} has no Outcome: row`);
    if (!part.evidence) fail("master-row", "MASTER_PLAN.md", part.line, `Part ${part.number} has no Evidence: row`);
  }

  const seen = new Set();
  for (let index = 0; index < lines.length; index += 1) {
    const scenario = lines[index].match(/^###\s+(SCN-\d+):\s*(.+)$/);
    if (!scenario) continue;
    if (seen.has(scenario[1])) {
      fail("master-scenario", "MASTER_PLAN.md", index + 1, `scenario ${scenario[1]} is declared twice`);
      continue;
    }
    seen.add(scenario[1]);
    let outcome = null;
    for (let offset = 1; offset <= 2; offset += 1) {
      const found = lines[index + offset]?.match(/^Outcome:\s*(.+)$/);
      if (found) outcome = found[1].trim();
    }
    if (!outcome) {
      fail("master-scenario", "MASTER_PLAN.md", index + 1, `scenario ${scenario[1]} has no Outcome: line`);
    }
  }

  for (let index = 0; index < lines.length; index += 1) {
    for (const [pattern, reason] of DRAFT_PATTERNS) {
      if (pattern.test(lines[index])) {
        fail("draft-wording", "MASTER_PLAN.md", index + 1, `${reason}: ${lines[index].trim().slice(0, 120)}`);
      }
    }
  }

  return parts;
}

function checkEvidence(planDir, parts) {
  const file = "PLAN_EVIDENCE.md";
  const lines = readFileSync(join(planDir, file), "utf8").split(/\r?\n/);
  const sections = parseEvidenceSections(lines);
  const byId = new Map(sections.map((section) => [section.id, section]));

  for (const part of parts) {
    if (part.status !== "complete") continue;
    const partId = `PART-${String(part.number).padStart(3, "0")}`;
    const section = byId.get(partId);
    if (!section) {
      fail("evidence-missing", file, part.line, `Part ${part.number} is checked off with no ### ${partId} evidence section`);
      continue;
    }

    const artifactRows = section.artifacts;
    if (artifactRows.length === 0) {
      fail("evidence-no-command", file, section.line, `${partId} has no Artifacts: rows`);
      continue;
    }
    for (const row of [...section.summary, ...artifactRows]) {
      if (/\bREPLACE\b/.test(row.text)) {
        fail("evidence-placeholder", file, row.line, `${partId} evidence still holds an unreplaced template marker`);
      }
    }
    if (artifactRows.every((row) => /^unavailable\s*:/i.test(row.text))) {
      fail(
        "evidence-unavailable-only",
        file,
        section.line,
        `${partId} is completed on unavailable checks alone; record a passed check or leave the part pending`
      );
    }

    const labelRow = section.summary.find((row) => /\b(planned|implemented|passed|unavailable)\b/i.test(row.text));
    if (!labelRow) {
      fail(
        "evidence-unlabelled",
        file,
        section.line,
        `${partId} evidence names no label: start the summary with passed/implemented/planned/unavailable`
      );
    } else {
      const label = labelRow.text.match(/\b(planned|implemented|passed|unavailable)\b/i)[1].toLowerCase();
      if (label !== "passed") {
        fail(
          "evidence-not-passed",
          file,
          labelRow.line,
          `${partId} is checked off but its evidence is labelled "${label}"; only "passed" completes a part`
        );
      }
    }

    const commandRow = artifactRows.find(
      (row) => !/^(check|result|note|unavailable|changed file)\s*:/i.test(row.text) && looksLikeCommand(row.text)
    );
    if (!commandRow) {
      fail(
        "evidence-no-command",
        file,
        section.line,
        `${partId} evidence records no command that was run`
      );
    }

    const resultRow = artifactRows.find((row) => {
      if (/\bexit\s+\d{1,3}\b/i.test(row.text)) return true;
      const match = row.text.match(/^(check|result)\s*:\s*(.+)$/i);
      if (!match) return false;
      const observed = match[2].trim();
      return observed.length >= 8 && (/[0-9]/.test(observed) || /\b(pass|fail|ok|error|success|observed|exit|status)\b/i.test(observed));
    });
    if (!resultRow) {
      fail(
        "evidence-no-result",
        file,
        artifactRows[0]?.line ?? section.line,
        `${partId} evidence records no observed result: add \`--check "exit 0, <n> passed"\` or a \`Result:\` row`
      );
    }
  }
}

function checkPlacement(planDir, projectDir) {
  const here = resolve(planDir);

  if (projectDir) {
    const project = resolve(projectDir);
    if (here === project) {
      fail("plan-placement", ".", 1, `the plan directory is the project root (${project}); move it to .work/<date>-<slug>/`);
      return;
    }
    if (existsSync(join(project, "MASTER_PLAN.md"))) {
      fail(
        "plan-placement",
        "MASTER_PLAN.md",
        1,
        `${join(project, "MASTER_PLAN.md")} sits at the project root; move the run into .work/<date>-<slug>/`
      );
    }
    const rel = relative(project, here);
    if (rel.startsWith("..") || isAbsolute(rel)) {
      fail("plan-placement", ".", 1, `the plan directory is outside the project root (${project})`);
      return;
    }
    const segments = rel.split(sep).filter(Boolean);
    const inSink = segments[0] === ".work";
    const inPlans = segments[0] === "docs" && segments[1] === "plans";
    if (!inSink && !inPlans) {
      fail(
        "plan-placement",
        ".",
        1,
        `the plan lives at "${rel}"; a run plan belongs in .work/<date>-<slug>/ (a kept plan goes to docs/plans/)`
      );
    }
    return;
  }

  const pathSegments = here.split(/[\\/]/).filter(Boolean);
  const inSink = pathSegments.includes(".work");
  const plansIndex = pathSegments.findIndex((segment, index) => segment === "docs" && pathSegments[index + 1] === "plans");
  if (!inSink && plansIndex === -1) {
    fail(
      "plan-placement",
      ".",
      1,
      `the plan is not inside a .work/ run sink or docs/plans/ (${here}); pass --project to check against the project root`
    );
  }
}

function main() {
  const args = process.argv.slice(2);
  let planDir;
  let projectDir;
  let json = false;

  for (let index = 0; index < args.length; index += 1) {
    const arg = args[index];
    if (arg === "--json") {
      json = true;
    } else if (arg === "--project") {
      projectDir = args[index + 1];
      index += 1;
      if (!projectDir) {
        console.error(`--project needs a path\n${USAGE}`);
        process.exitCode = 2;
        return;
      }
    } else if (arg === "-h" || arg === "--help") {
      console.log(USAGE);
      return;
    } else if (arg.startsWith("--")) {
      console.error(`Unknown option: ${arg}\n${USAGE}`);
      process.exitCode = 2;
      return;
    } else if (!planDir) {
      planDir = arg;
    } else {
      console.error(`Unexpected argument: ${arg}\n${USAGE}`);
      process.exitCode = 2;
      return;
    }
  }

  if (!planDir) {
    console.error(USAGE);
    process.exitCode = 2;
    return;
  }

  const resolvedDir = resolve(planDir);
  if (!existsSync(resolvedDir) || !statSync(resolvedDir).isDirectory()) {
    console.error(`Not a directory: ${resolvedDir}\n${USAGE}`);
    process.exitCode = 2;
    return;
  }

  if (projectDir) {
    const resolvedProject = resolve(projectDir);
    if (!existsSync(resolvedProject) || !statSync(resolvedProject).isDirectory()) {
      console.error(`--project is not a directory: ${resolvedProject}\n${USAGE}`);
      process.exitCode = 2;
      return;
    }
  }

  const required = ["MASTER_PLAN.md", "PLAN_STATE.md", "PLAN_EVIDENCE.md", "plans"];
  for (const item of required) {
    if (!existsSync(join(resolvedDir, item))) {
      fail("plan-missing", item, 1, `${item} is missing from the plan directory — run \`plannable create\` in the sink`);
    }
  }

  checkPlacement(resolvedDir, projectDir);

  if (existsSync(join(resolvedDir, "MASTER_PLAN.md"))) {
    const master = readFileSync(join(resolvedDir, "MASTER_PLAN.md"), "utf8");
    const parts = checkMaster(resolvedDir, master);
    for (const part of parts) checkPart(resolvedDir, part);
    if (existsSync(join(resolvedDir, "PLAN_EVIDENCE.md"))) {
      checkEvidence(resolvedDir, parts);
    }
  }

  const ok = findings.length === 0;
  const summary = {
    ok,
    planDir: resolvedDir,
    project: projectDir ? resolve(projectDir) : null,
    findings,
    warnings,
    counts: { findings: findings.length, warnings: warnings.length }
  };

  if (json) {
    console.log(JSON.stringify(summary, null, 2));
  } else {
    console.log(`PLAN GATE — ${resolvedDir}`);
    for (const warning of warnings) {
      console.log(`WARN ${warning.code} ${warning.file}:${warning.line} ${warning.message}`);
    }
    for (const finding of findings) {
      console.log(`FAIL ${finding.code} ${finding.file}:${finding.line} ${finding.message}`);
    }
    if (ok) {
      console.log(`RESULT: PASS (0 findings, ${warnings.length} warning(s))`);
      console.log("Next: run `plannable verify` (structure/state authority), then implement the next pending part.");
    } else {
      console.log(`RESULT: FAIL (${findings.length} finding(s))`);
      console.log("Fix the plan, not the code: no implementation edit is allowed while this gate exits 1.");
      console.log("Re-run after enriching the parts; `plannable verify` cannot replace this gate.");
    }
  }

  process.exitCode = ok ? 0 : 1;
}

main();
