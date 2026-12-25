---
name: senior-system-hardening
description: Use when a system, image, pipeline or deployment must be hardened or reviewed for attack surface - host config, container privilege, network exposure, TLS, secrets, runner trust, OIDC. Ships a 30-rule gate plus a register that refuses a fix which is still present.
---

# Senior System Hardening

Use this skill when a system, image, pipeline or deployment has to be hardened, locked down, baselined or reviewed for attack surface: host and OS configuration, container runtime privilege, network exposure, TLS, credential material, secret handling, CI runner trust, OIDC trust design, audit logging, or recovery.

The deliverable is a **gate run with an exit code** plus `hardening-register.json`, in which every finding carries a disposition and every live control carries a command, a shell, how it was read, and the observed output. A paragraph of recommended controls is not a hardening review and is rejected at review.

> **Stack routing:** for a Laravel/PHP + MySQL/Redis or React/Vite target also load `stack-php-mysql`; for any other language load `stack-index`. Those supply the ecosystem commands a phase needs. Do not label a check `UNAVAILABLE` before checking the routing skill.

## The gate - run it before forming an opinion

`$SKILL` is this skill's base directory (the loader reports it as `skill_resources`). The scanner is `scripts/hardening-gate.ps1`; it writes the result artefacts and exits **0** pass / **1** gate failure / **2** usage or IO error.

```powershell
$SKILL = "<skill_resources base directory>"
$RUN   = ".work/" + (Get-Date -Format "yyyy-MM-dd") + "-hardening"

# 1. scan the target's configuration surface
pwsh -NoProfile -File "$SKILL\scripts\hardening-gate.ps1" -Target . -OutDir "$RUN\out"
#    exit 0 = no rule fired. exit 1 = findings exist. exit 2 = wrong command or path - fix it, never report a pass.

# 2. seed the register, then disposition every row it lists
pwsh -NoProfile -File "$SKILL\scripts\hardening-gate.ps1" -Target . -OutDir "$RUN\out" `
  -InitRegister -Register "docs/security/hardening-register.json"
#    exit 1 here is expected: N rows are owed a disposition and all 9 live controls are unevidenced.

# 3. record the live evidence, then prove the register
pwsh -NoProfile -File "$SKILL\scripts\hardening-gate.ps1" -Target . -OutDir "$RUN\out\verify" `
  -Verify -Register "docs/security/hardening-register.json"
#    exit 0 = every finding dispositioned and re-proven, every live control evidenced, no expired acceptance.
```

`pwsh` (PowerShell 7) where installed, Windows PowerShell 5.1 otherwise; both scripts are 5.1-compatible. A clean claim is valid only with exit 0 from step 3. Exit 0 from step 1 alone says one thing only: no file-level rule fired on the files scanned. Do not lower a severity: the rule catalogue owns it and the gate rejects a register that re-tags a row (`V-SEVERITY`).

A CIS benchmark run, `lynis audit system` or `kube-bench` is corroboration, not this gate: name the profile and level, keep the report, read the failures the profile excluded, and still fill the register. A level-1-only pass reported as full compliance is the oldest lie in this domain.

## What this skill owns, and what it hands over

| In scope (this skill) | Out of scope - load the owner |
|---|---|
| Host and OS baseline, effective service configuration, listening set, firewall and every perimeter layer, TLS negotiation, container runtime privilege, audit logging, recovery | Application authentication, authorization, PII, security headers and CSP -> `senior-app-security` |
| Credential material on disk and in history, rotation and revocation, secret injection, OIDC / workload-identity trust design | Build inputs: manifests, lockfiles, registry hosts, integrity hashes, install scripts -> `senior-supply-chain-audit` |
| CI **runner** trust, **secret handling** inside a job, and **token / OIDC** design | Action pinning, trigger selection and the workflow `permissions:` block as build inputs -> `senior-supply-chain-audit` |
| The hardening gate, the register and its dispositions | Trust boundaries and STRIDE -> `senior-threat-model`; schema and indexes -> `senior-database-design`; code writing and review -> `senior-code-craft`, `senior-code-review` |
| Nothing here decides whether tests prove a behaviour, or that a change is ready to ship | `senior-test-adequacy`, `senior-release-gate`, `project-quality-chain` |

