#!/usr/bin/env node

// Frontend evidence gate: validates a frontend-evidence.json against the component
// tree it describes, and a measured bundle budget against its own chunks. It is a
// static cross-check, not a type checker: it proves that the evidence covers the
// source, not that the UI renders. The browser proofs are artifacts it parses or
// finds on disk.
//
// Exit codes: 0 = gate passed, 1 = gate failed, 2 = usage or input error.
// Node built-ins only; no package manager, no network, no browser.

import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import path from "node:path";

const EVIDENCE_SCHEMA = "senior-frontend-engineering/evidence@1";
const BUDGET_SCHEMA = "senior-frontend-engineering/budget@1";
const REQUIRED_STATES = ["loading", "empty", "error", "success"];
const REQUIRED_AXE_TAGS = ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"];
const REQUIRED_CHECKS = ["hooks-lint", "axe", "states", "budget"];
const OWNERS = new Set(["url", "server-cache", "local", "store"]);
const PLACEHOLDER = /^(?:todo|tbd|fixme|unknown|n\/?a|none|null|changeme|placeholder)(?:\s*[:.-].*)?$/i;
const SKIP_DIRS = new Set([
  ".git", ".next", ".nuxt", ".output", ".turbo", "build", "coverage", "dist",
  "node_modules", "out", "playwright-report", "storybook-static", "test-results",
]);
const SOURCE_EXT = new Set([".cjs", ".js", ".jsx", ".mjs", ".ts", ".tsx"]);
const TEST_FILE = /\.(test|spec|stories)\.[cm]?[jt]sx?$/i;

const results = [];

function pass(code, message) {
  results.push({ ok: true, code, message });
}

function fail(code, message) {
  results.push({ ok: false, code, message });
}

function check(condition, code, message) {
  if (condition) results.push({ ok: true, code, message: "" });
  else results.push({ ok: false, code, message });
  return condition;
}

