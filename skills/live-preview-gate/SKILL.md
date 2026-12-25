---
name: live-preview-gate
description: Use before any change with a running surface reaches production, and before reporting one complete - serve the change on 127.0.0.1, then validate a preview record with the bundled checker so the live URL, the screenshot hash and an approval that names a person and a time are proven instead of claimed.
---

# Live Preview Gate

**Production is a decision made on a running artifact, and the decision is a record a checker reads.**

A plan is not a preview. A diff is not a preview. A screenshot you never hashed is not a preview.
And "the owner approved" written by the agent that wants to ship is not an approval.

This skill makes both halves executable: the preview is a record the gate validates against the live
server and the files on disk, and the approval is a record that names a person, a time, their words,
and the hash of the artifact they approved. *Silence is not approval* is no longer advice — it is
`E_APPROVAL_MISSING`.

## The contract

Three artifacts, four commands. `<skill-base>` is the base directory reported for this skill in
`<skill_resources>`; resolve `scripts\` and `templates\` against it.

| Artifact | Path in the run | Validated by |
|---|---|---|
| the record | `preview/PREVIEW.json` | the gate, field by field |
| the capture | `preview/raw/<name>.png` | exists, real image, dimensions, sha256 |
| the diff | `preview/artifact.diff` | exists, sha256, file and line counts, every declared path |

```powershell
node <skill-base>\scripts\preview-gate.mjs hash preview\raw\page.png
node <skill-base>\scripts\preview-gate.mjs preview\PREVIEW.json --stage preview
node <skill-base>\scripts\preview-gate.mjs preview\PREVIEW.json --stage ship
```

- Exit `0` pass · `1` gate failure, one stable code per rule · `2` cannot evaluate (unreadable or
  malformed record, bad flag).
- `--stage preview` runs before the owner sees anything: the URL answers at the recorded status, the
  capture is a real image with the recorded hash, the diff matches its own counts and paths.
- `--stage ship` runs before production: all of the above **plus** an approval that names a person,
  carries a timestamp, quotes their words, and binds the artifact hash.
- `--offline` skips the fetch and is refused at `--stage ship` — reachability is the claim being
  approved. `--json` returns a machine-readable result. `--verbose` lists every verified fact.

Copy `templates/preview-record.json` to `preview/PREVIEW.json`. **It fails the gate unchanged**: the
example paths and hashes are not on your disk. The record is produced, not copied.

There is no `--force`, no `--skip-approval`, and no offline ship. The gate's only sanctioned escape is
`approval.status: "rejected"`, and that stops the work instead of releasing it.

## Phase 0 — Classify the change; every change has a surface

| `change.kind` | The surface | The capture shows |
|---|---|---|
| `ui` | the page, served from the project's real entry point | the changed state; before/after when the change is visual |
| `api` | the running server | the client or terminal with the response and its status |
| `cli` | the script or job | the terminal of a real run on real-shaped input |
| `migration` | a scratch database with seeded rows | the before and after rows |
| `docs`, `config` | the rendered document, or the diff served as a page | the rendered page, or the diff at the changed line |

There is no "no preview" row. A change with no rendered surface is served as its own diff:

```powershell
python -m http.server 8100 --bind 127.0.0.1 --directory preview
# then open http://127.0.0.1:8100/artifact.diff
```

That is a surface the owner can open, so it still gets a capture and an approval. What it does not get
is an exemption from the record.

## Phase 1 — Build the preview from the code under review

- The same entry point, components and handler — a branch, a dev server, or a build of the working
  tree. Not a standalone HTML page that imitates the feature.
- **The preview must load a file listed in `change.paths`.** If the page you serve does not include
  one of the changed files, you are previewing a mockup. The gate cannot see your DOM; the first click
  the owner makes is what exposes this, and that click is the expensive place to find out.
- Fixture data only. `preview.dataSource` must be `fixtures`, `synthetic` or `none`; `production`,
  `live` and `real` are refused with `E_PRODUCTION_DATA`.
- No production secrets — a dev env file with dummy values.
- Disposable: `preview/` lives in the run's sink. Exactly where, and the later removal, belong to
  `organizer`. This skill owns only the record, which is the part that must outlive the preview.

The diff artifact is the record's blast radius, produced from the same tree the preview runs:

```powershell
# write the diff as UTF-8; a bare `>` is UTF-16 in Windows PowerShell 5.1
git diff | Set-Content -Encoding utf8 preview\artifact.diff
git diff main...HEAD | Set-Content -Encoding utf8 preview\artifact.diff
node <skill-base>\scripts\preview-gate.mjs hash preview\artifact.diff
```

`change.diffStat` and `change.paths` must agree with that file: the gate parses it, counts the
`diff --git` sections and the `+`/`-` lines, and requires every declared path to appear
(`E_DIFFSTAT`, `E_DIFF_PATHS`). A blast radius that does not match its own diff is `E_DIFFSTAT`, not
a rounding error.

## Phase 2 — Serve it, prove the bind, record the URL

Bind loopback only, pin the port, start it as a background job, and record the exact command.

| Stack | Start command — the loopback flag is the whole point |
|---|---|
| Laravel | `php artisan serve --host=127.0.0.1 --port=8000` |
| Vite / React | `npm run dev -- --host 127.0.0.1 --port 5173` |
| Static build | `python -m http.server 8100 --bind 127.0.0.1 --directory dist` |
| anything else | the project's own dev command **with its loopback flag** — never a bare `npm start` you did not check |

A loopback URL still answers when the server listens on `0.0.0.0`, so the URL alone does not prove the
bind. Prove it:

```powershell
Get-NetTCPConnection -LocalPort 5173 -State Listen | Select-Object LocalAddress, LocalPort
```

`LocalAddress` must be `127.0.0.1` or `::1`. If it is `0.0.0.0`, the preview is on the LAN: stop the
server, rebind, record again.

**EVIDENCE: `preview/PREVIEW.json` with `preview.url`, `servedBy`, `servedAt`, `statusCode`, `buildId`,
`dataSource`, and the `LocalAddress` output above.**

## Phase 3 — Capture, hash, show

Capture the state the owner must judge with a real tool, save it under `preview/raw/`, and hash it:

```powershell
node <skill-base>\scripts\preview-gate.mjs hash preview\raw\invoices-filter.png
```

Put the hash, the dimensions and the capture time into `screenshot`. Then show the owner, in this
order, in the reply:

1. the clickable URL (`http://127.0.0.1:5173/invoices`);
2. the screenshot inline;
3. the 2–8 step click path;
4. the acceptance criteria and their results;
5. the known gaps — what this preview does not cover;
6. the diff stat and the artifact hash.

