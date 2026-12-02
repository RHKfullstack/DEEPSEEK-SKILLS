---
name: windows-vm-studio
description: Stand up a disposable, real Windows desktop in a free VM for screen-capture and automation work - the official 90-day Windows 11 Enterprise evaluation ISO in a headless VirtualBox unattended install, guest equipment (browser profile recipe, runtimes, in-guest agent), host-side grabbers and capture-time input logging, and the hygiene laws that keep the host session sacred and secrets off camera. Use when repeated clean screen captures of real Windows are needed, when the host machine is busy or must never be touched, when a demo must show a real OS without leaking the owner's data, when captures must be re-shootable at any time, and when someone asks how to get a free Windows environment for automation. Proven end to end on a real production capture (boot to delivered ad).
---

# Windows VM Studio

**The host session is sacred, and secrets never appear on camera.** A disposable Windows VM gives you a real OS you can drive, capture, and re-shoot at any hour - without asking the owner for hands-off time, without their apps photobombing the take, and without their files, keys or paths ever being visible. This skill is the complete route, proven end to end: official ISO downloaded, VM installed unattended, guest equipped, five real scenes captured, delivered.

## Phase 0 - When a VM (and when not)

| Situation | Route |
|---|---|
| Repeated clean captures needed; host busy or must not be touched | **VM** |
| The demo must show a real OS without any owner data | **VM** (a fresh guest has no owner data - the exposure class is eliminated at the root) |
| One quick capture, host idle right now | Host, with the minimize/restore log |
| The "OS look" is decoration and never on camera | No OS needed - render synthetic frames |

A VM is not about isolation from malware here; it is about **re-shootability** (the take is reproducible at any time), **a known-clean desktop** (taskbar, wallpaper, no stray windows), and **secret isolation** (a fresh guest has no keys to leak).

## Phase 1 - Prerequisite checks (STOP rules included)

Check before committing, and report each with its real output:

1. **Disk**: the ISO is ~8 GB, the installed VM ~15-25 GB - require ~35 GB headroom (`Get-PSDrive C`).
2. **RAM**: allocate 6-8 GB to the guest; verify the host can spare it.
3. **Virtualization**: `systeminfo`'s Hyper-V requirements section, or `systeminfo | findstr /i "virtualization"`. If firmware virtualization is disabled, STOP and report UNAVAILABLE with the exact finding - **never enter firmware settings**; that is the owner's call.
4. **Runner**: VirtualBox 7.x runs per-user with no admin/UAC (a winget install if missing: `winget install Oracle.VirtualBox`); VMware Workstation Pro is free for personal use and often faster. Either works - pick the one already present.

## Phase 2 - The free, official Windows source

- The old "Windows development virtual machines" page redirects (verified live) - the current equivalent official source is the **Microsoft Evaluation Center: Windows 11 Enterprise Evaluation, 90-day ISO** (fwlink 2382600 -> software-static.download.prss.microsoft.com/...CLIENTENTERPRISEEVAL_OEMRET_x64FRE_en-us.iso, ~8.2 GB). Verify Content-Length matches the download.
- Download into the run sink (`tmp/vm/`), never the owner's Downloads. Log bytes and time (`curl -w` or the like).
- If the Evaluation Center moves its links again, re-verify live before trusting a cached URL (the source-verification rule: run it, never assume).

## Phase 3 - Unattended install, headless

```
VBoxManage createvm --name <vm> --ostype Windows11_64 --register
VBoxManage modifyvm <vm> --memory 8192 --cpus 8 --graphicscontroller VBoxSVGA --vram 256 ^
  --firmware efi --tpm2 on --nested-hw-virt on --audio none
VBoxManage storageattach <vm> --storagectl "SATA" --port 1 --device 0 --type dvddrive --medium <iso>
VBoxManage unattended install <vm> --iso=<iso> --user=<user> --password=<pass> --full-user-name=<name> ^
  --start-headless --install-additions   # unattended also handles EFI/TPM2 for Win11
VBoxManage startvm <vm> --type headless
```

- **Headless means invisible**: nothing appears on the owner's screen. Watch progress by polling screenshots: `VBoxManage controlvm <vm> screenshotpng shot.png` every ~5 min (expect "Installing Windows" percent -> several BLACK screens during reboots -> the desktop; black phases are normal, not failures).
- The guest's clock may run slow vs the host on a cold boot (observed 0.9x during install) - measure, and let the sync/linear map in your pipeline absorb it; verify event alignment on frames afterward.
- If the guest stalls (flatlined VBox.log heartbeat), one reset is acceptable; two failures = investigate, do not hammer.
- Unattended install creates an autologin user. Store the credential in a sink file, and **never print it into any log, message, or report** - reference the file path instead.

## Phase 4 - Equip the guest

