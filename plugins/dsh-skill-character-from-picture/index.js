import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

// One skill, one plugin. Added 2026-12-18: every character made from the owner's picture, the way an artist works.
// 1.1.0 (2026-12-18): T8 one side (no flipped views of a one-sided character), the sheet pose, all views drawn on one page from reference_images, stop at the sheet for the owner's yes, a 3D request ends in the model, film.py films the passed character for videos in the look it passed in.
// 1.2.0 (2026-12-19): hull.py builds each part from the sheet's outlines and paints it from the owner's drawing; C10 refuses parts still made of boxes, balls or tubes.
const BODY = readFileSync(new URL("./SKILL.md", import.meta.url), "utf8");
const BASE = fileURLToPath(new URL("./", import.meta.url)).replace(/[\\/]+$/, "");

export const name = "dsh-skill-character-from-picture";
export const inject = ["skills"];

export function apply(ctx) {
  ctx.effect(() =>
    ctx.skills.register({
      name: "character-from-picture",
      description:
        "Use when the owner's picture must become a character in Blender. It works like an artist. First a turnaround sheet of front, left, right and back views that the owner approves. Then a blockout, then one part at a time with the head and face first and the hair next, each matched in all four views before the next starts. Everything is filmed in the picture's own look (cel colour and ink for a drawing, never clay) and judged by gates. Nothing is shown before CHARACTER PASS.",
      whenToUse:
        "Use for every character, enemy, pet or mascot made from a picture, in any style, 2D or 3D, before any game or video uses it. Use it when a model does not look like its reference, or when the owner asks for a character only. It opens no game engine.",
      source: "dsh-skill-character-from-picture",
      resourceBase: { kind: "directory", path: BASE },
      content: BODY,
    }),
  );
}
