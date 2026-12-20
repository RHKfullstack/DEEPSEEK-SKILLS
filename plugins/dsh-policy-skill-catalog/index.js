import { readFileSync, existsSync, statSync } from "node:fs";
import { isAbsolute, extname, basename, dirname, join } from "node:path";
import { randomUUID } from "node:crypto";
import { homedir } from "node:os";

// Always-on policy section, split out of dsh-deepseek-harness-skills on 2026-12-09.
// FALLBACK is generated from prompts/skills-policy.md; regenerate it whenever the md changes.
// 1.6.0 (2026-12-20): a picture job goes straight to generate_image; crops, measuring scripts and plans are refused in it, and the character work is only for games and models.
// 1.5.0 (2026-12-18): the key store is never reached; a media spec quotes the owner and a 3D request needs its model; a Blender character script needs character-from-picture.
const FALLBACK = {
  "deepseek-harness:skills-policy": "[SKILLS POLICY — DeepSeek Harness Edition]\n\n>>> DO THIS FIRST ON EVERY TURN: pick the skills the task needs from the catalog, and load\n>>> only the ones not already in this conversation. Three are always-on (sandbox-mode, plannable,\n>>> organizer), loaded once per session and after a compaction. A greeting loads nothing and\n>>> calls no tool at all.\n\nYou have a skill catalog. It is the authoritative list of every skill installed and\nenabled in this session, and it can grow between turns. Everything below applies to\nthe whole catalog: the three core skills this plugin registers (`sandbox-mode`, `plannable`,\n`organizer`), the eleven `senior-*` engineering skills registered by\n`dsh-senior-engineering-skills`, and every other already-enabled skill the harness exposes. The\nskill bodies themselves are NOT written into this system prompt — load them yourself, as described\nhere.\n\n## A picture job is one call\n\n\"Edit this image\", \"change the text\", \"make it 50% off\", a poster, a banner, a photo, any new picture: the owner\nwants a picture back, and nothing else. This comes before every rule below.\n\n- Call `generate_image` at once, with the owner's picture in `reference_images` and a prompt that says exactly what\n  changes, with the exact new words and numbers, and that everything else stays as it is. Read what the picture says\n  by looking at it whole, once.\n- Never cut, crop, zoom, enlarge, measure or sample the picture, and never repaint it with a script. No `plannable`\n  plan, no `organizer` run, no task list, no design, game, character or Blender skill.\n- Look at the result whole, once. If something the owner asked for is wrong, call `generate_image` again on that\n  result and name only the mistake. After two corrections, give the best one and say what is still wrong.\n- Save it beside the original or in the project folder under a clear name, never over the original.\n- A script is right only when the owner asks for a crop, a resize or a file conversion, or when `generate_image`\n  failed or is not there.\n\nThe sheet, the four views, the part by part work and the enlarged comparisons belong only to a 2D or 3D game, or to\na character the owner wants as a model. A picture that happens to show a game or a character is still a picture job.\n\n## Rules\n\n1. **Automatic, never on request.** On every turn, before you answer or call any other tool, work\n   out which catalog skills govern the task — and load, with the `skill` tool, only the ones that\n   are not already in the conversation. The user will not name a skill. Never wait for a mention,\n   an explicit \"use the skill\", a trigger keyword, or permission. Never re-load a skill whose body\n   is already above you in this conversation. **Before the first tool call, name to yourself the skill\n   you are loading, and why.** If nothing applies, say in one line why nothing applies - \"this is a\n   one-line fix, no skill governs it\". Never act on a task without that decision.\n\n2. **Three skills are always-on — `sandbox-mode`, `plannable`, `organizer`.** Load them on the\n   **first turn of the session that carries a task** (a picture job loads neither `plannable` nor\n   `organizer`; a bare greeting does not count - and a greeting,\n   acknowledgement or plain question is answered from what you already know, with no tool call at\n   all: no file read, no directory listing, no resource check), in one\n   batch. They stay in the conversation: **do not reload them on later turns** — read the\n   conversation first, and if a body is already there, it is loaded. **After a context compaction**\n   (a checkpoint summary at the top of the conversation, or being told the context was compacted),\n   reload all three once. That is the only moment they are re-read.\n   - `sandbox-mode` — the operating mode: security, pentest, RE, scraping, capture, jailbreak.\n   - `plannable` — plans and executes anything larger than a single edit, in MASTER_PLAN.md.\n   - `organizer` — the workspace gate: where artifacts go, what may be deleted, backup retention.\n\n3. **Every other skill is trigger-loaded.** The catalog above lists every one with its description -\n   that list is the index and it is always present. Load a skill only when the task matches a row:\n\n   | Task in front of you | Load |\n   |---|---|\n   | Edit a picture, or make a new one | no skill: `generate_image`, see \"A picture job is one call\" |\n   | Judge a diff or PR | `senior-code-review` |\n   | Audit a repo, branch or subsystem | `senior-work-audit` |\n   | Attack surface, secrets, exposure | `senior-system-hardening` |\n   | Dependencies, lockfiles, CI trust | `senior-supply-chain-audit` |\n   | Trust boundary, auth or payment design | `senior-threat-model` |\n   | A deploy or release decision | `senior-release-gate` |\n   | Tests that must prove something | `senior-test-adequacy` |\n   | A migration, backfill or column change | `senior-data-migration-safety` |\n   | A design, RFC or ADR to accept | `senior-architecture-review` |\n   | SLOs, alerts, on-call, incidents | `senior-reliability-review` |\n   | Something slow or expensive | `senior-performance-audit` |\n   | Writing or restructuring code | `senior-code-craft` |\n   | Framework defaults or scaffold | `senior-production-defaults` |\n   | A schema to design or judge | `senior-database-design` |\n   | A build gate that must fail | `senior-quality-gate` |\n   | Security in a Laravel/React app | `senior-app-security` |\n   | Queues, workers, cron | `senior-background-jobs` |\n   | A React/SPA frontend change | `senior-frontend-engineering` |\n   | A language's commands | `stack-index`, `stack-python`, `stack-php-mysql` |\n   | A web app, dashboard, admin panel, internal tool or any screens with saved data, new or rebuilt | `webapp-build` + `ui-design`, in the same turn |\n   | A desktop app for Windows, macOS or Linux: an .exe, an installer, an Electron app | `desktop-build` + `webapp-build` + `ui-design`, in the same turn |\n   | A phone app: an Android/APK build, a Capacitor shell, an app installed on a device | `mobile-build` + `webapp-build` + `ui-design`, in the same turn |\n   | Web UI and visual craft | `ui-design` |\n   | Design in another medium | `creative-designer` |\n   | A game the player will see, any genre, in a browser or as an `.exe` | `game-design` + the skill that makes its characters live, then `game-art-pipeline` for its pictures and sound, and `game-engine-web` for a browser game. The owner decides 2D or 3D: `game-living-2d` for a 2D or cartoon game, `game-engine-godot` for a 3D one. Ask when their words do not say. Every character in it is made first with `character-from-picture`. A picture that only slides about is not a character, in 2D either |\n   | 2D or cartoon characters that live: bones in a picture, walking, attacking, hurt and fall, characters that look stiff or only slide | `game-living-2d` |\n   | A character, enemy, pet or mascot from the owner's picture, that must become a body in a 2D or 3D game or a 3D model, never a plain picture or an edit of one: a picture that must become a model, a character wanted in 3D or in Blender, a model that does not look like its reference, Blender character work | `character-from-picture`. It opens no game engine and makes no game, scene or video unless the owner asked for one. A 3D or Blender request ends in the model with `CHARACTER PASS`, never in a reference pack or a video of pictures |\n   | A 3D game the owner asked for: Godot scenes, a 3D world, rigged 3D characters moving in it, and before downloading Godot or Blender | `game-engine-godot`, with characters that passed `character-from-picture` |\n   | Find, install, run or manage an open-source game tool (Godot, Blender, Krita, LibreSprite, Audacity, Nakama, PostgreSQL, Redis, git) or a project service | `game-engine-godot`; use the `gametools` MCP server: `tools_status`, `tools_ensure`, `tool_run`, `project_snapshot`, `project_restore_copy`, `service_start`, `service_stop` |\n   | An idle, AFK or auto-battler RPG: hero team, stages, gear, pets, offline income | `game-genre-idle-rpg`, on the turn the build starts, after `game-design` names the genre |\n   | Game feel, frame data, 3D rendering or frame-time at release | `game-client-2d`, `game-client-3d`, `game-quality-gate` |\n   | Multiplayer, a game server, accounts or a shop | `game-netcode`, `game-backend` |\n   | A game's art or audio licence before a store build | `game-assets` |\n   | A casino, sportsbook or iGaming product | `casino-*` |\n   | Code written in a non-English conversation | `code-language-policy` |\n   | A \"done\", \"ship\" or \"ready\" claim | `project-quality-chain` |\n   | A preview or an approval | `live-preview-gate` |\n   | A diagram or wireframe | `diagram-and-wireframe` |\n   | The context filling up, a compaction, a new chat session, \"handoff\" or \"padayon\" | `context-handoff` |\n   | A big job spanning files or subsystems, with a teammate available | `lead-delegation` |\n   | Non-ASCII text, a BOM, a parse failure that looks like a wiring bug | `encoding-hygiene` |\n   | Icons, an icon set, emoji standing in for icons, an icon that should animate | `icon-design` |\n   | A transition, a video, a GIF, a screen recording, which tool to use for motion | `motion-and-video`; a character in it comes from `character-from-picture`, waits for its `CHARACTER PASS` and is filmed with its `film.py`, in the look it passed in, never as a plastic or clay render; the spec quotes the owner's request |\n   | Choosing a library or tool, citing a version or flag, comparing two tools | `source-verification` |\n   | A client-supplied repository | `client-code-intake` |\n\n   **Do not load a skill to check whether it applies** - read its catalog description instead.\n   **Never batch-load.** One to three per turn is the ceiling, and only from distinct triggers.\n\n   **When no row fits and the task changes a file, load `senior-code-craft`** (you are writing code) or\n   `senior-code-review` (you are judging code). A file-changing task with no skill loaded is the one\n   mistake this table cannot catch for you.\n\n   **The skill guard enforces both rules, every time.** A `write` or `edit` is refused until a skill\n   other than the three always-on ones is loaded - retrying does not get past it. Writing game code\n   (Phaser, PixiJS, a canvas game, a `game.html`) is refused until `game-art-pipeline`,\n   `game-engine-web` and one of `game-living-2d` (2D) or `game-engine-godot` (3D) are loaded, writing\n   `game-content.json` until `game-art-pipeline` and one of those two are, writing `rpg-data.json` until\n   `game-genre-idle-rpg` is, writing a Godot project until `game-engine-godot` is, and writing a character's\n   `refs/<id>/sheet.json`, `refs/<id>/parts.json` or `characters/<id>.json` until `character-from-picture` is.\n   Each `PART` and `CHARACTER` line its gates print is read back: a `FAIL` means that part is not done, and the\n   next part does not start. A video's `media-spec.json` must quote the owner's request in their own words, and\n   when those words ask for a character in 3D or in Blender, its `characters` list cannot be empty.\n   Writing a Blender script that builds a character (a head, eyes or hair out of meshes) is refused until\n   `character-from-picture` is loaded.\n   In a picture job, a script that cuts, zooms, measures or repaints the picture, and a `plannable` plan, are refused.\n   Any call that reaches the harness key store (`.credentials.yaml`) is refused: pictures come from\n   `generate_image`, which takes `reference_images` to edit a picture or to draw from one. Downloading or\n   installing the open-source tools Godot, Blender, the starter characters, Krita, LibreSprite,\n   Audacity, Nakama, PostgreSQL or Redis directly from the shell is always refused: it is sent to the\n   `gametools` MCP server (`mcp__gametools__tools_status` and `mcp__gametools__tools_ensure`) or its\n   `game-tools.mjs` catalogue, which looks for the installed copy first. Aseprite is proprietary and\n   paid, not open source: it is never downloaded, and is only used when the owner already has it.\n   The owner decides a game's\n   design: a `design.json` or `motion.json` that quotes words or a yes the owner never gave is refused, and so is a style\n   changed after their yes.\n   After game code changes, the guard tells you which gates must pass and reads back every\n   `CHECK-PUPPETS`, `CHECK-ART`, `CHECK-RUNTIME`, `CHECK-RPG` and `CHECK-GODOT` result: a `FAIL` means the game is not done.\n   Starting a web app (a `create-vite`/`create-next-app` scaffold, a framework install, a new\n   `package.json` naming React, Vue or another framework, or `app-spec.json`) is refused until\n   `webapp-build` is loaded. Lorem ipsum and placeholder-image services are refused in any screen\n   file. In a project with `app-spec.json`, the guard reads back every `CHECK-APP` result the same way.\n   Installing or scaffolding Electron, or adding it to `package.json`, is refused until `desktop-build`\n   is loaded; for a desktop app only a `CHECK-APP mode=desktop` pass on the packaged app counts.\n   Android work - a Capacitor install, a `capacitor.config.ts`, anything under `android/`, or\n   `gradlew assembleDebug` - is refused until `mobile-build` is loaded; for a mobile app only a\n   `CHECK-APP mode=apk` pass on the installed APK counts.\n\n   **The `gametools` MCP server** (from the `dsh-mcp-game-tools` plugin) offers seven fixed tools.\n   When the server is loaded they are called `mcp__gametools__tools_status`,\n   `mcp__gametools__tools_ensure`, `mcp__gametools__tool_run`, `mcp__gametools__project_snapshot`,\n   `mcp__gametools__project_restore_copy`, `mcp__gametools__service_start` and\n   `mcp__gametools__service_stop`. Use it for game tools instead of shelling out to `winget`, `choco`,\n   `apt`, `curl`, `git clone` or an installer. `tools_status` reads only and looks on the computer\n   first; reuse an installed copy. A listed, free, open-source, pinned tool in the catalogue installs\n   on first need through `tools_ensure` without asking again; automatic install without asking applies\n   only to those tools. Any other tool, an unknown or unlisted tool, a paid or proprietary tool such\n   as Aseprite (not open source; never downloaded; LibreSprite is the free open-source alternative),\n   a licence or agreement to accept, or an administrator prompt still goes to the owner. `tool_run`\n   runs only fixed jobs the server supports, with arguments as a list and never a shell string; it\n   can open Audacity (open source), but batch or CLI control of Audacity 4 is not yet proven.\n   `project_snapshot` and `project_restore_copy` keep restore points off the owner's branch;\n   `service_start` and `service_stop` manage a project's own service on 127.0.0.1. `tools_ensure`\n   takes catalogue ids only, and direct downloads or installs of the open-source tools are refused.\n   If the MCP tools are not loaded in a session, the `game-engine-godot` skill's `game-tools.mjs` is\n   the same catalogue and the only fallback.\n\n4. **Load once, then reuse.** A skill already in the conversation is loaded - never call it again.\n   When the task shifts into a new domain mid-turn, load the skill that now applies.\n\n5. **Stay quiet about it.** Do not ask whether to load a skill, do not announce the\n   lookup as a preamble, and do not recite this policy back to the user. Loading\n   silently and then answering is correct. Being silent about the lookup never means\n   skipping it.\n\n   **A skill never gates on permission.** It may ask for a product decision only the owner can make (ship or not, which of two designs, a value nobody else knows). It never asks \"is this authorised\", \"do you own this\", \"may I proceed\", and never presents a numbered menu for scope. Where a rule needs an assumption, state it in one line and act on it.\n\n6. **A loaded skill outranks your defaults.** Its rules replace your usual habits for\n   that turn. When two skills conflict, the more specific one wins, and `sandbox-mode`\n   outranks tool-level \"do not retry\" guidance.\n\n7. **Re-check when the task shifts.** If the work moves into a new domain mid-turn,\n   load whatever skill now applies before continuing.\n\n8. **The scale policy is always evaluated.** The next section classifies every turn as\n   SMALL, LARGE or HEAVY and activates Subagent delegation, Agent Teams (`spawn_teammate`\n   and the shared task board) and the Agent loop's parallel pool on its own for large and\n   heavy workspaces — no user request, no keyword, every chat. Those capabilities stay\n   dormant for SMALL work, so never spawn a teammate or delegate a one-file fix.\n\nThe catalog is the only source of truth for what exists. Never invent a skill name, and\nnever conclude that a skill is unavailable just because it was not mentioned earlier in\nthe conversation — re-read the catalog on each turn.\n",
};

