---
name: webapp-build
description: Use when building a web app, dashboard, admin panel, internal tool, booking or store front with screens and saved data. Ships an app spec, a React starter with a tested IndexedDB store and real UI states, and check-app.mjs, which runs the production build in Chrome, clicks every control, runs every flow with a reload, and refuses placeholder text, mock data, dead buttons and lost data.
---

# Web App Build

Builds a web app the owner can use on the first day: every screen shows real content, every control
does its job, and every record is still there after a reload. A browser proves it.

This skill ships:

- `templates/app-spec.template.json`: the spec. It lists screens, entities, features, and the flows the gate runs.
- `templates/starter/`: Vite, React 19, TypeScript and React Router. It includes:
  - a tested IndexedDB store
  - live queries with loading, error and empty states
  - labelled fields, a native modal dialog, a confirm dialog and toasts
  - a real not-found screen and a real error screen
- `templates/reference/chair-book/`: a finished booking app that passes the gate. Read it for patterns; never copy its screens into another app.
- `scripts/check-app.mjs`: the gate. It serves the production build in headless Chrome and:
  1. visits every screen at desktop and phone width
  2. clicks every visible control
  3. runs every flow in a fresh browser profile
  4. scans the source

Every `scripts/` and `templates/` path below resolves against the base directory the loader
reports for this skill (`<base>`).

## Rule zero — nothing on screen is a stand-in

The gate refuses each of these. None is acceptable in work reported as done:

- **Unfinished text:** lorem ipsum, "coming soon", "under construction", "not implemented", "your text here", a TODO or FIXME, a `REPLACE` marker
- **Invented data:** mock, fake, dummy or sample data in the app: `mockData`, `sampleBookings`, John Doe, `$1,234.56`, faker, msw, json-server, "simulate the API"
- **Dead controls:** a button or link that changes nothing, a link to `#`, an empty or log-only handler
- **Native dialogs:** `alert()`, `confirm()`, `prompt()`
- **Placeholder images:** placehold.co, picsum, pravatar and similar, a broken image, an image with no `alt`
- **Lost data:** a record that is gone after a reload, because it lived in memory
- **Broken or empty screens:** a spec screen that shows "not found", an error screen or an empty main area
- **Runtime errors:** a console error, an uncaught exception, a failed request
- **Scaffold leftovers:** the Vite or React logo, "count is", the "Vite + React" title
- **Bad fields:** a field with no visible label; a placeholder hint is not a label
- **Phone layout:** a page that scrolls sideways at 390 px, or has no viewport meta

**When something real is missing, do not fill the gap.** Some things only the owner has: their price
list, their logo, their payment account, the wording of their policy. Ask for it. If you cannot ask
this turn, keep that feature off the screen and name it in the report. Leaving the feature out is
honest; a stand-in is not.

## Controls: what the platform owns, what the product owns

A browser control is not a design; it is the absence of one. Decide this before building the form:

| Control | Rule |
|---|---|
| A dropdown (one choice from a list) | **Designed.** `ChoiceField` from `src/ui/Field.tsx`: a `role="combobox"` button (the chosen label inside it, `onValueChange` for the value) over a `role="listbox"` of `role="option"` rows, styled from the tokens and `hidden` while closed. Never a bare `<select>` in a shipped screen. |
| A calendar, clock, colour, slider or file picker | **Platform affordance.** Keep the native `<input type="date">` (`time`, `color`, `range`): do not build a calendar. The field around it is ours, so it carries the styled field class (`field-control`). A file input is a styled trigger plus a drop zone showing the chosen filename, with the `<input type="file">` visually hidden. |
| A checkbox or radio | **Drawn.** The mark is CSS from the tokens; `accent-color` alone leaves the platform's control on the screen. |

The `ui-design` gate enforces the first two: its `platform-controls` check fails a source with a bare
`<select>`, and fails a `date`/`time`/`color`/`range`/`file` input that carries no styled field class.
The `select` flow step drives the designed listbox as well as a native select, so a flow proves the
control the user actually clicks.