function isObject(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function isText(value, minLength = 1) {
  return typeof value === "string" && !PLACEHOLDER.test(value.trim()) && value.trim().length >= minLength;
}

function isFiniteNumber(value) {
  return typeof value === "number" && Number.isFinite(value);
}

function readText(filePath) {
  return readFileSync(filePath, "utf8").replace(/^\uFEFF/, "");
}

function readJson(filePath, label) {
  if (!existsSync(filePath)) throw new Error(`${label} not found: ${filePath}`);
  try {
    return JSON.parse(readText(filePath));
  } catch (error) {
    throw new Error(`${label} is not valid JSON (${filePath}): ${error.message}`);
  }
}

function toPosix(value) {
  return value.split(path.sep).join("/");
}

function relativeTo(root, absolute) {
  return toPosix(path.relative(root, absolute));
}

function resolveUnderRoot(root, relativePath) {
  const absolute = path.resolve(root, relativePath);
  const prefix = root.endsWith(path.sep) ? root : root + path.sep;
  if (absolute !== root && !absolute.startsWith(prefix)) return null;
  return absolute;
}

function parseArgs(argv) {
  const options = { root: process.cwd(), src: [], evidence: null, budget: null, json: false, quiet: false, help: false };
  for (let index = 0; index < argv.length; index += 1) {
    const token = argv[index];
    const value = () => {
      index += 1;
      if (index >= argv.length) throw new Error(`${token} needs a value`);
      return argv[index];
    };
    if (token === "--root") options.root = value();
    else if (token === "--src") options.src.push(value());
    else if (token === "--evidence") options.evidence = value();
    else if (token === "--budget") options.budget = value();
    else if (token === "--json") options.json = true;
    else if (token === "--quiet") options.quiet = true;
    else if (token === "--help" || token === "-h") options.help = true;
    else throw new Error(`unknown argument: ${token}`);
  }
  return options;
}

const HELP = `Frontend evidence gate

Usage:
  node scripts/check-frontend.mjs --root <project> --src <dir> [--src <dir> ...] \\
    --evidence <frontend-evidence.json> --budget <budget.json> [--json] [--quiet]

Inputs:
  --root      project root; component and artifact paths in the evidence are relative to it
  --src       source directory to scan (repeatable); pass every changed component tree
  --evidence  frontend-evidence.json (schema ${EVIDENCE_SCHEMA})
  --budget    budget.json (schema ${BUDGET_SCHEMA})
  --json      machine-readable result on stdout
  --quiet     only failures and the summary

Exit codes: 0 gate passed, 1 gate failed, 2 usage or input error.
`;

function walkSourceFiles(srcDir) {
  const files = [];
  const visit = (directory) => {
    for (const entry of readdirSync(directory, { withFileTypes: true })) {
      if (entry.isDirectory()) {
        if (SKIP_DIRS.has(entry.name)) continue;
        visit(path.join(directory, entry.name));
        continue;
      }
      if (!entry.isFile()) continue;
      if (!SOURCE_EXT.has(path.extname(entry.name))) continue;
      if (TEST_FILE.test(entry.name)) continue;
      files.push(path.join(directory, entry.name));
    }
  };
  visit(srcDir);
  return files.sort();
}

// A read fetch is a fetch whose call does not declare a mutating method. A POST
// mutation inside a form is not a data surface with four async states.
function hasReadFetch(text) {
  if (/\b(?:useQuery|useInfiniteQuery|useSWR|useLoaderData)\s*\(/.test(text)) return true;
  if (/\bgetServerSideProps\b|\bgetStaticProps\b/.test(text)) return true;
  const pattern = /\bfetch\s*\(/g;
  let match;
  while ((match = pattern.exec(text)) !== null) {
    const window = text.slice(match.index, match.index + 500);
    if (/method\s*:\s*["'`](?:POST|PUT|PATCH|DELETE)["'`]/i.test(window)) continue;
    return true;
  }
  return false;
}

function looksLikeComponent(text, relative = "") {
  if (/\.(jsx|tsx)$/i.test(relative)) return true;
  return /<[A-Za-z][\w.]*[\s/>]/.test(text) && /\breturn\s*\(/.test(text);
}

function isViewAdjacent(relative, text) {
  if (looksLikeComponent(text, relative)) return true;
  const posix = relative.replace(/\\/g, "/");
  const base = posix.slice(posix.lastIndexOf("/") + 1);
  return /^use[A-Z0-9_]/.test(base) || posix.split("/").includes("hooks");
}

function hasForm(text) {
  return /<form\b/i.test(text);
}

function findStateAtoms(text) {
  const atoms = [];
  const pattern = /(?:const|let|var)\s+\[\s*([A-Za-z_$][\w$]*)\s*,\s*[A-Za-z_$][\w$]*\s*\]\s*=\s*(?:React\.)?(?:useState|useReducer)\b/g;
  let match;
  while ((match = pattern.exec(text)) !== null) atoms.push(match[1]);
  return atoms;
}

function findStateMirrors(text) {
  const hits = [];
  const lines = text.split(/\r?\n/);
  lines.forEach((line, index) => {
    if (/(?:React\.)?useState(?:\s*<[^>]*>)?\s*\(\s*props\./.test(line)) {
      hits.push({ line: index + 1, kind: "useState(props.*)" });
    }
    if (/useEffect\s*\(\s*\(\)\s*=>\s*set[A-Z][\w$]*\s*\(\s*props\./.test(line)) {
      hits.push({ line: index + 1, kind: "useEffect -> setX(props.*)" });
    }
  });
  const effectPattern = /useEffect\s*\(\s*\(\)\s*=>\s*\{[\s\S]{0,400}?set[A-Z][\w$]*\s*\(\s*props\./g;
  let match;
  while ((match = effectPattern.exec(text)) !== null) {
    hits.push({ line: text.slice(0, match.index).split(/\r?\n/).length, kind: "useEffect -> setX(props.*)" });
  }
  const singleLineMirror = /useEffect\s*\(\s*\(\)\s*=>\s*set[A-Z][\w$]*\s*\(\s*([A-Za-z_$][\w$]*)\s*\)\s*,\s*\[\s*\1\s*\]\s*\)/g;
  while ((match = singleLineMirror.exec(text)) !== null) {
    hits.push({ line: text.slice(0, match.index).split(/\r?\n/).length, kind: "useEffect -> setX(value), [value]" });
  }
  return hits;
}

function findIndexKeys(text) {
  const hits = [];
  const lines = text.split(/\r?\n/);
  const patterns = [
    /key=\{\s*(?:index|idx|i|k)\s*\}/,
    /key=\{\s*`[^`]*\$\{\s*(?:index|idx|i)\s*\}[^`]*`\s*\}/,
    /key=\{\s*String\(\s*(?:index|idx|i)\s*\)\s*\}/,
    /key=\{\s*(?:Math\.random|Date\.now|crypto\.randomUUID)\s*\(/,
  ];
  lines.forEach((line, index) => {
    if (patterns.some((pattern) => pattern.test(line))) hits.push({ line: index + 1, text: line.trim() });
  });
  return hits;
}

function findDisabledDeps(text) {
  const hits = [];
  const lines = text.split(/\r?\n/);
  lines.forEach((line, index) => {
    if (/eslint-disable(?:-next-line|-line)?\b[^\n]*react-hooks\/exhaustive-deps/.test(line)) {
      hits.push({ line: index + 1, text: line.trim() });
    }
  });
  return hits;
}

function axeCounts(json) {
  const items = Array.isArray(json) ? json : [json];
  if (items.length === 0) return null;
  let violations = 0;
  let incomplete = 0;
  for (const item of items) {
    if (!isObject(item) || !Array.isArray(item.violations) || !Array.isArray(item.incomplete)) return null;
    if (!isText(item.url, 5) || !isObject(item.testEngine) || !isText(item.testEngine.name, 2)) return null;
    violations += item.violations.length;
    incomplete += item.incomplete.length;
  }
  return { violations, incomplete };
}

function isIsoDate(value) {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

function readLighthouseNumbers(filePath) {
  const json = JSON.parse(readText(filePath));
  const audits = json && json.audits;
  if (!isObject(audits)) return null;
  if (!isText(json.requestedUrl, 5) && !isText(json.finalUrl, 5)) return null;
  const value = (id) => (isObject(audits[id]) && isFiniteNumber(audits[id].numericValue) ? audits[id].numericValue : null);
  return {
    lcpMs: value("largest-contentful-paint"),
    tbtMs: value("total-blocking-time"),
    cls: value("cumulative-layout-shift"),
  };
}

function run() {
  const options = parseArgs(process.argv.slice(2));
  if (options.help) {
    process.stdout.write(HELP);
    return 0;
  }
  if (!options.evidence || !options.budget) throw new Error("--evidence and --budget are required");
  if (options.src.length === 0) options.src.push(path.join(options.root, "src"));

  const root = path.resolve(options.root);
  if (!existsSync(root) || !statSync(root).isDirectory()) throw new Error(`--root is not a directory: ${root}`);

  const evidencePath = path.resolve(options.evidence);
  const budgetPath = path.resolve(options.budget);
  const evidence = readJson(evidencePath, "evidence");
  const budget = readJson(budgetPath, "budget");

  const sourceFiles = [];
  for (const srcOption of options.src) {
    const srcDir = path.resolve(srcOption);
    if (!existsSync(srcDir) || !statSync(srcDir).isDirectory()) throw new Error(`--src is not a directory: ${srcDir}`);
    for (const file of walkSourceFiles(srcDir)) {
      sourceFiles.push({ absolute: file, relative: relativeTo(root, file), text: readText(file) });
    }
  }
  const sourceByRelative = new Map(sourceFiles.map((file) => [file.relative, file]));

  // Schema and claim -------------------------------------------------------
  check(evidence.schema === EVIDENCE_SCHEMA, "E-SCHEMA", `evidence.schema must be ${EVIDENCE_SCHEMA}`);
  check(budget.schema === BUDGET_SCHEMA, "E-BUDGET-SCHEMA", `budget.schema must be ${BUDGET_SCHEMA}`);

  const claim = isObject(evidence.claim) ? evidence.claim : {};
  check(isText(claim.statement, 20), "E-CLAIM-STATEMENT", "claim.statement must be a falsifiable sentence of at least 20 characters");
  check(typeof claim.revision === "string" && /^[0-9a-f]{7,40}$/.test(claim.revision), "E-CLAIM-REVISION", "claim.revision must be a git SHA (7-40 lowercase hex characters); TODO, TBD and unknown are refused");
  check(Array.isArray(claim.scope) && claim.scope.length > 0 && claim.scope.every((item) => isText(item, 1)), "E-CLAIM-SCOPE", "claim.scope must list the component paths or areas this claim covers");
  check(Array.isArray(claim.browsers) && claim.browsers.length > 0 && claim.browsers.every((item) => isText(item, 2)), "E-CLAIM-BROWSERS", "claim.browsers must list the browsers the evidence was actually executed in");

  // Rendering discipline ---------------------------------------------------
  const rendering = isObject(evidence.rendering) ? evidence.rendering : null;
  if (!rendering) {
    fail("E-RENDERING", "rendering must record the strictMode, errorBoundary and cleanup browser proofs");
  } else {
    for (const key of ["strictMode", "errorBoundary", "cleanup"]) {
      check(isText(rendering[key]?.command, 8) && isText(rendering[key]?.observed, 10), "E-RENDERING", `rendering.${key} needs the browser command and what it observed`);
    }
    check(rendering.pageErrors === 0, "E-PAGEERRORS", "rendering.pageErrors must be 0; a pageerror during the primary flow fails the gate");
  }

  // Surfaces ---------------------------------------------------------------
  const surfaces = Array.isArray(evidence.surfaces) ? evidence.surfaces : [];
  check(surfaces.length > 0, "E-SURFACES", "surfaces must contain at least one data surface");
  const surfaceIds = new Set();
  const declaredFetch = new Set();

  surfaces.forEach((surface, index) => {
    const label = `surfaces[${index}]`;
    if (!isObject(surface)) {
      fail("E-SURFACE-OBJECT", `${label} must be an object`);
      return;
    }
    if (!isText(surface.id, 3)) fail("E-SURFACE-ID", `${label}.id must be a stable identifier`);
    else if (surfaceIds.has(surface.id)) fail("E-SURFACE-ID", `${label}.id "${surface.id}" is duplicated`);
    else surfaceIds.add(surface.id);

    if (!isText(surface.component, 3)) {
      fail("E-SURFACE-COMPONENT", `${label}.component must name a source file relative to --root`);
    } else {
      const relative = toPosix(surface.component.replace(/\\/g, "/"));
      if (!sourceByRelative.has(relative)) {
        fail("E-SURFACE-COMPONENT", `${label}.component "${relative}" is not in the scanned --src tree; point --src at every changed component root`);
      }
    }

    if (surface.kind !== "route" && surface.kind !== "component") {
      fail("E-SURFACE-KIND", `${label}.kind must be "route" or "component"`);
    }
    if (surface.kind === "route") {
      check(typeof surface.route === "string" && surface.route.startsWith("/") && isText(surface.route, 2), "E-SURFACE-ROUTE", `${label}.route must start with "/" on a route surface`);
    }

    const component = typeof surface.component === "string" ? toPosix(surface.component.replace(/\\/g, "/")) : null;
    const source = component ? sourceByRelative.get(component) : null;
    if (component) declaredFetch.add(component);

    const dataEntries = surface.data;
    const dataFiles = [];
    if (dataEntries !== undefined) {
      if (!Array.isArray(dataEntries)) {
        fail("E-SURFACE-DATA", `${label}.data must be an array of source files`);
      } else {
        dataEntries.forEach((entry, dataIndex) => {
          if (!isText(entry, 3)) {
            fail("E-SURFACE-DATA", `${label}.data[${dataIndex}] must name a source file relative to --root`);
            return;
          }
          const relative = toPosix(entry.replace(/\\/g, "/"));
          const dataFile = sourceByRelative.get(relative);
          if (!dataFile) fail("E-SURFACE-DATA", `${label}.data[${dataIndex}] "${relative}" is not in the scanned --src tree`);
          else if (!hasReadFetch(dataFile.text)) fail("E-SURFACE-DATA", `${label}.data[${dataIndex}] "${relative}" does not contain a read fetch`);
          else {
            dataFiles.push(dataFile);
            declaredFetch.add(relative);
          }
        });
        if (dataFiles.length > 0 && surface.fetch !== true) {
          fail("E-SURFACE-FETCH", `${label} lists data files but fetch is not true; a surface with a data hook is async`);
        }
      }
    }

    const directFetch = source ? hasReadFetch(source.text) : false;
    const fetches = directFetch || dataFiles.some((file) => hasReadFetch(file.text));
    if (typeof surface.fetch !== "boolean") {
      fail("E-SURFACE-FETCH", `${label}.fetch must be true or false`);
    } else if (source || dataFiles.length > 0) {
      check(surface.fetch === fetches, "E-SURFACE-FETCH", `${label}.fetch is ${surface.fetch} but the declared source ${fetches ? "contains" : "does not contain"} a read fetch`);
    }

    if (surface.fetch === true) {
      const states = isObject(surface.states) ? surface.states : {};
      for (const stateName of REQUIRED_STATES) {
        const state = states[stateName];
        if (!isObject(state)) {
          fail("E-STATE-MISSING", `${label}.states.${stateName} is required: a surface with a read fetch must prove loading, empty, error and success`);
          continue;
        }
        if (state.status !== "PASSED") {
          fail("E-STATE-STATUS", `${label}.states.${stateName}.status must be "PASSED"; an unverified required state stops the gate`);
        }
        check(isText(state.command, 8), "E-STATE-PROOF", `${label}.states.${stateName}.command must name the browser command that produced it`);
        check(isText(state.observed, 10), "E-STATE-PROOF", `${label}.states.${stateName}.observed must describe what was observed`);
        if (!isText(state.artifact, 3)) {
          fail("E-STATE-ARTIFACT", `${label}.states.${stateName}.artifact must name the capture or test report`);
        } else {
          const artifact = resolveUnderRoot(root, state.artifact);
          check(artifact !== null && existsSync(artifact) && statSync(artifact).isFile(), "E-STATE-ARTIFACT", `${label}.states.${stateName}.artifact does not exist: ${state.artifact}`);
        }
      }
      if (isObject(states.error)) {
        check(isText(states.error.retry, 8), "E-STATE-RETRY", `${label}.states.error.retry must name the control and the request it re-issues`);
      }
    }

    if (surface.kind === "route") {
      validateA11y(surface, label, root);
    }
  });

  // Every scanned view or data hook with a read fetch needs a surface ------
  for (const file of sourceFiles) {
    if (!hasReadFetch(file.text) || !isViewAdjacent(file.relative, file.text)) continue;
    if (!declaredFetch.has(file.relative)) {
      fail("E-FETCH-SURFACE", `${file.relative} contains a read fetch but no surface declares it (component or data[]); add the surface or remove the fetch`);
    }
  }

  // State ownership --------------------------------------------------------
  const declaredStates = Array.isArray(evidence.state) ? evidence.state : [];
  const stateKeys = new Set();
  declaredStates.forEach((entry, index) => {
    const label = `state[${index}]`;
    if (!isObject(entry)) {
      fail("E-STATE-OWNERSHIP", `${label} must be an object`);
      return;
    }
    if (!isText(entry.value, 2)) fail("E-STATE-OWNERSHIP", `${label}.value must name the state atom`);
    if (!isText(entry.component, 3)) fail("E-STATE-OWNERSHIP", `${label}.component must name the file that owns it`);
    const component = typeof entry.component === "string" ? toPosix(entry.component.replace(/\\/g, "/")) : "";
    const key = `${component}#${entry.value}`;
    if (stateKeys.has(key)) fail("E-STATE-OWNERSHIP", `${label} declares ${key} twice`);
    stateKeys.add(key);
    if (!OWNERS.has(entry.owner)) fail("E-STATE-OWNERSHIP", `${label}.owner must be one of url, server-cache, local, store`);
    if (!Array.isArray(entry.writers) || entry.writers.length !== 1) {
      fail("E-STATE-OWNERSHIP", `${label}.writers must contain exactly one writer; two writers on one atom is a finding`);
    } else if (!isText(entry.writers[0], 5)) {
      fail("E-STATE-OWNERSHIP", `${label}.writers[0] must name the writer`);
    }
    if (typeof entry.derived !== "boolean") fail("E-STATE-OWNERSHIP", `${label}.derived must be true or false`);
    if (entry.derived === true) check(isText(entry.derivedFrom, 5), "E-STATE-OWNERSHIP", `${label}.derivedFrom is required for a derived value`);
  });

  const atomKeys = new Set();
  for (const file of sourceFiles) {
    for (const atom of findStateAtoms(file.text)) {
      atomKeys.add(`${file.relative}#${atom}`);
      check(stateKeys.has(`${file.relative}#${atom}`), "E-STATE-OWNERSHIP", `${file.relative} declares useState ${atom} but state[] has no entry for ${file.relative}#${atom}`);
    }
    for (const mirror of findStateMirrors(file.text)) {
      fail("E-STATE-MIRROR", `${file.relative}:${mirror.line} mirrors a prop into state (${mirror.kind}); derive it instead`);
    }
    for (const key of findIndexKeys(file.text)) {
      fail("E-KEY-INDEX", `${file.relative}:${key.line} uses an unstable key (${key.text}); key by a stable id`);
    }
  }

  for (const entry of declaredStates) {
    if (!isObject(entry) || entry.owner !== "local") continue;
    if (typeof entry.value !== "string" || typeof entry.component !== "string") continue;
    const key = `${toPosix(entry.component.replace(/\\/g, "/"))}#${entry.value}`;
    check(atomKeys.has(key), "E-STATE-OWNERSHIP", `state[] declares local ${key} but the component has no useState/useReducer atom for it`);
  }

  // Effect waivers ---------------------------------------------------------
  const waivers = Array.isArray(evidence.waivers) ? evidence.waivers : [];
  const waiverKeys = new Set();
  waivers.forEach((waiver, index) => {
    if (!isObject(waiver) || !isText(waiver.file, 3) || !Number.isInteger(waiver.line) || !isText(waiver.reason, 15)) {
      fail("E-WAIVER", `waivers[${index}] needs file, integer line and a reason of at least 15 characters`);
      return;
    }
    const file = toPosix(waiver.file.replace(/\\/g, "/"));
    const key = `${file}:${waiver.line}`;
    waiverKeys.add(key);
    check(waiver.rule === "react-hooks/exhaustive-deps", "E-WAIVER", `waivers[${index}].rule must be "react-hooks/exhaustive-deps"`);
  });

  for (const file of sourceFiles) {
    for (const disable of findDisabledDeps(file.text)) {
      if (!waiverKeys.has(`${file.relative}:${disable.line}`)) {
        fail("E-WAIVER", `${file.relative}:${disable.line} disables react-hooks/exhaustive-deps with no waiver[] entry naming that line`);
      }
    }
  }
  for (const key of waiverKeys) {
    const [file, lineText] = key.split(":");
    const fileEntry = sourceByRelative.get(file);
    const line = Number(lineText);
    if (!fileEntry || !findDisabledDeps(fileEntry.text).some((disable) => disable.line === line)) {
      fail("E-WAIVER-STALE", `waiver ${key} does not match an eslint-disable line in the scanned source`);
    }
  }

  // Forms ------------------------------------------------------------------
  const forms = Array.isArray(evidence.forms) ? evidence.forms : [];
  const formComponents = new Set();
  forms.forEach((form, index) => {
    const label = `forms[${index}]`;
    if (!isObject(form) || !isText(form.component, 3)) {
      fail("E-FORM", `${label}.component must name the form component`);
      return;
    }
    const component = toPosix(form.component.replace(/\\/g, "/"));
    formComponents.add(component);
    const source = sourceByRelative.get(component);
    check(Boolean(source && hasForm(source.text)), "E-FORM", `${label}.component ${component} does not contain a <form>`);
    const fields = Array.isArray(form.fields) ? form.fields : [];
    check(fields.length > 0, "E-FORM-FIELD", `${label}.fields must list at least one field`);
    fields.forEach((field, fieldIndex) => {
      const fieldLabel = `${label}.fields[${fieldIndex}]`;
      if (!isObject(field)) {
        fail("E-FORM-FIELD", `${fieldLabel} must be an object`);
        return;
      }
      check(isText(field.name, 1), "E-FORM-FIELD", `${fieldLabel}.name is required`);
      check(isText(field.label, 1), "E-FORM-FIELD", `${fieldLabel}.label (the visible label) is required`);
      check(isText(field.autocomplete, 1), "E-FORM-FIELD", `${fieldLabel}.autocomplete token is required`);
      if (typeof field.name === "string" && /(password|email|otp|one-?time|code)/i.test(field.name)) {
        check(field.autocomplete !== "off", "E-FORM-FIELD", `${fieldLabel}.autocomplete must not be "off" for a credential or identity field`);
      }
      check(isText(field.errorId, 1), "E-FORM-FIELD", `${fieldLabel}.errorId is required`);
      check(field.ariaDescribedBy === true, "E-FORM-FIELD", `${fieldLabel}.ariaDescribedBy must be true`);
      check(field.ariaInvalid === true, "E-FORM-FIELD", `${fieldLabel}.ariaInvalid must be true`);
    });
    check(isText(form.serverError?.command, 8) && isText(form.serverError?.observed, 10), "E-FORM-PROOF", `${label}.serverError needs command and observed`);
    check(isText(form.pending?.command, 8) && isText(form.pending?.observed, 10), "E-FORM-PROOF", `${label}.pending needs command and observed`);
    check(isText(form.doubleSubmit?.command, 8) && form.doubleSubmit?.requests === 1, "E-FORM-PROOF", `${label}.doubleSubmit.requests must be exactly 1 with the command that counted it`);
    check(form.preservesValues === true, "E-FORM-PROOF", `${label}.preservesValues must be true`);
  });

  for (const file of sourceFiles) {
    if (!hasForm(file.text)) continue;
    if (!formComponents.has(file.relative)) {
      fail("E-FORM-MISSING", `${file.relative} contains a <form> but forms[] has no entry for it`);
    }
  }

  // Checks -----------------------------------------------------------------
  const checks = Array.isArray(evidence.checks) ? evidence.checks : [];
  for (const id of REQUIRED_CHECKS) {
    const entry = checks.find((item) => isObject(item) && item.id === id);
    if (!entry) {
      fail("E-CHECKS-MISSING", `checks[] must include "${id}" with status PASSED`);
      continue;
    }
    check(entry.status === "PASSED", "E-CHECK", `checks[${id}].status must be "PASSED"`);
    check(isText(entry.command, 8), "E-CHECK", `checks[${id}].command must name the command that ran`);
    check(isText(entry.observed, 10), "E-CHECK", `checks[${id}].observed must describe the real result`);
    const command = typeof entry.command === "string" ? entry.command.toLowerCase() : "";
    if (id === "hooks-lint") check(command.includes("eslint"), "E-CHECK", "checks[hooks-lint] must be an eslint run");
    if (id === "axe") check(command.includes("axe"), "E-CHECK", "checks[axe] must be an axe run");
    if (id === "states") check(command.includes("playwright"), "E-CHECK", "checks[states] must be a Playwright run");
    if (id === "budget") check(/build|vite|measure-bundle|lighthouse/.test(command), "E-CHECK", "checks[budget] must build and measure the bundle");
  }

  // Budget -----------------------------------------------------------------
  validateBudget(budget, root);

  // Summary ----------------------------------------------------------------
  const failures = results.filter((result) => !result.ok);
  const ok = failures.length === 0;
  if (options.json) {
    const payload = {
      ok,
      evidence: evidencePath,
      budget: budgetPath,
      root,
      sources: sourceFiles.map((file) => file.relative),
      checks: results.length,
      failures: failures.map(({ code, message }) => ({ code, message })),
    };
    process.stdout.write(`${JSON.stringify(payload, null, 2)}\n`);
  } else {
    if (!options.quiet) {
      process.stdout.write("frontend evidence gate\n");
      for (const result of results) {
        const detail = result.message ? ` ${result.message}` : "";
        process.stdout.write(`${result.ok ? "PASS" : "FAIL"}  ${result.code.padEnd(20)}${detail}\n`);
      }
      process.stdout.write("\n");
    }
    if (!ok) {
      for (const result of failures) {
        if (options.quiet) process.stdout.write(`FAIL  ${result.code.padEnd(20)} ${result.message}\n`);
      }
    }
    process.stdout.write(`${ok ? "PASS" : "FAIL"}  gate: ${results.length} checks, ${failures.length} failure${failures.length === 1 ? "" : "s"} (exit ${ok ? 0 : 1})\n`);
  }
  return ok ? 0 : 1;
}

function validateA11y(surface, label, root) {
  const a11y = isObject(surface.a11y) ? surface.a11y : null;
  if (!a11y) {
    fail("E-A11Y-MISSING", `${label}.a11y is required on a route surface`);
    return;
  }
  const runs = Array.isArray(a11y.runs) ? a11y.runs : [];
  check(runs.length > 0, "E-A11Y-MISSING", `${label}.a11y.runs must contain at least one axe run`);
  const tags = new Set();
  let incompleteTotal = 0;
  runs.forEach((run, index) => {
    const runLabel = `${label}.a11y.runs[${index}]`;
    if (!isObject(run)) {
      fail("E-A11Y-RUN", `${runLabel} must be an object`);
      return;
    }
    for (const tag of Array.isArray(run.tags) ? run.tags : []) tags.add(tag);
    check(isText(run.command, 8), "E-A11Y-RUN", `${runLabel}.command must name the axe command`);
    if (!isText(run.artifact, 3)) {
      fail("E-A11Y-ARTIFACT", `${runLabel}.artifact must name the axe JSON file`);
      return;
    }
    const artifact = resolveUnderRoot(root, run.artifact);
    if (!artifact || !existsSync(artifact) || !statSync(artifact).isFile()) {
      fail("E-A11Y-ARTIFACT", `${runLabel}.artifact does not exist: ${run.artifact}`);
      return;
    }
    let counts;
    try {
      counts = axeCounts(readJson(artifact, "axe artifact"));
    } catch (error) {
      fail("E-A11Y-RESULT", `${runLabel}.artifact is not readable axe JSON: ${error.message}`);
      return;
    }
    if (!counts) {
      fail("E-A11Y-RESULT", `${runLabel}.artifact has no violations/incomplete arrays or no url/testEngine; save the axe result JSON, not a summary`);
      return;
    }
    check(counts.violations === 0, "E-A11Y-RESULT", `${runLabel}.artifact reports ${counts.violations} violations; WCAG 2.2 AA allows 0`);
    incompleteTotal += counts.incomplete;
  });
  const reviewed = Array.isArray(a11y.reviewedIncomplete) ? a11y.reviewedIncomplete : [];
  check(reviewed.length === incompleteTotal, "E-A11Y-INCOMPLETE", `${label}.a11y artifacts report ${incompleteTotal} incomplete result(s) but reviewedIncomplete records ${reviewed.length}; review each one and record the rule and conclusion`);
  reviewed.forEach((entry, index) => {
    check(isText(entry?.rule, 2) && isText(entry?.conclusion, 15), "E-A11Y-INCOMPLETE", `${label}.a11y.reviewedIncomplete[${index}] needs the axe rule and a conclusion of at least 15 characters`);
  });
  const missing = REQUIRED_AXE_TAGS.filter((tag) => !tags.has(tag));
  check(missing.length === 0, "E-A11Y-TAG", `${label}.a11y.runs must cover ${REQUIRED_AXE_TAGS.join(", ")}; missing ${missing.join(", ") || "none"}`);
  check(Array.isArray(a11y.contrast), "E-A11Y-CONTRAST", `${label}.a11y.contrast must be an array (empty when no text sits over media)`);
  for (const [index, entry] of (Array.isArray(a11y.contrast) ? a11y.contrast : []).entries()) {
    check(
      isObject(entry) && isText(entry.selector, 2) && isFiniteNumber(entry.ratio) && (entry.required === 4.5 || entry.required === 3) && entry.ratio >= entry.required,
      "E-A11Y-CONTRAST",
      `${label}.a11y.contrast[${index}] needs selector, ratio, and required (4.5 or 3) with ratio >= required`,
    );
  }
  check(isText(a11y.focus?.command, 8) && isText(a11y.focus?.observed, 10), "E-A11Y-FOCUS", `${label}.a11y.focus needs the route-change focus command and observation`);
  check(isText(a11y.keyboard?.command, 8) && isText(a11y.keyboard?.observed, 10), "E-A11Y-KEYBOARD", `${label}.a11y.keyboard needs the keyboard-only command and observation`);
}

function validateBudget(budget, root) {
  check(isIsoDate(budget.measuredAt), "E-BUDGET-DATE", `budget.measuredAt must be an ISO date (YYYY-MM-DD)`);
  check(isText(budget.measuredWith, 10), "E-BUDGET-COMMAND", `budget.measuredWith must name the build/measure command`);
  const limits = isObject(budget.limits) ? budget.limits : {};
  const measured = isObject(budget.measured) ? budget.measured : {};
  const numericKeys = ["initialJsGzipKb", "lcpMs", "inpMs", "cls", "tbtMs"];
  for (const key of numericKeys) {
    if (!isFiniteNumber(limits[key])) fail("E-BUDGET-SHAPE", `budget.limits.${key} must be a number`);
    if (key !== "inpMs" && !isFiniteNumber(measured[key])) fail("E-BUDGET-SHAPE", `budget.measured.${key} must be a number`);
  }
  if (isFiniteNumber(limits.lcpMs)) check(limits.lcpMs <= 2500, "E-BUDGET-CEILING", "budget.limits.lcpMs must not exceed 2500 (web.dev good field threshold)");
  if (isFiniteNumber(limits.tbtMs)) check(limits.tbtMs <= 200, "E-BUDGET-CEILING", "budget.limits.tbtMs must not exceed 200 (Lighthouse green threshold)");
  if (isFiniteNumber(limits.cls)) check(limits.cls <= 0.1, "E-BUDGET-CEILING", "budget.limits.cls must not exceed 0.1");
  if (isFiniteNumber(limits.inpMs)) check(limits.inpMs <= 200, "E-BUDGET-CEILING", "budget.limits.inpMs must not exceed 200");
  if (isFiniteNumber(limits.initialJsGzipKb)) {
    if (limits.initialJsGzipKb > 200) {
      check(isText(budget.justification, 20), "E-BUDGET-CEILING", `budget.limits.initialJsGzipKb is above the 200 KB default; budget.justification must record why`);
    } else {
      pass("E-BUDGET-CEILING", `initial JS budget ${limits.initialJsGzipKb} KB is within the 200 KB default`);
    }
  }

  const compared = ["initialJsGzipKb", "lcpMs", "tbtMs", "cls"];
  for (const key of compared) {
    if (!isFiniteNumber(limits[key]) || !isFiniteNumber(measured[key])) continue;
    check(measured[key] <= limits[key], "E-BUDGET-LIMIT", `budget.measured.${key} ${measured[key]} exceeds budget.limits.${key} ${limits[key]}`);
  }
  if (isFiniteNumber(measured.inpMs)) {
    check(measured.inpMs <= limits.inpMs, "E-BUDGET-LIMIT", `budget.measured.inpMs ${measured.inpMs} exceeds budget.limits.inpMs ${limits.inpMs}`);
  }

  // Lighthouse artifact: the lab numbers must match the artifact, not a memory.
  if (!isText(budget.lighthouse, 3)) {
    fail("E-BUDGET-LIGHTHOUSE", "budget.lighthouse must name the Lighthouse JSON artifact");
  } else {
    const artifact = resolveUnderRoot(root, budget.lighthouse);
    if (!artifact || !existsSync(artifact) || !statSync(artifact).isFile()) {
      fail("E-BUDGET-LIGHTHOUSE", `budget.lighthouse does not exist: ${budget.lighthouse}`);
    } else {
      let numbers;
      try {
        numbers = readLighthouseNumbers(artifact);
      } catch (error) {
        fail("E-BUDGET-LIGHTHOUSE", `budget.lighthouse is not valid JSON: ${error.message}`);
      }
      if (numbers === null) {
        fail("E-BUDGET-LIGHTHOUSE", "budget.lighthouse has no audits object and requestedUrl/finalUrl; save the Lighthouse JSON report, not a summary");
      } else {
        const pairs = [
          ["lcpMs", numbers.lcpMs, 1],
          ["tbtMs", numbers.tbtMs, 1],
          ["cls", numbers.cls, 0.006],
        ];
        for (const [key, artifactValue, tolerance] of pairs) {
          if (artifactValue === null || !isFiniteNumber(measured[key])) {
            fail("E-BUDGET-LIGHTHOUSE", `budget.lighthouse is missing audits[${key === "cls" ? "cumulative-layout-shift" : key === "lcpMs" ? "largest-contentful-paint" : "total-blocking-time"}]`);
            continue;
          }
          check(Math.abs(measured[key] - artifactValue) <= tolerance, "E-BUDGET-LIGHTHOUSE", `budget.measured.${key} ${measured[key]} does not match the Lighthouse artifact value ${artifactValue}`);
        }
      }
    }
  }

  // Field INP is either measured with a source or explicitly unavailable.
  const field = isObject(budget.field) ? budget.field : null;
  if (!field) {
    fail("E-BUDGET-FIELD", "budget.field must record either a measured INP or status UNAVAILABLE with the reason");
  } else if (field.status === "PASSED") {
    check(isFiniteNumber(field.inpMs) && field.inpMs <= 200, "E-BUDGET-FIELD", "budget.field.inpMs must be a number at or below 200 when field status is PASSED");
    check(isText(field.source, 8) && isText(field.observed, 10), "E-BUDGET-FIELD", "budget.field.source and .observed must name the RUM evidence");
  } else if (field.status === "UNAVAILABLE") {
    check(isText(field.reason, 15), "E-BUDGET-FIELD", "budget.field.reason must explain why field INP is unavailable and name the instrumentation");
  } else {
    fail("E-BUDGET-FIELD", 'budget.field.status must be "PASSED" or "UNAVAILABLE"');
  }

  // Chunks: the headline number must equal the built assets it claims to measure.
  const chunks = Array.isArray(budget.chunks) ? budget.chunks : [];
  check(chunks.length > 0, "E-BUDGET-CHUNKS", "budget.chunks must list the built assets");
  const seenFiles = new Set();
  let initialSum = 0;
  chunks.forEach((chunk, index) => {
    const label = `chunks[${index}]`;
    if (!isObject(chunk) || !isText(chunk.file, 3) || !isFiniteNumber(chunk.gzipKb) || chunk.gzipKb < 0 || typeof chunk.initial !== "boolean") {
      fail("E-BUDGET-CHUNKS", `${label} needs file, a non-negative gzipKb and a boolean initial`);
      return;
    }
    if (seenFiles.has(chunk.file)) fail("E-BUDGET-CHUNKS", `${label}.file ${chunk.file} is listed twice`);
    seenFiles.add(chunk.file);
    if (chunk.initial && /\.(?:mjs|js)$/i.test(chunk.file)) initialSum += chunk.gzipKb;
  });
  if (isFiniteNumber(measured.initialJsGzipKb)) {
    const tolerance = Math.max(0.15, measured.initialJsGzipKb * 0.005);
    check(Math.abs(initialSum - measured.initialJsGzipKb) <= tolerance, "E-BUDGET-CHUNKS", `JS chunks marked initial sum to ${initialSum.toFixed(1)} KB but measured.initialJsGzipKb is ${measured.initialJsGzipKb}; the headline number must equal the assets it measures`);
  }
}

let exitCode = 2;
try {
  exitCode = run();
} catch (error) {
  process.stderr.write(`check-frontend: ${error.message}\n`);
  exitCode = 2;
}
process.exitCode = exitCode;
