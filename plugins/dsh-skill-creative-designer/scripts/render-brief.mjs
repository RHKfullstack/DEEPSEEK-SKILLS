/**
 * render-brief.mjs - renders DESIGN-BRIEF.md from a passing design-record.json.
 *
 * The brief is a view of the record, never a second home for the same content: it refuses to
 * render when the gate fails, and it quotes the gate's own computed notes (contrast ratios,
 * effective dpi) instead of recomputing them.
 *
 * Usage: node scripts/render-brief.mjs <record.json> [--out DESIGN-BRIEF.md]
 * Exit:  0 rendered | 1 record fails the gate | 2 record blocked | 3 usage/IO
 */
import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { dirname, resolve, basename, relative } from "node:path";
import { fileURLToPath } from "node:url";

const HERE = dirname(fileURLToPath(import.meta.url));
const GATE = resolve(HERE, "check-design-record.mjs");
const EXIT = { pass: 0, fail: 1, blocked: 2, usage: 3 };

const args = process.argv.slice(2);
let file = null;
let out = null;
for (let i = 0; i < args.length; i += 1) {
  if (args[i] === "--out") {
    out = args[i + 1];
    i += 1;
  } else if (!args[i].startsWith("-") && !file) {
    file = args[i];
  }
}

if (!file) {
  console.error("usage: node scripts/render-brief.mjs <record.json> [--out DESIGN-BRIEF.md]");
  process.exit(EXIT.usage);
}

const recordPath = resolve(process.cwd(), file);
let rec;
try {
  rec = JSON.parse(readFileSync(recordPath, "utf8"));
} catch (err) {
  console.error(`cannot read record: ${recordPath} (${err.message})`);
  process.exit(EXIT.usage);
}

const gateRun = spawnSync(process.execPath, [GATE, recordPath, "--json"], { encoding: "utf8" });
if (gateRun.error) {
  console.error(`cannot run the gate: ${gateRun.error.message}`);
  process.exit(EXIT.usage);
}
let gate;
try {
  gate = JSON.parse(gateRun.stdout);
} catch {
  console.error(`gate did not return JSON (exit ${gateRun.status})\n${gateRun.stdout}\n${gateRun.stderr}`);
  process.exit(EXIT.usage);
}

if (gate.blocked || !gate.ok) {
  const label = gate.blocked ? "is blocked" : "fails the gate";
  console.error(`refusing to render DESIGN-BRIEF.md: the record ${label} (${(gate.fails || []).length} failing checks)`);
  for (const f of (gate.fails || []).slice(0, 40)) console.error(`  FAIL [${f.code}] ${f.message}`);
  if (gate.blocked) console.error(`  blocked: ${rec.blockedReason || "stop condition hit"}`);
  process.exit(gate.exit);
}

const relRecord = relative(process.cwd(), recordPath).split("\\").join("/");
const cell = (v) => String(v ?? "").replace(/\|/g, "\\|").replace(/\s+/g, " ").trim();
const list = (v) => (Array.isArray(v) && v.length ? v.map(cell).join(", ") : "-");
const lines = [];

lines.push(`# ${cell(rec.artifact.title)}`);
lines.push("");
lines.push(`_Generated from \`${relRecord}\` by \`scripts/render-brief.mjs\`. Do not hand-edit: change the record and re-render._`);
lines.push("");
lines.push(`**Medium** ${cell(rec.artifact.medium)} | **Surface** ${cell(rec.artifact.surfaceForm)} | **Owner** ${cell(rec.artifact.owner)} | **Date** ${cell(rec.artifact.date)}`);
lines.push("");

lines.push("## Brief");
lines.push("");
lines.push("| | |");
lines.push("|---|---|");
lines.push(`| Audience | ${cell(rec.brief.audience)} |`);
lines.push(`| Primary job | ${cell(rec.brief.primaryJob)} |`);
lines.push(`| Must notice in three seconds | ${cell(rec.brief.viewerMustNotice)} |`);
lines.push(`| Primary action | ${cell(rec.brief.primaryAction)} |`);
lines.push(`| Success signal | ${cell(rec.brief.successSignal)} |`);
lines.push("");

const refs = Array.isArray(rec.references) ? rec.references : [];
if (refs.length) {
  lines.push("## References");
  lines.push("");
  lines.push("| Source | Borrowing | Not borrowing |");
  lines.push("|---|---|---|");
  for (const r of refs) lines.push(`| ${cell(r.source)} | ${cell(r.borrow)} | ${cell(r.notBorrowing)} |`);
  lines.push("");
}

lines.push("## System");
lines.push("");
lines.push(`- Type scale: ${list(rec.system.typeScale)}`);
lines.push(`- Spacing scale: ${list(rec.system.spacingScale)}`);
lines.push(`- Radius family: ${list(rec.system.radiusFamily)} | Elevation levels: ${cell(rec.system.elevationLevels)}`);
lines.push(`- Motion: ${rec.system.motionMs ? `micro ${rec.system.motionMs.micro}ms | standard ${rec.system.motionMs.standard}ms | enter ${rec.system.motionMs.enter}ms` : "not applicable to this medium"}`);
lines.push("");
lines.push("| Role | Colour |");
lines.push("|---|---|");
for (const [role, value] of Object.entries(rec.system.colour || {})) {
  lines.push(`| ${cell(role)} | \`${cell(value)}\` |`);
}
lines.push("");
const fonts = Array.isArray(rec.system.fonts) ? rec.system.fonts : [];
if (fonts.length) {
  lines.push("| Font | Role | Weights | Licensed |");
  lines.push("|---|---|---|---|");
  for (const f of fonts) lines.push(`| ${cell(f.family)} | ${cell(f.role)} | ${list(f.weights)} | ${f.licensed ? "yes" : "NO"} |`);
  lines.push("");
}

