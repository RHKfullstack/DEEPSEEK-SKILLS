# DeepSeek Skills

Installed size: **61 packages** — 57 skill packages, 3 policy plugins and 1 MCP server plugin. They register 59 skills: `webapp-build` also registers `desktop-build` and `mobile-build`.

A working pack of [DeepSeek Harness](https://deepseek-harness.github.io/) skills: one design family that covers web, desktop, mobile, print, slides and social, and one engineering family that audits code, queues, security, migrations, performance and releases.

Every skill is a **claim-check procedure**, not an essay. Each phase ends in a named artifact, and a check that was not executed is labelled `PLANNED` or `UNAVAILABLE` - never `PASSED`.

## Proof

Built with these skills in a separate session: a footwear storefront (React + Vite + Tailwind), screenshotted from a live dev server at `1440px` and `390px`. No retouching - these are direct `.screenshot()` output from the same run that produced the measurements below.

![Storefront, desktop 1440x900](assets/proof/tread-desktop-1440.png)

### Mobile, 390x844

<img src="assets/proof/tread-mobile-390.png" width="390" alt="Storefront at 390px wide">

### Measured in that run

| Check | Result |
|---|---|
| Console | 3 messages, **0 errors, 0 warnings** |
| Horizontal scroll at `390px` | none (`scrollWidth 375` against `innerWidth 390`) |
| Tap targets | `44px` minimum on the visible controls |
| Typography | Instrument Serif display, one accent (rust) on cream, - ¤4 sizes above the fold |
| States | filter chips, sort select, `NEW`/`LIMITED` badges, cart count |

**What this does not prove.** A screenshot proves the *rendered frontend*. It does not prove the backend behind it - no API, database, or auth path was audited in that run. That claim needs `senior-app-security` + `senior-background-jobs` + `stack-php-mysql` against the actual code, with commands and output, not an image.

## Structure

```
dsh-deepseek-skills/ installable DSH bundle - this repository root
 - package.json dsh.bundle.patch -> cordis.patch.yml
 - cordis.patch.yml inserts this package into the profile
 - index.js composes the two plugins and the folder skills
 - 
skills/                                   folder skills, registered by index.js
 - creative-designer/ universal design method + per-medium constraints
 - ui-design/ web visual craft: tokens, 8 states, screenshot loop
 - senior-frontend-engineering/ React correctness, WCAG 2.2 AA, CWV, Playwright
 - stack-index/ any language -> its executable command set
 - stack-python/ Python command set with a verification log
 - stack-php-mysql/ Laravel/PHP + MySQL + Redis + Windows commands
 - senior-app-security/ authz/IDOR, mass assignment, XSS, CSRF, CSP
 - senior-background-jobs/ queues, Horizon, retries, failed_jobs, cron
 - senior-production-defaults/ never ship the scaffold: build-time defaults
 - context-handoff/ the rolling HANDOFF.md checkpoint and the resume protocol

plugins/                                  the two original plugin packages
 - dsh-deepseek-harness-skills/ sandbox-mode, plannable, organizer (+ prompts, references, tools)
 - dsh-senior-engineering-skills/ 11 senior-* audit skills (+ prompts, tools)
```

## The design family

| Skill | Covers |
|---|---|
| `ad-video-engineering` | The full app-demo / product-ad pipeline: word-timed neural VO, cursor choreography anchored to the voice, Screen-Studio-style capture and composition, gap-free assembly under the A/V sync law, boxless captions, loudness-normalized audio, and the frame-level verification gate. Proven over ten rounds of a real released ad. |
| `creative-designer` | Medium-agnostic method, shared system, and constraint sets for desktop, mobile, print/PDF, slides and social. Any medium not listed is derived from four questions. |
| `ui-design` | Web: tokens, spacing rhythm, the eight component states, the "AI look" rejection list, a pass/fail rubric, and the screenshot-critique loop. |
| `windows-vm-studio` | A disposable, real Windows desktop in a free 90-day VM for capture and automation: official evaluation ISO, headless unattended install, guest equipment, capture-time input logging, and the hygiene laws that keep the host session sacred and secrets off camera. |
| `senior-frontend-engineering` | React state ownership and rendering correctness, WCAG 2.2 AA, Core Web Vitals budgets, browser-level proof (Playwright, visual regression), client security and i18n. |

## Building apps and games

Each of these ships a gate script that runs the real build and refuses placeholder work, and fixtures that prove the gate fails on every defect it names.

| Skill | Covers |
|---|---|
| `webapp-build` | A web app from a written spec: `app-spec.json` (screens, data, flows), a React starter with a tested IndexedDB store and real UI states, and `check-app.mjs`, which runs the production build in Chrome, clicks every control, runs every flow with a reload, and fails on placeholder text, mock data, dead buttons and lost data (W01-W31). |
| `desktop-build` | The same app as a Windows, macOS or Linux desktop app: a locked-down Electron shell (sandboxed preload, `app://` with a CSP, native dialogs, its own menu, hardened fuses), electron-builder packaging, and `check-app.mjs --exe`, which launches the packaged app, restarts it to prove data survives, drives the save and open dialogs, and reads the fuses and the asar (W40-W49). |
| `game-art-pipeline` | Every character, enemy, boss, prop, effect and place (arena, battle, city, map) starts as a concept picture from one art bible, or as the owner's own picture. Characters and places are then built in Blender and held against that picture: `check-likeness.mjs` (L1-L7) for a character, `check-place.mjs` (W1-W6) for a place, each with a close-look picture of every difference. `render_place.py` renders a 2D place into layers from the Blender scene, and the inventory gate refuses a picture pasted in as the world (A20). Music and sounds are designed for the game from the owner's words: every fighter has an attack and a voice of its own, and the owner listens to a sound board before they go in. The inventory gate fails on shapes, flat backgrounds, characters without a living body, buttons whose words cannot be read, and shared or unapproved sounds. |
| `character-from-picture` | A character built in Blender from the owner's own picture, the way a human artist works. First a turnaround sheet in a model-sheet pose: front, left, right and back drawn together on one page from the owner's front picture, on shared guidelines, never a flipped copy of a character with a one-sided part, and the owner's yes before any Blender work. Then a blockout, then one part at a time, the head and face first and the hair next, each matched in all four views before the next part starts. Toon or flat colour with an ink line, never clay, and in profile the eyes and mouth stay drawn inside the face. A 3D or Blender request ends in the model that passed, never a reference pack or a one-script previs. Ships `check-turnaround.mjs` (T1-T8), `part-map.mjs` (U1-U5), `render_views.py`, `hull.py`, which builds each part from the sheet's outlines in all four views and paints it from the owner's drawing, `check-part.mjs` (C0-C10, where C10 refuses a part still made of boxes, balls or tubes), `check-character.mjs` (K1-K5), whose `--verify` is what Godot (G16), the 2D sprite sheets (P14) and the video gate accept, and `film.py`, which films the passed character for a video in the look it passed in, never as a plastic or clay render. Only for games and models, never for editing or making an image, which goes straight to `generate_image`. Opens no game engine. Once the model has a skeleton, `rig_check.py` bends it in six poses and refuses skin that tears, loops that jump and a broken export. |
| `game-engine-web` | A browser game on Phaser 4 and Vite that loads every texture from the art inventory, moves painted worlds in layers, puts living 2D characters in them or menus over a living 3D stage, and proves it in headless Chrome with `check-runtime.mjs`. |
| `game-living-2d` | Living characters for a 2D or cartoon game. Each one goes through Blender: a model is made with `character-from-picture` until it reaches `CHARACTER PASS`, then `render_sprites.py` films it from the side, cel-shaded with an ink line, into a sprite sheet with every clip, skill and story pose. Ships the Phaser body (walk, strike, named skills, hurt, fall, cheer, poses), a motion board the owner approves, and `check-puppets.mjs` (P01-P14), which films the model again and refuses a sheet unlike the owner's picture, a model that never passed `check-character`, an older or painted-over sheet, missing clips, cut frames and feet that leave the ground. A cut-out body of the picture itself stays available when the owner asks for it. The model passes `rig_check.py` before it is filmed. |
| `game-engine-godot` | A 3D browser game or a 3D game `.exe` on Godot 4 and Blender, with rigged characters that move like living bodies. The owner gives the reference pictures; every character is made with `character-from-picture`, every place is built in Blender to copy its picture, and Godot only puts them on stage. Godot opens only for a game the owner asked for. No 3D-model service and no example scenes. Ships `game-tools.mjs`, which finds installed tools before it downloads any, a template driven by one design sheet, `sculpt.py` and `restyle.py`, a stage for browser games, and `check-godot.mjs` (G01-G16), which refuses a cast member whose `check-character` report does not verify, draws each character and the place as the game shows them and refuses any unlike its reference, measures proportions, foot slide and pose jumps, presses every key and runs the exported game, also in a browser. Takes only a rig that passed `rig_check.py`, and is played and improved in passes before it is handed over. |
| `game-genre-idle-rpg` | Idle, AFK and auto-battler RPGs: a tested deterministic core with main, daily, weekly and achievement quests, save version 2 migration, data-driven screens with living 2D or 3D characters, for a wide screen or an upright phone, a data template, and `check-rpg.mjs`, which plays the chapters as a scripted player and fails on walls, bad pacing, weak bosses, currencies without a sink, broken saves and impossible or double-paying quests. |
| `game-backend` | A copyable server-authoritative online backend: reference Node 24 + SQLite server with accounts, rotating sessions, versioned cloud saves, server-priced shop/craft, offline income by server clock, leaderboard, rate limits, audited corrections, and main/daily/weekly/achievement quests with exactly-once ledger rewards. Ships migrations, HTTP API, cheat/fault tests, state-package exporter, runbook, compose/Caddy config, signed approval/payment/recovery/fraud/restore operations tooling, a Nakama 3.42 + PostgreSQL runtime module verified across auth, saves, quests, shop/craft/offline, social/rates, admin/fraud, multi-day clocks and restart, plus an opt-in authoritative realtime WebSocket gateway with a genuine impairment drill passing 470 netcode checks. Public hosting, live provider credentials and remaining runtime limits are documented explicitly. |

`plugins/dsh-mcp-game-tools` is the separate `gametools` MCP server bundle, installed with its own `cordis.patch.yml`. It exposes seven fixed tools for finding or installing pinned free open-source game tools, running bounded Godot, Blender, Krita and LibreSprite jobs with git restore points, and starting localhost-only per-project PostgreSQL, Redis or Nakama services. It uses `game-tools.mjs` as the single catalogue. Proprietary paid Aseprite is never fetched; Audacity 4 is open-only; there is no free shell.

## The engineering family

| Skill | Covers |
|---|---|
| `senior-code-review` | Correctness, failure behaviour, concurrency, security, tests, interface compatibility |
| `senior-work-audit` | Claim - ground truth - execution - diff audit - verdict |
| `senior-test-adequacy` | Revert-falsification, diff coverage, mutation survival, determinism |
| `senior-data-migration-safety` | Expand/contract ordering, lock impact, backfill, restore drill |
| `senior-performance-audit` | Baseline, USE, profiling, query plans, overload/soak, re-measurement |
| `senior-reliability-review` | SLIs/SLOs, error budgets, alert quality, runbooks, postmortems |
| `senior-release-gate` | Artifact identity, verification evidence, rollback, observability, go/no-go |
| `senior-system-hardening` | Identity, secrets, network exposure, host/container baselines, drift |
| `senior-supply-chain-audit` | Dependency graph, lockfile integrity, provenance, CI permissions |
| `senior-threat-model` | DFD, trust boundaries, STRIDE/LINDDUN/LLM threats, ranked mitigations |
| `senior-architecture-review` | Attribute trade-offs, ADRs, interface contracts, data ownership |
| `senior-app-security` | Object-level authorization, mass assignment, validation, XSS, CSRF/CORS, abuse controls |
| `senior-background-jobs` | Delivery semantics, idempotency, retries, failed_jobs, scheduler, worker ops |

## Stack bridge

The engineering skills are stack-neutral, which is how they end up citing PostgreSQL and Kubernetes. `stack-php-mysql` supplies the executable substitute for a Laravel/PHP + MySQL + Redis + Windows project, so an evidence gate resolves to a real command instead of `UNAVAILABLE`. Each senior skill points to it.

## The working session

| Skill | Covers |
|---|---|
| `context-handoff` | The rolling checkpoint: `HANDOFF.md` refreshed as the work advances, the eleven sections a new session needs, the resume protocol that continues from the file instead of re-planning, and the rule that a finished job gets its content **replaced**, not updated. No context percentage anywhere - the trigger is an event, so a 128k window and a 1M window follow the same rule. |
| `lead-delegation` | The Lead commands, the agents implement: what the Lead keeps and what it hands over, the six-field brief a worker needs (it shares none of your conversation), disjoint write scopes, an audit run by someone who did not write the code, and a return path that keeps dumps out of the Lead's context. |
| `icon-design` | An icon set that reads as one family: the 24px grid, six primitives, named layers so a part can move, four treatments from one drawing (outline, solid, duotone, glass), motion authored per icon, and the model-independent path for a model that cannot draw curves. |
| `motion-and-video` | Motion and video with a tool that exists here: transform/opacity only, the 120/200/320 timings, reduced motion, and the ffmpeg recipes for cut, crossfade, caption, GIF and screen capture - with the list of tools this machine does not have. A video with characters names each one's `check-character` report and the `film.py` film of it, and the gate verifies both against the model. The media spec quotes the owner's request, and a 3D request with no character in the video fails. |
| `source-verification` | A tool is good when it ran here: the six-rung source ladder, registry metadata and hash match before an install, the smallest real run plus a boundary case, a measure instead of an adjective, and a dated record of what each source proves. |
| `encoding-hygiene` | Mojibake as silent corruption: the three ways text rots (cp1252 round trip, UTF-16 where UTF-8 was expected, a BOM that hides frontmatter), writing UTF-8 without a BOM on every surface, detecting by bytes because an ANSI console shows a correct em dash and a corrupted one identically, targeted repair instead of a destructive round trip, and a gate that fails the build. |

Four always-on policy sections ship with the plugin, and the newest is `deepseek-harness:handoff-policy` - the checkpoint rules that hold even when the skill body has not been loaded. The split is deliberate: `organizer` decides **where** the file lives, `plannable` owns the parts and the evidence, `project-quality-chain` owns the completion claim, the scale policy decides **when** a job escalates to a team while `lead-delegation` decides **how** the Lead runs it, and `context-handoff` owns **only** the transfer document.

Two gates protect the catalog from drift, and both run in CI: `scripts/validate-skills.mjs` (frontmatter, counts asserted by the docs, citations resolve) and `scripts/check-duplicates.mjs` (no duplicate name, description, body, heading or line, and no two skills more than 30% similar by 8-word shingles).

## Requirements

- DeepSeek Harness **0.2.1-rc.1 or newer**
- Node.js and pnpm only for installing the plugin packages
- Optional: Playwright or the devtools MCP server for the screenshot-critique loop

## Install

### As a DSH plugin - one step

Point the DSH plugin installer at the repository URL:

```
https://github.com/RHKfullstack/DEEPSEEK-SKILLS.git
```

The repository root is itself a bundle (`package.json` - `dsh.bundle.patch` - `cordis.patch.yml`), and `index.js` composes:

- `sandbox-mode`, `plannable`, `organizer` - with their policy sections and `references/`
- the eleven `senior-*` audits - with the senior policy section
- the thirty-four folder skills under `skills/`

59 skills in one install. The harness plugin injects four policy sections (`skills-policy` at 150, `handoff-policy` at 165, `organizer-policy` at 170, `scale-policy` before the Agent Teams section) and the senior plugin injects its own senior-engineering policy at 160 - five sections in total across the two plugins. No sub-package paths, no second install.

> **Fixed in 1.1.0.** Earlier commits failed with *"This package declares no bundle, so it cannot be managed as a plugin"* - the root had no `package.json`, so the installer had nothing to mount.

### As folder skills only

Copy `skills\*` into `~/.dsh/skills/`. The filesystem provider picks them up on the next turn, with no restart. Use this when you want the design and stack skills without the plugin machinery.

That installs the thirty-four folder skills only. Their cross-references to the eleven `senior-*` audits and the three core skills resolve **only when the plugin bundle is also installed** - the folder path is the design and stack half of the pack, not the whole of it. The always-on handoff policy is injected by the plugin, so the folder-only install gets the `context-handoff` skill body without it.

Full per-tool instructions, including Claude Code and the other agents, are in [INSTALL.md](INSTALL.md).
> **Do not install both this bundle and another pack that ships the same `senior-*` names into one DSH profile.** The 11 senior audits would register twice. This bundle already includes them. Short version: copy `skills/*` into `~/.dsh/skills/` (picked up on the next turn, no restart), and install the two plugin packages under a DSH profile with `pnpm`.

## Notes

- Skills are loaded on demand by matching the catalog description against the task. The always-on set is declared by the plugin, not by this README.
- These files are instructions for an agent. They do not add code to an application and they are not a dependency of one.
- The pack was written and iterated against real work; the "Failure modes" sections are distilled from mistakes that actually happened during that work.
