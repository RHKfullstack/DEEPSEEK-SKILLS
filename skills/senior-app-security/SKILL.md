---
name: senior-app-security
description: Use on any change touching auth, permissions, uploads, user input or rendered HTML, and before shipping a login, endpoint or multi-tenant query. Ships a 27-check scanner whose five blocker classes an artifact cannot clear; only a code fix closes them.
---

# Senior Application Security

Application security is not the infrastructure hardening skill. This one asks a narrower, answerable question: **can a request from the wrong user read or change data it should not, and can attacker-controlled input execute?** It answers with an artifact a script re-checks, not with a paragraph.

> **Stack:** load `stack-php-mysql` for the Laravel/MySQL command set. Pair with `senior-threat-model` when the change introduces a new trust boundary rather than a new endpoint.
>
> **Stable anchor:** the sibling tables in `casino-wallet-ledger`, `casino-compliance` and `game-backend` cite `senior-app-security` **Phase 8** for the append-only admin trail and the auth throttle. The heading `## Phase 8 — Abuse controls and audit trail` is kept verbatim; the section may grow, its name does not move.

## When this applies

- A new endpoint, controller action, route, policy, or middleware is added.
- A query, scope, or relationship is added to a multi-tenant or user-owned model.
- A form, upload, webhook receiver, or any handler accepting user input is touched.
- HTML, markdown, or user-supplied content is rendered, stored, or sent to a client.
- A session, token, password, or role mechanism changes.
- `APP_DEBUG`, `.env`, CORS, CSRF exclusions, or a CSP header is touched.

## When it does not

- Host, container, network, or cloud-account hardening: `senior-system-hardening`.
- Dependency CVEs and lockfile integrity: `senior-supply-chain-audit`.
- A pure styling or layout change with no input handling.
- A design that does not exist yet: produce a `senior-threat-model` instead of an audit.
- A tree with no `routes/` and no `app/` PHP (a static site, a pure SPA, another stack): **stop** — the scanner would pass vacuously and the gate would be a lie. Route the commands through `stack-index` and keep the bar, not this gate.

## Core rule

**Authentication is not authorization.** "The user is logged in" answers who, never what. Every object read or write needs an ownership or permission decision at the server, and the decision must be observable in the code path — not inferred from the UI hiding a button.

A finding is only a finding when you can point at the `file:line` and the request that reaches it. Separate **confirmed** (reproduced or read on the exact path) from **suspected** (plausible, with the check that would clear it). "Looks unsafe" without a path is noise.

An audit is finished only when `appsec-findings.json` validates with exit `0`. A report without the artifact is not an audit.

## The gate

| Artifact | Path | Proof |
|---|---|---|
| Findings artifact | `appsec-findings.json` in the project, started from `<skill-base>/templates/appsec/findings.template.json` | `scan-app-security.ps1 -Findings` exits `0` |
| Scanner worklist | stdout, or `-Format json` for a machine-readable candidate list | every candidate has a disposition in the artifact |
| Phase evidence | `routes[]`, `config`, `findings[]`, `claims[]` inside the artifact | gate checks every citation resolves and every claim matches the scan |

```powershell
powershell -NoProfile -File <skill-base>/scripts/scan-app-security.ps1 -Root .
powershell -NoProfile -File <skill-base>/scripts/scan-app-security.ps1 -Root . -Findings appsec-findings.json
powershell -NoProfile -File <skill-base>/scripts/scan-app-security.ps1 -SelfTest
```

Exit `0` = gate passed. Exit `1` = at least one `FAIL` line. Exit `2` = unreadable input. The template's `TODO` values are refused, so copying it does not pass.

Every `EVIDENCE:` line in Phases 1-8 names a section of `appsec-findings.json` and is re-read by the gate command above. Evidence that is not in the artifact does not exist; a claim the scan contradicts fails the gate.

**Non-dismissible blocker class** — the gate fails while the code is still in the tree, whatever the document says: `AS-MAS-01` (`$guarded = []`), `AS-SQL-01` (interpolated raw SQL), `AS-HASH-01` (`md5`/`sha1` on a password), `AS-ENV-01` (`.env` under `public/` or not ignored), `AS-SECRET-01` (a hardcoded secret literal). Only an edit clears these.

