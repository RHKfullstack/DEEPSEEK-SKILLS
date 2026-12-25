---
name: senior-frontend-engineering
description: Use when writing or reviewing a React/SPA/Vite change, when state ownership, async loading/empty/error states, effect dependencies, keys, accessibility or a bundle budget are in scope, or before claiming a frontend change is done - the evidence gate must exit 0.
---

# Senior Frontend Engineering

A frontend claim is not proved by a green jsdom suite, a screenshot that "looks right", or a paragraph
that says the error state exists. It is proved by residue the change leaves behind: a component tree
cross-checked against declared state ownership, a surface x state matrix proved in a browser, axe
results parsed from a saved JSON file, form wiring, and a measured bundle budget. This skill ships the
gate that refuses everything else.

**Gate (run it before saying done):**

```powershell
node <skill-base>\scripts\check-frontend.mjs --root . --src src --evidence .work\<run>\out\frontend-evidence.json --budget .work\<run>\out\budget.json
```

`0` = done. `1` = the evidence does not cover the source or the numbers do not pass; the FAIL codes name
what to fix. `2` = your inputs are wrong (missing file, unknown flag, unreadable JSON); fix the command,
not the evidence. Paste the final gate line into the report.

`<skill-base>` is the installed skill directory the loader reports; `<run>` is the run sink
`.work/<YYYY-MM-DD>-<slug>/`.

> **Not this skill:** visual taste, tokens, layout rhythm, screenshot critique -> `ui-design`.
> Auth, authorization, token storage, cookies, CSP, CSRF, HTML escaping -> `senior-app-security`.
> Laravel/Blade/PHP commands -> `stack-php-mysql`. Whether the test suite proves the change ->
> `senior-test-adequacy`. The final done/ship block -> `project-quality-chain`.

## When this applies

- A React/component/SPA/Vite change adds or edits a route, screen, list, form, modal, or data surface.
- State ownership, effect dependencies, keys, loading/empty/error states, accessibility, or the bundle
  budget is in scope.
- Someone claims a frontend change is done, a UI defect is fixed, or a frontend release gate needs
  browser evidence.

## When it does not

- The ask is to build a new web app, or to finish one so every screen works: `webapp-build` first
  (spec, data store, `check-app` gate), plus `desktop-build` for a desktop app; this skill reviews its
  changes afterwards.
- The ask is visual taste, tokens, layout rhythm, or a screenshot critique: `ui-design`.
- The ask is server-side authorization, CSRF, session cookies, CSP, token storage, or PHP escaping:
  `senior-app-security`.
- The change has no rendered UI (pure API, worker, CLI): `senior-code-review` or `senior-work-audit`.
- A server-rendered page with no client state: review the diff, and say the frontend gate does not apply.
- A copy-only or translation-only change: out of scope here; record the project's own i18n command if one
  exists, and do not present this skill's gate as i18n coverage.

## The two artifacts

Two JSON files are the whole claim. Everything else is an artifact they point at.

| Artifact | Template | What it records |
|---|---|---|
| `frontend-evidence.json` | `templates/frontend-evidence.json` | claim + revision + executed browsers, rendering proofs, surfaces and their four states, state ownership, effect waivers, forms, axe runs, the four checks |
| `budget.json` | `templates/budget.json` | measurement date and command, limits, measured metrics, Lighthouse artifact, field-INP status, built chunks |

Copy the templates, replace every `TODO`, and delete only the rows a change genuinely does not have: a
static component still gets one `surfaces` row with `fetch: false` and no states, while a change with no
form deletes `forms`. The checker refuses `TODO`, `TBD`, `unknown`, `n/a`, and empty required fields. Put
screenshots, axe JSON, the Lighthouse JSON, and the measurement report under the run sink
`.work/<YYYY-MM-DD>-<slug>/out/`; cite each path in the evidence. Every `artifact`, `lighthouse` and
`a11y.runs[].artifact` path is resolved relative to `--root`, so with the default `--root .` write
`.work/<run>/out/...`, not a bare `out/...`.

## The rule that kills the default