lines.push("## Concept");
lines.push("");
lines.push(cell(rec.concept.statement));
lines.push("");
lines.push(`**Surface language:** ${cell(rec.concept.surfaceLanguage.choice)} - ${cell(rec.concept.surfaceLanguage.howApplied)}`);
lines.push("");
lines.push(`**Signature decision:** ${cell(rec.concept.signatureDecision.statement)} (${cell(rec.concept.signatureDecision.kind)}, visible on ${cell(rec.concept.signatureDecision.whereItShows)}).`);
lines.push("");
const rejected = Array.isArray(rec.concept.rejectedAlternatives) ? rec.concept.rejectedAlternatives : [];
if (rejected.length) {
  lines.push("Rejected alternatives:");
  lines.push("");
  for (const r of rejected) lines.push(`- **${cell(r.option)}** - ${cell(r.whyRejected)}`);
  lines.push("");
}

const constraints = rec.constraints || {};
lines.push("## Constraints");
lines.push("");
lines.push(`- Basis: ${cell(constraints.basis)}`);
if (constraints.basis === "four-questions") {
  lines.push(`- Physical size: ${cell(constraints.physicalSize)}`);
  lines.push(`- Viewing distance: ${cell(constraints.viewingDistance)}`);
  lines.push(`- Input method: ${cell(constraints.inputMethod)}`);
  lines.push(`- Output fidelity: ${cell(constraints.outputFidelity)}`);
}
const applied = Array.isArray(constraints.applied) ? constraints.applied : [];
if (applied.length) lines.push(`- Applied: ${applied.map(cell).join("; ")}`);
const testedAt = Array.isArray(constraints.testedAt) ? constraints.testedAt : [];
if (testedAt.length) {
  for (const t of testedAt) lines.push(`- Tested: ${cell(t.condition)} (\`${cell(t.evidence)}\`)`);
}
lines.push("");

lines.push("## Outputs");
lines.push("");
lines.push("| Id | Medium | File | Canvas | Physical | dpi | Type sizes |");
lines.push("|---|---|---|---|---|---|---|");
for (const o of rec.outputs) {
  const canvas = o.canvas ? `${o.canvas.width}x${o.canvas.height}` : "-";
  const physical = o.physical ? `${o.physical.widthMm}x${o.physical.heightMm}mm` : "-";
  lines.push(`| ${cell(o.id)} | ${cell(o.medium)} | \`${cell(o.file)}\` | ${canvas} | ${physical} | ${cell(o.dpi ?? "-")} | ${list(o.typeSizesUsed)} |`);
}
lines.push("");

lines.push("## Judgement");
lines.push("");
lines.push("| Item | Verdict | Evidence |");
lines.push("|---|---|---|");
for (const item of gate.rubric || []) {
  lines.push(`| \`${cell(item.id)}\` | ${cell(item.verdict)} | ${cell(item.evidence)} |`);
}
lines.push("");

lines.push("## Decisions");
lines.push("");
lines.push("| Decision | Chosen | Why | Reversible |");
lines.push("|---|---|---|---|");
for (const d of rec.decisions) {
  lines.push(`| ${cell(d.decision)} | ${cell(d.chosen)} | ${cell(d.why)} | ${d.reversible ? "yes" : "no"} |`);
}
lines.push("");

const handoff = rec.handoff || {};
lines.push("## Hand-off");
lines.push("");
lines.push(`- Export settings: ${cell(handoff.exportSettings)}`);
lines.push(`- Colour profile: ${cell(handoff.colourProfile)}`);
lines.push(`- Bleed: ${handoff.bleedMm == null ? "not applicable" : `${cell(handoff.bleedMm)}mm`}`);
lines.push(`- Fonts embedded: ${handoff.fontsEmbedded ? "yes" : "no"}`);
lines.push(`- Files: ${list(handoff.files)}`);
if (handoff.notes) lines.push(`- Notes: ${cell(handoff.notes)}`);
lines.push("");

lines.push("## Gate");
lines.push("");
lines.push(`- Command: \`node scripts/check-design-record.mjs ${relRecord} --json\``);
lines.push(`- Exit: 0 | ${gate.passed} checks passed, 0 failed, ${(gate.warns || []).length} warnings`);
lines.push(`- Rendered: ${new Date().toISOString()}`);
for (const note of gate.notes || []) lines.push(`- Computed: ${cell(note)}`);
lines.push("");

const markdown = lines.join("\n");

if (out) {
  const outPath = resolve(process.cwd(), out);
  mkdirSync(dirname(outPath), { recursive: true });
  writeFileSync(outPath, markdown, "utf8");
  console.log(`wrote ${outPath}`);
} else {
  console.log(markdown);
}
process.exit(EXIT.pass);