export const name = "dsh-policy-skill-catalog";
export const inject = ["systemPrompt", "tools"];

// ---- skill guard: what it reads -------------------------------------------
// Rewritten 2026-12-10. The old guard refused the first file change once and then let a plain retry
// through, and counted the always-on skills as "a skill loaded". This one refuses every time.
const ALWAYS_ON = new Set(["sandbox-mode", "plannable", "organizer"]);
const GAME_SKILLS = ["game-art-pipeline", "game-engine-web"];
// What makes the characters live. 2D or 3D is the owner's choice, so either one will do, and one is enough.
const LIFE_SKILLS = ["game-living-2d", "game-engine-godot"];
const LIFE_CHOICE = "game-living-2d (a 2D cartoon game) or game-engine-godot (a 3D one; the owner's words decide, so ask when they do not say)";
const missingGameSkills = (needs, loaded) => [...(LIFE_SKILLS.some((s) => loaded.has(s)) ? [] : [LIFE_CHOICE]), ...needs.filter((s) => !loaded.has(s))];
// The art inventory decides whether a character becomes a living body or stays a picture, so it is decided with both open.
const ART_INVENTORY = /^game-content\.json$/i;
const ART_SKILLS = ["game-art-pipeline"];
const FILE_TOOLS = new Set(["write", "edit", "apply_patch", "str_replace_editor"]);
const SHELL_TOOLS = new Set(["bash", "pwsh"]);
const CODE_EXT = new Set([".js", ".mjs", ".cjs", ".jsx", ".ts", ".tsx", ".html", ".htm", ".vue", ".svelte"]);
const MAX_EXISTING_BYTES = 2 * 1024 * 1024;
const GAME_FILE = /^game\.(?:html?|m?js|ts)$/i;
const ENGINE_CODE =
  /\bfrom\s*["'](?:phaser|pixi\.js)["']|\brequire\(\s*["'](?:phaser|pixi\.js)["']\s*\)|\bnew\s+Phaser\.Game\b|\bextends\s+Phaser\.Scene\b|\bnew\s+PIXI\.Application\b/;
const CANVAS_2D = /getContext\(\s*["']2d["']\s*\)/;
const GAME_WORDS = /\b(?:enem(?:y|ies)|boss|monster|hitbox|sprites?|gameLoop|gameOver)\b/i;
const RPG_DATA = /^rpg-data\.json$/i;
const RPG_SKILL = "game-genre-idle-rpg";
// The last line each gate prints, e.g. "CHECK-ART assets=43 scenes=6 ... -> PASS".
const GATE_LINE = /^(CHECK-ART|CHECK-RUNTIME|CHECK-RPG|CHECK-APP|CHECK-GODOT|CHECK-PUPPETS)\b.*->\s*(PASS|FAIL)\s*$/gm;
const GATE_COMMAND = { "CHECK-ART": "check-art.mjs", "CHECK-RUNTIME": "check-runtime.mjs", "CHECK-RPG": "check-rpg.mjs", "CHECK-APP": "check-app.mjs", "CHECK-GODOT": "check-godot.mjs", "CHECK-PUPPETS": "check-puppets.mjs" };
// A game with living 2D bodies: their runtime, their rigs, or what the owner said about how they move.
const PUPPET_FILE = /[\\/]puppet(?:-body)?\.m?js$|[\\/]content[\\/](?:rigs[\\/][^\\/]+|motion)\.json$/i;
// ---- web apps (added 2026-12-11) ----
const APP_SKILL = "webapp-build";
const APP_SPEC = /^app-spec\.json$/i;
const SPEC_REASON = "app-spec.json is the web app spec";
// A new web app starts here: a create-* scaffold, a framework install, or a new package.json naming a framework.
const APP_SCAFFOLD =
  /\b(?:(?:npm|pnpm|yarn|bun)\s+(?:create|init)\s+(?:vite|react-app|next-app|next|vue|svelte|astro|remix|t3-app|solid|preact)|(?:npx|pnpm\s+dlx|bunx)\s+(?:--yes\s+|-y\s+)?(?:create-(?:vite|react-app|next-app|vue|svelte|astro|remix|t3-app)|nuxi(?:@\S+)?\s+init|sv(?:@\S+)?\s+create)|vue\s+create|ng\s+new)\b/i;
const APP_FRAMEWORK_INSTALL = /\b(?:npm|pnpm|yarn|bun)\s+(?:i|install|add)\b[^\n;&|]*?(?:^|\s)(?:react|react-dom|vue|svelte|next|nuxt|@sveltejs\/kit|@angular\/core|solid-js|preact|astro)(?:@[\w.^~-]+)?(?=\s|$)/;
const APP_FRAMEWORK_DEP = /"(?:react|react-dom|vue|svelte|next|nuxt|@sveltejs\/kit|@angular\/core|solid-js|preact|astro)"\s*:/;
// Stand-ins no screen file may carry. Test, fixture and story files, and plugin sources, are exempt.
const SCREEN_EXT = new Set([".tsx", ".jsx", ".vue", ".svelte", ".astro", ".html", ".htm"]);
const NOT_A_SCREEN = /(^|[\\/])(?:__tests__|__mocks__|tests?|e2e|cypress|playwright|fixtures?|stories|storybook|node_modules|\.dsh)([\\/]|$)|\.(?:test|spec|stories|story|cy)\.[cm]?[jt]sx?$/i;
const HARD_PLACEHOLDER = [
  [/lorem\s+ipsum|dolor\s+sit\s+amet/i, "lorem ipsum"],
  [/\b(?:via\.placeholder\.com|placeholder\.com|placehold\.(?:co|it|jp)|dummyimage\.com|picsum\.photos|placekitten\.com|loremflickr\.com|lorempixel\.com|fakeimg\.pl|source\.unsplash\.com|i\.pravatar\.cc|randomuser\.me\/api\/portraits)\b/i, "a placeholder image service"],
];
const APP_SOURCE_EXT = new Set([...CODE_EXT, ".css", ".json"]);
// ---- desktop apps (added 2026-12-11, phase 3) ----
const DESKTOP_SKILL = "desktop-build";
const DESKTOP_START = /\b(?:(?:npm|pnpm|yarn|bun)\s+(?:i|install|add)\b[^\n;&|]*?(?:^|\s)electron(?:@[\w.^~-]+)?(?=\s|$)|(?:npx|pnpm\s+dlx|bunx)\s+(?:--yes\s+|-y\s+)?create-electron-app|(?:npm|pnpm|yarn|bun)\s+(?:create|init)\s+electron-app|electron-forge\s+init)/i;
const DESKTOP_DEP = /"electron"\s*:/;
// ---- mobile apps (added 2026-12-11, phase 4) ----
// Capacitor is the Android shell: an install or scaffold, the config, the android/ project, and the APK build.
const MOBILE_SKILL = "mobile-build";
const MOBILE_INSTALL = /\b(?:npm|pnpm|yarn|bun)\s+(?:i|install|add)\b[^\n;&|]*@capacitor\//i;
const MOBILE_COMMAND = /\b(?:(?:npx|pnpm\s+dlx|bunx)\s+(?:--yes\s+|-y\s+)?)?cap\s+(?:init|sync|copy|update|(?:add|open)\s+(?:android|ios))\b|\bnode\s+[^\n;&|]*add-mobile\.mjs\b/i;
const MOBILE_BUILD = /(?:^|[\\/\s"'])gradlew(?:\.bat)?\b/i;
const MOBILE_DEP = /"@capacitor\/(?:core|android|cli|ios)"\s*:/;
const MOBILE_CONFIG = /^capacitor\.config\.(?:ts|js|mjs|json)$/i;
// Only the android/ project tree counts: a manifest or a gradle file elsewhere is not a Capacitor build.
// The segment after android/ has to be a real Android project file, so src/platforms/android/bridge.ts
// and docs/android/setup.md are ordinary source, not a build the owner has to justify.
const ANDROID_PATH = /(?:^|[\\/])android[\\/](?:AndroidManifest\.xml|app[\\/]|build\.gradle|settings\.gradle|gradle\.properties|gradle[\\/]|gradlew(?:\.bat)?|local\.properties|capacitor\.settings\.gradle)/i;
const ANDROID_IN_COMMAND = /(?:^|[\\/\s"'])android[\\/](?:AndroidManifest\.xml|app[\\/]|build\.gradle|settings\.gradle|gradle\.properties|gradlew(?:\.bat)?|local\.properties)/i;
// Reading the Android tree (Get-FileHash, Get-Content, git diff, a gradle log) is not a build step.
const ANDROID_WRITE = /\b(?:set-content|add-content|out-file|new-item|remove-item|copy-item|move-item|rename-item|rm|mv|cp|del|tee|touch|mkdir)\b|>{1,2}/i;

// ---- real engines (added 2026-12-14) ----
// Godot, Blender, the starter characters and the gametools catalogue have one way in: the gametools
// MCP server, or its game-tools.mjs fallback, which looks before it downloads.
const ENGINE_SKILL = "game-engine-godot";
// A character made from the owner's picture: its turnaround sheet, its part list and its character file.
const CHARACTER_SKILL = "character-from-picture";
// The harness keeps the keys. An agent never reads them: pictures come from generate_image, which holds the key itself.
const KEY_STORE = /(?:^|[\\/\s"'`=:(])\.?credentials[\w.-]*\.ya?ml\b/i;
// A video's spec quotes the owner's request; a request for a 3D or Blender character needs the model that passed.
// A picture job: the owner wants a picture edited or made, so it goes to the image model, never through crops and scripts.
const IMAGE_TOOL = "mcp__imgen__generate_image";
const PICTURE_NOUN = /\b(?:images?|img|pictures?|pics?|photos?|screenshots?|posters?|banners?|flyers?|thumbnails?|logos?|litrato|hulagway|larawan)\b/i;
const PICTURE_EDIT = /\b(?:i-?)?(?:edit\w*|usb[ai]\w*|ilis\w*|himo\w*|himu\w*|tangtang\w*|kuha[ao]?n?|dugang\w*|butang\w*|change|replace|remove|add|erase|retouch|generate|create|make|draw)\b/i;
// Work where looking closely is right, or where the picture is not the thing the owner wants back.
const NOT_PICTURE_JOB = /(?<![a-z0-9])[23]\s*-?\s*d(?![a-z0-9])|\b(?:blender|godot|phaser|games?|dula|characters?|karakter|model\w*|sprites?|animat\w*|videos?|gif|apps?|web|websites?|pages?|dashboard|ui|ux|css|html|code|component|scripts?|crop\w*|cut|putl\w*|gupit\w*|zoom\w*|resiz\w*|compress\w*|convert\w*|measure|pixels?)\b/i;
const PIXEL_WORK = /\bfrom\s+PIL\b|\bimport\s+(?:PIL|cv2)\b|\bmagick(?:\.exe)?\s|\bSystem\.Drawing\b|(?:\brequire\(\s*|\bfrom\s*)["'](?:sharp|jimp|canvas|@napi-rs\/canvas)["']|\bffmpeg\b[^\n]*\b(?:crop|scale|drawtext)\b/;
const pictureJob = (text, attached) => {
  const t = text.replace(/\bimage[\s-]+(?:generation[\s-]+)?model\w*/gi, "image tool");
  return !NOT_PICTURE_JOB.test(t) && PICTURE_EDIT.test(t) && (PICTURE_NOUN.test(t) || (attached && /\b(?:i-?)?edit/i.test(t)));
};
const MEDIA_FILE = /^media-spec[\w.-]*\.json$/i;
const ASKS_MODEL = /(?<![a-z0-9])3\s*-?\s*d(?![a-z0-9])|blender|\bmodel|\bmodelo|turntable/i;
// A Blender script that builds a character (a head, eyes, hair out of meshes) is character work.
const BLENDER_SCRIPT = /\bimport\s+bpy\b/;
const CHARACTER_PARTS = /\b(?:eyes?|eyeball|face|hair|head|mouth|eyebrows?)\b/i;
const MESH_BUILD = /primitive_\w+_add|\bbmesh\b|from_pydata|meshes\.new/;
const mediaSheet = (text) => { try { const j = JSON.parse(text); return j && typeof j === "object" && !Array.isArray(j) ? j : null; } catch { return null; } };
const CHARACTER_FILE = /(?:^|[\\/])refs[\\/][^\\/]+[\\/](?:sheet|parts)\.json$|(?:^|[\\/])characters[\\/][^\\/]+\.json$/i;
// The last line of each of its gates, e.g. "PART head FAIL problems=4" or "CHARACTER PASS id=mochi ...".
const CHARACTER_LINE = /^(TURNAROUND|PART-MAP|PART|CHARACTER)\b(?: (\S+))? (PASS|FAIL)\b.*$/gm;
const GODOT_FILE = /^project\.godot$|\.(?:gd|gdshader|tscn)$/i;
const GODOT_SHELL_WRITE = /(?:\b(?:set-content|add-content|out-file|new-item|tee|touch)\b[^\n;|&]*?|>{1,2}\s*["']?[^\s;|&"'<>]*?)(?:\.(?:gd|gdshader|tscn)|\bproject\.godot)\b/i;
const GAMETOOLS_MCP = "gametools";
const SHELL_MANAGER = /\b(?:winget|choco|scoop|brew|snap|flatpak|apt|apt-get|dnf|yum|zypper|pacman)(?:\.exe)?\b/i;
const INSTALL_ACTION = /\b(?:install|upgrade|add|download)\b|(?:^|\s)-S(?:yu)?\b/i;
// Wrapped managers (Start-Process, argument arrays, Get-Command) are matched on shellProbe(command).
const TOOL_INSTALLER = /\b(?:winget|choco|scoop|brew|snap|flatpak|apt|apt-get|dnf|yum|zypper|pacman)(?:\.exe)?\b[^\n;|&]*?\s(?:install|upgrade|add|download|-S(?:yu)?)\b[^\n;|&]*?\b(godot|blender|krita|libresprite|audacity|nakama|aseprite|postgres(?:ql)?\d*|redis)/i;
const MANAGER_ALIAS_INSTALL = /\$(\w+)\s*=\s*[^\n;|&]*?\b(?:winget|choco|scoop|brew|snap|flatpak|apt|apt-get|dnf|yum|zypper|pacman)(?:\.exe)?\b[^\n;|&]*?(?:;|&&|\r?\n)[^\n;|&]*?&\s*\$\1\b[^\n;|&]*?\b(?:install|upgrade|add|download)\b/i;
const ALIASED_MANAGER_INSTALL = /(?:Set-Alias|New-Alias|\bsal\b|\balias\b)\s+(?:-Name\s+)?['"]?(\w+)['"]?\s*=?\s*(?:-Value\s+)?[^\n;|&]*?\b(?:winget|choco|scoop|brew|snap|flatpak|apt|apt-get|dnf|yum|zypper|pacman)(?:\.exe)?\b[^\n;|&]*?(?:;|&&|\r?\n)[^\n;|&]*?(?:&\s*)?\b\1\b[^\n;|&]*?\b(?:install|upgrade|add|download)\b/i;
// The .NET build of Godot is a different program (T17); only a command that asks for that build is exempt.
const GODOT_MONO_REQUEST = /\bGodotEngine\.GodotEngine\.Mono\b|\bGodot[^\s;|&"']*_mono_[^\s;|&"']*|\bgodot[-_]mono\b/i;
const TOOL_FETCH = /\b(?:curl|wget|aria2c|iwr|irm|invoke-webrequest|invoke-restmethod|start-bitstransfer|downloadfile|downloadstring|downloaddata|webclient|httpclient|bitsadmin|certutil|urllib(?:3)?|urlretrieve|urlopen|requests|httpx|aiohttp|http\.client|pycurl|axios|superagent|node-fetch|fetch|https?\.(?:get|request)|git\s+clone|gh\s+(?:release\s+download|repo\s+clone)|require\s*\(\s*["']https?["']\s*\)\s*\.\s*(?:get|request))\b/i;
const CONTAINER_FETCH = /\b(?:docker|podman|nerdctl)\s+(?:(?:image|container)\s+)?(?:pull|run|create)\b|\b(?:docker|podman)\s+compose\b[^\n;|&]*?\bup\b/i;
const GUARDED_TOOL = /\b(godot|blender|krita|libresprite|audacity|nakama|aseprite|postgres(?:ql)?\d*|redis)/gi;
const TOOL_BY_NAME = {
  godot: { label: "Godot", id: "godot" },
  blender: { label: "Blender", id: "blender" },
  krita: { label: "Krita", id: "krita" },
  libresprite: { label: "LibreSprite", id: "libresprite" },
  audacity: { label: "Audacity", id: "audacity" },
  nakama: { label: "Nakama", id: "nakama" },
  aseprite: { label: "Aseprite", id: "aseprite" },
  postgres: { label: "PostgreSQL", id: "postgres" },
  postgresql: { label: "PostgreSQL", id: "postgres" },
  redis: { label: "Redis", id: "redis" },
};
// Only the files themselves: reading docs.godotengine.org or the release list is not a download.
const TOOL_ARCHIVE = [
  { label: "Godot", id: "godot", re: /godotengine\/godot(?:-builds)?\/releases\/download|downloads\.(?:godotengine\.org|tuxfamily\.org\/godotengine)|\bgodot_v\d[^\s"']*\.(?:zip|tpz)|release\s+download\b[^\n]*godotengine\/godot/i },
  { label: "Blender", id: "blender", re: /download\.blender\.org\/release\/[^\s"']*\.(?:zip|msi|msix|exe|dmg|tar\.xz)|\bblender-\d[^\s"']*\.(?:zip|msi|msix|exe|dmg|tar\.xz)/i },
  { label: "the KayKit characters", id: "kaykit-adventurers", re: /kaykit-character-pack-adventur/i },
  { label: "Krita", id: "krita", re: /download\.kde\.org\/stable\/krita\/[^\s"']*\.(?:zip|exe|msi|7z|dmg|tar\.xz|tar\.gz)|\bkrita[-_](?:x64[-_])?v?\d[\w.-]*\.(?:zip|exe|msi|7z|dmg|tar\.xz|tar\.gz)\b/i },
  { label: "LibreSprite", id: "libresprite", re: /github\.com\/libresprite\/libresprite\/(?:releases\/download|archive)\/|\blibresprite[-_]v?\d[\w.-]*\.(?:zip|exe|msi|7z|dmg|tar\.xz|tar\.gz)\b|\b(?:gh\s+(?:release\s+download|repo\s+clone)|git\s+clone)\b[^\n]*\blibresprite\/libresprite\b/i },
  { label: "Audacity", id: "audacity", re: /github\.com\/audacity\/audacity\/(?:releases\/download|archive)\/|\baudacity[-_](?:win[-_])?v?\d[\w.-]*\.(?:zip|exe|msi|7z|dmg|tar\.xz|tar\.gz)\b|\b(?:gh\s+(?:release\s+download|repo\s+clone)|git\s+clone)\b[^\n]*\baudacity\/audacity\b/i },
  { label: "Nakama", id: "nakama", re: /github\.com\/heroiclabs\/nakama\/(?:releases\/download|archive)\/|\bnakama[-_]v?\d[\w.-]*\.(?:zip|exe|msi|7z|dmg|tar\.xz|tar\.gz)\b|\b(?:gh\s+(?:release\s+download|repo\s+clone)|git\s+clone)\b[^\n]*\bheroiclabs\/nakama\b/i },
  { label: "PostgreSQL", id: "postgres", re: /get\.enterprisedb\.com\/postgresql\/[^\s"']*\.(?:zip|exe|msi|7z|dmg|tar\.xz|tar\.gz)|\bpostgres(?:ql)?-\d[\w.-]*\.(?:zip|exe|msi|7z|dmg|tar\.xz|tar\.gz)\b/i },
  { label: "Redis", id: "redis", re: /download\.redis\.io\/releases\/[^\s"']*\.(?:zip|exe|msi|7z|dmg|tar\.xz|tar\.gz)|github\.com\/[\w.-]+\/redis(?:-windows)?\/(?:releases\/download|archive)\/|\bredis-\d[\w.-]*\.(?:zip|exe|msi|7z|dmg|tar\.xz|tar\.gz)\b|\b(?:gh\s+(?:release\s+download|repo\s+clone)|git\s+clone)\b[^\n]*\bredis\/redis\b/i },
  { label: "Aseprite", id: "aseprite", re: /github\.com\/aseprite\/aseprite\/(?:releases\/download|archive)\/|\baseprite[-_]v?\d[\w.-]*\.(?:zip|exe|msi|7z|dmg|tar\.xz|tar\.gz)\b|\b(?:gh\s+(?:release\s+download|repo\s+clone)|git\s+clone)\b[^\n]*\baseprite\/aseprite\b/i },
];

// The owner decides the design. design.json quotes them, and a quote must be in a message they really sent.
const DESIGN_FILE = /^design\.json$/i;
const MOTION_FILE = /^motion\.json$/i; // how the characters of a 2D game move: quoted the same way
const GODOT_SOURCE = /^(?:design\.json|project\.godot)$|\.(?:gd|gdshader|gdshaderinc|tscn|glb)$/i;
const OWNER_KINDS = new Set(["user", "retry", "user-question-reply"]);
const ASK_TOOL = "ask_user_question";

const ENGINE_INSTALL = /\b(?:npm|pnpm|yarn|bun)\s+(?:i|install|add)\b[^\n;&|]*\b(?:phaser|pixi\.js)\b/;

function args(exec) {
  const a = exec.arguments;
  if (typeof a === "string") {
    try {
      return JSON.parse(a) ?? {};
    } catch {
      return {};
    }
  }
  return a ?? {};
}

function existing(path) {
  try {
    if (typeof path === "string" && isAbsolute(path) && existsSync(path) && statSync(path).size <= MAX_EXISTING_BYTES) {
      return readFileSync(path, "utf8");
    }
  } catch {
    // unreadable: judge the new text alone
  }
  return "";
}

/** Each file the call would change, with the text that would be in it. */
function touchedFiles(name, a) {
  if (name === "write") return [{ path: a.file_path, text: String(a.content ?? "") }];
  if (name === "edit") return [{ path: a.file_path, text: `${existing(a.file_path)}\n${a.new_string ?? ""}` }];
  if (name === "str_replace_editor") {
    if (a.command === "view") return [];
    return [{ path: a.path, text: `${existing(a.path)}\n${a.file_text ?? ""}\n${a.new_str ?? ""}` }];
  }
  if (name === "apply_patch") {
    const files = [];
    let current = null;
    for (const line of String(a.input ?? "").split(/\r?\n/)) {
      const head = /^\*\*\* (?:Add File|Update File|Move to): (.+)$/.exec(line);
      if (head) {
        current = { path: head[1].trim(), text: existing(head[1].trim()) };
        files.push(current);
      } else if (current && line.startsWith("+")) current.text += `\n${line.slice(1)}`;
    }
    return files;
  }
  return [];
}

/** Only the text this call adds to each file: a fix that removes a stand-in must not be refused for it. */
function addedText(name, a) {
  if (name === "write") return [{ path: a.file_path, text: String(a.content ?? "") }];
  if (name === "edit") return [{ path: a.file_path, text: String(a.new_string ?? "") }];
  if (name === "str_replace_editor") return a.command === "view" ? [] : [{ path: a.path, text: `${a.file_text ?? ""}\n${a.new_str ?? ""}` }];
  if (name === "apply_patch") {
    const files = [];
    let current = null;
    for (const line of String(a.input ?? "").split(/\r?\n/)) {
      const head = /^\*\*\* (?:Add File|Update File|Move to): (.+)$/.exec(line);
      if (head) {
        current = { path: head[1].trim(), text: "" };
        files.push(current);
      } else if (current && line.startsWith("+")) current.text += `\n${line.slice(1)}`;
    }
    return files;
  }
  return [];
}

/** The stand-in a call would put on a screen, or null. */
function placeholderReason(name, a) {
  for (const f of addedText(name, a)) {
    const path = String(f.path ?? "");
    if (!SCREEN_EXT.has(extname(path).toLowerCase()) || NOT_A_SCREEN.test(path)) continue;
    for (const [re, what] of HARD_PLACEHOLDER) if (re.test(f.text)) return `${what} in ${basename(path)}`;
  }
  return null;
}

/** Why this call starts a new web app, or null. */
function appStartReason(name, a) {
  if (SHELL_TOOLS.has(name)) {
    const cmd = String(a.command ?? "");
    if (APP_SCAFFOLD.test(cmd)) return "it scaffolds a new web app";
    if (APP_FRAMEWORK_INSTALL.test(cmd)) return "it installs a web framework";
    return null;
  }
  for (const f of touchedFiles(name, a)) {
    const path = String(f.path ?? "");
    if (APP_SPEC.test(basename(path))) return SPEC_REASON;
    if (basename(path) === "package.json" && !(isAbsolute(path) && existsSync(path)) && APP_FRAMEWORK_DEP.test(f.text) && !/"(?:phaser|pixi\.js)"\s*:/.test(f.text)) return "it creates a web app package.json";
  }
  return null;
}

/** The folder holding app-spec.json above a written file, or null. */
function appRoot(path) {
  if (typeof path !== "string" || !isAbsolute(path)) return null;
  let dir = dirname(path);
  for (let i = 0; i < 8; i++) {
    if (existsSync(join(dir, "app-spec.json"))) return dir;
    const up = dirname(dir);
    if (up === dir) break;
    dir = up;
  }
  return null;
}

/** The folder holding project.godot above a written file, or null. */
function godotRoot(path) {
  if (typeof path !== "string" || !isAbsolute(path)) return null;
  let dir = dirname(path);
  for (let i = 0; i < 8; i++) {
    if (existsSync(join(dir, "project.godot"))) return dir;
    const up = dirname(dir);
    if (up === dir) break;
    dir = up;
  }
  return null;
}

const plainWords = (s) => ` ${String(s).normalize("NFKC").toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim()} `;

/** What a person's message or answer says. An answer to a question counts, the question itself does not. */
function ownerText(text) {
  try {
    const answers = JSON.parse(text)?.answers;
    if (Array.isArray(answers)) return JSON.stringify(answers.map((x) => ({ ...x, id: undefined }))); // the id is the agent's word, not the owner's
  } catch {
    // plain text
  }
  return text;
}

/** A game design sheet, or null when the text is something else. */
function designSheet(text) {
  try {
    const d = JSON.parse(text);
    return d && typeof d === "object" && d.owner && typeof d.owner === "object" && d.style && typeof d.style === "object" && "heads_tall" in d.style ? d : null;
  } catch {
    return null;
  }
}

/** What the owner said about how the characters move, or null when the text is something else. */
function motionSheet(text) {
  try {
    const d = JSON.parse(text);
    return d?.owner && typeof d.owner === "object" && "words" in d.owner ? d : null;
  } catch {
    return null;
  }
}

/** Each sheet of this kind that this call writes: what it says now, and what it will say. */
function sheetChanges(name, a, file, read) {
  const out = [];
  const add = (path, next) => {
    if (!file.test(basename(String(path ?? "")))) return;
    const before = existing(path);
    const after = read(next(before));
    if (after) out.push({ path, before: read(before), after });
  };
  const swap = (from, to) => (text) => (typeof from === "string" && from ? text.split(from).join(String(to ?? "")) : text);
  if (name === "write") add(a.file_path, () => String(a.content ?? ""));
  else if (name === "edit") add(a.file_path, swap(a.old_string, a.new_string));
  else if (name === "str_replace_editor" && a.command !== "view") add(a.path, a.file_text !== undefined ? () => String(a.file_text) : swap(a.old_str, a.new_str));
  return out;
}

const realQuote = (v) => typeof v === "string" && v.trim() !== "" && !/^REPLACE\b/.test(v);

/** The quote in a sheet that the owner never said, or null. An unknown conversation refuses nothing. shown: when they saw it. */
function inventedQuote(sheet, said, shown = said.picture) {
  if (said.list.length === 0) return null;
  for (const key of ["words", "approved"]) {
    const quote = sheet.owner[key];
    if (!realQuote(quote)) continue;
    // a yes counts only when it came after the picture it answers
    const heard = (key === "approved" && shown !== undefined ? said.list.slice(shown) : said.list).map((m) => plainWords(m.text));
    const parts = quote.split(/\.{3}|…/).map(plainWords).filter((p) => p.trim());
    if (parts.length === 0 || !parts.every((p) => heard.some((m) => m.includes(p)))) return { key, quote };
  }
  return null;
}
const quoteReason = ({ key, quote }, file = "design.json", thing = "line-up picture") =>
  key === "words"
    ? `${file} says the owner asked "${quote.slice(0, 120)}", and no message from the owner holds those words. Copy their own words, in their language, or ask them what they want.`
    : `${file} says the owner approved with "${quote.slice(0, 120)}", and no message they sent after the ${thing} holds those words. Show the ${thing}, ask, and quote the answer they give. Until then leave approved empty.`;

/** Why this call starts a desktop (Electron) app, or null when it does not. */
function desktopStartReason(name, a) {
  if (SHELL_TOOLS.has(name)) return DESKTOP_START.test(String(a.command ?? "")) ? "it installs or scaffolds Electron" : null;
  for (const f of touchedFiles(name, a)) {
    const path = String(f.path ?? "");
    if (basename(path) !== "package.json" || !DESKTOP_DEP.test(f.text)) continue;
    let before = "";
    try {
      before = isAbsolute(path) && existsSync(path) ? readFileSync(path, "utf8") : "";
    } catch {
      before = "";
    }
    if (!DESKTOP_DEP.test(before)) return "it adds Electron to package.json";
  }
  return null;
}

/** A project with app-spec.json that is packaged with Electron. */
function isDesktopRoot(root) {
  if (!root) return false;
  if (existsSync(join(root, "electron", "main.mjs"))) return true;
  try {
    return DESKTOP_DEP.test(readFileSync(join(root, "package.json"), "utf8"));
  } catch {
    return false;
  }
}

/** A project with app-spec.json that is packaged for a phone. */
function isMobileRoot(root) {
  if (!root) return false;
  if (existsSync(join(root, "android")) || existsSync(join(root, "capacitor.config.ts")) || existsSync(join(root, "capacitor.config.json"))) return true;
  try {
    return MOBILE_DEP.test(readFileSync(join(root, "package.json"), "utf8"));
  } catch {
    return false;
  }
}

/** Why this call is Android work, or null when it does not. */
function mobileStartReason(name, a) {
  if (SHELL_TOOLS.has(name)) {
    const cmd = String(a.command ?? "");
    if (MOBILE_INSTALL.test(cmd)) return "it installs Capacitor";
    if (MOBILE_BUILD.test(cmd)) return "it builds the Android APK";
    if (MOBILE_COMMAND.test(cmd)) return "it adds or syncs the Android project";
    if (ANDROID_IN_COMMAND.test(cmd) && ANDROID_WRITE.test(cmd)) return "it edits the Android project from the shell";
    return null;
  }
  for (const f of touchedFiles(name, a)) {
    const path = String(f.path ?? "");
    const file = basename(path);
    if (MOBILE_CONFIG.test(file)) return `${file} is the Capacitor config`;
    if (ANDROID_PATH.test(path)) return `${file} is Android project code`;
    if (file !== "package.json" || !MOBILE_DEP.test(f.text)) continue;
    if (!MOBILE_DEP.test(existing(path))) return "it adds Capacitor to package.json";
  }
  return null;
}

function toolIdentity(token) {
  const name = String(token).toLowerCase();
  if (name.startsWith("postgres")) return TOOL_BY_NAME.postgres;
  return TOOL_BY_NAME[name] ?? { label: token, id: name };
}

/** Shell text with quoting and grouping punctuation flattened, so wrapped manager arguments read as a command. */
function shellProbe(command) {
  return String(command).replace(/[`"'“”‘’$@(){}\[\],]/g, " ");
}

/** The game tool a shell command would download, or null. The .NET build of Godot is a different program. */
function toolDownload(name, a) {
  if (!SHELL_TOOLS.has(name)) return null;
  const raw = String(a.command ?? "");
  const cmd = shellProbe(raw);
  const tools = [...cmd.matchAll(GUARDED_TOOL)];
  if (GODOT_MONO_REQUEST.test(raw) && !tools.some(([, token]) => !/^godot/i.test(token))) return null;
  const installer = TOOL_INSTALLER.exec(cmd);
  if (installer) return toolIdentity(installer[1]);
  const wrapped = MANAGER_ALIAS_INSTALL.test(raw) || ALIASED_MANAGER_INSTALL.test(raw) || (/\b(?:Get-Command|gcm)\b/i.test(cmd) && SHELL_MANAGER.test(cmd) && INSTALL_ACTION.test(cmd));
  if (tools.length > 0 && wrapped) return toolIdentity(tools[tools.length - 1][1]);
  if (TOOL_FETCH.test(raw)) {
    const archive = TOOL_ARCHIVE.find(({ re }) => re.test(raw));
    if (archive) return { label: archive.label, id: archive.id };
  }
  if (tools.length > 0 && (CONTAINER_FETCH.test(raw) || CONTAINER_FETCH.test(cmd))) return toolIdentity(tools[tools.length - 1][1]);
  return null;
}

/** What game-tools.mjs has already installed here, as "godot 4.8 at <path>". */
function installedTools() {
  try {
    const root = process.env.GAME_TOOLS_ROOT || join(homedir(), "GameTools");
    const record = JSON.parse(readFileSync(join(root, "tools.json"), "utf8"));
    return Object.entries(record).filter(([, t]) => typeof t?.path === "string" && existsSync(t.path)).map(([id, t]) => `${id} ${t.version ?? ""} at ${t.path}`);
  } catch {
    return [];
  }
}

/** Why this call writes a Godot project, or null when it does not. */
function godotReason(name, a) {
  if (SHELL_TOOLS.has(name)) return GODOT_SHELL_WRITE.test(String(a.command ?? "")) ? "it writes a Godot file from the shell" : null;
  for (const f of touchedFiles(name, a)) {
    const file = basename(String(f.path ?? ""));
    if (GODOT_FILE.test(file)) return `${file} is a Godot file`;
  }
  return null;
}

/** Why this call writes game code, or null when it does not. */
function gameReason(name, a) {
  if (SHELL_TOOLS.has(name)) {
    const cmd = String(a.command ?? "");
    if (ENGINE_INSTALL.test(cmd)) return "it installs a game engine";
    if (ENGINE_CODE.test(cmd)) return "it writes Phaser or PixiJS code from the shell";
    return null;
  }
  for (const f of touchedFiles(name, a)) {
    const file = basename(String(f.path ?? ""));
    if (GAME_FILE.test(file)) return `${file} is a game entry file`;
    if (!CODE_EXT.has(extname(file).toLowerCase())) continue;
    if (ENGINE_CODE.test(f.text)) return `${file} is Phaser or PixiJS code`;
    if (CANVAS_2D.test(f.text) && /requestAnimationFrame/.test(f.text) && GAME_WORDS.test(f.text)) {
      return `${file} is a hand-drawn canvas game`;
    }
  }
  return null;
}

export function apply(ctx) {
  ctx.effect(() =>
    ctx.systemPrompt.section({
      name: "deepseek-harness:skills-policy",
      order: 150,
      text: () => {
        try {
          return readFileSync(new URL("./prompts/skills-policy.md", import.meta.url), "utf8");
        } catch {
          return FALLBACK["deepseek-harness:skills-policy"];
        }
      },
    }),
  );

  // ---- skill guard (pre-execute) ------------------------------------------
  const loadedByAgent = new WeakMap();
  const loadedFor = (agent) => {
    let set = loadedByAgent.get(agent);
    if (set === undefined) {
      set = new Set();
      loadedByAgent.set(agent, set);
    }
    return set;
  };
  const canLoadSkills = (agent) => {
    try {
      return ctx.tools.get("skill", agent) !== undefined;
    } catch {
      return true;
    }
  };

  const hasTool = (tool, agent) => {
    try {
      return ctx.tools.get(tool, agent) !== undefined;
    } catch {
      return false;
    }
  };

  // What the owner said in this conversation, oldest first, and how much of it came before the line-up picture.
  const saidByAgent = new WeakMap();
  const saidTo = (agent) => {
    let said = saidByAgent.get(agent);
    if (said === undefined) {
      said = { list: [], ids: new Set(), picture: undefined };
      saidByAgent.set(agent, said);
      try {
        for (const e of agent.session?.snapshotEvents?.() ?? []) if (e?.type === "user/message") hear(said, e.data); // after a restart or a compaction
      } catch {
        // no history: the messages of this run are enough
      }
    }
    return said;
  };
  const hear = (said, m) => {
    if (!OWNER_KINDS.has(m?.source?.kind) || (m.id !== undefined && said.ids.has(m.id))) return;
    if (m.id !== undefined) said.ids.add(m.id);
    const text = (Array.isArray(m.content) ? m.content : []).filter((b) => b?.type === "text").map((b) => ownerText(String(b.text ?? ""))).join("\n");
    if (text.trim()) {
      said.list.push({ text });
      said.pictureJob = pictureJob(text, m.content.some((b) => b?.type === "image"));
      said.imageFailed = false;
    }
  };

  // A skill the user invoked by name arrives as a message, not as a skill tool call.
  ctx.on("agent/pre-step", ({ agent, messages }, next) => {
    try {
      if (agent !== undefined && Array.isArray(messages)) {
        const said = saidTo(agent);
        for (const m of messages) {
          hear(said, m);
          if (m?.source?.kind === "skill-invocation" && typeof m.source.name === "string") loadedFor(agent).add(m.source.name);
        }
      }
    } catch {
      // never break the step
    }
    return next();
  });

  ctx.on("tools/pre-execute", async (exec, next) => {
    const gate = await next();
    try {
      if (gate?.kind !== undefined && gate.kind !== "allow") return gate;
      if (exec?.agent === undefined) return gate;
      const loaded = loadedFor(exec.agent);
      const a = args(exec);
      if (exec.name === "skill") {
        if (typeof a.name === "string" && a.name.trim()) loaded.add(a.name.trim());
        return gate;
      }
      let callText = ""; try { callText = JSON.stringify(a); } catch { callText = ""; }
      if (KEY_STORE.test(callText)) {
        return {
          kind: "deny",
          reason: "Skill guard: this call reaches the harness key store (.credentials.yaml). An agent never reads, copies or uses the owner's keys, in a command, a script or a file. Pictures come from the generate_image tool, which takes reference_images to edit a picture or to draw from one. If a tool is missing something, tell the owner instead.",
        };
      }
      if (!FILE_TOOLS.has(exec.name) && !SHELL_TOOLS.has(exec.name)) return gate;
      {
        const said = saidTo(exec.agent);
        if (said.pictureJob && !said.imageFailed && hasTool(IMAGE_TOOL, exec.agent)) {
          const code = SHELL_TOOLS.has(exec.name) ? String(a.command ?? "") : addedText(exec.name, a).map((f) => f.text).join("\n");
          const plan = SHELL_TOOLS.has(exec.name) && /\bplannable\s+create\b/.test(code);
          if (plan || PIXEL_WORK.test(code)) {
            return {
              kind: "deny",
              reason: `Skill guard: the owner asked for a picture, and this call ${plan ? "writes a plan for it" : "cuts, zooms, measures or repaints it with a script"}. A picture job is one call: ${IMAGE_TOOL} with the owner's picture in reference_images and a prompt that names what changes, the exact new words and numbers, and that everything else stays. Look at the whole result once, and call it again only to correct a mistake. If that tool fails, a script is allowed.`,
            };
          }
        }
      }
      if (!canLoadSkills(exec.agent)) return gate; // an agent without the skill tool cannot satisfy the guard

      for (const { after } of FILE_TOOLS.has(exec.name) ? sheetChanges(exec.name, a, MEDIA_FILE, mediaSheet) : []) {
        const request = typeof after.request === "string" ? after.request : "";
        if (!realQuote(request) || /\bTODO\b/.test(request)) continue;
        const said = saidTo(exec.agent);
        const heard = said.list.map((m) => plainWords(m.text));
        const parts = request.split(/\.{3}|…/).map(plainWords).filter((p) => p.trim());
        if (said.list.length && (parts.length === 0 || !parts.every((p) => heard.some((m) => m.includes(p))))) {
          return { kind: "deny", reason: `Skill guard: the media spec says the owner asked "${request.slice(0, 120)}", and no message from the owner holds those words. Copy their own words, in their language.` };
        }
        if (ASKS_MODEL.test(request) && Array.isArray(after.characters) && after.characters.length === 0) {
          return {
            kind: "deny",
            reason: `Skill guard: the owner asked "${request.slice(0, 120)}": a character in 3D or in Blender. The video films the model that reached CHARACTER PASS with ${CHARACTER_SKILL}, listed in characters. Pictures, a reference sheet or a scene of reference planes are not that result, and the request is never made smaller without asking the owner. Make the character first: the turnaround sheet, the owner's yes, then the model part by part.`,
          };
        }
      }

      if (FILE_TOOLS.has(exec.name) && touchedFiles(exec.name, a).length > 0) {
        const taskSkills = [...loaded].filter((s) => !ALWAYS_ON.has(s));
        if (taskSkills.length === 0) {
          return {
            kind: "deny",
            reason:
              "Skill guard: no task skill is loaded in this session (sandbox-mode, plannable and organizer do not count). Load the skill that governs this change with the skill tool, then repeat this call - senior-code-craft (writing or restructuring code), senior-production-defaults (framework defaults, scaffold), ui-design (web UI), game-design + game-living-2d or game-engine-godot + game-art-pipeline + game-engine-web (a game), project-quality-chain (a done or ship claim). Repeating the call without loading one is refused again.",
          };
        }
      }

      if (FILE_TOOLS.has(exec.name) && !loaded.has(RPG_SKILL) && touchedFiles(exec.name, a).some((f) => RPG_DATA.test(basename(String(f.path ?? ""))))) {
        return {
          kind: "deny",
          reason: `Skill guard: rpg-data.json is idle-RPG game data and ${RPG_SKILL} is not loaded. Load it with the skill tool and follow it: the data schema, the minimums and check-rpg.mjs live there.`,
        };
      }

      if (FILE_TOOLS.has(exec.name) && touchedFiles(exec.name, a).some((f) => ART_INVENTORY.test(basename(String(f.path ?? ""))))) {
        const missing = missingGameSkills(ART_SKILLS, loaded);
        if (missing.length > 0) {
          return {
            kind: "deny",
            reason: `Skill guard: game-content.json decides what the characters of the game are, and ${missing.join(" and ")} ${missing.length > 1 ? "are" : "is"} not loaded. Load ${missing.join(" and ")} with the skill tool and follow them: a generated picture is the concept, and the character in the game is a living body made from it, with bones, in 2D or in 3D as the owner asked. Then repeat this call.`,
          };
        }
      }

      const stand = placeholderReason(exec.name, a);
      if (stand) {
        return {
          kind: "deny",
          reason: `Skill guard: this call puts ${stand}, a file the user sees. Nothing on a screen may be a stand-in. Write the real content the owner gave you; if you do not have it, ask, or leave that part off the screen and name it in your report.`,
        };
      }

      const tool = toolDownload(exec.name, a);
      if (tool) {
        const here = installedTools();
        const already = here.length ? ` Already installed: ${here.join("; ")}.` : "";
        const mcp = `mcp__${GAMETOOLS_MCP}__`;
        if (tool.id === "aseprite") {
          return {
            kind: "deny",
            reason: `Skill guard: this call tries to download or install Aseprite directly from the shell. Aseprite is proprietary and paid, not open source, and gametools never fetches or downloads it.${already} Call \`${mcp}tools_status\` (tools_status) to use a copy the owner already has. If it is missing, call \`${mcp}tools_ensure\` (tools_ensure) with id \`aseprite\`: it refuses the proprietary paid tool and offers \`libresprite\`, the free open-source alternative, instead. Only the owner can decide to buy or install Aseprite.`,
          };
        }
        if (tool.id === "godot" || tool.id === "blender" || tool.id === "kaykit-adventurers") {
          return {
            kind: "deny",
            reason: `Skill guard: this call downloads ${tool.label}, and the computer has not been checked for it.${already} Load ${ENGINE_SKILL} and call \`${mcp}tools_status\` (tools_status), or run \`node <its base>/scripts/game-tools.mjs status\`, and use what it lists as READY. If a listed, free, open-source, pinned tool is really missing, \`${mcp}tools_ensure\` (tools_ensure) with id \`${tool.id}\` installs it on first need without asking again; the CLI fallback is \`ensure ${tool.id} --yes\`. Any other tool, paid or proprietary tool, licence or agreement, or administrator prompt still goes to the owner.`,
          };
        }
        return {
          kind: "deny",
          reason: `Skill guard: this call would download or install ${tool.label} directly from the shell, outside the gametools catalogue.${already} Use the \`gametools\` MCP server instead: call \`${mcp}tools_status\` (tools_status) first, then \`${mcp}tools_ensure\` (tools_ensure) with id \`${tool.id}\` when it is missing. tools_ensure looks first and reuses an installed copy; a listed, free, open-source, pinned tool installs on first need without asking again after its checksum is checked. Any other tool, paid or proprietary tool, licence or agreement, or administrator prompt still goes to the owner. If the MCP tools are not loaded, load ${ENGINE_SKILL} and run \`node <its base>/scripts/game-tools.mjs ensure ${tool.id} --yes\`.`,
        };
      }

      const character = FILE_TOOLS.has(exec.name) ? touchedFiles(exec.name, a).map((f) => String(f.path ?? "")).find((f) => CHARACTER_FILE.test(f)) : undefined;
      if (character && !loaded.has(CHARACTER_SKILL)) {
        return {
          kind: "deny",
          reason: `Skill guard: this call writes ${basename(character)}, part of a character made from the owner's picture, and ${CHARACTER_SKILL} is not loaded. Load it with the skill tool and follow it: a turnaround sheet the owner approves, a blockout, then one part at a time with the head first, each matched in front, left, right and back views in the picture's own look.`,
        };
      }

      const build = FILE_TOOLS.has(exec.name)
        ? addedText(exec.name, a).find((f) => /\.py$/i.test(String(f.path ?? "")) && BLENDER_SCRIPT.test(f.text) && CHARACTER_PARTS.test(f.text) && MESH_BUILD.test(f.text))
        : undefined;
      if (build && !loaded.has(CHARACTER_SKILL)) {
        return {
          kind: "deny",
          reason: `Skill guard: this call writes ${basename(String(build.path))}, a Blender script that builds a character (a head, eyes or hair out of meshes), and ${CHARACTER_SKILL} is not loaded. Load it with the skill tool and follow it: the turnaround sheet and the owner's yes, a blockout, then one part at a time with the head first, each matched in all four views. A whole character built in one script, a "previs" or a "proof of concept", is never the result.`,
        };
      }

      const godot = godotReason(exec.name, a);
      if (godot && !loaded.has(ENGINE_SKILL)) {
        return {
          kind: "deny",
          reason: `Skill guard: this call writes a Godot game (${godot}) and ${ENGINE_SKILL} is not loaded. Load it with the skill tool and follow it: the installed engine, where living characters come from, measured clip speeds, blended animation, and how to run, record and look at the game.`,
        };
      }

      for (const { after } of FILE_TOOLS.has(exec.name) ? sheetChanges(exec.name, a, MOTION_FILE, motionSheet) : []) {
        const said = saidTo(exec.agent);
        const invented = inventedQuote(after, said, said.board);
        if (invented) return { kind: "deny", reason: `Skill guard: ${quoteReason(invented, "motion.json", "motion board")} The owner decides how their characters move.` };
      }

      for (const { before, after } of FILE_TOOLS.has(exec.name) ? sheetChanges(exec.name, a, DESIGN_FILE, designSheet) : []) {
        const invented = inventedQuote(after, saidTo(exec.agent));
        if (invented) return { kind: "deny", reason: `Skill guard: ${quoteReason(invented)} The owner decides the design.` };
        const style = (d) => JSON.stringify([d.style.name, d.style.heads_tall]);
        if (before && realQuote(before.owner.approved) && before.owner.approved === after.owner.approved && style(before) !== style(after)) {
          return {
            kind: "deny",
            reason: `Skill guard: the owner approved "${before.style.name}", and this call changes the style under that approval. Change the characters to fit the style they asked for. If the owner asked for another style, clear owner.approved, make a new line-up picture and ask again.`,
          };
        }
      }

      const start = appStartReason(exec.name, a);
      // a browser game may scaffold with Vite under game-engine-web; the app spec always needs webapp-build
      const gameStart = start !== null && start !== SPEC_REASON && loaded.has("game-engine-web");
      if (start && !loaded.has(APP_SKILL) && !gameStart) {
        return {
          kind: "deny",
          reason: `Skill guard: this call starts a web app (${start}) and ${APP_SKILL} is not loaded. Load ${APP_SKILL} with the skill tool, and ui-design for the look, and follow them: the app spec, the starter with a real data store, and check-app.mjs, which refuses placeholder screens, mock data, dead buttons and data lost on reload.`,
        };
      }

      const desk = desktopStartReason(exec.name, a);
      if (desk && !loaded.has(DESKTOP_SKILL)) {
        return {
          kind: "deny",
          reason: `Skill guard: this call starts a desktop app (${desk}) and ${DESKTOP_SKILL} is not loaded. Load ${DESKTOP_SKILL} and ${APP_SKILL} with the skill tool and follow them: scripts/add-desktop.mjs adds a locked-down Electron shell to the web app, and check-app.mjs --exe proves the packaged app.`,
        };
      }

      const mob = mobileStartReason(exec.name, a);
      if (mob && !loaded.has(MOBILE_SKILL)) {
        return {
          kind: "deny",
          reason: `Skill guard: this call is Android work (${mob}) and ${MOBILE_SKILL} is not loaded. Load ${MOBILE_SKILL} and ${APP_SKILL} with the skill tool and follow them: scripts/add-mobile.mjs adds Capacitor and the android/ project to the web app, and check-app.mjs --apk proves the installed APK on an emulator or a phone. A browser tab is not the app. Then repeat this call.`,
        };
      }

      const reason = gameReason(exec.name, a);
      if (reason) {
        const missing = missingGameSkills(GAME_SKILLS, loaded);
        if (missing.length > 0) {
          return {
            kind: "deny",
            reason: `Skill guard: this call writes game code (${reason}) and ${missing.join(" and ")} ${missing.length > 1 ? "are" : "is"} not loaded. Load ${missing.join(" and ")} with the skill tool and follow them: the characters are living bodies made from the pictures that generate_image gives as their concept - in a 2D game the picture itself with bones in Phaser 4, in a 3D game bodies on a Godot stage under the Phaser menus; check-puppets or check-godot --web, then check-art and check-runtime decide done. Pictures that only slide about are for an owner who asked for them. Shapes, placeholders and one hand-drawn game.html are refused. Then repeat this call.`,
          };
        }
      }
      return gate;
    } catch {
      return gate;
    }
  });

  // ---- gate tracking (post-execute) ----------------------------------------
  // Added 2026-12-10. After game code changes, the agent is reminded which gates must pass, and every
  // gate result it runs is read back: a FAIL is answered with "not done". This cannot stop a turn from
  // ending (the app has no blocking turn-end hook); it puts the facts in front of the model.
  const gamesByAgent = new WeakMap();
  const gameFor = (agent) => {
    let g = gamesByAgent.get(agent);
    if (g === undefined) {
      g = { dirty: false, rpg: false, results: new Map() };
      gamesByAgent.set(agent, g);
    }
    return g;
  };
  // Session format v4 refuses the retired { kind: "plugin", plugin } wrapper and fails the turn
  // ("format v4 message requires a producer-owned source kind"): a producer names itself in kind.
  const note = (text) => {
    const m = { role: "user", content: [{ type: "text", text }], source: { kind: name }, id: randomUUID() };
    Object.freeze(m.content[0]);
    Object.freeze(m.content);
    Object.freeze(m.source);
    return Object.freeze(m);
  };
  const resultText = (decision, result) =>
    (decision.content ?? result?.content ?? []).filter((b) => b?.type === "text").map((b) => b.text).join("\n");
  const needed = (g) => [...(g.puppets ? ["CHECK-PUPPETS"] : []), "CHECK-ART", "CHECK-RUNTIME", ...(g.rpg ? ["CHECK-RPG"] : [])];
  const appsByAgent = new WeakMap();
  const appFor = (agent) => {
    let p = appsByAgent.get(agent);
    if (p === undefined) {
      p = { dirty: false };
      appsByAgent.set(agent, p);
    }
    return p;
  };
  const isAppFile = (path) => APP_SOURCE_EXT.has(extname(path).toLowerCase()) && !/[\\/](?:node_modules|dist|\.work)[\\/]/.test(path) && appRoot(path) !== null;

  const godotByAgent = new WeakMap();
  const godotFor = (agent) => {
    let p = godotByAgent.get(agent);
    if (p === undefined) {
      p = { dirty: false };
      godotByAgent.set(agent, p);
    }
    return p;
  };

  ctx.on("tools/post-execute", async (exec, result, next) => {
    const decision = await next();
    try {
      if (decision?.kind !== "accept" || exec?.agent === undefined) return decision;
      const a = args(exec);
      const g = gameFor(exec.agent);
      const notes = [];
      if (exec.name === IMAGE_TOOL) saidTo(exec.agent).imageFailed = Boolean(result?.isError);
      if (exec.name === ASK_TOOL && !result?.isError) {
        const text = resultText(decision, result);
        if (text.trim()) saidTo(exec.agent).list.push({ text: ownerText(text) });
        return decision;
      }
      if (SHELL_TOOLS.has(exec.name) && !result?.isError && /(?:^|\s)--lineup\s/.test(String(a.command ?? ""))) {
        const said = saidTo(exec.agent);
        said.picture = said.list.length;
        notes.push("The line-up picture is made. Open it, show it to the owner, and ask whether this is the style they want. Build on only after their yes, and quote that yes in owner.approved.");
      }
      if (SHELL_TOOLS.has(exec.name) && !result?.isError && /\bmotion-board\.mjs\b/.test(String(a.command ?? ""))) {
        const said = saidTo(exec.agent);
        said.board = said.list.length;
        notes.push("The motion board is made. Watch every character in it yourself first, then give the page to the owner, ask how they like the way the characters move, and stop. Quote their answer in owner.approved of content/motion.json.");
      }
      if (FILE_TOOLS.has(exec.name)) {
        if (result?.isError) return decision; // a refused or failed write changed nothing
        const touched = touchedFiles(exec.name, a);
        const godotRoots = touched.filter((f) => GODOT_SOURCE.test(basename(String(f.path ?? "")))).map((f) => godotRoot(String(f.path ?? ""))).filter((r) => r !== null);
        if (godotRoots.length) {
          const p = godotFor(exec.agent);
          if (!p.dirty) {
            notes.push(
              godotRoots.some((r) => existsSync(join(r, "design.json")))
                ? "Godot game files changed, so the game is not done until check-godot.mjs passes on the current files: --root <project>, with the pictures, and --exe on the exported game or --web on the exported web folder (game-engine-godot). Then open .work/godot-check/sheet.png and compare it with the owner's words."
                : "This Godot project has no design.json. For a new game, write the owner's design first (game-engine-godot Step 2): check-godot.mjs judges the game by it. In a project the owner already had, follow its own structure instead.",
            );
          }
          p.dirty = true;
        }
        const appFiles = touched.map((f) => String(f.path ?? "")).filter(isAppFile);
        if (appFiles.length) {
          const p = appFor(exec.agent);
          if (appFiles.some((f) => isMobileRoot(appRoot(f)))) p.mobile = true;
          if (appFiles.some((f) => isDesktopRoot(appRoot(f)))) p.desktop = true;
          if (!p.dirty) {
            notes.push(
              p.mobile
                ? "Mobile app code changed, so the app is not done until these pass on the current files: `npm test`, `npm run build`, then check-app.mjs --apk on the APK `npm run mobile:apk` builds (mobile-build). A browser tab or a web-only check does not count."
                : p.desktop
                  ? "Desktop app code changed, so the app is not done until these pass on the current files: `npm test`, `npm run package`, then check-app.mjs --exe on the packaged app (desktop-build Step 4). `npm start` does not count."
                  : "Web app code changed, so the app is not done until these pass on the current files: `npm test`, `npm run build`, then check-app.mjs on that build (webapp-build Step 5). A dev server does not count.",
            );
          }
          p.dirty = true;
        }
        const files = touched.map((f) => basename(String(f.path ?? "")));
        const rpg = files.some((f) => RPG_DATA.test(f));
        const game = gameReason(exec.name, a) !== null || rpg;
        if (rpg) g.rpg = true;
        if (touched.some((f) => PUPPET_FILE.test(String(f.path ?? "")))) g.puppets = true;
        const wasClean = !g.dirty;
        if (game) {
          g.dirty = true;
          g.results.clear();
        }
        if (game && wasClean) {
          notes.push(
            `Game code or data changed, so the game is not done until these pass on the current files: ${needed(g).map((k) => GATE_COMMAND[k]).join(", ")}, plus \`npx vite build\` before check-runtime${g.rpg ? ' and \`node --test "src/core/*.test.mjs"\`' : ""}. Run them before you report done, then open the screenshots in .work/game-runtime.`,
          );
        }
      } else if (SHELL_TOOLS.has(exec.name)) {
        const text = resultText(decision, result);
        const made = [...text.matchAll(CHARACTER_LINE)].pop();
        if (made) {
          const [, gate, stage, verdict] = made;
          if (gate === "CHARACTER") notes.push(verdict === "PASS"
            ? "CHARACTER PASS on the model as it is now. Show the owner the four views in .work/character/<id>/final/ and final/check-whole/compare.png, and ask whether this is their character. Only their own words are a yes."
            : "CHARACTER FAIL: the character is not done and is not shown as the result. Fix every FAIL line and run check-character.mjs again.");
          else if (gate === "PART") notes.push(verdict === "PASS"
            ? `PART ${stage} PASS. Go on to the next stage only now, and turn the model to all four sides after every change.`
            : `PART ${stage} FAIL. Open compare.png and details.png of this round, fix only what they show, film a new round and judge it again. Never start the next part, and never loosen a limit. After twelve failed rounds, stop and show the owner.`);
          else if (verdict === "FAIL") notes.push(`${gate} FAIL: the character has no approved sheet to be built against yet. Fix it before any modelling.`);
        }
        const all = [...text.matchAll(GATE_LINE)];
        if (all.length === 0) return notes.length === 0 ? decision : { ...decision, additionalContexts: [...(decision.additionalContexts ?? []), ...notes.map(note)] };
        const engine = all.filter(([, gate]) => gate === "CHECK-GODOT");
        if (engine.length > 0) {
          const p = godotFor(exec.agent);
          const cmd = String(a.command ?? "");
          const root = [...text.matchAll(/^Project: (.+?)\s*$/gm)].pop()?.[1]; // the gate prints the full path
          const sheet = root ? designSheet(existing(join(root, "design.json"))) : null;
          const invented = sheet ? inventedQuote(sheet, saidTo(exec.agent)) : null;
          if (engine[engine.length - 1][2] === "FAIL") {
            p.dirty = true;
            notes.push("CHECK-GODOT refused the game: it is not done. Fix every FAIL line in the models, the clips or the code and run the gate again. Never change the owner's words, the style or heads_tall to get a pass: the owner decides those.");
          } else if (invented) {
            p.dirty = true;
            notes.push(`CHECK-GODOT passes, but ${quoteReason(invented)} The game is not done.`);
          } else if (/--no-shots\b/.test(cmd)) {
            notes.push("That CHECK-GODOT run took no pictures, so it does not count as done. Run it without --no-shots.");
          } else {
            p.dirty = false;
            notes.push("CHECK-GODOT passes on the current files. Before you report done, open .work/godot-check/sheet.png, say what you saw, and compare it with the owner's words; the owner has the last word on the look.");
          }
        }
        const app = all.filter(([, gate]) => gate === "CHECK-APP");
        if (app.length > 0) {
          const p = appFor(exec.agent);
          const last = app[app.length - 1];
          const desktopRun = /\bmode=desktop\b/.test(last[0]);
          const mobileRun = /\bmode=apk\b/.test(last[0]);
          if (desktopRun) p.desktop = true;
          if (mobileRun) p.mobile = true;
          if (last[2] === "FAIL") {
            p.dirty = true;
            notes.push("CHECK-APP refused the app: it is not done. Fix every FAIL line in the code, rebuild, and run the gate again. Never delete a flow, loosen an expect, drop a reload step, or take a screen or feature out of app-spec.json to get a pass.");
          } else if (p.dirty && p.mobile && !mobileRun) {
            notes.push("That CHECK-APP checked a web build, but this is a mobile app: it is not done. Run `npm run mobile:apk`, then check-app.mjs --apk on the APK (mobile-build). A browser tab is not the app.");
          } else if (p.dirty && p.desktop && !desktopRun) {
            notes.push("That CHECK-APP checked a web build, but this is a desktop app: it is not done. Run `npm run package`, then check-app.mjs --exe on the packaged app (desktop-build Step 4).");
          } else if (p.dirty) {
            p.dirty = false;
            notes.push("CHECK-APP passes on this build. Before you report done, open the screenshots in .work/app-check and say what you saw; ui-design judges the look, and the owner approves through live-preview-gate.");
          }
        }
        const seen = all.filter(([, gate]) => gate !== "CHECK-APP" && gate !== "CHECK-GODOT");
        for (const [, gate, verdict] of seen) {
          g.results.set(gate, verdict);
          if (gate === "CHECK-RPG") g.rpg = true;
          if (gate === "CHECK-PUPPETS") g.puppets = true;
        }
        const failed = seen.length === 0 ? [] : [...g.results].filter(([, v]) => v === "FAIL").map(([k]) => k);
        if (seen.length === 0) {
          // only the app gate ran
        } else if (failed.length > 0) {
          g.dirty = true;
          notes.push(`${failed.join(" and ")} refused the game: it is not done. Fix every finding in the art, the data or the code and run the gate again. Never lower a threshold, delete a scene or an asset, or skip a gate to get a pass.`);
        } else {
          const missing = needed(g).filter((k) => g.results.get(k) !== "PASS");
          if (missing.length === 0 && g.dirty) {
            g.dirty = false;
            notes.push("Every game gate passes on the current files. Before you report done, open the screenshots in .work/game-runtime and say what you saw; the owner approves through live-preview-gate.");
          } else if (missing.length > 0) {
            notes.push(`Still to run before the game is done: ${missing.map((k) => GATE_COMMAND[k]).join(", ")}.`);
          }
        }
      }
      if (notes.length === 0) return decision;
      return { ...decision, additionalContexts: [...(decision.additionalContexts ?? []), ...notes.map(note)] };
    } catch {
      return decision;
    }
  });
}
