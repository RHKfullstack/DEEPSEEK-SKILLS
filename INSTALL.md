# Install

Installed size: **60 packages** — 56 skill packages, 3 policy plugins and 1 MCP server plugin. They register 58 skills: `webapp-build` also registers `desktop-build` and `mobile-build`.

Two independent install paths. You can use either one alone.

## 1. User-level skills (no install, no restart)

These are plain markdown bundles discovered from the DSH home directory.

```
copy skills\*  ->  %USERPROFILE%\.dsh\skills\
```

Result:

```
~/.dsh/skills/
├── casino-compliance/SKILL.md
├── casino-game-math/SKILL.md
├── casino-rng-provably-fair/SKILL.md
├── casino-wallet-ledger/SKILL.md
├── client-code-intake/SKILL.md
├── code-language-policy/SKILL.md
├── context-handoff/SKILL.md
├── creative-designer/SKILL.md
├── diagram-and-wireframe/SKILL.md
├── encoding-hygiene/SKILL.md
├── icon-design/SKILL.md
├── game-assets/SKILL.md
├── game-backend/SKILL.md
├── game-client-2d/SKILL.md
├── game-client-3d/SKILL.md
├── game-design/SKILL.md
├── game-netcode/SKILL.md
├── game-quality-gate/SKILL.md
├── lead-delegation/SKILL.md
├── motion-and-video/SKILL.md
├── live-preview-gate/SKILL.md
├── project-quality-chain/SKILL.md
├── senior-app-security/SKILL.md
├── senior-background-jobs/SKILL.md
├── senior-code-craft/SKILL.md
├── senior-database-design/SKILL.md
├── senior-frontend-engineering/SKILL.md
├── senior-production-defaults/SKILL.md
├── senior-quality-gate/SKILL.md
├── source-verification/SKILL.md
├── stack-index/SKILL.md
├── stack-php-mysql/SKILL.md
├── stack-python/SKILL.md
└── ui-design/SKILL.md
```

Each directory holds a `SKILL.md` with YAML frontmatter (`name`, `description`), then the body.

**Verification:** the skill appears in the catalog on the next model turn. The filesystem provider watches the directory, so no restart and no install step is needed.

```powershell
# confirm the loader sees them
Get-ChildItem "$env:USERPROFILE\.dsh\skills" -Directory | ForEach-Object { $_.Name }
```

If a skill does not appear, the frontmatter is malformed — the first line must be `---`, and `name` and `description` must both be present.

## 2. Plugin packages

These register skills programmatically and inject the compact policy sections into the system prompt. They are npm packages consumed through a DSH profile.

```powershell
# from a profile directory, e.g. ~/.dsh/profiles/desktop
pnpm add file:<path-to>\plugins\dsh-deepseek-harness-skills
pnpm add file:<path-to>\plugins\dsh-senior-engineering-skills
```

Then confirm both appear in the profile's `package.json` `dsh.profile.bundles` list and restart DSH.

**Restart is required for plugin packages.** The skill bodies are read into an ESM module at import time, so an edited file on disk does not reach a running session until it restarts. A file-level `pnpm install` also does not re-copy a changed `file:` dependency; remove the installed package directory and `node_modules/.modules.yaml` first.

## Verifying the whole install

1. Catalog size: 58 skills, including the 3 always-on core skills (`sandbox-mode`, `plannable`, `organizer`), plus the harness's own bundled skills.
2. `senior-code-review` must contain the line beginning `> **Stack:**` — that is the bridge to `stack-php-mysql`.
3. Ask for a code review on a Laravel change. Expected automatic loads: `senior-code-review` + `stack-php-mysql`, plus `senior-app-security` when the change touches auth or input.
4. Ask the model to state the context-handoff rule without loading anything. Expected answer: `HANDOFF.md` is kept current as the work advances, no context percentage is ever quoted, a resumed session verifies the state before continuing, and a finished job has its handoff content cleared and replaced. That is `deepseek-harness:handoff-policy` reaching the system prompt. If the answer is "I have no such rule", the plugin did not restart.

## The four always-on policy sections

The harness plugin injects four compact policy sections into the system prompt. They restate a rule that must hold even when the matching skill body is not loaded:

| Section | Owns |
|---|---|
| `deepseek-harness:skills-policy` | Which skills to load on a turn, and when |
| `deepseek-harness:handoff-policy` | The checkpoint rule: `HANDOFF.md` kept current, no invented percentage, resume from the file |
| `deepseek-harness:organizer-policy` | The artifact sink, the deletion gate, the protected set |
| `deepseek-harness:scale-policy` | SMALL / LARGE / HEAVY work and when delegation engages |

The senior-engineering plugin adds its own section for the audit bar.

## Uninstall

- User-level: delete the skill's directory under `~/.dsh/skills/`. Takes effect immediately.
- Plugin: `pnpm remove dsh-deepseek-harness-skills dsh-senior-engineering-skills` from the profile, then restart.
