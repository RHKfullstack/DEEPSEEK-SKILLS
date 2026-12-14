/** Owns resolving markers in shipped source files to path:line evidence locators for exported gates. */

import { readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

export const PROJECT_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");

export function locateMarker(relativePath, marker) {
  const lines = readFileSync(join(PROJECT_ROOT, relativePath), "utf8").split(/\r?\n/);
  const matches = [];
  lines.forEach((line, index) => {
    if (line.includes(marker)) matches.push(index + 1);
  });
  if (matches.length !== 1) {
    throw new Error(`Expected exactly one source marker '${marker}' in ${relativePath}, found ${matches.length}.`);
  }
  return `${relativePath}:${matches[0]}`;
}

export function resolveCodeMarker(marker) {
  const [relativePath, needle] = String(marker).split("#");
  if (!relativePath || !needle) return String(marker);
  const pattern = needle.startsWith("function ") ? needle : `function ${needle}(`;
  return locateMarker(relativePath, pattern);
}
