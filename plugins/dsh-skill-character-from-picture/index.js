import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

// One skill, one plugin. Added 2026-12-18: every character made from the owner's picture, the way an artist works.
// 1.1.0 (2026-12-18): T8 one side (no flipped views of a one-sided character), the sheet pose, all views drawn on one page from reference_images, stop at the sheet for the owner's yes, a 3D request ends in the model, film.py films the passed character for videos in the look it passed in.
// 1.2.0 (2026-12-19): hull.py builds each part from the sheet's outlines and paints it from the owner's drawing; C10 refuses parts still made of boxes, balls or tubes.
// 1.2.1 (2026-12-20): only for games and models; editing or making a picture never loads it.
// 1.3.0 (2026-12-20): rig_check.py refuses a skeleton that tears or spikes the skin, loops that jump and a broken export; detail moved to references/.
const BODY = readFileSync(new URL("./SKILL.md", import.meta.url), "utf8");
const BASE = fileURLToPath(new URL("./", import.meta.url)).replace(/[\\/]+$/, "");

export const name = "dsh-skill-character-from-picture";
export const inject = ["skills"];

export function apply(ctx) {
  ctx.effect(() =>
    ctx.skills.register({
      name: "character-from-picture",
      description:
        "Use only when the owner's picture must become a model in Blender or a body in a 2D or 3D game, never to edit or make a picture. First a turnaround sheet of front, left, right and back views that the owner approves. Then a blockout, then one part at a time with the head and face first and the hair next, each matched in all four views before the next starts. It is filmed in the picture's own look, never clay, and judged by gates. Nothing is shown before CHARACTER PASS.",
      whenToUse:
        "Use for a character, enemy, pet or mascot that a 2D or 3D game, or a 3D video, will use, or that the owner wants as a model. Never for editing, generating or retouching an image, even one that shows a character. Use it when a model does not look like its reference, or when the owner asks for a character only. It opens no game engine.",
      source: "dsh-skill-character-from-picture",
      resourceBase: { kind: "directory", path: BASE },
      content: BODY,
    }),
  );
}