**No surface, no state, no ship.** A scanned component that contains a read fetch, or a `use*`/`hooks/`
file listed in a surface's `data[]`, must appear in `surfaces[]` with four `PASSED` states, and its
`error` state must name the control and the exact request that retry re-issues. The checker reads the
component tree, not the prose: deleting the error state from the evidence produces `E-STATE-MISSING`;
omitting the surface produces `E-FETCH-SURFACE`; marking the fetch `false` produces `E-SURFACE-FETCH`.
A paragraph cannot satisfy any of them. A state that genuinely cannot happen is a design question and a
stop, never `UNAVAILABLE`.

## What the gate enforces

| # | Rule | FAIL code |
|---|---|---|
| 1 | Claim names a git SHA (7-40 hex), a non-empty scope, and the executed browsers; required fields refuse TODO/TBD/unknown | `E-CLAIM-*`, `E-*` |
| 2 | Every read-fetch component or declared data hook has a surface; `fetch` matches the source; a `data[]` file must fetch | `E-FETCH-SURFACE`, `E-SURFACE-FETCH`, `E-SURFACE-DATA` |
| 3 | Every fetch surface has all four states, each `PASSED` with command, observation and an existing artifact; error names its retry request | `E-STATE-*` |
| 4 | Every `useState`/`useReducer` atom is declared; owner is URL/server-cache/local/store; exactly one writer; `state[]` local entries match a real atom; prop mirrors fail | `E-STATE-OWNERSHIP`, `E-STATE-MIRROR` |
| 5 | Index, template-index, `String(index)`, `Math.random`, `Date.now`, and `crypto.randomUUID` keys fail | `E-KEY-INDEX` |
| 6 | Every `eslint-disable` for `react-hooks/exhaustive-deps` has a line-matched waiver with a 15+ character reason; stale waivers fail | `E-WAIVER`, `E-WAIVER-STALE` |
| 7 | Every route surface has axe artifacts covering `wcag2a`, `wcag2aa`, `wcag21a`, `wcag21aa`, `wcag22aa`, parsed to 0 violations; each incomplete result has a recorded review; focus and keyboard proofs exist, and each manual contrast reading is validated | `E-A11Y-*` |
| 8 | Every `<form>` has field wiring (label, autocomplete, error id, aria-describedby, aria-invalid), exactly one request on double submit, a pending proof, and preserved values on failure | `E-FORM*` |
| 9 | Budget has an ISO date, a measurement command, an artifact-matching Lighthouse LCP/TBT/CLS, limits within the ceilings, an INP decision, and chunks that sum to the headline initial-JS number | `E-BUDGET-*` |
| 10 | StrictMode, error-boundary, cleanup proofs exist, and the primary flow recorded 0 `pageerror`s | `E-RENDERING`, `E-PAGEERRORS` |

Ceilings the checker will not let you raise: LCP 2500 ms, TBT 200 ms, CLS 0.1, INP 200 ms. Initial JS
gzip defaults to 200 KB; a higher limit is accepted only with a 20+ character `budget.justification` and
must be reported as a deliberate exception. These are web.dev "good" thresholds and Lighthouse's green
TBT, not this skill's opinion; the 200 KB initial-JS figure is this skill's default, so measure it, do not
guess it.

## Phase 1 - Pin the claim and the surface list

1. Pin the revision: `git rev-parse HEAD`; record the 7-40 hex SHA in `claim.revision`, and list the
   browsers that actually ran in `claim.browsers`. No git revision = stop; an unpinned claim cannot be
   checked later.
2. List changed frontend files against the fork point, named explicitly: `git diff --name-only <base>...HEAD -- src app pages`. Replace `<base>` with a branch or SHA; never leave it blank.
3. For each changed component, decide: is it a route, a widget, or a static component? Does it contain a
   read fetch? A form mutation with `method: "POST"` is not a read surface.
4. Point `--src` at every directory containing a changed component, and at the data hooks that feed it
   (`--src` is repeatable). Do not scan the whole app for a one-component change, and do not leave a
   changed directory out: the gate cannot require states for a fetch it never saw.
