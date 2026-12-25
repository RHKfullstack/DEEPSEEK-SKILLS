---
name: windows-vm-studio
description: Use when repeated clean captures of real Windows are needed, when the host must never be touched, or when a capture must be re-shootable. Ships a capture record checked against the file - measured image, its hash, a snapshot, and a guest with no owner data.
---

# Windows VM Studio

**A take does not exist until `Test-CaptureRecord.ps1` exits 0.** The VM is only how you get a clean,
re-shootable Windows desktop without touching the owner's session; the deliverable is the capture *and*
the record that proves it — image hash, snapshot, measured resolution, input timeline, guest-state dump,
exact commands, secret scan. A paragraph is not a take.

## 0. What this owns, and what it does not

| Owns | Does not own — point at the owner |
|---|---|
| The guest (create, equip, snapshot, power off), the capture, the input timeline, `capture-record.json`, the two gates | Compositor, fps target, delivery format → `ad-video-engineering` |
| The guest-cleanliness laws (clipboard, drag-and-drop, NIC, shared folder) | Sink location, deletion, backup retention → `organizer` |
| The literal command list that reproduces the route | Plan, parts, evidence log → `plannable` |
| How a capture is proven, not how it is edited | Editing a take at all — re-shoot instead |

## 1. Probe the host, never assume it

Run these first and keep the real output; each line is an observation with a date, not a rule about every
host. The "observed" column is this fleet's audit host, probed 2026-12-10 — **re-probe every run and put
the result in the record**.

| Probe | Observed 2026-12-10 | What you do with it |
|---|---|---|
| `$PSVersionTable.PSVersion` | `5.1.26100.9818`, Desktop | `pwsh` is absent here: every script in this skill runs under `powershell.exe`. Do not write `pwsh` into a command |
| `Get-Command VBoxManage` | **nothing** | The binary being installed does not mean it is on PATH — go to the next row |
| `Test-Path '%ProgramFiles%\Oracle\VirtualBox\VBoxManage.exe'` | `True` | Resolve by path into `$vbox` and use `& $vbox …` everywhere |
| `& $vbox --version` | `7.2.20r175154` | Goes into `guest.vbox_version` |
| `& $vbox list hostinfo` | `Processor supports HW virtualization: yes` / `nested HW virtualization: no` | **This is the virtualization verdict.** `systeminfo`/WMI says `VirtualizationFirmwareEnabled=False` whenever a hypervisor is running, and stopping on that field aborts a machine that works |
| `& $vbox list ostypes` | includes `Windows11_64` | The gate checks your `ostype` against this list |
| `Get-PSDrive C` | — | Write free bytes down; compare with ISO length + VM disk size |
| `Get-Command Get-VM` | nothing (Hyper-V module: 0 cmdlets) | Hyper-V route: record `unavailable`, do not assume it exists |
| `Get-Command qemu-system-x86_64` | nothing | QEMU route: same |
| `Get-Command ffmpeg, ffprobe` | both present | Needed for a video take |

PowerShell 5.1 note: `pwsh` is a different binary that may not exist. Ship and run `.ps1` under
`powershell.exe -NoProfile -ExecutionPolicy Bypass -File`.

## 2. Where the pieces live

- **Run sink**: `.work/<YYYY-MM-DD>-<slug>/` — `organizer` owns the rule. Takes under `raw/`, gate output
  under `logs/`, the credential under `secrets/`, and nothing at the repository root.
- **VM home** (`vm_home`): an **absolute path the owner names**. The guest disk you allocate (tens of GB)
  is durable tool state, so it never lives in the disposable sink — a sink sweep would reclaim the machine
  you spent an hour building. **If the owner has not named a path, STOP and ask for one.** That is the only
  question this skill asks; it is a decision nobody else can make.
- **Credential**: written to `<sink>/secrets/credential.txt`, referenced **by path only** in every
  message, log and record. Never the value, not even masked.
