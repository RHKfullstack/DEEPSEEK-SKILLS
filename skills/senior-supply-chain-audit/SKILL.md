---
name: senior-supply-chain-audit
description: Use when a dependency, lockfile, version range, registry, SBOM or CI pinning is in review, or when asked whether a dependency is safe. Ships a 30-rule scanner whose findings each need an owner and a disposition before a clean claim is accepted.
---

# Senior Supply Chain Audit

Use this skill when a dependency, lockfile, version range, registry, SBOM, build provenance, signature or CI pinning is in scope: adding, bumping or removing a package; reviewing a lockfile diff; triaging an advisory; asking "is this dependency safe"; attesting where a build came from; or deciding what the build pipeline is allowed to do.

The deliverable is a scanner run with an exit code and a findings artefact whose every row carries an owner and a disposition. A paragraph saying the dependencies look fine is not an audit and is rejected at review.

> **Stack routing:** the scanner is stack-agnostic, but the ecosystem commands a phase needs (install, audit, SBOM generation) differ per stack. Load `stack-index` for any stack not listed; for Laravel/PHP + MySQL/Redis or React/Vite load `stack-php-mysql`. Do not label a check `UNAVAILABLE` before checking the routing skill.

## The gate — run it before forming an opinion

`$SKILL` is this skill's base directory (the loader prints it as `skill_resources`). The scanner is `scripts/scan-supply-chain.ps1`; it writes the findings artefact and exits **0** pass / **1** gate failure / **2** usage error.

```powershell
$SKILL = "<skill_resources base directory>"
$RUN   = ".work/" + (Get-Date -Format "yyyy-MM-dd") + "-supply-chain-audit"

# 1. scan the resolved build inputs
pwsh -NoProfile -File "$SKILL\scripts\scan-supply-chain.ps1" -RepoPath . -OutDir "$RUN\out" -FailOn High
#    exit 0 = nothing at or above High. exit 1 = gate fails. exit 2 = wrong command or path - fix it, never report a pass.

# 2. open "$RUN\out\supply-chain-findings.md", set Disposition (fix | accept | not-applicable),
#    Owner and Note on every row; fix; rescan into "$RUN\out\rescan"

# 3. prove the artefact and the fixes
pwsh -NoProfile -File "$SKILL\scripts\scan-supply-chain.ps1" -VerifyFindings "$RUN\out\supply-chain-findings.md" -RescanJson "$RUN\out\rescan\supply-chain-findings.json"
#    exit 0 = verified. exit 1 = a row is still TODO, an accept has no register/expiry, or a claimed fix is still reported.
#    add  -ExceptionRegister "docs/security/supply-chain-exceptions.md"  once the register exists (required if any row is accept).
```

A "clean" claim is valid only with exit 0 from step 1, and exit 0 from step 3 whenever the scan found anything. Do not re-tag a severity to pass the gate: change the code, or record an `accept` with an owner, a compensating control and an unexpired date.

## What this skill owns

| In scope (this skill) | Out of scope — load the owner |
|---|---|
| Build inputs: manifests, lockfiles, registry hosts, integrity hashes, install scripts, non-registry sources | Host or runner hardening, secret storage and masking, OIDC credential design, network exposure → `senior-system-hardening` |
| Workflow definition as a build input: action pinning, trigger selection, token `permissions:` | What an authenticated user may do at runtime → `senior-app-security` |
| Artefact identity: SBOM, digest pinning, provenance, signatures, checksums | Trust boundaries, STRIDE, attack paths → `senior-threat-model` |
| Advisory triage against the resolved set, with a reachability record | Schema, keys, indexes → `senior-database-design` |
| Dependency approval and exception records | Writing/reviewing application code → `senior-code-craft`, `senior-code-review` |
| The supply-chain gate in CI | Whether tests prove the change → `senior-test-adequacy`; done/ship evidence block → `project-quality-chain`; artefact placement and deletion → `organizer` |

If a finding is really "the runner is a shared self-hosted box", hand it to hardening and keep only the build-input fact here.

## Rule map — what the scanner fails, and what it means

Severity is assigned by the scanner and is not negotiable downward without a recorded `accept`. Every rule below writes one row in the findings artefact.

**Resolution and lockfile**