## Phase 1 — Inventory the trust boundary

1. Enumerate routes from the running app — `php artisan route:list -v`, or `--json` when the installed version supports it. Never hand-guess a prefix: the scanner matches routes by suffix, so a missed `admin/` prefix is a missed authorization check.
2. For each route, name the middleware chain that actually runs and confirm the auth middleware sits on the route group, not a sibling.
3. For every model the route reads or writes, state the ownership column (`user_id`, `tenant_id`, `team_id`) — or that it is intentionally global.
4. List the render surfaces: Blade `{!! !!}`, React `dangerouslySetInnerHTML`, API responses that carry user HTML.
5. **EVIDENCE:** `routes[]` rows (next section); `scan-app-security.ps1 -Format json` route list; `routes/web.php:12` style citations for every definition. **Check:** `AS-RTE-03` for a route whose controller cannot be resolved — that is an inventory gap, not a pass.

## Phase 2 — Identity and sessions

Checks: `AS-SESS-01`, `AS-HASH-01`, `AS-REGN-01`.

1. Password hashing: `Hash::make` with bcrypt or `argon2id`. A raw `md5`/`sha1`/`sha256` on a password is `AS-HASH-01` and blocks.
2. Rehash on login: `Hash::needsRehash(...)` and update.
3. Session regeneration after login: `$request->session()->regenerate()`. Scanner `AS-REGN-01` fires when a `login` action exists and no regenerate call exists anywhere.
4. Cookie literals in `config/session.php`: `secure => true`, `http_only => true`, `same_site => 'lax'|'strict'`. The scanner reads the literals; the deployed value comes from the host command, and the artifact records both source and command.
5. Tokens (Sanctum/Passport): expiry, per-token abilities, revocation on password change and logout. A `['*']` ability with a non-expiring token is refused by the gate.
6. JWT: `alg` pinned server-side, `none` rejected, `exp`/`nbf`/`iat` validated. **The scanner does not check this** — record it as a finding or a `not-checked` item with the exact test.
7. **EVIDENCE:** `config.hashing`, `config.session`, `config.tokens` facts with sources; `AS-HASH-01`/`AS-SESS-01`/`AS-REGN-01` candidates dispositioned or fixed. **Command:** `php artisan about` for the effective driver and debug value.

## Phase 3 — Authorization: the object-level check

Checks: `AS-RTE-01`, `AS-RTE-02`, `AS-RTE-03`, `AS-GATE-01`.

1. Every route with a parameter (`/orders/{order}`) must have a named authorization call: `$this->authorize(...)`, a policy, a `can:` middleware, or an explicit ownership query. **Authentication middleware alone is not the check.**
2. For list/index actions, find the scoping: a policy scope, a global scope, or `where('tenant_id', ...)`. An unscoped `Model::all()`/`->get()` on an owned model is `AS-RTE-02`.
3. Confirm route model binding is scoped (a `resolveRouteBinding` honoring the tenant), so an ID from another tenant 404s rather than loads.
4. **`findOrFail` is not authorization.** 404 is a query that missed, not a permission decision.
5. Read any `Gate::before`; it bypasses **every** policy (`AS-GATE-01`).
6. **The scanner token match is a heuristic.** If the token it matched is a comment, a log line, or an unrelated `where`, record the route row with the real state and open a finding; do not let the token clear the route.
7. **EVIDENCE:** a `routes[]` row per endpoint with `authz` and `scoping` as `path:line`, and `AS-RTE-01`/`AS-RTE-02` at zero or dispositioned. Any empty cell is a finding with severity.

## Phase 4 — Mass assignment and input validation

Checks: `AS-MAS-01`, `AS-MAS-02`, `AS-VAL-01`, `AS-UPL-01`, `AS-SSRF-01`, `AS-SQL-01`.

