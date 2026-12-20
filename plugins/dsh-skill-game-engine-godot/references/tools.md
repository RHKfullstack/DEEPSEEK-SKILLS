# The game tools on this computer

Part of the `game-engine-godot` skill. `<base>` means the same as in its SKILL.md.

It looks for Godot, its export templates, Blender, the rigged starter characters, Krita, LibreSprite,
Audacity, Nakama, PostgreSQL, Redis and git. The tools it installs are free and open source. Aseprite
is proprietary and paid, not open source: it is only used when the owner already has it, and is never
downloaded. It checks its own record, PATH, the Windows program list, Program Files, winget, scoop,
Steam, WSL for PostgreSQL and Redis, Downloads and the Desktop. A tool counts only when it answers
with its version, so a folder left by an uninstall does not count. It never touches the network.

A listed, free, open-source, pinned tool in the `gametools` catalogue installs on first need without
asking again. Call `tools_ensure` with its id, or run this when the MCP server is not loaded:

```
node <base>/scripts/game-tools.mjs ensure <id ...> --yes
```

It reuses what is already installed and downloads only what is missing, checks the pinned SHA-256
where one is published, continues a broken download, and keeps the archives. Everything it downloads
lands in one folder, `GameTools` in the owner's home folder.

Everything else still goes to the owner first: a tool not in the catalogue, a paid or proprietary
tool such as Aseprite (not open source; never fetched; LibreSprite is the free open-source
alternative), an unknown tool, a licence or agreement to accept, or an administrator prompt.
Automatic install without asking applies only to listed, free, open-source, pinned tools.

Never fetch or install Godot, Blender, the starter characters, Krita, LibreSprite, Audacity, Nakama,
PostgreSQL, Redis or Aseprite with `curl`, `Invoke-WebRequest`, `winget`, `choco`, `apt`, `git clone`
or a browser. The skill guard refuses it and sends you to the `gametools` MCP server.
`game-tools.mjs` is the only way in, because it looks first.

The `gametools` MCP server offers seven tools: `tools_status`, `tools_ensure`, `tool_run`,
`project_snapshot`, `project_restore_copy`, `service_start` and `service_stop`. Use `tool_run` for
fixed jobs it supports (Godot import, headless run and export; Blender with a script file; Krita and
LibreSprite export), with arguments as a list, never a shell string. It can also open Audacity, which
is open source, but batch or CLI control of Audacity 4 is not yet proven. Use `project_snapshot` for a
restore point in git under `refs/gametools/`; it never touches the owner's branch, index or commits.
Use `project_restore_copy` to put a restore point into a new folder; it never writes over the project.
Use `service_start` and `service_stop` for one project's `postgres`, `redis` or `nakama`: 127.0.0.1
only, its own folder, port and password (kept in a file outside git and never printed); stop only
what the server started. If the MCP tools are not loaded in this session, use the script and the
commands in this skill directly.