| Rule | Sev | Failure it proves | Fix direction |
|---|---|---|---|
| `SCA-LOCK-MISSING` | High (npm/Go), Med (Cargo/Composer) | Application declares dependencies with no lockfile | Commit the lockfile the build resolved; never generate it in CI |
| `SCA-LOCK-IGNORED` | High | Lockfile is gitignored or `git check-ignore` matches it | Remove the ignore rule, commit the file |
| `SCA-LOCK-NO-INTEGRITY` | High | Resolved entry has no integrity hash | Regenerate with a registry that publishes integrity; reject the entry if it cannot |
| `SCA-RANGE-UNTETHERED` | High | `*`, `latest`, `x`, `>=`, wildcard crate/composer requirement | Pin an exact resolved version or a range the lockfile backs |
| `SCA-MANIFEST-INVALID` | High | Manifest/lockfile is not parseable | Fix the file before auditing; an unreadable input is not a pass |
| `SCA-INSTALL-SCRIPT` | Med | A dependency runs `preinstall`/`install`/`postinstall` (`hasInstallScript`, `requiresBuild`) | Disposition each package: allow with reason, or replace |

**Source identity**

| Rule | Sev | Failure it proves | Fix direction |
|---|---|---|---|
| `SCA-NONREGISTRY` | High | `git+`, GitHub shorthand, remote tarball, editable install, VCS requirement | Use a published version, or record the fork and its update path |
| `SCA-NONREGISTRY-CLEARTEXT` | Critical | `http://` package source, submodule, `ADD http://`, cleartext index | Move to TLS; a cleartext fetch is remotely replaceable |
| `SCA-LOCAL-SOURCE` | Med | `file:`/`link:`/path/replace dependency | Record why the registry version is unusable |
| `SCA-REGISTRY-MISMATCH` | High | Entry resolved from a host not in `-ExpectedRegistry` | Pass the expected private mirror explicitly, or find the typosquat/proxy |
| `SCA-STRICTSSL-OFF` | High | `.npmrc` sets `strict-ssl=false` | Remove it; it disables certificate verification for every fetch |
| `SCA-VENDORED` | Med | `vendor/`, `third_party/` or tracked `node_modules` is committed | Disposition note names the upstream tag, last sync date and the owner of the update path |

**CI definition**

| Rule | Sev | Failure it proves | Fix direction |
|---|---|---|---|
| `SCA-ACTION-TAG` | High | `uses:` pinned to a tag/branch, not a 40-hex commit | Pin the commit SHA (and let update automation bump it) |
| `SCA-PRTARGET` | Med | `pull_request_target` in the trigger set | Justify and minimise; it runs with base-repo privilege |
| `SCA-WORKFLOW-RUN` | Med | `workflow_run` trigger present | Treat the run as privileged; never execute fork-controlled content in it |
| `SCA-PRTARGET-HEAD` | Critical | `pull_request_target` checks out the fork head ref | Never check out fork code in that context; split the workflow |
| `SCA-PERM-ABSENT` | Med | No `permissions:` block; repository default applies | Declare `contents: read` and grant write per job |
| `SCA-PERM-WRITEALL` / `SCA-PERM-WRITE` | High / Med | `write-all` or workflow-level write scopes | Narrow to the job that needs it |
| `SCA-CI-UNFROZEN` | High (npm/pnpm/yarn), Med (pip) | CI runs `npm install`/`yarn`/`pnpm install` instead of a frozen install, or pip without hash enforcement | `npm ci`, `pnpm install --frozen-lockfile`, `yarn --frozen-lockfile`, `pip install --require-hashes` |
| `SCA-REMOTE-SCRIPT` | Critical | `curl … \| bash` (or wget/sh) in a build step | Vendor the installer, pin a checksum, or use a pinned action |
| `SCA-ADHOC-EXEC` | Med | `npx <package>` with no pinned version | Pin the version or add it as a reviewed dependency |

**Containers, Python, and hidden code**

| Rule | Sev | Failure it proves | Fix direction |
|---|---|---|---|
| `SCA-IMAGE-FLOAT` | High | `FROM image` with no tag or `:latest` | Pin a version, then a digest |
| `SCA-IMAGE-NODIGEST` | Med | Mutable tag, not `@sha256:` | Resolve the digest and pin it |
| `SCA-REMOTE-ADD` | High | `ADD https://…` with no `--checksum` | Add the checksum or vendor the file |
| `SCA-PY-UNPINNED` | High | `requirements*.txt` line without `==` | Pin exact versions (or adopt a lockfile) |
| `SCA-PY-NOHASH` / `SCA-PY-UNHASHED` | High / Med | Pinned lines without `--hash` (whole file unhashed is Med) | Generate with hashes and enforce `--require-hashes` |
| `SCA-PY-INDEX-MISMATCH` | Med | Private index host with no recorded owner | Record the mirror and its owner, or use PyPI |
| `SCA-PY-UNLOCKED` | Med | `pyproject.toml` dependencies with no lockfile | Commit poetry/pdm/uv lock, or a pinned requirements file |