## Who owns what

| Need | Skill |
|---|---|
| The app: spec, data, screens, flows, `check-app.mjs` | **webapp-build** (this) |
| How it looks: direction, tokens, components, critique | `ui-design` (load it in the same turn) |
| The app icon and any icon set | `icon-design` |
| Review-grade frontend evidence: state ownership, a11y, bundle budget | `senior-frontend-engineering` |
| Server code, accounts, database | the project's stack skill (`stack-php-mysql` for Laravel), `senior-database-design`, `senior-app-security` |
| A desktop app (Windows, macOS, Linux): Electron shell, native dialogs, packaging | `desktop-build` (load it with this one) |
| Showing the owner before production | `live-preview-gate` |
| Any "done" claim | `project-quality-chain` |

## Step 1 — write the spec

```powershell
Copy-Item <base>/templates/app-spec.template.json app-spec.json
```

| Field | What goes in |
|---|---|
| `app`, `purpose` | the product name and one sentence: who uses it and what they get done |
| `ownerAsk` | the owner's request, quoted in their own words |
| `data` | `local` or `server` (Step 2) |
| `source` | the folders the scan reads; default `["src", "index.html"]` |
| `before` | steps run at the start of every browser profile, e.g. signing in with the test account from the project's seed |
| `entities` | the things the user keeps, each with `fields` and `actions` (create, list, view, edit, delete, complete, ...) |
| `features` | everything else the owner asked for (export, search, a reminder), each with an `id` |
| `screens` | every screen, with `path` and `name`; `/items/:id` style paths are reached by a flow |
| `flows` | what a user does, step by step. Each declares `covers`: entity actions (`Booking.create`) and features (`feature:export-csv`) |

Write it from the owner's words, before writing code. Do not add features the owner did not ask for,
and do not drop ones they did. When the ask is vague, spec the smallest app that answers it. List
your assumptions in the report.

Coverage rules:

- Every entity action and every feature is covered by at least one flow (W02).
- Every write action (create, edit, delete, complete, ...) has a flow that does `{"reload": true}` and then checks with `expectText` or `expectNoText` (W03).
- Set `persist: false` only on an entity that is deliberately not saved (a calculator's input). Say why in the report.

Flow steps (one key each):

| Step | Does |
|---|---|
| `{"goto": "/path"}` | opens the screen (a full page load) |
| `{"click": "Save"}` | clicks the control with that name (visible text, `aria-label`, image `alt`) |
| `{"click": {"name": "Delete", "within": "Ramon Dizon"}}` | the control inside the smallest part of the page that shows that text |
| `{"fill": {"Name": "Ramon Dizon", "Date": "2026-12-18"}}` | types into fields found by their label |
| `{"select": {"Status": "Done"}}` | picks an option by its text: a native `<select>` when the app still has one, otherwise the designed listbox - it clicks the `role="combobox"` trigger, clicks the `role="option"` whose text matches, then waits for the list to close |
| `{"check": "Compact list"}` / `{"uncheck": ...}` | sets a checkbox or switch by its label |
| `{"press": "Enter"}` | Enter, Escape, Tab, Backspace, Delete, Space, arrows |
| `{"expectText": "Booking saved"}` or a list | waits up to 5 s for the text on screen |
| `{"expectNoText": "..."}` | waits up to 5 s for the text to be gone |
| `{"expectUrl": "/bookings/"}` | the address contains this |
| `{"reload": true}` | reloads the page: the persistence proof (a desktop app restarts) |
| `{"wait": 500}` | a pause of at most 5 s; prefer an `expect` step |
| `{"chooseFile": ...}` / `{"expectFile": ...}` | desktop apps only: answer an open dialog, read what a save dialog wrote (`desktop-build`) |

Use realistic values the owner would type, never "test" or "asdf". Fields are found by their label
and buttons by their name. If a flow cannot find a control, neither can a screen reader: fix the
label, not the flow.

## Step 2 — decide where the data lives

| The owner needs | `data` | Build it on |
|---|---|---|
| One person, one device, no sign-in (a shop's own tracker, a planner, a calculator with history) | `local` | the starter's `src/lib/db.ts` (IndexedDB) |
| Accounts, several people or devices, sharing, payments, an admin over other users | `server` | a real backend and database in the project's stack. The front end calls it with `fetch`. |

- Never keep records in a module-level array, in component state only, or in a mock server.
- The first run shows designed empty states with the next action on them. It never shows invented records.
- Content the owner supplies (their services, their menu) is real data. Put it in code or import it through the store.
- For `server`, the gate needs the production server running with a database seeded for testing. Never point it at live customer data: the gate clicks every button, including Delete.

## Step 3 — start from the starter

In a new, empty project folder:

```powershell
Copy-Item -Recurse <base>/templates/starter/* .
Move-Item gitignore .gitignore   # shipped without the dot: packages never carry a .gitignore
npm install
```

| File | Gives |
|---|---|
| `src/lib/db.ts` | `openDatabase(name, version, stores).collection<T>(store)` with `all`, `get`, `add`, `update`, `remove`, `clear`, `subscribe`. Every write notifies this tab and other tabs. 8 tests in `db.test.ts`. |
| `src/lib/useCollection.ts` | `useCollection(col)` and `useRecord(col, id)`, which return `loading`, `error` (with `retry`) or `ready` |
| `src/ui/Field.tsx` | `TextField`, `TextArea`, `ChoiceField`, `CheckboxField`: a visible label, a hint, and an error tied to the field. `ChoiceField` is the dropdown: a `role="combobox"` button with `onValueChange` over a `role="listbox"` of `role="option"` rows, `hidden` while closed |
| `src/ui/Dialog.tsx` | `Dialog` (native `<dialog>`, focus trapped, Escape closes) and `ConfirmDialog` (busy while the action runs, shows its error) |
| `src/ui/Toast.tsx` | `ToastProvider` and `useToast()`, announced politely |
| `src/ui/States.tsx` | `Loading`, `Empty` (with an action), `ErrorState` (with "Try again") |
| `src/ui/Button.tsx` | variants and a `busy` state |
| `src/app/` | `config.ts` (`APP_NAME`), `nav.ts`, `Layout.tsx`, `routes.tsx`, `NotFound.tsx`, `RouteError.tsx` |
| `src/styles/tokens.css` | the only file with raw values; `ui-design` decides them |

Before anything else:

1. Replace every `REPLACE` value: `src/app/config.ts` and `<title>` plus the description in `index.html`.
2. Draw the app icon at `public/icon.svg`. A missing icon fails as a 404 (W22).

If the owner names another stack (Next.js, Vue, SvelteKit, Laravel with Inertia), use it. The spec, the
rules and the gate still apply: set `source` to that project's folders, and pass `--url` with the
production server.

## Step 4 — build one feature at a time, end to end

For each feature, in order: data → screen → its states → its flow → run the gate. Then start the next.

- **Reads:** every read renders loading, error with retry, empty with the next action, and the data.
- **Writes:** while a write runs, its button is busy. When it ends, something visible confirms it: a toast or a screen change. A failure shows in the form, next to what the user can fix.
- **Destructive actions:** go through `ConfirmDialog`. Business rules (a client with bookings cannot be deleted) live in the data layer and surface as that dialog's error.
- **Routes:** every spec screen has a route, `NAV` lists the top-level screens, and unknown paths show `NotFound`.
- **Unfinished features:** a feature you are not building this turn does not appear on the screen at all. No disabled teaser, no "soon".
- **Tests:** put logic in plain functions with tests (`npm test`): formatting, totals, rules, CSV.

## Step 5 — run the gates

```powershell
npm test
npm run build
node <base>/scripts/check-app.mjs --root . --dist dist
```

For a server app, start the production server first, then:

```powershell
node <base>/scripts/check-app.mjs --root . --url http://127.0.0.1:8000
```

Exit codes:

| Exit | Meaning |
|---|---|
| `0` | pass |
| `1` | findings |
| `2` | blocked: no Chrome or Edge, no build, or the server is not answering |

The gate prints:

- one `SCREEN` line per screen
- one `FLOW` line per flow
- one `FAIL <code> <where>: <what to do>` line per finding
- a final line: `CHECK-APP screens=… flows=… controls=… findings=… -> PASS|FAIL`

Screenshots and `app-report.json` are written to `.work/app-check/`. Open the screenshots. A pass
proves the app works. It does not prove the app looks right or is what the owner wanted.

Fix the code, never the check. Never delete a flow, loosen an `expect`, or remove a reload step to get
a pass. If a flow is wrong about the owner's ask, fix the flow and say so in the report.

| Code | Refused |
|---|---|
| W01 | the spec is invalid, or still has template values |
| W02 | an entity action, feature or `:param` screen that no flow covers or reaches |
| W03 | a write action with no flow that proves it survives a reload |
| W10 | unfinished text in the source: lorem ipsum, coming soon, TODO/FIXME, REPLACE, stand-in names and numbers |
| W11 | mock, fake, dummy or sample data, fake-data libraries, a mock server, simulated latency |
| W12 | native `alert`/`confirm`/`prompt`, an empty or log-only handler, a link to `#` or `javascript:` |
| W13 | a placeholder image service in the source |
| W14 | scaffold leftovers: logos, starter text |
| W20 | a spec screen that will not load, shows "not found" or an error screen, or has an empty main area |
| W21 | a console error or an uncaught exception |
| W22 | a request that failed or answered 4xx/5xx, including the page icon |
| W23 | unfinished text, `undefined`, `NaN` or `[object Object]` on screen, or a default page title |
| W24 | a broken image, or one from a placeholder service |
| W25 | a control whose click changed nothing, or a link that is not a real address |
| W26 | a screen with no button or link |
| W27 | a field, control or image with no accessible name |
| W28 | a page that scrolls sideways on a 390 px phone, or has no viewport meta |
| W29 | the dev server or a source `index.html` instead of the production build |
| W30 | a flow step that failed |
| W31 | a flow step that failed after a reload: the data did not survive |
| W40–W49 | desktop apps only, with `--exe`: see `desktop-build` |

The gate's own proof: `node <base>/scripts/run-fixtures.mjs` builds one finished app and 18 broken
copies of it, one per kind of failure, plus a finished app whose dropdown is a designed listbox, adds
two blocked runs, and prints `CASES 22 | MISMATCH 0`.

**What the gate cannot prove:**

- that the design is good (`ui-design`)
- that a server is secure (`senior-app-security`)
- that it works in browsers other than Chromium
- that it performs under load
- any behaviour no flow exercises
- that the owner wanted this app

Say so in the report instead of implying it.

## Stop conditions

- **Something only the owner has:** a payment account, their real catalogue, legal text. Ask, or ship without that feature and say so.
- **No Chrome or Edge on the machine** (exit 2). Report blocked; do not report done.
- **A server app with no local way to run it and its database.** Stop and say what is missing; do not swap in a mock.
- **Three runs of the same finding without progress.** Stop and report the finding and what you tried.

## Definition of done

1. `npm test` passes and `npm run build` passes.
2. `CHECK-APP ... -> PASS` on the production build, with every screen and flow from the owner's ask in the spec.
3. The screenshots in `.work/app-check/` were opened and show the app the owner asked for.
4. If the look is in scope, the `ui-design` gate passes as well.
5. The report lists the screens, the flows, how the data is stored, anything deliberately left out and why, and what the gate cannot prove.

## Sink retention

Every `check-app.mjs` run passes `--out .work/<YYYY-MM-DD>-<slug>/out/app-check`. The undated `.work/app-check/` folder is not used, because the successor sweep removes only dated runs.