1. Every written model has `$fillable` (or `$guarded = ['*']` with explicit assignment). `$guarded = []` is `AS-MAS-01`: non-dismissible.
2. `Model::preventSilentlyDiscardingAttributes()` in a non-production service provider surfaces silent drops instead of hiding the bug (Laravel 9+; verify the version).
3. Validation at the boundary: a `FormRequest` or `$request->validate()` with an allowlist (`Rule::in`, `exists:`, `unique:`, enums). `$request->all()` into `create`/`update`/`fill` is `AS-MAS-02`; a `store`/`update` action with no validation token is `AS-VAL-01`.
4. Uploads: `mimes:`/`mimetypes:`, `max:`, `Storage::putFile` with a generated name, a server-side mime check. An original filename used as a path is a path-traversal finding.
5. SSRF: an outbound request built from user input needs a host allowlist and a block on loopback/private ranges. `Http::get($request->input('url'))` is `AS-SSRF-01`.
6. SQL: query-builder bindings only. `DB::raw`/`whereRaw`/`DB::select` with an interpolated variable is `AS-SQL-01`: non-dismissible.
7. **EVIDENCE:** findings quoting each unsafe write or raw query; candidates dispositioned; the validation rule list per field from the FormRequest.

## Phase 5 — Output encoding and XSS

Checks: `AS-XSS-01`, `AS-XSS-02`, `AS-XSS-03`, `AS-CSP-01`.

1. Blade `{{ }}` escapes; `{!! !!}` does not. Every `{!! !!}` outside the scanner's allowlist (`csrf_field`, `method_field`, `$slot`) is `AS-XSS-01` — fixed or dismissed by a named reviewer with the sanitizer cited.
2. React `{value}` escapes; `dangerouslySetInnerHTML` does not (`AS-XSS-02`). The value must pass a sanitizer (DOMPurify) with an explicit allowlist; the sanitizer call is the evidence.
3. Attribute contexts: `href={value}` with a `javascript:` URL is XSS despite escaping. Validate the scheme.
4. Markdown/rich text from user input: the renderer must sanitize HTML, not just escape the outer template.
5. CSP: `default-src 'self'`, `script-src 'self'` (nonce or hash if inline), `object-src 'none'`, `frame-ancestors 'none'`. `unsafe-inline` plus a nonce means the nonce does no work. The scanner only detects **presence in the tree** (`AS-CSP-01`); a header set at the edge is cited as `host: curl -sI https://HOST/` and pasted.
6. **EVIDENCE:** every sink quoted with `file:line`; `config.csp` with source or `host:` command; the returned header from a real response.

## Phase 6 — CSRF, CORS, clickjacking

Checks: `AS-CSRF-01`, `AS-CORS-01`, `AS-FRAME-01`.

1. State-changing forms carry `@csrf`, or the API uses token auth with CSRF enabled. Every CSRF exception is a finding or a disposition, not a sentence. Cite the form the app actually uses: `VerifyCsrfToken::$except` (Laravel 10 and earlier) or `validateCsrfTokens(except: [...])` in `bootstrap/app.php` (Laravel 11+). **Verify against the installed version; do not assume.**
2. A wholesale `api/*` exclusion is `AS-CSRF-01` at High; a single deliberate webhook path is Medium and needs a written reason.
3. CORS: `allowed_origins` is an allowlist, never `*` (`AS-CORS-01`). `*` with `supports_credentials` is refused by the gate.
4. Clickjacking: `X-Frame-Options: DENY` or CSP `frame-ancestors 'none'` (`AS-FRAME-01` is Low only when the response is a document; a JSON-only service may accept it with an owner and a date).
5. **EVIDENCE:** `config.csrf.exceptions`, `config.cors.allowed_origins`, the three response headers from a real response.

## Phase 7 — Secrets, debug mode, and config

Checks: `AS-ENV-01`, `AS-DBG-01`, `AS-SECRET-01`, `AS-LOG-01`.

1. `APP_DEBUG` is false in production. The scanner reads `.env` (`APP_ENV=production` plus `APP_DEBUG=true`) and `config/app.php`; the deployed value is recorded as `host: php artisan about`.
2. `.env` outside the document root and ignored by `.gitignore`. A `.env` under `public/`, or one not ignored, is `AS-ENV-01`: non-dismissible.
3. `APP_KEY` rotation is a data migration: encrypted columns and sessions break. State the blast radius before rotating.
4. `php artisan config:cache` runs after the env is final; a stale cache silently ignores new values.
5. No password, token, full card number, or session ID in logs (`AS-LOG-01`).
6. **Mask every secret in the artifact**: the variable or path plus the first four characters only. The gate refuses a live-looking `sk_live_`, `AKIA`, `ghp_`, private key or JWT pattern.
7. **EVIDENCE:** `config.app_debug` fact with source and command; `public/` listing; the masked `AS-SECRET-01` candidates.