The scanner deliberately does not traverse `node_modules`, `vendor`, `dist`, `build` or `.work`; it reports a committed vendored tree instead. It does not read secrets and never prints a token, URL credential or key.

## Phase 1 — Inventory and scan

Run the gate. Read the JSON end to end: rule, location, evidence. The counts are not the finding list; the rows are.

**Classify the artefact before you judge the resolution.** The rules differ by what the pipeline publishes:

- **Application** — the release job publishes something a user runs: a service, container image, CLI, plugin bundle, or scheduled job. Its lockfile is mandatory, and a missing lockfile fails the gate.
- **Library** — the release job publishes a package other projects consume. It may ship version ranges, but it still needs a lockfile for its own CI, and those ranges must be exercised at the lowest supported version.

Test: open the release job and name what it publishes. If the answer is "a deployable artefact", it is an application; if the answer is "a package on a registry", it is a library. If the pipeline publishes nothing, the repository is not deployed from here and the lockfile question belongs to whoever consumes it.

- If the repository has no lockfile for a deployed application: stop (Stop condition 1). Do not run `npm install` to manufacture one — that resolution is not what shipped.
- If the scan exits 2, fix the command or the path. Exit 2 is not a pass.
- Record the scan's `repo`, `filesScanned` and `expectedRegistry` values; a scan run against the wrong directory is a false clean.

`EVIDENCE:` `.work/<run>/out/supply-chain-findings.json` — `pwsh -NoProfile -File "$SKILL\scripts\scan-supply-chain.ps1" -RepoPath . -OutDir "$RUN\out" -FailOn High`, and its exit code.

## Phase 2 — Advisory triage on the resolved set

The scanner does not decide advisories; this phase does. Use the ecosystem scanner against the lockfile, not the manifest:

- npm/pnpm/yarn: `npm audit --json` (or the ecosystem equivalent from `stack-index`), cross-checked against OSV.
- Python: `pip-audit`; Go: `govulncheck ./...`; Rust: `cargo audit`.
- If the scanner or the advisory database is unavailable offline: stop (Stop condition 5) and label the advisory status `NOT CHECKED`. Never write "no known vulnerabilities" from an empty output.

Every advisory that enters the report gets a row in the reachability record, including the ones you close. A verdict of `not-applicable` requires evidence that the vulnerable path is absent (the grep or call-graph output), not an assertion. `unknown` is a legitimate value — it blocks closure of that advisory unless an `accept` with expiry is recorded.

`EVIDENCE:` `.work/<run>/out/reachability.md` filled from `templates/REACHABILITY-RECORD.md`, plus `.work/<run>/out/audit.json` from `npm audit --json > .work/<run>/out/audit.json` (Python: `pip-audit -f json -o …`; Go: `govulncheck ./...`; Rust: `cargo audit --json`), with the command's exit code.

## Phase 3 — Fix, rescan, prove

1. Fix the smallest thing that removes the finding: upgrade, pin, replace, or delete the dependency. Record which.
2. Rescan into a second directory — `-OutDir "$RUN\out\rescan"` — so the first artefact stays intact.
3. Mark the row `fix` with a note naming the change, then run the verifier with `-RescanJson`. The verifier fails a `fix` row whose rule still appears in the same file in the second scan.
4. Re-scan after any change to package manager, registry configuration or build tool. A lockfile edited by hand is not a resolved build until it is re-resolved.

`EVIDENCE:` `.work/<run>/out/rescan/supply-chain-findings.json` from `pwsh -NoProfile -File "$SKILL\scripts\scan-supply-chain.ps1" -RepoPath . -OutDir "$RUN\out\rescan"`, and the exit code of the `-VerifyFindings … -RescanJson …` command from the gate section.

## Phase 4 — Provenance, signatures, and artefact identity