5. Fill `claim.statement` as one falsifiable sentence: route or component, the state, and the proof that
   shows it. `claim.scope` lists the scanned component paths.

## Phase 2 - Ownership, rendering, keys

1. Every `useState`/`useReducer` atom gets one `state[]` row: value, component, owner
   (`url` | `server-cache` | `local` | `store`), one writer, `derived` plus `derivedFrom` when derived.
   Two writers on one atom is a finding, not a merge.
2. Filters, pagination, sort, and tab belong in the URL when the state is shareable or back-button
   sensitive. A `useState` mirror of a prop (`useState(props.x)` or an effect calling `setX(prop.x)`) is
   `E-STATE-MIRROR`: derive it.
3. One cache owner per resource. Count requests for the primary route and record the number in the
   surface's `success.observed`; two components fetching one endpoint with no shared cache is a finding.
4. Run the hook rules as errors, with the plugin present:
   `node -e "require.resolve('eslint-plugin-react-hooks')"` must exit 0. If it does not, stop: install
   the plugin or report the project cannot run its hook gate. Do not record an install as a "finding".
   Then `npx eslint <src> --rule "react-hooks/exhaustive-deps: error" --rule "react-hooks/rules-of-hooks: error" --max-warnings=0`.
   A deliberate disable needs a `waivers[]` row with the exact file and line and a real reason.
5. Keys: key by a stable id. The checker fails index, random, and clock keys; a static list is not an
   exception in the gate, so key it by the row id.
6. Record `rendering.strictMode` (one mount, no duplicate request), `rendering.errorBoundary` (a throwing
   child renders the fallback, not a blank page), `rendering.cleanup` (no setState/console warning after
   unmount), and `pageErrors: 0` from `page.on("pageerror")`. These are browser commands and observations,
   not claims.

EVIDENCE: `.work/<run>/out/frontend-evidence.json` (`rendering`, `state[]`, `waivers[]`,
`checks.hooks-lint`) plus the eslint output; the gate re-reads every atom against the source.

## Phase 3 - Async surfaces: four states, one request shape

1. Detect every read fetch in the scanned tree (the gate does this too; your job is to declare what it
   finds). A component with `fetch` in an effect is a surface; a form's POST is a form. If the fetch
   lives in a custom hook (`use*.ts` or a `hooks/` file), list that file in the surface's `data[]`; the
   gate scans those files and refuses a `data[]` file that does not fetch.
2. Prove all four states with Playwright route interception: delay -> loading, `{ data: [] }` -> empty,
   `{ status: 500 }` -> error with retry, payload -> success. One screenshot per state under
   `.work/<run>/out/`. The error test clicks Retry and asserts a second request.
3. The empty state says what to do next; the error state carries no stack or raw JSON. The loading
   skeleton reserves the final dimensions (`width`/`height`, `aspect-ratio`, or `min-height`), so CLS
   stays under 0.1. Assert the loading state on navigation, not an empty container.
4. Record the request count in `success.observed` (one per resource per transition, not one per row).
   A product-owned surface does not use `window.confirm`/`alert`; use the project's dialog.
5. `checks.states` is the Playwright command that ran the four-state spec.

EVIDENCE: `.work/<run>/out/frontend-evidence.json` (`surfaces[].states`, `checks.states`) plus one
screenshot per state under `.work/<run>/out/`; each state row names its Playwright command and artifact.

## Phase 4 - Accessibility and forms

1. Axe on every touched route, against the hydrated DOM. The CLI saves a JSON result:
   `npx @axe-core/cli http://localhost:5173/orders --tags wcag2aa --save axe-orders-20aa.json --dir .work/<run>/out --exit`
   The CLI's documented form is one tag per invocation, so run it once for each of `wcag2a`, `wcag2aa`,
   `wcag21a`, `wcag21aa`, `wcag22aa`, each saved under its own name and listed in `a11y.runs`; if the
   installed version accepts a comma-separated tag list, one run is enough, but record the command that
   actually ran. Alternatively call axe-core from the Playwright test with the documented `runOnly` array
   `{ type: "tag", values: ["wcag2a","wcag2aa","wcag21a","wcag21aa","wcag22aa"] }`. Every artifact is
   parsed: 0 violations. Each `incomplete` result gets a `reviewedIncomplete` row (`rule` + conclusion);
   a blanket waiver is not a review.