The message is `templates/APPROVAL-REQUEST.md`, filled from the record. It ends with the one question,
which is the only thing that can turn silence into an answer.

**EVIDENCE: `screenshot.path` and `screenshot.sha256` in the record, and `--stage preview` exit 0.**

## Phase 4 — The approval is a record, not a feeling

Fill `approval` only from the owner's own message. Everything the gate refuses is a shape an approval
often arrives in:

| Field | Required | Refused with |
|---|---|---|
| `status` | `approved`, `rejected` or `pending` | `ship` with `pending` → `E_APPROVAL_MISSING` |
| `approver.name` | the person who decided | `owner`, `user`, `admin`, `agent`, `ai`, `tbd` → `E_APPROVAL_NAME` |
| `approver.account` | optional handle or address, for traceability | placeholder if present |
| `decidedAt` | ISO-8601 with offset | before the capture, or in the future → `E_TIME_ORDER` / `E_TIME_FUTURE` |
| `quote` | their words, verbatim | no approval word → `E_APPROVAL_QUOTE`; a negation or change request → `E_APPROVAL_QUALIFIED` |
| `artifactHash` | the diff hash they saw | differs from disk → `E_ARTIFACT_DRIFT` |
| `scope` | what this yes covers | empty → `E_SHAPE` |
| `notCovered` | what it does not cover | the list must exist, even when empty |

Three rules the checker enforces and the agent must not soften:

- **A compliment is not approval.** "Nice", "looks fine", "hmm" leave `status: pending`. Ask exactly
  one direct question: *"Do you approve shipping this exact build to production — yes or no?"*
- **Silence is not approval.** No answer is no. The record stays `pending` and the work stops there.
- **A change voids the approval.** Any edit after the decision changes the artifact hash, and the gate
  refuses the ship stage. Re-preview, re-ask.

**EVIDENCE: `approval` filled in `preview/PREVIEW.json`, and `--stage ship` exit 0 with the server live.**

## Phase 5 — Ship exactly the approved artifact

- Run `--stage ship` immediately before touching production. It re-reads the files on disk, so a late
  edit is caught here instead of after the deploy.