The boundary is written down because both skills read the same files. `senior-supply-chain-audit` routes "host or runner hardening, secret storage and masking, OIDC credential design, network exposure" to this skill by name; this skill routes "pinned action, locked dependency, SBOM, provenance, signature" to it. A workflow YAML is read by both for different properties: supply-chain asks *what is pinned and what may the token do*, this skill asks *where the job runs and what it can reach*. If you cannot tell which side a finding is on, it is the property that decided it, not the file it lives in.

## Rule map - what the scanner fails

Severity is assigned in the script and is not editable in the register. Every rule writes one row in the findings artefact.

**Secret material on disk**

| Rule | Sev | Failure it proves | Fix direction |
|---|---|---|---|
| `SEC-PRIVATE-KEY` | Critical | A private key file or an inline `-----BEGIN ... PRIVATE KEY-----` block is present and not ignored | Move it to a secret store, remove it from the tree, **rotate it** |
| `SEC-DOTENV` | Critical | A `.env*` file (not `*.example`) is present and not ignored | Inject at runtime; keep only `.env.example` with placeholders |
| `SEC-TFSTATE` | Critical | Terraform state is present and not ignored | It holds plaintext resource attributes; move state to an encrypted backend, rotate what leaked |
| `SEC-AWS-KEY` | Critical | An AWS access key id literal is in the tree | Deactivate the key, then rotate; history rewriting is not remediation |
| `SEC-LITERAL-CRED` | High | A password, token or API key appears with a literal value (redacted in the report) | Read from the environment or the manager |
| `SEC-URL-CRED` | High | A credential is embedded in a URL (`scheme://user:pass@host`) | Remove it from the URL; URLs are logged |

**Pipeline trust and secrets**

| Rule | Sev | Failure it proves | Fix direction |
|---|---|---|---|
| `CIC-SECRET-PRINT` | Critical | A step echoes a `secrets.*` expression, or writes it to a file | Masking is not containment; pass it as an env var to the one step that needs it |
| `CIC-OIDC-UNSCOPED` | Critical | An `AssumeRoleWithWebIdentity` trust policy has no repo-scoped `sub` condition | Scope it to `repo:<org>/<repo>:ref:...` or `:environment:`; anyone else can assume it |
| `CIC-IAM-STAR` | High | An IAM statement allows `Action: "*"` | Narrow to the actions used; confirm the statement's `Effect` before accepting |
| `CIC-SELFHOSTED` | Medium | `runs-on: self-hosted` | A persistent runner is remote code execution as its user; make it ephemeral and private-repo only |
| `CIC-DEBUG` | Medium | `ACTIONS_STEP_DEBUG` / `ACTIONS_RUNNER_DEBUG` is true | Step traces can expose expanded values; remove before the next run |

**Container runtime**