- **Exchange folder**: at most one host path shared with the guest, and it lives under the sink.

## 3. The route — flags verified against the installed binary

Every line below was checked against `VBoxManage` usage on `7.2.20r175154`. Placeholders exist in this
document so the reader can see the shape; the gate **rejects** them in a record (`E003`). Fill in the real
name before you run anything.

```powershell
# 0. The two paths the run needs: the owner's VM home, and the ISO in the sink.
$vmHome  = 'C:\VMs'                        # absolute path the OWNER named - not the sink
$isoPath = '<sink>\raw\win11-eval.iso'     # re-downloadable input, so the sink owns it

# 1. Resolve the binary by path, then prove it.
$vbox = '%ProgramFiles%\Oracle\VirtualBox\VBoxManage.exe'
if (-not (Test-Path -LiteralPath $vbox)) { $vbox = (Get-Command VBoxManage -ErrorAction SilentlyContinue).Source }
if (-not $vbox) { throw 'STOP: VBoxManage not found. Hand the install step to the owner; do not install it yourself.' }
& $vbox --version
& $vbox list hostinfo          # verdict: "Processor supports HW virtualization: yes"

# 2. Create, then create the controller (createvm does NOT create one).
& $vbox createvm --name winstudio-01 --ostype Windows11_64 --basefolder $vmHome --register
& $vbox storagectl winstudio-01 --name SATA --add=sata --controller=IntelAhci

# 3. Configure — option names from this binary's own usage text.
& $vbox modifyvm winstudio-01 --memory 8192 --cpus 8 --vram 256 `
  --graphicscontroller=vboxsvga --firmware=efi --tpm-type=2.0 --nic1=nat `
  --audio-driver=none --audio-enabled=off --clipboard-mode=disabled --drag-and-drop=disabled --nested-hw-virt=off

# 4. Attach the install media and run the unattended install.
& $vbox storageattach winstudio-01 --storagectl SATA --port 1 --device 0 --type dvddrive --medium $isoPath
& $vbox unattended install winstudio-01 --iso=$isoPath --user=studio `
  --user-password-file="<sink>\secrets\credential.txt" --full-user-name=Studio --install-additions --start-vm=headless
