/**
 * dsh-deepseek-skills - one installable bundle for the whole pack.
 *
 * The pack is no longer two merged plugins. Each skill is its own package under `plugins/`,
 * with its own SKILL.md, gate script and templates, so a skill can be read, versioned and
 * reviewed on its own. This entry point mounts all of them on one context.
 */
import { readdirSync, existsSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const ROOT = dirname(fileURLToPath(import.meta.url));
const PLUGINS = join(ROOT, "plugins");

export const name = "dsh-deepseek-skills";
export const inject = ["skills"];

const packageDirs = () =>
  readdirSync(PLUGINS, { withFileTypes: true })
    .filter((e) => e.isDirectory() && e.name.startsWith("dsh-"))
    .filter((e) => existsSync(join(PLUGINS, e.name, "index.js")))
    .map((e) => e.name)
    .sort();

export async function apply(ctx) {
  for (const dir of packageDirs()) {
    const mod = await import(pathToFileURL(join(PLUGINS, dir, "index.js")).href);
    if (typeof mod.apply !== "function") continue;
    await mod.apply(ctx);
  }
}

export const pluginCount = packageDirs().length;