| Rule | Sev | Failure it proves | Fix direction |
|---|---|---|---|
| `CTR-PRIVILEGED` | Critical | `privileged: true` | Full host device and kernel access; remove it and add the one capability needed |
| `CTR-DOCKERSOCK` | Critical | `/var/run/docker.sock` mounted into a container | Root-equivalent; use a scoped API proxy or drop the mount |
| `CTR-DOCKERD-TCP` | Critical | Daemon reachable over TCP (`tcp://` in `hosts`, `-H`, `DOCKER_HOST`) | Unauthenticated root-equivalent API; use the local socket |
| `CTR-HOSTNS` | High | `network_mode/pid/ipc: host` or `hostNetwork/hostPID/hostIPC: true` | The namespace boundary is gone; remove it |
| `CTR-CAP` | High | A dangerous capability is added (`SYS_ADMIN`, `SYS_PTRACE`, `NET_ADMIN`, `SYS_MODULE`, ...) | Drop all, add only what the workload provably needs |
| `CTR-ROOTUSER` | High | The container runs as uid 0: `user: root`, `runAsUser: 0`, `runAsNonRoot: false`, or a Dockerfile with no `USER` in its final stage | Create a numeric non-root user in the image and set it |
| `CTR-HOSTPATH-ROOT` | High | `hostPath` mount of `/`, `/etc`, `/proc` or `/var/run` | Mount the narrowest path, read-only, or copy the data in |
| `CTR-DBPORT` | High | A database port (5432, 3306, 6379, 27017, 9200, ...) is published on every interface | Bind `127.0.0.1:` or keep it on the internal network |
| `CTR-PRIVESC` | Medium | `allowPrivilegeEscalation: true` | A setuid binary raises privilege; set it false |
| `CTR-SECCOMP` | Medium | `seccomp` or `apparmor` unconfined | Restore the default profile |

**Remote access, privilege, audit**

| Rule | Sev | Failure it proves | Fix direction |
|---|---|---|---|
| `HOST-SSHD-ROOT` | High | `PermitRootLogin yes` | `no`, and re-read with `sshd -T` |
| `HOST-SSHD-PASSWD` | High | `PasswordAuthentication yes` | `no`; keep keys or certificates, and keep a break-glass path |
| `HOST-SSHD-EMPTY` | Critical | `PermitEmptyPasswords yes` | `no`; an empty password is an unauthenticated login |
| `HOST-SSHD-WEAK` | Medium | A broken algorithm is enabled (`3des-cbc`, `arcfour`, `diffie-hellman-group1-sha1`, `hmac-md5`, ...) | Remove it from the list; confirm with `ssh -Q` on the host |
| `HOST-SUDO-NOPASS` | High | `NOPASSWD: ALL` in a sudoers file | Passwordless full sudo is root for any process in that account |
| `HOST-AUDIT-OFF` | High | `-e 0` in audit rules, or `max_log_file_action = ignore` | Enable audit and keep the log |

**Transport**