- Ship the artifact whose hash the approval names. If production differs in a way the owner would
  notice — config, seed, flag off — say so before the deploy and re-preview if it is material.
- Name the rollback path first; that decision belongs to `senior-release-gate`.
- Then hand the record path to `project-quality-chain`. That skill owns the done block; this one
  produces its input.

**EVIDENCE: the production change references the record path, and the artifact on disk still hashes to
`approval.artifactHash`.**

## Stop conditions

Stop, report the observed state, and do not continue to production when any of these is true:

1. `E_URL_UNREACHABLE` or `E_URL_STATUS` — the URL does not answer as recorded. Fix or re-serve. Never
   hand over a URL you have not fetched in this session.
2. `LocalAddress` is `0.0.0.0` — the preview is reachable from the LAN. Stop the process, rebind.
3. `E_SCREENSHOT_MISSING`, `E_SCREENSHOT_SMALL`, `E_SCREENSHOT_FORMAT`, `E_SCREENSHOT_HASH`,
   `E_SCREENSHOT_SIZE` — the capture is absent, below the size floor, not the image it claims to be,
   no longer matches its hash, or is not the dimensions the record declares. Recapture.
4. `E_APPROVAL_MISSING`, `E_APPROVAL_QUOTE`, `E_APPROVAL_NAME` — no decision, no approvable words, or no
   person. Stop and ask the one question. Never fill this block from inference.
5. `E_ARTIFACT_DRIFT` — the artifact changed after the decision. Re-preview and re-ask.
6. `E_PRODUCTION_DATA` — the preview would carry live records. Stop and seed fixtures.
7. `E_OFFLINE_SHIP` — someone is trying to ship without a reachability check. Do not work around it.
8. A write already landed in the production tree before `--stage ship` — stop. The preview no longer
   proves anything about what shipped; say so plainly instead of retrofitting an approval.

## What this gate cannot prove

State these as limits, never as confidence:

- that the screenshot shows that URL — only that the file is an image with the recorded hash;
- that the approver is the owner, or that they looked — the record makes a false claim attributable,
  not impossible;
- that the preview runs the same code as production — the diff and its hash bound what was reviewed,
  not what another branch will build;
- that the page content is the change — the gate checks reachability and status, not the DOM.

The human checks stay human. The record's value is that skipping them becomes visible in a file.

## Defaults this skill refuses

| Default | Refused by |
|---|---|
| a plan described as a preview | `preview.url` must answer at its recorded status |
| "here is the diff, it works" | `E_FILE_MISSING` / `E_SCREENSHOT_MISSING` |
| a hand-written HTML mockup | the `change.paths` rule in Phase 1, then the owner's first click |
| a screenshot reused from an earlier run | `E_SCREENSHOT_HASH` |
| "the owner said it looked good" | `E_APPROVAL_QUOTE` |
| "I assumed approval" | `E_APPROVAL_MISSING` |
| shipping a rebuilt artifact | `E_ARTIFACT_DRIFT` |
| a dev server left on `0.0.0.0` | `E_URL_LAN` plus the `LocalAddress` proof |
| copying the record template as the answer | the template's own hashes do not exist on your disk |

## Sibling boundaries

- `organizer` — where `preview/` and the capture live, and the removal of the disposable preview. This
  skill never deletes and never decides placement.
- `project-quality-chain` — the done/ship evidence block. This skill supplies the record it cites.
- `diagram-and-wireframe` — the wireframe, while a layout is still being agreed.
- `senior-release-gate` — rollback plan and go/no-go.
- `senior-production-defaults` — what the code under preview must already respect.

## References

Each returned HTTP 200 to a HEAD request on 2026-12-10; re-check before relying on a specific flag.

- [The Twelve-Factor App — Dev/prod parity](https://12factor.net/dev-prod-parity) — the preview differs
  from production by environment only.
- [GitLab Review Apps](https://docs.gitlab.com/ci/review_apps/) — the per-change preview environment
  pattern.
- [MDN — local testing server](https://developer.mozilla.org/en-US/docs/Learn_web_development/Howto/Tools_and_setup/set_up_a_local_testing_server)
  — the static-server command and its bind flag.

## Sink retention

`PREVIEW.json` and `artifact.diff` live under `.work/<YYYY-MM-DD>-<slug>/preview/`. The record must outlive the preview, so once `--stage ship` passes it is copied into the project tree, or the run is pinned with an empty `.keep` file in the run directory. A run whose approval is still pending is pinned the same way.
