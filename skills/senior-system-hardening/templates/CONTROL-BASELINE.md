# Control baseline - pre-change evidence

Fill this **before the first change**, on the target itself. Its job is to make the "before" state a
fact, because after the first `systemctl restart` the before state is gone forever.

- Working sheet: `.work/<run>/out/control-baseline.md` (a draft; the run sink, not the repository).
- The record: the fields you transcribe into `LC-BASELINE.observed` and the per-control rows of
  `docs/security/hardening-register.json`. **The register is what the gate checks. A filled sheet
  with an empty register row fails the gate.**
- Never paste a secret value here. Redact it as `<redacted, N chars>` and name the store it lives in.

## 1. Asset identity

| Field | Value | How observed |
|---|---|---|
| Asset | | hostname / cluster / repo / account |
| Environment | | prod / staging / dev |
| OS and kernel | | `uname -a` or `Get-ComputerInfo` |
| Image / AMI / template id and digest | | `docker image inspect --format '{{index .RepoDigests 0}}'` / cloud console id |
| Cloud account and region | | `aws sts get-caller-identity` / `gcloud config get-value project` / `az account show` |
| Deployed revision | | `git rev-parse HEAD` in the deployed tree |
| Captured at (UTC) | | `Get-Date -Format o` / `date -Is` |
| Captured by | | a person's name, not a role |

## 2. Command rows

One row per observation. Record the shell that produced it: a GNU `ss` pipeline is not a PowerShell
pipeline, and an empty output from the wrong shell reads as "nothing listening", which is the most
dangerous false pass in this file.

| # | Layer | Command | Shell | Observed (first line, verbatim) | At |
|---|---|---|---|---|---|
| 1 | OS and kernel | `uname -a` | bash | | |
| 1w | OS and kernel (Windows) | `Get-ComputerInfo \| Select-Object WindowsProductName,WindowsVersion,OsHardwareAbstractionLayer` | powershell | | |
| 2 | Listening sockets | `ss -tulpn` | bash | | |
| 2w | Listening sockets (Windows) | `Get-NetTCPConnection -State Listen \| Sort-Object LocalPort` | powershell | | |
| 3 | Host firewall | `iptables -S` / `nft list ruleset` / `ufw status verbose` | bash | | |
| 3w | Host firewall (Windows) | `Get-NetFirewallProfile \| Select-Object Name,Enabled,DefaultInboundAction` | powershell | | |
| 4 | Perimeter layers | security group / LB listener / CDN origin list (name each layer) | cloud cli | | |
| 5 | Identities and groups | `getent passwd`, `getent group sudo wheel docker` | bash | | |
| 5w | Identities and groups (Windows) | `Get-LocalGroupMember -Group Administrators` | powershell | | |
| 6 | Privileged cloud principals | `aws iam list-users --query 'Users[].UserName'` / `gcloud projects get-iam-policy <id>` | cloud cli | | |
| 7 | Credential material on disk | `sudo find / -xdev \( -name '*.pem' -o -name 'id_*' -o -name '.env' \) 2>/dev/null` | bash | | |
| 8 | Scheduled work | `crontab -l`, `systemctl list-timers` | bash | | |
| 8w | Scheduled work (Windows) | `Get-ScheduledTask \| Where-Object State -ne Disabled` | powershell | | |
| 9 | Effective sshd config | `sshd -T` (the running effective config, not the file) | bash | | |
| 10 | Container runtime | `docker ps -q \| xargs docker inspect --format '{{.Id}} user={{.Config.User}} privileged={{.HostConfig.Privileged}}'` | bash | | |
| 11 | Workload security context | `kubectl get pods -A -o json` | bash | | |
| 12 | Audit logging | `auditctl -l`, `systemctl status auditd` | bash | | |
| 12w | Audit logging (Windows) | `wevtutil gl Security` | powershell | | |
| 13 | Backup job and last restore | backup tool status + the last restore drill record | any | | |
| 14 | Smoke suite | the project's own test command | any | | |

## 3. Which row feeds which register control

| Register control | Fed by rows | What makes it `verified` (not just answered) |
|---|---|---|
| `LC-BASELINE` | 1, 2, 3, 13 and the identity block | the identity lines are filled and dated **before** any change; the observed column has real output |
| `LC-LISTENERS` | 2 / 2w | every line has a named consumer and a justification, or the socket is closed |
| `LC-FIREWALL` | 3, 3w, 4 | every layer that can admit traffic is named, **and** a denied attempt was made and refused (`negative_test`) |
| `LC-IDENTITY` | 5, 5w, 6 | standing admin reduced, and the break-glass account is named, owned and monitored |
| `LC-MFA` | 5, 5w | a login attempt without the second factor was made and refused, with the transcript |
| `LC-AUDITLOG` | 12, 12w | an authentication event was generated and **observed arriving** at the off-host sink |
| `LC-RECOVERY` | 13 | a file was restored from a backup and its hash matched |
| `LC-ROLLBACK` | 14 + `CHANGE-PLAN.md` | every change has an exact rollback command, and the smoke suite ran after the change |
| `LC-DRIFT` | 1 | the hardened state is in the image/template/IaC the next build reads, and the running digest matches the reviewed one |

## 4. Complete when

- Every row has a shell and a verbatim first line of real output - not a summary of it.
- The three "dangerous empties" are explained rather than left blank: no listeners, no firewall
  rules, no privileged accounts. An empty result from a command that did not run is not evidence.
- Rows 1, 2, 3, 13 are duplicated into the register before the first change is applied.
- No secret value appears anywhere in the sheet: variable name plus `<redacted, N chars>` only.
