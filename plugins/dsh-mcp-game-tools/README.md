# dsh-mcp-game-tools

Local `gametools` MCP server for DeepSeek Harness. The plugin is a configuration-only bundle: `cordis.patch.yml` inserts the already installed `@deepseek-ai/dsh-mcp-client` with a stdio server named `gametools`.

The server keeps no second tool catalogue. It calls the sibling `dsh-skill-game-engine-godot/scripts/game-tools.mjs` CLI with `--json`, and it exposes seven fixed tools under `mcp__gametools__*` once the MCP entry is loaded and DSH has been restarted:

- `tools_status` reads the catalogue without network.
- `tools_ensure` installs missing listed free open-source pinned tools after SHA-256 verification. Aseprite is proprietary and paid, is never fetched, and only an already installed licensed copy is detected. Git is look-only.
- `tool_run` runs named jobs only: Godot import, headless run, export; Blender with a script file; Krita, LibreSprite or an already installed Aseprite export; Audacity open. Arguments are an argv list, never a shell string. File arguments must be inside the project or an installed `dsh-skill-*` folder. A time limit applies. Jobs that may write into a project first create a git restore point under `refs/gametools/snapshots/` using a private index; the owner's branch, index and commits are not changed. The project must be a git repository for those jobs.
- `project_snapshot` creates such a restore point. `project_restore_copy` extracts one into a new folder outside the project and refuses to overwrite anything.
- `service_start` starts `postgres`, `redis` or `nakama` for one project on `127.0.0.1` only, with its own state folder, ports and generated passwords. Start `postgres` before `nakama`. `service_stop` stops only a service started by this same server process; stop `nakama` before `postgres`.

Passwords and keys are stored outside git under `C:\Users\admin\GameTools\services\<project-hash>\` and are never returned in tool results or logs. PostgreSQL 18.7 and Redis 8.0.5 are used inside WSL Ubuntu under the `gametools` user and its own data directories, never the owner's ports 5432 or 6379. Nakama 3.42.0 uses the project's own PostgreSQL instance.

Honest limits: Audacity 4.0.2 is open source and can be opened, but batch/export automation is not claimed. Krita and LibreSprite expose non-interactive export only. LibreSprite and Audacity install paths are unit-tested for missing-state reporting and checksum refusal, but their archives were not downloaded or extracted during Part A; Krita 5.3.5 and Nakama 3.42.0 were installed for real. The freshly installed plugin was loaded by DSH in the build session and `mcp__gametools__tools_status` answered; if a session does not list that tool, restart DSH so the final installed code is loaded.

## Restore-point snapshots

Restore-point snapshots (`refs/gametools/snapshots/*`) are never pruned automatically; remove an old one with `git update-ref -d <ref>`. Add `.work/` to the project's `.gitignore` before the first writing job, or the snapshot copies the whole sink into `.git/objects`.