## Phase 8 — Abuse controls and audit trail

Checks: `AS-THROT-01`, `AS-AUDIT-01`, `AS-AUDIT-02`.

1. Rate limits on login, register, password reset, OTP and expensive endpoints: a `RateLimiter::for(...)` definition **and** `throttle:<name>` on the route (`AS-THROT-01`). Defining the limiter without attaching it is not a limit.
2. Account enumeration: login and reset return the same message; record the **measured** response pair, not the word "similar". The evidence is two responses with status, body and `curl -w '%{time_total}'` values.
3. Authorization failures are logged with actor, object and route. The evidence is a sample 403 log line, not a code snippet that would log.
4. **Append-only admin trail.** A privilege change (role grant, admin action, settings) writes to a table that cannot be updated or deleted from the app. Record the table, the migration `source`, and the reason the trail is append-only: no `updated_at`, no update/delete route, or an INSERT-only grant. The scanner flags `AS-AUDIT-01` (a privilege write with no audit call in the file) and `AS-AUDIT-02` (an admin surface with no audit table at all).
5. This section is the anchor for `casino-wallet-ledger`, `casino-compliance` and `game-backend` (the ledger, the evidence export and the throttle row live there; the mechanism and the append-only trail live here).
6. **EVIDENCE:** `config.throttle`, `config.audit`; the enumeration response pair; a sample 403 line; `AS-AUDIT-01`/`AS-AUDIT-02` at zero or dispositioned.

## Phase 9 — Run the scanner and close every candidate

1. Run the scanner before reading any file: it names the `file:line` leads.
2. Read each hit and choose one disposition. The gate refuses a candidate with none.

| Disposition | Required | Meaning |
|---|---|---|
| `fixed` | must be absent from the next scan | the code changed |
| `manual-verified` | `reason` (40+ chars) and `evidence` resolving to `path:line` or `host:`/`scan:` | you read the code and the pattern is safe here |
| `false-positive` | reason, evidence, and a named `reviewer` for Critical/High | the pattern does not carry the risk in this context |
| `accepted-risk` | reason, `owner`, future `expires_at`; **never Critical/High** | a Low/Medium gap the owner keeps |
| `open` | — | fails the gate |

3. A real issue becomes a row in `findings[]`, not only a disposition. Confirmed Critical/High findings must end `fixed`; the gate fails an open blocker finding.
4. When a check is clean, add a `no-open` claim naming the command and the result. The gate requires claims for the 14 core checks and re-runs the scan: a claim contradicted by a candidate fails. This is how an empty findings list is proved rather than assumed.
5. Re-run after every fix: fingerprints are stable to line moves but not to text changes, and `fixed` is contradicted by a live candidate.

## Phase 10 — Assemble the artifact and pass the gate

Start from `<skill-base>/templates/appsec/findings.template.json`. The gate rejects `TODO`, `TBD`, `unknown`, `n/a` and `<placeholder>` in required strings.

- **`config`** — nine facts, each with a source. The groups are `hashing`, `session`, `app_debug`, `csp`, `csrf`, `cors`, `tokens`, `throttle`, `audit`. A fact is either measured (`path:line`, `host: <command>`, `scan: <command>`) or excluded with a `waiver` of 40+ characters plus the command that proves the surface is absent. A waiver is refused when the scanner still finds the check.
- **`routes`** — one row per endpoint: `method`, `uri`, `middleware`, `public`, `authz`, `scoping`. A public route needs `public_reason`; every private route's `authz` and every parameterised route's `scoping` must resolve to a real `path:line`. The gate fails a route the scanner found with no row.
- **`findings`** — id, check, title, severity, status, resolution, file, line, request (confirmed only), evidence, impact, remediation, owner. `not-checked` is allowed only with severity `unrated` and the exact command.
- **`candidates`** — one disposition per scanner fingerprint, with the fields the table in Phase 9 requires.
- **`claims`** — `no-open` per clean core check, with the command and its result in `evidence`.