```

`--drag-and-drop=` is the one value in that block whose allowed list the usage text truncates; if it errors,
run `& $vbox modifyvm` and use the value printed there, then record the command you used in
`guest.laws.drag_and_drop.cmd`. The gate checks the law either way.

**Flags that are wrong and must not be copied** (each one was a real line before the 1.1.0 audit):

| Wrong | Right | Why it fails |
|---|---|---|
| `VBoxManage …` (bare) | `& $vbox …` | Not on PATH on this fleet: `CommandNotFoundException` on every line |
| `--password=<pass>` | `--user-password-file=<file>` | `unattended install` has no `--password` |
| `--start-headless` | `--start-vm=headless` | Same usage text: `--start-vm=session-type` |
| `--tpm2 on` | `--tpm-type=2.0` | `modifyvm` usage: `--tpm-type= none \| 1.2 \| 2.0` |
| `--audio none` | `--audio-driver=none --audio-enabled=off` | No `--audio` option exists |
| `acpiencem` | `acpipowerbutton` | `controlvm` usage lists only `acpipowerbutton` / `acpisleepbutton` |
| attach to `"SATA"` with no `storagectl` | `storagectl --name SATA --add=sata` first | `createvm` creates no controller |

**Boot without watching**: nothing appears on the owner's screen. Poll progress into the sink —
`& $vbox controlvm <vm> screenshotpng "<sink>\raw\boot\poll-NN.png"` — and treat several **black** frames
during installer reboots as normal. The first frame showing the desktop is the one that proves the boot.

**Equip**: Guest Additions from the installed ISO (present at
`%ProgramFiles%\Oracle\VirtualBox\VBoxGuestAdditions.iso` on this fleet, 53,151,744 B — verify before
mounting), the resolution you will actually capture at, the single exchange folder, the in-guest agent
(a scheduled task that polls for `<job>.ps1` and writes `<job>.done`/`.err`/`.log`), the apps, then
`& $vbox snapshot <vm> take <name>`. **The snapshot is the re-shoot**: restore it before every take, so two
takes of one scene run on identical state.

**Per take**: `snapshot restore` → capture into `raw/` → three stills read (first, middle, last) → the
input timeline written **at capture time** (it cannot be recovered from pixels) → secret scan → gate.

**Close**: `& $vbox controlvm <vm> acpipowerbutton`, then `& $vbox showvminfo <vm> --machinereadable`
must show `VMState="poweroff"`. The VM is a tool that boots in one command; leave it off.

## 4. The record — what the gate reads

Work through `templates/SHOOT-CHECKLIST.md` as you go: a row you cannot fill is an `unverified[]` entry, not
a blank. Then write `capture-record.json` from `templates/capture-record.template.json`, fill every
`__FILL__` from an observation, and keep the artefacts it names. The schema is in the template; the laws
are here:

| `guest.laws` key | Allowed value | The artefact behind it |
|---|---|---|
| `clipboard` | `disabled` | the literal command that read it, containing the real VM name |
| `drag_and_drop` | `disabled` | same |
| `nic1` | `nat` / `natnetwork` / `none` — never bridged onto the owner's LAN | same |
| `shared_hostpaths` | 0 or 1 path, and it must be under the sink | the path must exist |
| `snapshot` | the snapshot restored before this take, matching `guest.snapshot` | `VBoxManage snapshot <vm> list` |

A fresh guest has no owner data only if those five are true. That is why they are record fields and not
sentences: `E009` fires on a bidirectional clipboard, a bridged NIC, or a shared folder pointing at the
owner's real project.

## 5. The gates

```powershell
# The capture gate: record + every artefact it names.
powershell -NoProfile -ExecutionPolicy Bypass -File scripts\Test-CaptureRecord.ps1 -RecordPath <record.json>
# The leak gate: proves the stored credential never reached a log or a report.
powershell -NoProfile -ExecutionPolicy Bypass -File scripts\Test-NoSecretLeak.ps1 `
  -CredentialFile "<sink>\secrets\credential.txt" -ScanRoot "<sink>"
# Prove the gates themselves still work (2 passing fixtures, 4 failing, 2 leak fixtures).
powershell -NoProfile -ExecutionPolicy Bypass -File scripts\Test-CaptureRecord.ps1 -SelfTest
powershell -NoProfile -ExecutionPolicy Bypass -File scripts\Test-NoSecretLeak.ps1 -SelfTest
```

Exit `0` proven, `1` rejected, `2` unusable arguments. `Test-CaptureRecord.ps1` exits `1` when a record is
missing or unparseable too — there is no "probably fine" path.

The fixtures are generated by `scripts\fixtures\Initialize-Fixtures.ps1`, and each failing fixture breaks
exactly one rule, so a red gate can be attributed rather than argued with.

| Code | Rejected because |
|---|---|
| `E002` | a required field is missing or empty |
| `E003` | a field or command is still the template (`<vm>`, `TODO`, `__FILL__`) — the anti-default check |
| `E004` | wrong type or not an allowed value (e.g. `ostype` not in `list ostypes`) |
| `E005` | an artefact the record names does not exist |
| `E006` | a SHA-256 does not match the file on disk |
| `E007` | the pixels disagree with the claim (PNG IHDR or the ffprobe capture) |
| `E008` | an artefact is outside the run sink, or `vm_home` is inside it |
| `E009` | a guest law is violated (clipboard, drag-and-drop, NIC, shared folder), `state_after` is not `poweroff`, or the guest-state capture is a different VM |
| `E010` | the secret scan claims hits, scanned fewer frames than it verified, or names no scanned path |
| `E011` | the timeline does not re-derive (count, monotonic `t`, first/last), or a listed action has no event within 0.25 s |
| `E012` | an `unverified` entry has no command that would settle it |
| `E013` | the ISO probe capture has no HTTP 200, no matching `Content-Length`, or an on-disk ISO whose length disagrees with the probe |
| `E014` | host evidence is incomplete: no idle probe (or a non-zero exit), `files_written_outside_sink` ≠ 0, or `interaction`/`windows_restored` disagree |

