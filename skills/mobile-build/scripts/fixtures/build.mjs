// Builds the check-app fixtures: one small finished app (Errands, a history-routed SPA that keeps its
// data in localStorage) and copies of it with exactly one kind of placeholder work each. The app is
// plain HTML and JavaScript, so the fixtures need no install and no build step.
import { mkdirSync, writeFileSync, readFileSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const HERE = dirname(fileURLToPath(import.meta.url));
const TEMPLATE_SPEC = join(HERE, "..", "..", "templates", "app-spec.template.json");

const INDEX = (title = "Errands", head = "", viewport = true) => `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
${viewport ? '<meta name="viewport" content="width=device-width, initial-scale=1">\n' : ""}<title>${title}</title>
<link rel="icon" href="/icon.svg" type="image/svg+xml">
<link rel="stylesheet" href="/style.css">
${head}</head>
<body>
<div id="app"></div>
<script src="/app.js"></script>
</body>
</html>
`;

const ICON = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32"><rect width="32" height="32" rx="7" fill="#1f3a5f"/><path d="M9 17l5 5 9-12" stroke="#f4efe6" stroke-width="3.5" fill="none" stroke-linecap="round" stroke-linejoin="round"/></svg>`;

const STYLE = `:root { --ink: #1d232b; --muted: #5b6573; --paper: #f7f4ee; --card: #ffffff; --accent: #1f3a5f; --line: #ddd6ca; }
* { box-sizing: border-box; }
body { margin: 0; font: 16px/1.5 system-ui, sans-serif; color: var(--ink); background: var(--paper); }
.bar { display: flex; flex-wrap: wrap; gap: 16px; align-items: center; justify-content: space-between; padding: 16px 24px; background: var(--accent); }
.bar a { color: #f4efe6; text-decoration: none; margin-right: 16px; }
.brand { font-weight: 700; font-size: 18px; }
main { max-width: 760px; margin: 0 auto; padding: 32px 24px; }
h1 { font-size: 32px; margin: 0 0 16px; }
.row { display: flex; flex-wrap: wrap; gap: 12px; align-items: center; margin: 16px 0; }
button, .button { font: inherit; padding: 8px 16px; border-radius: 8px; border: 0; background: var(--accent); color: #fff; cursor: pointer; text-decoration: none; display: inline-block; }
.card { background: var(--card); padding: 16px; border-radius: 12px; margin: 16px 0; }
label { display: block; font-weight: 600; margin-bottom: 4px; }
input, textarea { font: inherit; padding: 8px; border: 1px solid var(--line); border-radius: 8px; width: 100%; max-width: 420px; }
.search span { display: block; }
.check { display: flex; gap: 8px; align-items: center; }
.check input { width: auto; }
.list { list-style: none; padding: 0; }
.item { display: flex; flex-wrap: wrap; gap: 12px; align-items: center; background: var(--card); padding: 12px 16px; border-radius: 12px; margin-bottom: 8px; }
.item a { flex: 1; color: var(--ink); }
.compact .item { padding: 4px 12px; margin-bottom: 4px; }
.badge { color: var(--muted); font-size: 14px; }
.empty { color: var(--muted); }
.scrim { position: fixed; inset: 0; background: rgba(20, 24, 30, 0.45); display: grid; place-items: center; }
.dialog { background: var(--card); padding: 24px; border-radius: 12px; max-width: 360px; }
`;

const APP = String.raw`const KEY = "errands.v1";
const SETTINGS = "errands.settings.v1";
const load = () => {
  try {
    return JSON.parse(localStorage.getItem(KEY)) || [];
  } catch {
    return [];
  }
};
const save = (list) => localStorage.setItem(KEY, JSON.stringify(list));
const loadSettings = () => {
  try {
    return JSON.parse(localStorage.getItem(SETTINGS)) || { compact: false };
  } catch {
    return { compact: false };
  }
};
const saveSettings = (s) => localStorage.setItem(SETTINGS, JSON.stringify(s));
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
const ui = { formOpen: false, confirmId: null, query: "", status: "" };
const app = document.getElementById("app");

function nav() {
  return '<header class="bar"><a class="brand" href="/" data-link>Errands</a><nav aria-label="Main"><a href="/" data-link>Overview</a><a href="/errands" data-link>Errand list</a><a href="/settings" data-link>Settings</a></nav></header>';
}

function overview() {
  const list = load();
  const open = list.filter((e) => !e.done).length;
  return nav() + '<main><h1>Overview</h1><p class="lead">' + open + " open, " + (list.length - open) + ' finished</p>/*OVERVIEW*/<p><a class="button" href="/errands" data-link>Plan an errand</a></p></main>';
}

function errands() {
  const list = load();
  const s = loadSettings();
  const q = ui.query.toLowerCase();
  const shown = list.filter((e) => e.title.toLowerCase().includes(q));
  const form = ui.formOpen ? '<form id="new-form" class="card"><label for="title">Title</label><input id="title" name="title" required autocomplete="off"><div class="row"><button type="submit">Save</button><button type="button" id="cancel">Cancel</button></div></form>' : "";
  const items = shown.map((e) => '<li class="item' + (e.done ? " done" : "") + '"><a href="/errands/' + e.id + '" data-link>' + esc(e.title) + "</a>" + (e.done ? '<span class="badge">Finished</span>' : "") + '<button type="button" data-toggle="' + e.id + '">' + (e.done ? "Undo" : "Done") + '</button><button type="button" data-delete="' + e.id + '">Delete</button></li>').join("");
  const empty = list.length ? (shown.length ? "" : '<p class="empty">No errand matches "' + esc(ui.query) + '".</p>') : '<div class="empty"><p>No errands yet. Add the first one with New errand.</p></div>';
  const target = list.find((e) => e.id === ui.confirmId);
  const dialog = target ? '<div class="scrim"><div role="dialog" aria-modal="true" aria-labelledby="dlg-title" class="dialog"><h2 id="dlg-title">Delete errand?</h2><p>' + esc(target.title) + '</p><div class="row"><button type="button" id="confirm-delete">Delete errand</button><button type="button" id="keep">Keep</button></div></div></div>' : "";
  return nav() + '<main class="' + (s.compact ? "compact" : "") + '"><h1>Errand list</h1><div class="row"><button type="button" id="new">New errand</button>/*TOOLBAR*/<label class="search"><span>Search errands</span><input id="q" type="search" value="' + esc(ui.query) + '" autocomplete="off"></label></div>' + form + '<ul class="list">' + items + "</ul>" + empty + "/*LIST*/</main>" + dialog;
}

function detail(id) {
  const e = load().find((x) => x.id === id);
  if (!e) return nav() + '<main><h1>No such errand</h1><p><a href="/errands" data-link>Back to errands</a></p></main>';
  return nav() + '<main><p><a href="/errands" data-link>Back to errands</a></p><h1>' + esc(e.title) + '</h1><form id="notes-form" class="card"><label for="notes">Notes</label><textarea id="notes" rows="4">' + esc(e.notes || "") + '</textarea><div class="row"><button type="submit">Save notes</button></div></form>' + (e.notes ? '<p class="saved">Saved notes: ' + esc(e.notes) + "</p>" : "") + '<p role="status">' + esc(ui.status) + "</p></main>";
}

function settings() {
  const s = loadSettings();
  return nav() + '<main><h1>Settings</h1><label class="check"><input type="checkbox" id="compact"' + (s.compact ? " checked" : "") + "> Compact list</label><p>Compact list is " + (s.compact ? "on" : "off") + '</p><button type="button" id="clear">Clear finished errands</button><p role="status">' + esc(ui.status) + "</p></main>";
}

function notFound() {
  return nav() + '<main><h1>Page not found</h1><p><a href="/" data-link>Go to the overview</a></p></main>';
}

function render() {
  const p = location.pathname;
  let html;
  if (p === "/") html = overview();
  else if (p === "/errands") html = errands();
  else if (p.startsWith("/errands/")) html = detail(decodeURIComponent(p.slice(9)));
  else if (p === "/settings") html = settings();
  else html = notFound();
  app.innerHTML = html;
}

document.addEventListener("click", (ev) => {
  const a = ev.target.closest("a[data-link]");
  if (a) {
    ev.preventDefault();
    history.pushState(null, "", a.getAttribute("href"));
    ui.formOpen = false;
    ui.confirmId = null;
    ui.status = "";
    render();
    return;
  }
  const t = ev.target.closest("button");
  if (!t) return;
  if (t.id === "new") {
    ui.formOpen = true;
    render();
    document.getElementById("title").focus();
  } else if (t.id === "cancel") {
    ui.formOpen = false;
    render();
  } else if (t.dataset.toggle) {
    const list = load();
    const e = list.find((x) => x.id === t.dataset.toggle);
    e.done = !e.done;
    save(list);
    render();
  } else if (t.dataset.delete) {
    /*DELETE*/ui.confirmId = t.dataset.delete;
    render();
  } else if (t.id === "confirm-delete") {
    save(load().filter((x) => x.id !== ui.confirmId));
    ui.confirmId = null;
    render();
  } else if (t.id === "keep") {
    ui.confirmId = null;
    render();
  } else if (t.id === "clear") {
    const list = load();
    const left = list.filter((x) => !x.done);
    save(left);
    ui.status = list.length === left.length ? "Nothing to clear" : "Cleared " + (list.length - left.length);
    render();
  }
});

document.addEventListener("submit", (ev) => {
  ev.preventDefault();
  if (ev.target.id === "new-form") {
    const title = document.getElementById("title").value.trim();
    if (!title) return;
    const list = load();
    list.push({ id: crypto.randomUUID().slice(0, 8), title, done: false, notes: "" });
    save(list);
    ui.formOpen = false;
    render();
  } else if (ev.target.id === "notes-form") {
    const id = decodeURIComponent(location.pathname.slice(9));
    const list = load();
    const e = list.find((x) => x.id === id);
    e.notes = document.getElementById("notes").value.trim();
    save(list);
    ui.status = "Notes saved";
    render();
  }
});

document.addEventListener("input", (ev) => {
  if (ev.target.id !== "q") return;
  ui.query = ev.target.value;
  render();
  const q = document.getElementById("q");
  q.focus();
  q.setSelectionRange(q.value.length, q.value.length);
});

document.addEventListener("change", (ev) => {
  if (ev.target.id !== "compact") return;
  saveSettings({ ...loadSettings(), compact: ev.target.checked });
  render();
});

window.addEventListener("popstate", render);
render();
`;

const add = (title) => [{ click: "New errand" }, { fill: { Title: title } }, { click: "Save" }, { expectText: title }];

export function passSpec() {
  return {
    app: "Errands",
    purpose: "Keep a personal list of errands, mark them finished, and keep notes on each one.",
    ownerAsk: "I want a small app to track my errands, with notes, search and a compact view.",
    data: "local",
    source: ["src"],
    entities: [{ name: "Errand", fields: ["title", "done", "notes"], actions: ["create", "list", "complete", "edit", "delete"] }],
    features: [{ id: "search", name: "Search errands" }, { id: "compact-list", name: "Compact list setting" }],
    screens: [
      { path: "/", name: "Overview" },
      { path: "/errands", name: "Errand list" },
      { path: "/errands/:id", name: "Errand detail" },
      { path: "/settings", name: "Settings" },
    ],
    flows: [
      { id: "add-errand", covers: ["Errand.create", "Errand.list"], steps: [{ goto: "/errands" }, ...add("Pick up dry cleaning"), { reload: true }, { expectText: "Pick up dry cleaning" }] },
      { id: "finish-errand", covers: ["Errand.complete"], steps: [{ goto: "/errands" }, ...add("Buy stamps"), { click: { name: "Done", within: "Buy stamps" } }, { expectText: "Finished" }, { reload: true }, { expectText: "Finished" }] },
      { id: "delete-errand", covers: ["Errand.delete"], steps: [{ goto: "/errands" }, ...add("Return library books"), { click: { name: "Delete", within: "Return library books" } }, { click: "Delete errand" }, { expectNoText: "Return library books" }, { reload: true }, { expectNoText: "Return library books" }] },
      { id: "errand-notes", covers: ["Errand.edit"], steps: [{ goto: "/errands" }, ...add("Call the plumber"), { click: "Call the plumber" }, { expectUrl: "/errands/" }, { fill: { Notes: "Ask about the kitchen tap" } }, { click: "Save notes" }, { expectText: "Notes saved" }, { reload: true }, { expectText: "Saved notes: Ask about the kitchen tap" }] },
      { id: "search", covers: ["feature:search"], steps: [{ goto: "/errands" }, ...add("Buy stamps"), ...add("Call the bank"), { fill: { "Search errands": "stamps" } }, { expectText: "Buy stamps" }, { expectNoText: "Call the bank" }] },
      { id: "compact-list", covers: ["feature:compact-list"], steps: [{ goto: "/settings" }, { check: "Compact list" }, { expectText: "Compact list is on" }, { reload: true }, { expectText: "Compact list is on" }] },
    ],
  };
}

function write(dir, files) {
  for (const [rel, body] of Object.entries(files)) {
    const p = join(dir, rel);
    mkdirSync(dirname(p), { recursive: true });
    writeFileSync(p, typeof body === "string" || Buffer.isBuffer(body) ? body : JSON.stringify(body, null, 2));
  }
}

const swap = (text, pairs) => pairs.reduce((t, [a, b]) => {
  if (!t.includes(a)) throw new Error(`fixture anchor missing: ${a}`);
  return t.replace(a, b);
}, text);

/** The markers above are where a case puts its change; the finished app has none of them. */
const finish = (app) => app.replace(/\/\*[A-Z]+\*\//g, "");

export { APP, ICON, INDEX, STYLE, finish, swap, write };

/** Each case: a mutation of the finished app, the exit code the gate must give, and codes it must raise. */
export const CASES = [
  { name: "pass", exit: 0, codes: [] },
  {
    // A designed dropdown, exactly as the controls contract freezes it: a role=combobox
    // button that opens a role=listbox of role=option rows, hidden when closed. The flow
    // drives it with a select step, so the gate's combobox path is what proves this case.
    name: "pass-combobox", exit: 0, codes: [],
    app: [
      ["const ui = { formOpen: false, confirmId: null, query: \"\", status: \"\" };",
        "const ui = { formOpen: false, confirmId: null, query: \"\", status: \"\", open: \"\" };"],
      ["const app = document.getElementById(\"app\");", `const app = document.getElementById("app");
const WEEK_STARTS = ["Monday", "Sunday"];

// The ChoiceField DOM from the controls contract: no native control, no browser panel.
function choiceField(id, label, value, options) {
  const rows = options.map((o) => '<li role="option" aria-selected="' + (o === value ? "true" : "false") + '" class="choice-option" data-value="' + esc(o) + '">' + esc(o) + "</li>").join("");
  const open = ui.open === id;
  return '<div class="field"><label id="' + id + '-label">' + esc(label) + '</label><button type="button" class="field-control choice-trigger" role="combobox" aria-haspopup="listbox" aria-expanded="' + (open ? "true" : "false") + '" aria-controls="' + id + '-list" aria-labelledby="' + id + '-label ' + id + '-value"><span id="' + id + '-value" class="choice-value">' + esc(value) + '</span></button><ul class="choice-list" role="listbox" id="' + id + '-list" aria-labelledby="' + id + '-label"' + (open ? "" : " hidden") + ">" + rows + "</ul></div>";
}`],
      ["    return JSON.parse(localStorage.getItem(SETTINGS)) || { compact: false };",
        "    return JSON.parse(localStorage.getItem(SETTINGS)) || { compact: false, weekStart: \"Monday\" };"],
      ["    return { compact: false };", "    return { compact: false, weekStart: \"Monday\" };"],
      ["+ '</p><button type=\"button\" id=\"clear\">Clear finished errands</button>",
        "+ '</p><p>Week starts on ' + esc(s.weekStart) + '</p>' + choiceField(\"week-start\", \"Week starts on\", s.weekStart, WEEK_STARTS) + '<button type=\"button\" id=\"clear\">Clear finished errands</button>"],
      ['  const t = ev.target.closest("button");', `  const opt = ev.target.closest("[role='option']");
  if (opt) {
    saveSettings({ ...loadSettings(), weekStart: opt.getAttribute("data-value") });
    ui.open = "";
    render();
    return;
  }
  const t = ev.target.closest("button");`],
      ['  } else if (t.id === "clear") {', `  } else if (t.classList.contains("choice-trigger")) {
    const id = t.getAttribute("aria-controls").replace(/-list$/, "");
    ui.open = ui.open === id ? "" : id;
    render();
  } else if (t.id === "clear") {`],
      ['window.addEventListener("popstate", render);', `document.addEventListener("keydown", (ev) => {
  if (ev.key !== "Escape" || !ui.open) return;
  ui.open = "";
  render();
});
window.addEventListener("popstate", render);`],
    ],
    style: `.field { display: grid; gap: 8px; margin: 16px 0; max-width: 420px; }
.choice-trigger { display: flex; align-items: center; justify-content: space-between; gap: 8px; min-height: 44px; padding: 8px 12px; border: 1px solid var(--line); border-radius: 8px; background: var(--card); color: var(--ink); font: inherit; text-align: left; }
.choice-list { margin: 4px 0 0 0; padding: 8px; list-style: none; background: var(--card); border: 1px solid var(--line); border-radius: 8px; }
.choice-option { padding: 8px 12px; border-radius: 8px; cursor: pointer; }
.choice-option[aria-selected="true"], .choice-option:hover { background: var(--paper); font-weight: 600; }
`,
    spec: (s) => ({
      ...s,
      features: [...s.features, { id: "week-start", name: "Week start setting" }],
      flows: [...s.flows, {
        id: "week-start",
        covers: ["feature:week-start"],
        steps: [
          { goto: "/settings" },
          { select: { "Week starts on": "Sunday" } },
          { expectText: "Week starts on Sunday" },
          { reload: true },
          { expectText: "Week starts on Sunday" },
        ],
      }],
    }),
  },
  { name: "fail-lorem", exit: 1, include: ["W10", "W23"], app: [["/*OVERVIEW*/", "<p>Lorem ipsum dolor sit amet, consectetur adipiscing elit.</p>"]] },
  { name: "fail-dead-button", exit: 1, include: ["W25"], app: [["/*TOOLBAR*/", '<button type="button">Export</button>']] },
  {
    name: "fail-not-persisted", exit: 1, include: ["W31"],
    app: [
      ["const save = (list) => localStorage.setItem(KEY, JSON.stringify(list));", "let memory = [];\nconst save = (list) => {\n  memory = list;\n};"],
      ["return JSON.parse(localStorage.getItem(KEY)) || [];", "return memory.map((e) => ({ ...e }));"],
    ],
  },
  { name: "fail-console-error", exit: 1, include: ["W21"], app: [["const open = list.filter((e) => !e.done).length;", 'const open = list.filter((e) => !e.done).length;\n  console.error("summary service unavailable");']] },
  { name: "fail-broken-image", exit: 1, include: ["W22", "W24"], app: [["/*OVERVIEW*/", '<img src="/board.png" alt="Errand board" width="320" height="180">']] },
  { name: "fail-mock-data", exit: 1, include: ["W11"], extraSrc: { "src/data/mockErrands.js": 'export const mockErrands = [{ id: "1", title: "Sample errand" }];\n' } },
  { name: "fail-native-confirm", exit: 1, include: ["W12"], app: [["/*DELETE*/", 'if (!confirm("Delete this errand?")) return;\n    ']] },
  { name: "fail-missing-screen", exit: 1, include: ["W20"], spec: (s) => ({ ...s, screens: [...s.screens, { path: "/reports", name: "Reports" }] }) },
  { name: "fail-unlabelled", exit: 1, include: ["W27"], app: [['<label class="search"><span>Search errands</span><input id="q" type="search"', '<label class="search"><input id="q" type="search" placeholder="Search errands"']] },
  { name: "fail-phone-overflow", exit: 1, include: ["W28"], app: [["/*LIST*/", "<div style='width:900px;height:8px;background:#ddd6ca'></div>"]] },
  { name: "fail-no-viewport", exit: 1, include: ["W28"], index: INDEX("Errands", "", false) },
  { name: "fail-template-spec", exit: 1, include: ["W01"], spec: () => JSON.parse(readFileSync(TEMPLATE_SPEC, "utf8")) },
  {
    name: "fail-no-reload-proof", exit: 1, include: ["W03"],
    spec: (s) => ({ ...s, flows: s.flows.map((f) => (f.id === "delete-errand" ? { ...f, steps: f.steps.filter((x) => !("reload" in x)).slice(0, -1) } : f)) }),
  },
  { name: "fail-uncovered-action", exit: 1, include: ["W02"], spec: (s) => ({ ...s, entities: [{ ...s.entities[0], actions: [...s.entities[0].actions, "archive"] }] }) },
  { name: "fail-dev-build", exit: 1, include: ["W29"], dist: { "index.html": '<!doctype html><html><head><title>Errands</title></head><body><div id="root"></div><script type="module" src="/src/main.tsx"></script></body></html>' } },
  { name: "fail-scaffold", exit: 1, include: ["W14", "W23"], index: INDEX("Vite + React + TS"), extraSrc: { "src/assets/react.svg": ICON } },
  { name: "fail-placeholder-image", exit: 1, include: ["W13", "W24"], app: [["/*OVERVIEW*/", '<img src="https://placehold.co/600x400" alt="Errand board" width="300" height="200">']] },
  { name: "fail-dead-link", exit: 1, include: ["W12", "W25"], app: [['<a href="/settings" data-link>Settings</a></nav>', '<a href="/settings" data-link>Settings</a><a href="#">Reports</a></nav>']] },
  { name: "blocked-no-browser", exit: 2, args: ["--browser", "C:/no-such-folder/chrome.exe"] },
  { name: "usage-no-build", exit: 2, args: ["--dist", "no-build-here"] },
];

export function buildCase(dir, kase) {
  const app = finish(swap(APP, kase.app || []));
  const spec = kase.spec ? kase.spec(passSpec()) : passSpec();
  const dist = kase.dist || { "index.html": kase.index || INDEX(), "app.js": app, "style.css": STYLE + (kase.style || ""), "icon.svg": ICON };
  write(dir, { "app-spec.json": spec, "src/app.js": app, ...(kase.extraSrc || {}) });
  write(join(dir, "dist"), dist);
  return dir;
}