```powershell
powershell -NoProfile -File <skill-base>/scripts/scan-app-security.ps1 -Root . -Findings appsec-findings.json
# exit 0 only when: 27 checks run, candidate set dispositioned, blockers absent,
# every route cited, every config fact sourced, every claim agrees, no live secret.
```

**The scanner's limits, stated so nobody over-trusts it:** route authorization is a token heuristic over a controller method body, not a proof that the policy enforces tenant scope; absence checks (`AS-CSP-01`, `AS-FRAME-01`, `AS-AUDIT-02`) see the app tree, not the edge proxy; production environment values are not visible from the repo; route coverage matches by URI suffix, so a wrong prefix can still match. A `PASS` line is a prompt to read, never a substitute for the route row.

## Definition of done

- `scan-app-security.ps1 -Root .` runs 27 checks and every candidate is dispositioned in `appsec-findings.json`.
- `scan-app-security.ps1 -Root . -Findings appsec-findings.json` exits `0`.
- The five non-dismissible classes are absent from the tree.
- Every parameterised route has `authz` and `scoping` citations; every route the scanner found has a row.
- All nine config facts are sourced or waived, and the waiver cross-check passes.
- Every clean core check has a claim the scan does not contradict.
- No confirmed Critical/High finding is open; any `not-checked` item carries the exact command.
- No live secret appears in the artifact; `.env` is ignored and outside `public/`.

## Stop conditions

Stop — do not write a disposition, a citation, or a claim — when any of these is true:

1. **The tree is not a Laravel/PHP app** (no `routes/`, no `app/`). The gate would pass vacuously; say so and route the stack.
2. **The route inventory cannot be built** (no artisan, routes generated at runtime): mark the route checks `not-checked` with the command, do not invent rows.
3. **A non-dismissible blocker is present** and the owner wants to ship: the gate cannot pass and accepted-risk is refused for it. Escalate the decision in writing; do not launder it through the artifact.
4. **A citation would point at a line you have not read**: read it first, or the audit stops.
5. **A live secret appears in the tree**: stop writing the artifact, mask it, and get rotation decided. The artifact scan refuses it.
6. **The ownership boundary is unclear**: a trust boundary is a `senior-threat-model`; host/pipeline is `senior-system-hardening`; a client DOM sink is `senior-frontend-engineering`. Say which skill owns it instead of double-reviewing.

## Check catalogue

| ID | Phase | Default | Catches |
|---|---|---|---|
| `AS-RTE-01` | 3 | Critical | Route parameter with no authorize/policy/ownership token in the action |
| `AS-RTE-02` | 3 | High | Index/list action with no scope or authorize token |
| `AS-RTE-03` | 3 | Medium | Route target the scanner cannot resolve (inventory gap) |
| `AS-MAS-01` | 4 | Critical | `$guarded = []` on a model |
| `AS-MAS-02` | 4 | High | `$request->all()`/`input()` passed into a model write |
| `AS-VAL-01` | 4 | High | `store`/`update` action with no validation token |
| `AS-XSS-01` | 5 | High | `{!! !!}` outside the allowlist |
| `AS-XSS-02` | 5 | High | `dangerouslySetInnerHTML` |
| `AS-XSS-03` | 5 | Medium | `.innerHTML =` from a variable |
| `AS-CSP-01` | 5 | Medium | No CSP anywhere in the tree |
| `AS-FRAME-01` | 6 | Low | No `X-Frame-Options` and no `frame-ancestors` |
| `AS-CSRF-01` | 6 | High | Each CSRF exception entry (Medium without `api`/`*`) |
| `AS-CORS-01` | 6 | High | Wildcard CORS origin |
| `AS-ENV-01` | 7 | Critical | `.env` under `public/` or not gitignored |
| `AS-DBG-01` | 7 | High | `APP_DEBUG=true` with `APP_ENV=production` |
| `AS-SESS-01` | 2 | High | Unsafe session cookie literal |
| `AS-HASH-01` | 2 | Critical | `md5`/`sha1`/`sha256` on a password |
| `AS-REGN-01` | 2 | Medium | Login action with no regenerate call anywhere |
| `AS-SQL-01` | 4 | Critical | Raw SQL with variable interpolation |
| `AS-UPL-01` | 4 | High | Upload with no mime/size rule |
| `AS-SSRF-01` | 4 | High | Outbound HTTP from request input |
| `AS-THROT-01` | 8 | High | Auth route with no `throttle:` middleware |
| `AS-AUDIT-01` | 8 | High | Privilege write with no audit call in the file |
| `AS-AUDIT-02` | 8 | High | Admin/role surface with no audit table in the tree |
| `AS-GATE-01` | 3 | High | `Gate::before` that returns true |
| `AS-SECRET-01` | 7 | Critical | Hardcoded secret literal |
| `AS-LOG-01` | 8 | Medium | Credential written to a log |