2. Focus: a route change moves focus to the `h1` (or `main tabindex="-1"`) and changes `document.title`.
3. Keyboard: Tab reaches every control in the primary flow with a visible `:focus-visible` ring and no
   trap outside a modal. A modal traps focus, closes on Escape, and returns focus to its trigger.
4. Labels: every input has a `<label for>` or `aria-label`; async results sit in `aria-live`/`role=status`.
   Axe checks flat contrast; text over images or gradients needs a recorded ratio (4.5:1 normal, 3:1
   large/UI boundary) in `a11y.contrast` as `{ selector, ratio, required }`; leave the array empty when
   no text sits over media. The gate validates the row, a person reads the pixels.
5. Forms: one row per field with label, WHATWG `autocomplete` token, error id, `aria-describedby`,
   `aria-invalid`; auth fields must not use `autocomplete="off"`. Prove server-error mapping and focus,
   the pending control, a double submit that sends exactly one request, and preserved values on failure.

EVIDENCE: `.work/<run>/out/frontend-evidence.json` (`surfaces[].a11y`, `forms[]`, `checks.axe`) plus
the axe JSON and form-test output under `.work/<run>/out/`; the gate parses the axe artifacts.

## Phase 5 - Bundle budget and performance

1. Build the production bundle, then measure it; do not type numbers:
   `node <skill-base>/scripts/measure-bundle.mjs --dist dist --entry dist/index.html --out .work/<run>/out/bundle.json`
   It gzips each JS/CSS asset and marks the ones the entry HTML references. Copy `initialJsGzipKb` and
   `chunks` into `budget.json` unchanged.
2. Lighthouse writes the lab artifact the checker parses:
   `npx lighthouse http://localhost:4173/orders --preset=perf --output=json --output-path=.work/<run>/out/lighthouse.json --chrome-flags="--headless" --quiet`
   `budget.measured` LCP/TBT/CLS must equal `audits["largest-contentful-paint"|"total-blocking-time"|"cumulative-layout-shift"].numericValue`
   within the checker's tolerance. A score is not a metric; the JSON is.
3. Field data: if the app sends `web-vitals` beacons, record `budget.field.status: "PASSED"` with `inpMs`,
   `source`, `observed`. If it does not, `status: "UNAVAILABLE"` with the missing instrumentation named.
   Lab TBT is not field INP; never relabel one as the other.
4. Images: dimensions or `aspect-ratio` on every content `<img>`; the LCP image is not lazy and carries
   `fetchpriority="high"`; below-fold images are lazy. Fonts: `font-display: swap`, woff2 preloaded.
5. A budget raise goes in `budget.justification` and in the report. A budget that is edited down after a
   failed build is a fabricated measurement; the gate compares chunks to the headline number, but only
   you can keep the measurement run honest.

EVIDENCE: `.work/<run>/out/budget.json` + `.work/<run>/out/bundle.json` +
`.work/<run>/out/lighthouse.json` + `checks.budget` in `frontend-evidence.json`; the gate compares the
chunk sum and the Lighthouse numbers.

## Phase 6 - Run the gate, then report

```powershell
node <skill-base>\scripts\check-frontend.mjs --root . --src src --evidence .work\<run>\out\frontend-evidence.json --budget .work\<run>\out\budget.json
```

`E-STATE-MISSING` means the surface does not have the proof, not that the state is "not applicable".
`E-A11Y-RESULT` means the artifact says a violation exists; fix it and re-run, do not edit the artifact.
`E-BUDGET-LIMIT` means the build is over budget; reduce it or record the justified raise. `E-WAIVER`
means a disable comment is on a line no waiver names; fix the line or add the waiver.

The report states: the final gate line, the claim sentence, the artifact paths, and the limitations in
"What the gate cannot prove". A green unit suite without the browser artifacts is not this skill's gate.

## Stop conditions

