# Shoot checklist — windows-vm-studio

Fill this in as you go. Every row you cannot fill is a row you report as `unverified` with the command that
would settle it; an empty row that is silently skipped is the failure this file exists to prevent.

Sink for this run: `.work/<YYYY-MM-DD>-<slug>/` — record it here: ______________________
VM home chosen by the owner (absolute path): ______________________  ← **no take may start without this**

## A. Before the host is touched (all read-only)

| # | Command | Expected on a working host | Observed | Done |
|---|---|---|---|---|
| A1 | `$PSVersionTable.PSVersion` | `5.1.x` on this fleet. If `pwsh` is absent, everything here still runs under `powershell.exe` | | ☐ |
| A2 | `Get-Command VBoxManage -ErrorAction SilentlyContinue` | may be empty. Continue to A3 either way | | ☐ |
| A3 | `Test-Path 'C:\Program Files\Oracle\VirtualBox\VBoxManage.exe'` | `True` if VirtualBox is installed but not on PATH | | ☐ |
| A4 | `& 'C:\Program Files\Oracle\VirtualBox\VBoxManage.exe' --version` | `7.x` — the version goes into the record | | ☐ |
| A5 | `& <vbox> list hostinfo` | `Processor supports HW virtualization: yes` — **this is the virtualization verdict**, not `systeminfo` | | ☐ |
| A6 | `& <vbox> list ostypes` | contains the id you will pass (`Windows11_64`) | | ☐ |
| A7 | `Get-PSDrive C` | free bytes ≥ ISO length + VM disk size; write both numbers down | | ☐ |
| A8 | `Get-CimInstance Win32_OperatingSystem` | free RAM ≥ the guest's allocation | | ☐ |
| A9 | `Get-Command Get-VM -ErrorAction SilentlyContinue` | Hyper-V route only. Empty on this fleet → record Hyper-V as unavailable, do not assume | | ☐ |
| A10 | `Get-Command qemu-system-x86_64 -ErrorAction SilentlyContinue` | QEMU route only | | ☐ |
| A11 | `Get-Command ffmpeg, ffprobe` | needed for video takes | | ☐ |
| A12 | idle probe (SKILL.md §4) | `idle_seconds:` printed — proves the owner is away before anything starts | | ☐ |

Stop and report if A5 says `no`, if A7's free space is below the sum, or if A12 shows the owner active.

## B. Build the guest (each row records its own output)

| # | Step | Artefact it must leave |
|---|---|---|
| B1 | `createvm` + `storagectl` (a controller is **not** created by `createvm`) | the literal commands in the record's `commands` |
| B2 | ISO probed live: `curl.exe -I -L <url>` saved to the sink | `image.head_capture`, `content_length`, `verified_at` |
| B3 | `unattended install --start-vm=headless` | boot poll stills under `raw/boot/` |
| B4 | Guest Additions, NIC, resolution | `guest.resolution`, and a `controlvm screenshotpng` still |
| B5 | Exchange folder — the **only** host path shared with the guest, and it lives under the sink | `guest.laws.shared_hostpaths` |
| B6 | Clipboard / drag-and-drop off | `guest.laws.clipboard`, `guest.laws.drag_and_drop` |
| B7 | In-guest agent + heartbeat | one job executed end to end, `.done` marker kept |
| B8 | `VBoxManage snapshot <vm> take equipped` | `guest.snapshot`, `guest.laws.snapshot`, and the `showvminfo` capture |

## C. Per take

| # | Step | Artefact |
|---|---|---|
| C1 | `snapshot restore <vm> equipped` — the take starts from a known state every time | the restore output line, plus the snapshot name in the record |
| C2 | capture command targeting the sink (`-draw_mouse 0`) | `take.output` + `take.output_sha256` |
| C3 | read three stills: first, middle, last | `take.frames_dir`, `take.frames_verified` |
| C4 | timeline written **at capture time**, not reconstructed | `input_timeline` + `take.actions` |
| C5 | secret scan over the frames and the exchange folder | `secret_scan` |
| C6 | `Test-CaptureRecord.ps1 -RecordPath <record>` | exit `0` — anything else is a re-shoot |

## D. Close out

| # | Step | Artefact |
|---|---|---|
| D1 | `Test-NoSecretLeak.ps1 -CredentialFile <sink>\secrets\credential.txt -ScanRoot <sink>` | exit `0` |
| D2 | `acpipowerbutton`, then `showvminfo` confirming `VMState="poweroff"` | `guest.state_after` |
| D3 | every unproven row listed in `unverified[]` with its settle command | the record's `unverified` array |
| D4 | nothing written outside the sink | `host.files_written_outside_sink` = 0 |

## Stop conditions

The run stops — with the reason and the command that would unblock it — when any of these is true:

1. The owner has not named an absolute VM home path.
2. Free space is below ISO length + VM disk size.
3. `VBoxManage list hostinfo` does not say `Processor supports HW virtualization: yes`.
4. Two consecutive boot attempts fail — collect `VBox.log`, report, do not hammer.
5. `Test-NoSecretLeak.ps1` exits `1` — purge the copies, tell the owner to rotate the credential.
6. A record field cannot be filled from an observation — write it into `unverified[]`, never invent it.
7. The owner starts using the host during a take — stop input, take again later.