## Sibling boundaries

| Ground | Owner | Delta here |
|---|---|---|
| Trust boundary, STRIDE, design | `senior-threat-model` | This skill audits an implemented request path. |
| Host, container, pipeline, key rotation | `senior-system-hardening` | This skill reads debug/secrets as application facts; it does not baseline the host. |
| Client-side rendering, state, accessibility | `senior-frontend-engineering` | This skill owns server escaping and the sanitizer contract for a React sink; the DOM inventory is frontend's. |
| Schema, keys, indexes | `senior-database-design` | This skill requires an append-only audit table and cites it; it does not design the schema. |
| Rate-limit values and dimensions | `game-backend` Phase 6 | This skill owns `RateLimiter::for` and `throttle:` on the route; `game-backend` owns the number, window and dimension. |
| Ledger, evidence export, legal hold | `casino-wallet-ledger`, `casino-compliance` | This skill owns the append-only admin trail and the 403 log line; they own the ledger and the export. |
| Placement and deletion of artifacts | `organizer` | The findings artifact lives in the project tree as a deliverable; probes go to the sink. |

## Failure modes a naive reviewer misses

1. The route group got `auth`, the action got no policy — another tenant's record still loads (`AS-RTE-01`).
2. `findOrFail($id)` mistaken for authorization; 404 is a missed query (`AS-RTE-01`).
3. Validation in the controller, `$request->all()` in the model (`AS-MAS-02`).
4. Escaping in transport instead of at the render; a JSON endpoint returns raw HTML a client inserts with `innerHTML` (`AS-XSS-02`).
5. CSRF excluded "because the SPA" while the SPA still uses a session cookie (`AS-CSRF-01`).
6. CSP present but neutered by `unsafe-inline` plus a nonce (`AS-CSP-01` evidence).
7. A rate limit that counts successful logins only; failed attempts unbounded (`AS-THROT-01`).
8. Authorization in the UI: the button is hidden, the route is open (`AS-RTE-01`).
9. `Gate::before` admin bypass granting every ability (`AS-GATE-01`).
10. Secrets rotated in `.env` but still valid in the old deployment (`AS-SECRET-01` follow-up).

## Sources

- [OWASP Authorization Cheat Sheet](https://cheatsheetseries.owasp.org/cheatsheets/Authorization_Cheat_Sheet.html) — object-level authorization and the deny-by-default rule.
- [OWASP Cross Site Scripting Prevention](https://cheatsheetseries.owasp.org/cheatsheets/Cross_Site_Scripting_Prevention_Cheat_Sheet.html) — output encoding by context, the reason `{!! !!}` is a finding.
- [OWASP CSRF Prevention](https://cheatsheetseries.owasp.org/cheatsheets/Cross-Site_Request_Forgery_Prevention_Cheat_Sheet.html) — token and same-site controls, exception lists.
- [OWASP Session Management](https://cheatsheetseries.owasp.org/cheatsheets/Session_Management_Cheat_Sheet.html) — cookie flags and regeneration on privilege change.
- [OWASP File Upload](https://cheatsheetseries.owasp.org/cheatsheets/File_Upload_Cheat_Sheet.html) — extension, mime and storage rules behind `AS-UPL-01`.