1. **Guest Additions** (mount `C:\Program Files\Oracle\VirtualBox\VBoxGuestAdditions.iso` via storageattach, install in-guest) - unlocks resolution and reliable input.
2. **Resolution 2560x1440** (or the highest the guest supports): zoom headroom for the compositor; a 1080p deliverable downscales from it, staying crisp.
3. **Shared folder** (machine mapping -> host sink dir) for file exchange both ways; verify with a round-trip file.
4. **In-guest agent**: a PowerShell script installed as a **scheduled task** (`onlogon`, run level HIGHEST, interactive token, `-WindowStyle Hidden`) that polls a jobs folder for `<name>.ps1` files and executes them in the interactive session - this is how host-side tooling types, moves, and clicks inside the guest without RDP. Jobs write `<name>.done`/`.err`/`.log` markers back to the shared folder; a heartbeat file proves liveness.
5. **Apps in-guest** (all fresh, all real): Chrome (recipe below), Node.js + npm, VS Code + the extensions the demo shows, ffmpeg, and any product the demo features (e.g. `npm install <pkg>` in a scratch project).
6. **UAC off in a throwaway guest** (`ConsentPromptBehaviorAdmin=0`) so elevated automation does not hang on prompts. The guest is disposable - hardening rules do not apply to it; the HOST's rules always do.

## Phase 5 - Capture and input logging

- **Chrome recipe** (typed-URL fidelity): a throwaway profile (`--user-data-dir` in the sink), `--disable-extensions` (antivirus extensions inject into screenshots), downloads redirected to the sink via profile preferences, and after a warm-up session **delete the omnibox databases** (History, Shortcuts, Top Sites, Network Action Predictor in the profile dir) so a typed URL navigates exactly as typed instead of autocomplete-rewriting it.
- **Capture without the cursor**: guest-side `ffmpeg -f gdigrab -i desktop -draw_mouse 0 -framerate 60` (needs ffmpeg in-guest), or host-side COM-based window grabbers of the VM's screen region (gives ~34-42 fps; the guest cursor never appears in pixels either way). In-guest gdigrab can be fps-limited without 3D acceleration - measure, and prefer host-side grabbers if so.
- **Input-timeline logging at capture time** (pointer >= 60 Hz, clicks, keys): this data cannot be recovered from pixels later. The driving tool knows where it moved - record every step with timestamps.
- Verify each take by reading frames: typed URLs visible and correct, content correct, no cursor ghosting, no stray windows.

## Phase 6 - Hygiene laws

1. **The host session is sacred.** Never move the host's mouse/keyboard while the owner may be active (poll input idle; if the owner starts using the machine mid-take, STOP input immediately). Minimize-then-restore every window you touch, and log the list. The VM route exists precisely so you never have to fight the owner for the machine.
2. **Secrets never on camera.** A fresh guest has no secrets - keep it that way. If a scene must show a config file that exists on the host, re-create it in the guest with sanitized content (one entry, placeholder values) instead of copying the real one. If a real secret ever lands in a capture, purge every copy (build frames, audit stills) and the owner rotates the key - the masked finding stays in the record.
3. **Never print guest credentials** into logs, messages, or reports; reference the sink file.
4. **VM files live in the sink** (`tmp/vm/`) - VM disks, ISOs, screenshots, shared folder. Nothing in the owner's VirtualBox default folder unless they said so.
5. **Power off cleanly** (`acpiencem`/`acpipowerbutton`, verify `VMState="poweroff"`) and leave it OFF. The VM is a tool that boots when needed - re-shootability is the point.
6. **Checkpoint every phase** (a PROGRESS file in the shared folder): boot, equipment, setup, each take, build, delivery - with the exact next command, so any successor (or a replacement model) resumes in minutes.

## Anti-default table

| Default | The law |
|---|---|
| "Let me borrow the host for a minute" | Boot the VM; the host session is never interrupted |
| Firmware settings to enable virtualization | STOP + report; the owner decides |
| Trusting a remembered download URL | Re-verify the source live; the pages move |
| Printing the autologin password | Reference the sink file; masks only |
| Copying the host's real config into the guest | Re-create sanitized in the guest |
| Editing a captured take | Re-shoot; the VM makes it cheap |
| Cursor visible in the capture | `-draw_mouse 0` + designed overlay |
| Leaving the VM running "for later" | Power off cleanly; booting takes one command |
| Capturing without input logs | Log at capture time or the choreography cannot be verified |
| Assuming black VM screenshots = failure | Installer reboots show black - poll until the desktop appears |

## Definition of done

- VM boots unattended to a clean desktop; guest additions, resolution, shared folder, agent, apps verified (each with its real output).
- Captures verified by frames; input timelines saved beside the takes.
- Host untouched (no window left minimized, no input during owner activity, no files outside the sink).
- Zero secrets in any frame, log, or report; VM powered off.
- The whole chain reproducible from the logged commands by a stranger.

## Sources

- Microsoft Evaluation Center - Windows 11 Enterprise Evaluation ISO (the official free 90-day source; the dev-VM page now redirects to developer tools - verified live).
- Oracle VirtualBox unattended installation (VBoxManage unattended install, headless operation, guest additions): https://www.virtualbox.org/manual/
- Screen-Studio-style capture standard and capture-time input logging: see the sibling skill `ad-video-engineering` and https://github.com/sickn33/agentic-awesome-skills/blob/12c0d66d4b4f336f9235df38d1d7aa639e4bec942/skills/screenstudio-alt/SKILL.md
- Provenance: the full route proven in one production run - official 26H2 evaluation ISO (8,225,329,152 B, Content-Length verified), unattended install to desktop in ~65 min, five real scenes captured in-guest at 2560x1440, zero host-session interruptions.