## 6. The free, official Windows image

`https://go.microsoft.com/fwlink/?linkid=2382600` — the Microsoft Evaluation Center link. Probed
**2026-12-09T18:00:36Z**: `302` → `200`, `Content-Length: 8225329152`, payload
`26300.9457.260913-1737.26h2_ge_release_svc_refresh_CLIENTENTERPRISEEVAL_OEMRET_x64FRE_en-us.iso`.

The link rotates its payload name and the evaluation build expires, so **re-probe every run** and save the
output:

```powershell
& curl.exe -sS -I -L '<url>' | Set-Content "<sink>\raw\iso-head.txt"
```

That file becomes `image.head_capture`; its `Content-Length` becomes `image.content_length`; the time you
ran it becomes `image.verified_at`. A remembered URL or a remembered size is not evidence.

## 7. Stop conditions

The run stops and reports — with the reason and the command that would unblock it — when:

1. **The owner has not named an absolute `vm_home`.** Do not put the VM disk in the sink to "keep moving".
2. **Free space is below ISO length + VM disk size.** `Get-PSDrive C`: write both numbers down.
3. **`list hostinfo` does not report `Processor supports HW virtualization: yes`.** Firmware settings,
   Hyper-V and VBS are the owner's machine to change — hand them the finding, never change it yourself.
4. **Two consecutive boots fail.** Collect the `VBox.log` path, report it, stop. One reset is a retry; a
   third attempt is guessing.
5. **The owner starts using the host during a take.** Stop input immediately and re-shoot later. The host
   session is sacred: poll the idle probe before each take (below), and never move the host's mouse.
6. **`Test-NoSecretLeak.ps1` exits 1, or `secret_scan.hits > 0`.** Purge every copy (build frames, audit
   stills, logs), tell the owner to rotate the credential, and keep the masked finding in the record.
7. **A field cannot be filled from an observation.** It goes into `unverified[]` with the exact command
   that would settle it. Inventing a value is the one thing that makes the whole record worthless.

Idle probe (PowerShell 5.1, tested on this fleet — prints `idle_seconds: 43.9`):

```powershell
Add-Type -TypeDefinition @'
using System; using System.Runtime.InteropServices;
public static class IdleProbe {
  [StructLayout(LayoutKind.Sequential)] public struct LASTINPUTINFO { public uint cbSize; public uint dwTime; }
  [DllImport("user32.dll")] public static extern bool GetLastInputInfo(ref LASTINPUTINFO plii);
  [DllImport("kernel32.dll")] public static extern uint GetTickCount();
  public static uint IdleMs() { LASTINPUTINFO l = new LASTINPUTINFO(); l.cbSize = (uint)Marshal.SizeOf(l);
    if (!GetLastInputInfo(ref l)) return 0xFFFFFFFF; return GetTickCount() - l.dwTime; } }
'@
"idle_seconds: " + [Math]::Round([IdleProbe]::IdleMs() / 1000, 1)
```

## 8. Unverified in this upgrade — carry the command, not the claim