| Rule | Sev | Failure it proves | Fix direction |
|---|---|---|---|
| `TLS-LEGACY` | High | `TLSv1` or `TLSv1.1` (or SSLv2/v3) enabled on a listener | TLS 1.0 and 1.1 are formally deprecated ([RFC 8996](https://www.rfc-editor.org/rfc/rfc8996.html)); require 1.2+ |
| `TLS-WEAKCIPHER` | High | A `!`-excluded-broken suite is actually enabled (`RC4`, `3DES`, `NULL`, `EXPORT`, `MD5`) | Remove it from the enabled set; `!aNULL:!MD5` is a correct exclusion, not a finding |
| `TLS-VERIFY-OFF` | Critical | Certificate verification disabled (`verify=False`, `curl -k`, `NODE_TLS_REJECT_UNAUTHORIZED=0`, `insecure_skip_verify: true`) | An unauthenticated peer is an interceptable channel; fix the trust store instead |

The scanner does not traverse `.git`, `node_modules`, `vendor`, `dist`, `build`, `.venv` or `.work`, skips binaries and files over 1.5 MB, and never prints a secret value - a matched credential is reported redacted with its length. Its `.gitignore` handling is a line match, not git's full grammar: when the answer matters, confirm with `git check-ignore -v <path>` and record that output.

## Live controls - the half a snapshot cannot decide

These nine rows are required in the register for every target, and `not-applicable` needs a reason that names what does not exist here. The gate checks the shape of each row; it cannot prove the output came from the named host, and the report labels every such row **unreplayed**.

| Control | What it proves | Evidence the row needs |
|---|---|---|
| `LC-BASELINE` | The pre-change state was captured before any change | `templates/CONTROL-BASELINE.md` filled; identity lines and a dated observation |
| `LC-LISTENERS` | Every listening socket has a named consumer | `ss -tulpn` / `Get-NetTCPConnection -State Listen` output, each line justified |
| `LC-FIREWALL` | Every layer that can admit traffic was enumerated **and blocked something** | the per-layer list plus the refused attempt (`negative_test` is required) |
| `LC-IDENTITY` | Standing admin reduced, break-glass path named, owned and monitored | group membership before and after, and the emergency path |
| `LC-MFA` | MFA is enforced, not configured | a login attempt without the second factor was made and refused |
| `LC-AUDITLOG` | Auth and privilege events reach an off-host sink | the event generated **and observed arriving** at the sink |
| `LC-RECOVERY` | A backup was restored, not merely configured | a file restored and a hash match |
| `LC-ROLLBACK` | Every change can be reversed, and nothing broke | `templates/CHANGE-PLAN.md` per change, the smoke suite result |
| `LC-DRIFT` | The hardened state is what the next build launches | the image/template/IaC change, and the running digest matching the reviewed one |

`read_from` is `effective` or `file`. `file` is rejected without `effective_command`, because a config file and the running service disagree whenever cloud-init, a container entrypoint or a config-management run rewrites it on boot. That is the difference between "I disabled it" and "it is disabled".

## Phase 1 - Baseline before touching anything

1. Fill `templates/CONTROL-BASELINE.md` on the target: OS and kernel, image digest, cloud account and region, listening set, every firewall layer, identities and privileged groups, credential material on disk, scheduled work, effective `sshd`, audit, backup and last restore.
2. Duplicate the identity block and lines 1, 2, 3 and 13 into the register **before** the first change. After the first restart the before state is gone; a baseline captured afterwards cannot prove anything moved.
3. Name every layer that can admit traffic - host firewall, cloud security group, load balancer listener, CDN origin, Kubernetes NetworkPolicy. A host firewall while the security group publishes the port is not a control.
4. Record the shell with every observation. An empty result from a command that did not run is not evidence, and "no listeners" is the most dangerous false pass in this skill.
5. If the target is a repository with no reachable deployment, say so and read the next section. Do not invent live evidence.

`EVIDENCE:` `.work/<run>/out/control-baseline.md` (from the template), its rows transcribed into `docs/security/hardening-register.json`, and the gate's exit code from `-Verify`.

## Phase 2 - Identity, privilege and credentials

1. Enumerate privileged accounts and standing admin; replace standing rights with time-bound elevation ([NIST SP 800-53](https://csrc.nist.gov/pubs/sp/800/53/r5/upd1/final) AC-6). Keep one documented break-glass path; removing every admin path makes the next incident undebuggable.
2. Enforce MFA on every administrative path and prove it by attempting a login without the second factor and capturing the refusal. A policy page is not a control.
3. Find credential material: run the gate's `SEC-*` rules, then `git log --all --oneline -- .env id_rsa '*.pem'` for what history still holds. Record that command and its output as a manual row (`"source": "manual"`, with `command`).
4. Rotate rather than rewrite: issue the new credential, deploy it, **then revoke the old one and confirm the old one no longer authenticates**. Record the revocation check, never the secret value.
5. Move secrets to a manager or an injected environment. Nothing may be baked into an image layer: layers are readable by anyone who can pull the image ([OWASP Secrets Management](https://cheatsheetseries.owasp.org/cheatsheets/Secrets_Management_Cheat_Sheet.html)).
6. Replace long-lived keys with federated identity where the platform supports it, and scope the OIDC trust to this repository and ref (`CIC-OIDC-UNSCOPED` is the failure it prevents).

`EVIDENCE:` the register rows for every `SEC-*` and `CIC-OIDC-*` finding, `LC-MFA`, `LC-IDENTITY`, and `git log --all` output appended to `.work/<run>/out/credentials-history.txt`.

## Phase 3 - Exposure, transport and runtime

1. Reduce the listening set: every socket in `ss -tulpn` has a named consumer and a reason. Bind administrative interfaces to loopback or a private network.
2. Prove the firewall blocks: from an allowed but unprivileged position, attempt a port that should be denied and record the refusal in `LC-FIREWALL.negative_test`. A rule that has never refused anything may not be loaded.
3. Verify TLS on the live endpoint, not in the config: `openssl s_client -connect HOST:443 -servername HOST < /dev/null` in bash (in PowerShell, `"Q" | openssl s_client ... -servername HOST` - the pipe closes stdin). Check protocol, cipher, chain, expiry and hostname. Then repeat it between the tiers: TLS terminated at the load balancer with cleartext traffic to the database passes a public-endpoint check and fails the control.
4. Fix the runtime before the manifest: numeric non-root `USER` in the final image stage, `cap_drop: ALL`, `read_only: true`, `no-new-privileges`, no host namespace, no runtime socket. The manifest cannot grant less than the image allows.
5. Confirm the running digest matches the reviewed image, and that the hardened template is what the autoscaler launches - not only what is running now.
6. Never disable certificate verification to make a service start (`TLS-VERIFY-OFF`). An unauthenticated peer makes every token and credential on that channel interceptable.

`EVIDENCE:` post-change `ss -tulpn` / `Get-NetTCPConnection` output, the `openssl s_client` transcript, the register rows for `CTR-*`, `TLS-*`, `HOST-*`, and the running digest list.

## Phase 4 - Pipeline trust and secret handling

1. Decide where each job runs and what it can reach. A self-hosted runner on a repository that accepts external pull requests is remote code execution as the runner's user (`CIC-SELFHOSTED`).
2. Check that no step prints a secret (`CIC-SECRET-PRINT`). Masking hides a value in the log it was masked in; it does not stop the value being written to a file, an artifact or an error message.
3. Verify the runner's identity is not shared across trust levels: separate runner groups, separate credentials, and no long-lived cloud key on a box that builds untrusted code.
4. Read the OIDC trust policy, not the caller: the `sub` condition is what limits which repository, branch or environment may assume the role (`CIC-OIDC-UNSCOPED`).
5. Confirm the pipeline token and the cloud role are scoped per job, and that production deploys require an environment gate rather than a branch push.
6. Action pinning, trigger selection and the workflow `permissions:` block belong to `senior-supply-chain-audit`. Record the handoff; do not duplicate its rules here.

`EVIDENCE:` the register rows for every `CIC-*` finding, the trust-policy file path, and the runner inventory (a named runner, its scope and whether it is ephemeral).

## Phase 5 - Prove, recover, sustain

1. Run the smoke or contract suite after every change and record the result in `LC-ROLLBACK`. A hardening change that broke a user path is not a hardening change.
2. Restore a file from a backup and compare the hash (`LC-RECOVERY`). An untested backup is a hypothesis; it fails on key mismatch or missing permission exactly when it is needed.
3. Close each finding with a disposition: `fix` (only when the rescan no longer reports it), `accept` (owner, compensating control, unexpired date), or `false-positive` (the check that cleared it).
4. Encode every change where the next build reads it - IaC, image build, template - not only on the running host, and verify the running artifact matches.
5. Re-run the gate after any base-image, OS or platform upgrade; a baseline is version-specific.
6. Generate the report with the gate, never by hand: `.work/<run>/out/hardening-report.md` is produced from the register, so it cannot claim a control the register does not carry.

`EVIDENCE:` `.work/<run>/out/hardening-gate-result.json`, `.work/<run>/out/hardening-report.md`, the smoke suite output, and exit 0 from `-Verify`.

## Snapshot-only runs

A repository review with no reachable deployment is a legitimate, limited run: the nine live controls are recorded as `not-applicable`, each with a reason naming what does not exist here (no deployed host was provided; the target is a source tree). The claim that may then be made is **"the repository's configuration surface passes the gate"** - never "the system is hardened". The generated report shows the exclusions, so a reviewer can see the difference.

If the owner asked to harden a running system and you have no access to it, that is case 4 below: stop and say so. Do not convert an access problem into a repository review and call it done.

## Kill the default

- A hardening report without `hardening-register.json` and a recorded exit code is **not** a report. Delete it or convert every claim into a register row.
- No finding is closed by a sentence. `fix` is valid only when the rescan no longer reports it; the gate exits 1 on a claimed fix it can still see (`V-FIND-FIXED-PRESENT`).
- "Verified" means the live-control row names a command, a shell, how it was read and the output. A prose assertion, a screenshot of a dashboard, or "confirmed by the platform team" is not a row.
- A control read from a file is not verified when an effective read exists (`V-LIVE-EFFECTIVE`).
- Severity is not editable: the catalogue in the script owns it, and a re-tagged row fails (`V-SEVERITY`).
- `TODO`, `TBD`, `unknown`, `n/a` and empty fields are refused, not read as answers. If you do not know, the row stays unevidenced and the gate stays red.
- If the gate cannot run, the report says `NOT CHECKED` and stops. It does not degrade into advice.

## Stop conditions - stop, do not guess

1. **The target is not the system the owner named**, or it lies outside the workspace. Stop; do not scan a directory you were not pointed at.
2. **A secret value was found.** Never paste it anywhere: report the variable or path and `<redacted, N chars>`. Rotate first, then continue the review. If rotation needs an account you do not hold, stop and say which account.
3. **No baseline exists and the change already ran.** The before state is gone. Record `unverified` for that control rather than reconstructing it from memory, and say which evidence was destroyed.
4. **Live access is unavailable.** Mark the control `unverified` and stop. Do not claim hardening from a snapshot; see "Snapshot-only runs" for the one claim a snapshot supports.
5. **The gate exits 2.** The command, the path or an argument is wrong. Fix the command; a usage error is never a pass.
6. **A change would remove the last administrator path.** Stop. A monitored break-glass path must exist first.
7. **A rollback cannot be written as a runnable command.** Stop before applying; an irreversible hardening change needs a window and an owner's decision, not a footnote.
8. **A backup is the only recovery path and it has never been restored.** `LC-RECOVERY` cannot be `verified`; do not remove or rotate anything that depends on it.
9. **A control has never blocked a known-bad input.** Mark it unverified and run the negative test. A policy that has never refused anything may not be loaded.
10. **A finding has no owner.** Stop at the disposition step; do not invent one. An unowned finding is an open risk.

## Definition of done

- The scan ran against the named target and its exit code is recorded.
- Every finding has a disposition, an owner and a note; every `fix` is absent from the rescan; every `accept` has a control and an unexpired date; the verifier exits 0.
- All nine live controls are `verified` or `not-applicable` with a reason; no `verified` row was read from a file without an effective command.
- Every claimed control was re-read from the live system after the change, from effective configuration.
- The smoke suite passed after the last change, and every change has a runnable rollback command.
- The report was generated by the gate and its result matches the exit code.

## Required artefacts

| Artefact | Path | Produced by | Checked by |
|---|---|---|---|
| Scan result | `.work/<run>/out/hardening-gate-result.json` | `hardening-gate.ps1` | its own `result` / `exit_code` |
| Generated report | `.work/<run>/out/hardening-report.md` | `hardening-gate.ps1` | regenerated, never authored |
| Register | `docs/security/hardening-register.json` (or `-Register <path>`) | `-InitRegister`, then a person | `-Verify` |
| Baseline sheet | `.work/<run>/out/control-baseline.md` | `templates/CONTROL-BASELINE.md` | rows transcribed into `LC-BASELINE` |
| Change plan | `.work/<run>/out/change-plan.md` | `templates/CHANGE-PLAN.md` | rollback + result transcribed into `LC-ROLLBACK` |
| Credential history | `.work/<run>/out/credentials-history.txt` | `git log --all --oneline -- <paths>` | manual register row with its `command` |

## Prove the gate still fails

`scripts/selftest.ps1` runs the gate against the bundled fixtures and crafted registers: one clean fixture, five failing fixtures, a rule-coverage assertion, seven register-state cases, seven finding-disposition cases (a claimed fix still present, the same fix once gone, accept without expiry, an expired accept, a `TODO`, and a severity downgrade) and two usage cases. It exits 0 only when every case matches its expected exit code.

```powershell
pwsh -NoProfile -File "$SKILL\scripts\selftest.ps1" -OutDir ".work/<run>/out/selftest"
# exit 0 = 23/23 cases and 30/30 rules exercised; exit 1 = the gate or the verifier regressed
```

The fixtures are `scripts/fixtures/pass/minimal` (clean) and `fail/{single,secrets,container,ci-oidc,exposure}`. Every rule in the catalogue must fire in at least one fixture; a rule with no fixture fails the coverage case, because an untested rule is a rule that may not work. Run the selftest after editing the scanner.

## Unverified in this skill's own text

These were **not** executed on the host that wrote this revision. Confirm the flags or the presence of the tool before quoting them:

- `pwsh` is not installed on the authoring host (`Get-Command pwsh` returned nothing); both scripts were exercised under Windows PowerShell 5.1 (`$PSVersionTable.PSVersion` = 5.1.26100). They are written to run on both.
- `sshd -T`, `nginx -T`, `auditctl -l`, `ss`, `nft`, `ufw`, `oscap`, `lynis`, `cis-cat`, `kube-bench`, `kubectl`, `docker inspect`: standard, but not run here. `sshd -T` on the Win32-OpenSSH port is version-dependent - confirm with `sshd -?` first.
- Cloud inventory commands (`aws iam list-users`, `gcloud projects get-iam-policy`, `az role assignment list`): not run here; they need credentials and will fail closed without them. A failed cloud call is `unverified`, never "no findings".
- `gh repo view --json visibility` and the branch-protection API: not run here.
- The failure modes this skill prevents are stated as checks in the rule map, the live controls, the phases and the stop conditions; none is repeated here as a list.

## Sink retention

The kept report goes to `docs/security/` in the project tree. The files under `.work/<run>/out/` are regenerable drafts from `docs/security/hardening-register.json`, and the successor sweep removes them with the finished run.

## Sources

- [CIS Benchmarks](https://www.cisecurity.org/cis-benchmarks) - the check / remediation / audit structure this skill follows.
- [CIS Controls](https://www.cisecurity.org/controls) - prioritised safeguards; the list is the [18 CIS Critical Security Controls](https://www.cisecurity.org/controls/cis-controls-list).
- [NIST SP 800-53 Rev. 5](https://csrc.nist.gov/pubs/sp/800/53/r5/upd1/final) - AC-2, AC-6, SC-7, AU and CM control families used above.
- [NIST SP 800-190](https://csrc.nist.gov/pubs/sp/800/190/final) - container image, registry, orchestrator and host hardening.
- [NIST SP 800-218, SSDF](https://csrc.nist.gov/pubs/sp/800/218/final) - configuration management and protective technology practices.
- [RFC 8996](https://www.rfc-editor.org/rfc/rfc8996.html) - deprecation of TLS 1.0 and TLS 1.1, the basis for requiring 1.2+.
- [OWASP Secrets Management Cheat Sheet](https://cheatsheetseries.owasp.org/cheatsheets/Secrets_Management_Cheat_Sheet.html) - storage, rotation, revocation and injection.
- [OWASP Cheat Sheet Series](https://cheatsheetseries.owasp.org/) - transport and configuration guidance.
- [OWASP ASVS](https://owasp.org/www-project-application-security-verification-standard/) - the verification levels an application hardening claim is measured against.
- [AWS Well-Architected Framework - Security Pillar](https://aws.amazon.com/architecture/well-architected/) - identity, detection and infrastructure protection in a cloud account.
- [12-Factor App](https://12factor.net/) - config in the environment, disposability, and the build/release/run split that makes a baked secret a design error.