1. **SLSA:** record the Build-track level and the Source-track level separately, with the evidence for each: who can modify the build definition, whether the build runs on a hosted isolated runner, whether provenance is signed and non-forgeable, and what protects the source branch. A level with no evidence is written `unverified` — never as a number. Cite the [SLSA v1.1 levels specification](https://slsa.dev/spec/v1.1/levels) for the definition you are claiming.
2. **Provenance verification:** verify the artefact against its provenance, e.g. `slsa-verifier verify-artifact <artifact> --provenance-path <file> --source-uri <repo>`. Confirm the exact flags with `slsa-verifier verify-artifact --help` before citing them; the CLI is not installed on every host.
3. **Signatures:** verify keyless signatures against the transparency log and an expected identity/issuer, e.g. `cosign verify --certificate-identity <id> --certificate-oidc-issuer <issuer> <image>`; see the [Cosign verification docs](https://docs.sigstore.dev/cosign/verifying/verify/). Confirm flags with `cosign verify --help` on the host you used.
4. **Digests:** enumerate every place an image reference lives — Dockerfile, compose files, Helm values, IaC — and require `@sha256:`. The scanner checks Dockerfiles; the other classes must be enumerated by hand and recorded.
5. **SBOM:** generate from the same lockfile the build resolved, then compare it to the deployed artefact by package count and digests. Presence alone proves nothing.
6. **Checksums:** compare the published checksum file with the artefact the pipeline produced (`sha256sum`/`Get-FileHash`). A mismatch is a stop condition: the artefact is not the one that was scanned.

`EVIDENCE:` `.work/<run>/out/provenance.txt` (redirected verifier output), `.work/<run>/out/sbom.json` (the SBOM generator's output), `.work/<run>/out/digests.txt` (`Get-FileHash`/`sha256sum` output), each prefixed in the file by the exact command that produced it.

## Phase 5 — Record, approve, close

1. **Dispositions:** every findings row gets `fix`, `accept`, or `not-applicable`, an owner and a note. `accept` needs an unexpired date and a compensating control. `not-applicable` needs the evidence that the location does not apply.
2. **Exceptions:** copy `templates/EXCEPTION-REGISTER.md` to `docs/security/supply-chain-exceptions.md` and record each accepted risk with its rule, location, reason, control, owner, expiry and review evidence. The verifier rejects an expired or ownerless entry. The register is reviewed in a pull request — a private wiki is not a register.
3. **Approvals:** every newly added direct dependency gets a row in `docs/security/dependency-approvals.md` (from `templates/DEPENDENCY-APPROVAL.md`): why it was needed, what it replaces, its source and integrity, its install scripts, and who approved it. No row, no merge.
4. **CI:** add the scan as a job that fails the build (`-FailOn High`), on the default branch and on pull requests. Confirm the check is *required* by branch protection with the API (`gh api repos/:owner/:repo/branches/<branch>/protection`), and record that output. An advisory check is not a gate.
5. **Re-run the whole procedure** after a package-manager, registry or build-tool change — the previous clean result does not survive a resolver change.

`EVIDENCE:` `docs/security/supply-chain-exceptions.md` verified by `-ExceptionRegister docs/security/supply-chain-exceptions.md` (exit 0), `docs/security/dependency-approvals.md` reviewed against `git diff <base>...HEAD -- <lockfile>`, the CI job definition, and `.work/<run>/out/branch-protection.json` from `gh api repos/:owner/:repo/branches/<branch>/protection`.

## Required artefacts

| Artefact | Path | Produced by | Checked by |
|---|---|---|---|
| Findings | `.work/<run>/out/supply-chain-findings.md` + `.json` | scanner | `-VerifyFindings` |
| Rescan | `.work/<run>/out/rescan/supply-chain-findings.json` | scanner, after fixes | `-RescanJson` |
| Reachability record | `.work/<run>/out/reachability.md` | the auditor, from the template | review (fields required) |
| Exception register | `docs/security/supply-chain-exceptions.md` | the auditor, from the template | `-ExceptionRegister` |
| Dependency approvals | `docs/security/dependency-approvals.md` | the auditor, from the template | review of the lockfile diff |
| Provenance / SBOM / digests | `.work/<run>/out/` then the release record | the commands in Phase 4 | compared against the shipped artefact |

## Kill the default

- A report with no findings table, no rule ID and no exit code is **not** an audit. Delete it, or convert every claim into a row.
- No finding may be raised without (a) a scanner rule ID or an explicit `MANUAL:` prefix, (b) a file:line or artefact path, and (c) the command and output that observed it. "Dependencies look fine" fails all three.
- `unverified` is a valid state; a confident number without evidence is not. The only accepted "clean" is the scanner's exit 0 plus the verifier's exit 0 when anything was found.
- If you cannot run the gate, the report says `NOT CHECKED` and stops. It does not degrade into advice.

## Stop conditions — stop, do not guess

1. **No lockfile for a deployed application.** Do not run `npm install`/`pip install`/`cargo build` to create one; that resolution is not the shipped one. Report `SCA-LOCK-MISSING` and stop until the owner supplies the lockfile.
2. **Unparseable or unsupported lockfile format.** Do not substitute the manifest ranges. Stop, name the file, name the parser gap.
3. **Private registry without credentials.** Stop at the first 401/403. Never silently fall back to the public registry.
4. **Scanner exits 2.** The command, path or arguments are wrong. Fix the command; a usage error is not a pass.
5. **Advisory database or scanner tool offline.** Mark vulnerability status `NOT CHECKED`. An empty scanner output is not "no vulnerabilities".
6. **A finding has no owner.** Stop at the disposition step. Do not invent an owner; an unowned finding is an open risk.
7. **A `fix` claim without a later scan.** The verifier exits 1; the row stays open. Do not close it by editing the severity.
8. **A SLSA level or signature claim with no transcript.** Write `unverified` and stop; do not fill the number in from memory.
9. **A new direct dependency with no approval row.** Stop the merge.
10. **The path is not the repository the owner named**, or it lies outside the workspace. Stop; do not scan a directory you were not pointed at.

## Definition of done

- The scan ran against the repository that ships, and its exit code is recorded.
- Every finding at or above `-FailOn` has a disposition, an owner and a note; the verifier exits 0.
- Every claimed fix is absent from the rescan for that file; every accept is unexpired and in the register.
- Every new direct dependency has an approval row in the same change set.
- The CI scan is present, fails the build, and is a required check — with the branch-protection output recorded.
- Every provenance/signature/SBOM claim is backed by a transcript path, or is written `unverified`.
- Nothing in the report relies on the scanner reading the manifest instead of the resolved set.

## Prove the gate still fails

The scanner is a gate only if it can fail — and only if its threshold is real. `scripts/selftest.ps1` runs one passing fixture, three failing fixtures, a threshold case (the same High findings pass at `-FailOn Critical`), five verifier cases (TODO, unproven fix, proven fix, stale fix, accept without register) and three artefact cases (clean file, expired register, valid register). It exits 0 only when every case matches its expected exit code:

```powershell
pwsh -NoProfile -File "$SKILL\scripts\selftest.ps1" -OutDir .work/<run>/out
# exit 0 = 13/13 cases; exit 1 = the gate or the verifier regressed
```

Run it after editing the scanner. A gate that has never failed has not been tested.

## What a naive audit gets wrong

1. **Scanning the manifest.** The range says `^4.17.0`; the lockfile resolves to something else. Only `supply-chain-findings.json` covers the resolved set.
2. **Counting advisories.** Reachability is a row in `reachability.md`, not a feeling. An unreachable advisory still gets a disposition.
3. **One scan.** `fix` without `-RescanJson` is an opinion; the verifier rejects it for that reason.
4. **Self-asserted provenance.** A provenance file generated by the job it describes, unsigned and editable, proves nothing; say `unverified`.

## Unverified in this skill's own text

These commands are environment-dependent and were not executed on every host. Confirm them with `--help` before quoting them: `slsa-verifier verify-artifact`, `cosign verify`, `scorecard`. The `poetry install --no-update` form is not treated as the frozen-install equivalent; use the lockfile-backed install from `stack-index` for the target's Poetry version. Do not repeat any of these as fact without the `--help` output.

## Sink retention

After the verifier exits 0, `supply-chain-findings.md` and `reachability.md` are copied to `docs/security/` in the project, or the run is pinned with an empty `.keep` file in the run directory. The sink copy alone does not survive the successor sweep.

## Sources

- [SLSA v1.1 levels and tracks](https://slsa.dev/spec/v1.1/levels) — Build and Source tracks; the level definitions used in Phase 4.
- [Sigstore](https://www.sigstore.dev/) and [Cosign verification](https://docs.sigstore.dev/cosign/verifying/verify/) — keyless signing and transparency-log verification.
- [OpenSSF Scorecard](https://github.com/ossf/scorecard) — automated checks for pinned dependencies, token permissions and branch protection; useful as corroboration, never as the gate.
- [NIST SP 800-218, SSDF](https://csrc.nist.gov/pubs/sp/800/218/final) — PS.1 through PS.3, supply-chain integrity practices.
- [NIST SP 800-190](https://csrc.nist.gov/pubs/sp/800/190/final) — container image provenance, registry trust and base-image control.
- [Open Source Vulnerabilities (OSV)](https://osv.dev/) — advisory database for the resolved dependency set.
- [OWASP Vulnerable Dependency Management Cheat Sheet](https://cheatsheetseries.owasp.org/cheatsheets/Vulnerable_Dependency_Management_Cheat_Sheet.html) — inventory, scanning and remediation workflow.