| Claim | Status | Command that settles it |
|---|---|---|
| A VM actually boots on this host while a hypervisor is running | unverified (creating a VM modifies the host) | `& $vbox createvm --name probe --ostype Windows11_64 --register; & $vbox startvm probe --type headless` then `showvminfo probe` |
| Exact `showvminfo --machinereadable` key names for `clipboard` / `draganddrop` | unverified (no registered VM here) | `& $vbox showvminfo <vm> --machinereadable \| Select-String 'clipboard\|draganddrop'` |
| Allowed values for `--drag-and-drop=` | partially verified (option exists, value list truncated in usage) | `& $vbox modifyvm` usage line, then `showvminfo` to confirm the effect |
| In-guest capture rate of `ffmpeg -f gdigrab -draw_mouse 0` | unverified (needs a guest) | `ffprobe -v error -select_streams v:0 -show_entries stream=r_frame_rate -of default=nw=1 <take>.mp4` |
| `2560x1440` is offered after Guest Additions | unverified (needs a guest) | in-guest `Get-DisplayResolution`, or read the IHDR of a `controlvm screenshotpng` still |
| Chrome's omnibox predictors are files in the profile dir | **wrong shape**: they are tables inside `<profile>\History` (SQLite) | in-guest `sqlite3 "<profile>\History" ".tables"` |
| Hyper-V route (`New-VM`), QEMU route | unverified here (module: 0 cmdlets, no qemu binary) | `Get-Command Get-VM`, `Get-Command qemu-system-x86_64` on the target host |
| VMware Workstation licensing | not stated here on purpose — a licence claim must be read from the vendor at the time of use | vendor page; the owner decides |

Guests are throwaway, so `ConsentPromptBehaviorAdmin=0` inside the guest is acceptable — but the host's
rules always apply, and the guest stays on NAT with no host credentials and no shared folder outside the
sink.

## 9. Definition of done — artefacts, not adjectives

- `capture-record.json` exists, and `Test-CaptureRecord.ps1` exits **0** on it.
- `Test-NoSecretLeak.ps1` exits **0** over the sink.
- Every take names: output file + SHA-256, measured pixels, three stills, a timeline whose actions match,
  the snapshot restored before it, and the secret-scan counts.
- `guest.laws` all at their allowed values, `state_after` = `poweroff`, `VMState="poweroff"` observed.
- `host.files_written_outside_sink` = 0; `host.vm_home` is the owner's path, outside the sink.
- Every unproven claim sits in `unverified[]` with its settle command.

## 10. Anti-default table — the default, and what rejects it

| Default | Rejected by |
|---|---|
| Copy the recipe with `<vm>`/`<iso>` left in | `E003` on `commands[]` and on every `guest.laws.*.cmd` that does not name the real VM |
| "Captured at 2560x1440" without measuring | `E007`: the PNG IHDR or the ffprobe capture must agree |
| "Host untouched", no evidence | `E014`: the idle probe needs its command, its output and exit 0 |
| "No secrets in frame" as a sentence | `E010` + the leak gate over the sink |
| Re-shooting "from memory" on a changed desktop | `guest.snapshot` + `guest.laws.snapshot`; restore before every take |
| A shared folder pointing at the real project | `E009`: every shared host path must live under the sink |
| Leaving the VM running "for later" | `E009`: `state_after` must be `poweroff` |
| Trusting a remembered download URL | `E013`: the saved probe must contain `200` and the matching `Content-Length` |
| Reporting done with the gate red | this file's first line |

## Sink retention

The ISO is downloaded once to a path outside the sinks (for example `<project>\tools\win11-eval.iso`) and reused by later runs. A run that still owns a live VM, its password file or its shared folder is pinned with an empty `.keep` file in the run directory, and the take and its record are copied out of the sink before the VM is torn down.

## Sources

- Local binary, this fleet: `%ProgramFiles%\Oracle\VirtualBox\VBoxManage.exe` `7.2.20r175154` — every
  option name in §3 was read from its own `--help`/usage output on 2026-12-10.
- Microsoft Evaluation Center link `go.microsoft.com/fwlink/?linkid=2382600` — probed live
  2026-12-09T18:00:36Z (HTTP 200, `Content-Length: 8225329152`).
- Oracle VirtualBox manual (unattended install, headless operation, snapshots): https://www.virtualbox.org/manual/
- Sink, retention and deletion rules: the `organizer` skill. Capture/delivery standard: `ad-video-engineering`.