Stop and report; do not fill the gap with prose, `UNAVAILABLE`, or a lowered budget:

- No git revision exists, so the claim cannot be pinned.
- A read-fetch surface has no designed empty or error state. That is a product design decision, not a
  missing test.
- Axe reports a violation, or an incomplete result has no review conclusion.
- The bundle is over the 200 KB initial-JS default and no justification is recorded.
- `eslint-plugin-react-hooks` is absent and the project's hook rules cannot run.
- The project's declared browser matrix includes a browser you cannot run; the claim must say so, and
  you must not claim cross-browser proof you did not execute.
- The work turns out to be auth, token storage, CSP, CSRF, or HTML escaping: hand it to
  `senior-app-security` instead of deciding it here.
- The work turns out to be visual taste: hand it to `ui-design`.
- The checker exits 2: fix the paths or the JSON; do not "fix" it by deleting evidence.

## What the gate cannot prove

The static checks read source text and JSON; they do not compile, type-check, or render. A regex can miss
a dynamically composed key or a fetch built through a wrapper. The axe artifacts prove only what axe can
detect against the hydrated DOM, not every WCAG success criterion; the focus, keyboard and contrast
observations are recorded, not re-executed by the gate. A screenshot artifact proves the file exists, not
what it shows. State ownership, form field rows and the `rendering` proofs are declared by the author;
the gate proves the declaration covers every atom and has one writer, not that the runtime has no second
write path or that the DOM carries every recorded attribute. Lighthouse is lab data; field INP
is either measured with a real RUM source or explicitly `UNAVAILABLE`. Say which of these apply instead
of presenting the gate as a correctness proof.

## Definition of done

- The checker exits 0 on the final tree, and its last line is in the report.
- `claim.revision` is the current SHA, and every scanned read-fetch surface or `data[]` hook has four
  PASSED states with existing artifacts and an error retry request.
- Every `useState` atom is declared, every local entry matches a real atom, no prop mirror remains, and
  no unstable key or unwaived dependency disable remains.
- Every touched route has zero axe violations across the five tags, every incomplete result is reviewed,
  and focus, keyboard, labels, and form wiring proofs are recorded.
- `budget.json` matches the measured chunks and the Lighthouse artifact; field INP is measured or
  explicitly unavailable with the instrumentation named.
- The report names what the gate cannot prove, and no rule points at a sibling's ground.

## Templates and fixtures

| Path | Use |
|---|---|
| `templates/frontend-evidence.json` | copy, replace TODOs, delete unused sections |
| `templates/budget.json` | copy, replace TODOs with measured numbers from the two commands above |
| `scripts/check-frontend.mjs` | the gate; `--help` for flags, exit 0/1/2 |
| `scripts/measure-bundle.mjs` | gzip measurement; emits the `chunks` array budget.json consumes |
| `fixtures/README.md` | the pass and fail cases with exact commands and exit codes |

## Sink retention

Captures and the Lighthouse JSON are written under `.work/<YYYY-MM-DD>-<slug>/raw/`. When the gate exits 0, its evidence file is copied into the project tree, or the run is pinned with an empty `.keep` file in the run directory. Evidence that still holds `TODO` marks the run unfinished, so the run stays pinned until the evidence is complete.

## Sources

- [WCAG 2.2](https://www.w3.org/TR/WCAG22/) - AA success criteria behind the accessibility checks.
- [web.dev - Core Web Vitals](https://web.dev/articles/vitals) - LCP 2.5 s, INP 200 ms, CLS 0.1 field thresholds.
- [axe-core API - tags and runOnly](https://github.com/dequelabs/axe-core/blob/develop/doc/API.md) - the `wcag22aa` tag and the tag-array form.
- [@axe-core/cli](https://github.com/dequelabs/axe-core-npm/tree/develop/packages/cli) - `--tags`, `--save`, `--dir`, `--exit` as documented.
- [Playwright](https://playwright.dev/docs/network) - route interception, page errors, traces.
- [Lighthouse CLI](https://github.com/GoogleChrome/lighthouse#cli-options) - `--preset=perf`, `--output=json`, `--output-path`.
