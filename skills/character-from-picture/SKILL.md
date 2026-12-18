---
name: character-from-picture
description: "Use when the owner's picture must become a character in Blender. It works like an artist. First a turnaround sheet of front, left, right and back views that the owner approves. Then a blockout, then one part at a time with the head and face first and the hair next, each matched in all four views before the next starts. Everything is filmed in the picture's own look (cel colour and ink for a drawing, never clay) and judged by gates. Nothing is shown before CHARACTER PASS."
---

# Character From Picture

The owner gives a picture of a character. This skill turns it into a Blender model that is that character from every
side, and it works the way a character artist does:

1. a **turnaround sheet** first: the front, the left side, the right side and the back on the same guidelines, and the
   owner says yes to it
2. the sheet set up in Blender as **orthographic reference pictures**, so the model is built over the drawing rather
   than from memory
3. a **blockout**: the whole body in rough shapes, checked for size and proportion from all four sides
4. **one part at a time, the head first**: the head and face in front, left, right and back until they match, then
   the hair in all four, then the body, the arms, the legs and the props. Each part goes from big forms to small ones,
   and no part starts before the one ahead of it has passed
5. the **whole** character, checked again, then exported

Gates check every step, and nothing is shown as the result before `check-character.mjs` prints `CHARACTER PASS`.

The model is filmed and judged **in the look of the owner's picture**. A drawn anime or cartoon picture is matched with
flat cel colour and an ink line, not a clay or grey sculpt. A painted picture is matched with its own lit materials.
**Clay is never the result.** Make a clay render only if form alone has to be checked. It is never shown as the
character, never judged and never called done.

| File | What it is |
|---|---|
| `scripts/check-turnaround.mjs` | the sheet gate: four views of one character on one canvas and guidelines, approved by the owner |
| `scripts/part-map.mjs` | splits every view of the sheet into the parts, along the drawing's own lines and colours |
| `scripts/render_views.py` | Blender films the model from the four sides on the sheet's canvas, in the picture's look, plus a part picture |
| `scripts/check-part.mjs` | the stage gate: blockout, then each part in order, then whole; keeps the ledger of stages |
| `scripts/hull.py` | builds parts straight from the sheet's outlines in all four views and paints them from the owner's drawing |
| `scripts/export_glb.py` | exports the finished .blend to GLB and notes which .blend it came from |
| `scripts/check-character.mjs` | the last gate: checks everything again, films the model as it is now; `--verify` for games and videos |
| `scripts/film.py` | films the passed character for a video or a turntable, in the look it passed in, with its walk or any clip |
| `scripts/run-fixtures.mjs` | proves the gates refuse what they say. Fixture only, with a test figure made of simple shapes |

Every `scripts/` path resolves against the base directory the loader reports for this skill (`<base>`). Blender is the
one in `GameTools/tools.json`. Never download another, and never install anything for this skill.

## What this skill does, and what it does not

- It makes **a character**, and that is all, plus its film when a video was asked for (Step 8). It does not open
  Godot, write a scene, make a game, an arena or a level, or cut a video. Do those only when the owner asked for them in their own words, and only with the passed model
  (`check-character.mjs --verify`). A 2D game takes the model to `game-living-2d`, a 3D game to `game-engine-godot`,
  a video to `motion-and-video`.
- It never makes up a reference. The only references are the owner's pictures and views the owner approved. No sample,
  no stock picture, no placeholder, no "example" character, in Blender or anywhere else.
- Only the owner approves. An AI lead, a planner, a reviewer agent or your own judgement is never an approval.
  Approval is the owner's own words in the chat, written down as they said them.
- A character the owner asked to have **generated** goes through this skill too, as soon as they want it in 3D or in
  Blender. The generated front picture, once the owner says yes to it, is the reference.
- When the owner asks for the character in 3D or in Blender, **the result is the model** with `CHARACTER PASS`.
  A reference pack, a Blender scene that holds only reference pictures, or a video of the pictures is not that
  result. Never deliver one in its place, and never make the request smaller without asking the owner.
- Never build the whole character in one script, as a "previs", a "proof of concept" or an "interpretation" of the
  picture. A model made outside the stages below is never shown, filmed or put in a video. Eyes are never balls
  set on the face, and the look is never a plastic or clay render (see "The look follows the picture").
- Pictures come from the `generate_image` tool only. Never read `.credentials.yaml` or any other key file, and never
  call an image service from a script of your own.

## Step 1 - the owner's picture

Save what the owner gave, unchanged, under `refs/<id>/` (`<id>` is a short name for the character). Write down their
words about it: who it is, what matters to them. Look at it closely: the head-to-body ratio, the shape of the eyes,
the hair masses, every piece of clothing, every colour, the line weight, how much shading there is.

When the owner asked for a new character instead of giving one, make its front with `generate_image`, already in the
sheet pose below, show it to them and wait for their yes. That picture is then the owner's picture.

**The sheet pose.** A model sheet is drawn in one calm pose that every view can show: standing straight, feet a
little apart under the hips, arms down and a little away from the body (an A-pose), hands open, head level, nothing
blowing in the wind. When the owner's picture is in an action pose, first make its front in the sheet pose with
`generate_image` and `reference_images: [their picture]`, the same character in every detail, and get their yes.
Write the pose in one line in `sheet.json` as `pose`, such as "A-pose, arms 30 degrees from the body, palms in".

**One side only.** Before any side is drawn, list in `oneSided` every part that is on one side of the body only,
with the character's own side: a hair clip on her right, a satchel on her right hip, a single glove. `[]` when
there is none. This list decides what each side view shows.

## Step 2 - the turnaround sheet

Character artists never build from one picture. They draw the front first, the anchor of the sheet, then the side
and the back on the **same horizontal guidelines**: top of the head, eyes, chin, shoulders, waist or hem, knees, feet.
That way every view is the same character at the same size.

- When the owner gives the left, right or back view, use theirs.
- Make every view they did not give **automatically**, without asking first: the owner wants the missing views
  made for them. Draw them the way an artist draws a sheet, **all on one page in one picture**: one `generate_image`
  call with `reference_images: [the front]`, asking for a character turnaround sheet with four columns (front, left
  side, right side, back), the same character in the same sheet pose and at the same size, feet on one line, flat
  views with no perspective, on one plain background colour. Views drawn one by one in separate calls drift apart:
  another pose, a cape that appears in one view only, a buckle that moves. In the prompt, spell out:
  - the same art style, colours, proportions, line weight and shading as the front
  - the left view: turned 90 degrees so its own left side faces the viewer and it looks towards the picture's
    left edge. The right view: its right side, looking towards the right edge. The back view: turned 180 degrees
  - every part of `oneSided` by name: shown in the view of its own side, hidden behind the body or only peeking
    out in the other side view, and on the matching side of the back view
  - the arms keep the pose's angle in every view. Seen from the side, an A-pose arm hangs over the side of the body
    with the hand at the hip line. It is never behind the back or in front of the belly
  - the back shows what is behind each part: the back of the hair, of the hood, of the clothes. A part fixed to the
    front (the face, a buckle, a clasp, buttons, a front pocket) is never drawn on the back
  - long parts, such as a cape, a scarf, a hem or the hair ends, end on the same line in every view
  - the face in profile follows "The face is drawn on the face" below: eyes and mouth inside the outline
  - nothing the front does not show, and nothing left out. Hair buns, clothes, the star, the boots: all of it
  Never make a view from a render of a model, and never start from a sample picture. Write what made each view in
  `made`, such as "generate_image turnaround sheet from the owner's front picture".
- A column that comes out wrong is drawn again on its own: `generate_image` with `reference_images: [the front,
  the sheet]`, naming the one thing to fix. **Never flip one side to make the other**: it puts every part of
  `oneSided` on the wrong side, and the gate refuses it (T8). Only a character whose `oneSided` is `[]` may use
  `mirror`.
- Cut every view out with `<art-base>/scripts/key_sprite.py` (`<art-base>` is the base of `game-art-pipeline`) on
  a transparent background, one character per picture, as `refs/<id>/front.png`, `left.png`, `right.png` and
  `back.png`. Keep the owner's own picture unchanged beside them.
- A made view that the gate refuses (T2 to T5, T8) is made again, up to three times per view. Then show the owner
  the best sheet with the problems and ask.
- Before the owner sees it, look at the sheet yourself as an artist would, part by part across the four columns:
  each part where it should be in each view, the one-sided parts on their own side, the arms at one angle, the
  hem, the hands, the boots and the hair ends on the same lines, nothing on the back that belongs to the front.
- Write `refs/<id>/sheet.json` (its fields are in the header of `check-turnaround.mjs`). `lines` gives at least four
  landmarks, rows measured on `refs/<id>/turnaround/<view>.png`: run the gate once, read the rows, write them, run it
  again. `null` marks a view that cannot show a landmark (no eyes from the back).
- Show the owner `refs/<id>/turnaround/sheet.png`, the four views side by side with the guidelines across, and
  **stop**: no Blender, no scene and no video before their yes. Write their yes in `approved.words` exactly as they
  said it, and the sha256 of each file they saw. Views you made are not approved until then; never call them
  approved in a plan or a report.

```
node <base>/scripts/check-turnaround.mjs --sheet refs/<id>/sheet.json
```

It refuses a view whose back is not the front from behind (T2), sides that are not one character turned (T3),
landmarks that sit higher in one view (T4), a colour the front does not have (T5), a missing or stale yes (T6), a
render passed off as a view (T7), and a missing `oneSided` list or a flipped view of a character with a part on one
side (T8). Fix the views, never the limits. A view the owner did not approve is not a reference.

## Step 3 - the parts, head first

Write `refs/<id>/parts.json`: the parts in the order they are built, which is the order of the stages.

| Order | Part | What it holds |
|---|---|---|
| 1 | head | the head and the face: skin, eyes, brows, mouth, ears, blush |
| 2 | hair | every hair mass, buns, strands, ribbons tied into the hair |
| 3 | body | the torso and its clothes: shirt, dress, poncho, belt |
| 4 | arms | sleeves, hands, gloves |
| 5 | legs | legs, socks, shoes, boots |
| 6+ | props | a weapon, a bag, a tail, wings: one part each |

Each part names the Blender collections it is built in, and, for each view, a rough `outline` polygon around it on the
canvas picture. The map snaps each part to the drawing's own lines and colour changes. `seeds` pick single small areas
(an eye, a button), and `hidden` marks a view that cannot show the part.

```
node <base>/scripts/part-map.mjs --parts refs/<id>/parts.json
```

Open `refs/<id>/parts/parts.png` and look: every part painted over every view, with what is left over in magenta.
Fix the outlines until each part covers what the drawing shows as that part, in all four views.

## Step 4 - Blender, set up like an artist's desk

Build the character in one `.blend`, `models/<id>.blend`, with one collection per part, named as in `parts.json`.
Every mesh lives in exactly one part collection. The character faces -Y, its left side is +X, its feet stand at Z 0.

Put the four views of `refs/<id>/turnaround/` behind the model as reference pictures, the same size as the model is
filmed at, so that tracing over them is building to the sheet. Run this in Blender with your height `H` in Blender
units:

```python
import bpy, math
H = 1.8                         # the height of the character in Blender units
s = 576 / H                     # canvas pixels per unit: the body is 576 px tall on the 768 x 640 canvas
for view, rot_z, at in (("front", 0, (0, 2, 0)), ("left", 90, (-2, 0, 0)), ("right", -90, (2, 0, 0)), ("back", 180, (0, -2, 0))):
    img = bpy.data.images.load(bpy.path.abspath(f"//../refs/<id>/turnaround/{view}.png"))
    e = bpy.data.objects.new(f"ref_{view}", None)
    e.empty_display_type = "IMAGE"; e.data = img
    e.empty_display_size = 768 / s
    e.location = (at[0], at[1], (320 - 32) / s)          # the canvas middle row sits 288 px above the feet
    e.rotation_euler = (math.radians(90), 0, math.radians(rot_z))
    e.empty_image_depth = "BACK"; e.use_empty_image_alpha = True; e.color[3] = 0.5
    e.show_empty_image_perspective = False; e.show_empty_image_only_axis_aligned = True
    bpy.context.scene.collection.objects.link(e)
```

Blender's own "Right" view (numpad 3) looks from +X, so it shows the character's **left** side. Its "Left" view
(ctrl numpad 3) shows the right side.

### The look follows the picture

Put the look in `characters/<id>.json` (fields in the header of `render_views.py`):

| The owner's picture | `look` | How to build the materials |
|---|---|---|
| drawn, with a lit and a shadow tone (most anime, chibi, cartoon) | `toon` | one flat colour per area, picked from the sheet where that area is lit; `light` sets the shadow tone |
| drawn, no shading at all | `flat` | one flat colour per area, picked from the sheet |
| painted or real-looking | `painted` | the model's own materials, lit |

- `outline` is the width of the picture's ink line in canvas pixels, and `ink` is its colour, picked from the
  picture's lines. Use `0` only when the picture has no lines.
- Pick every colour from the sheet with a colour picker, never by eye. Convert sRGB to linear for the Base Color.
- Clay, matcap, grey or "sculpt" looks are never the look. `render_views.py` refuses any look but these three.

### The face is drawn on the face

In a drawing the eyes, brows, mouth and blush lie **on** the surface of the face. They are drawn, not stuck on.

- Make them as a texture painted after the sheet (UV the face and paint the eyes in their shapes and colours), or as
  thin flat shapes that follow the face's curve (shrinkwrap). They never stick out of the head.
- Never use balls, beads or thick discs glued onto the face. From the side they stick out like stuck-on shells, and the
  side views are judged.
- Every view must show the face the way that view of the sheet draws it. From the side an anime eye is usually a thin
  wedge at the edge of the face, and the mouth a small notch. Match the sheet's own side views, not a guess.
- **In profile, the eyes and the mouth never leave the face.** Draw a person from the side and the eye sits inside
  the head's outline: it never bulges, rounds out or sticks out as if it were coming loose. The mouth is the same: a
  short line or a small notch just inside the edge of the face, never a bead on the cheek. This is how anime is drawn,
  in 2D and in 3D, and it holds for the owner's character and for any test figure alike.
- Only what the profile of the sheet shows may break the face's outline: the nose, the lips, the chin, the brow. It
  breaks it **in the shape the drawing gives it**, such as a small point or wedge for a nose, never as a ball. A
  reference with no nose in profile gets none.
- The same holds for every printed or drawn detail: a star on a shirt, a pattern, buttons, seams.

## Step 5 - the blockout

Rough out the whole figure in simple shapes (spheres, cylinders, boxes), each in its part collection, standing on the
ground at the origin and facing -Y: the head size against the body, where the shoulders, the waist, the hem and the
feet sit. No detail yet. Simple shapes are for the blockout only. Film it and judge it:

```
blender -b --factory-startup --python-exit-code 1 --python <base>/scripts/render_views.py -- characters/<id>.json --out .work/character/<id>/round-01
node <base>/scripts/check-part.mjs --character characters/<id>.json --round .work/character/<id>/round-01 --stage blockout
```

The blockout passes when the outline overlaps 85% in every view and every part sits where the sheet has it, within 4%
of the height. A head too big or small for the body is caught here, before any detail is spent on it.

## Step 6 - one part at a time

A part is never made of boxes, balls and tubes, and never an ellipse painted on a box for an eye. A box cannot
become the round bob of the sheet however many rounds are spent on it. An artist models over the drawing, with the
front and side views as reference planes. `hull.py` does that, and it is how every part starts:

```
blender -b --factory-startup --python-exit-code 1 --python <base>/scripts/hull.py -- characters/<id>.json --parts <part>
```

It builds the part from its outlines in all four views at once. Where a view shows another part in front of it,
`hull.py` carves until the drawing is right from every side. The part's surface is one skin with its neighbours, so
nothing pokes through, and it is painted from the owner's own drawing by the view that faces each side. Eyes, mouth,
blush and lines are the owner's strokes, shown as drawn, never shaded twice. It replaces the blockout's shapes of that
part. Then refine by hand what outlines cannot show: the hollow under the bangs, the parting, sharp corners such as a
hem's tips, which the rounding softens.

For each part in the order of `parts.json`:

1. Start **only this part** with `hull.py`, then refine it over the reference pictures, in all four views. Work from big to small: first its main
   form and silhouette (primary), then the forms on it (secondary: eyelids, hair locks, folds), then the small marks
   (tertiary: eye highlights, strands, seams). Turn the model to the front, both sides and the back after every
   change, because a part that is right from the front can be wrong from the side.
2. Film a new round (`round-02`, `round-03`, and so on) and judge this stage:

   ```
   node <base>/scripts/check-part.mjs --character characters/<id>.json --round .work/character/<id>/round-NN --stage <part>
   ```

3. Open `check-<part>/compare.png` (each view: sheet, model, where they differ) and `check-<part>/details.png` (every
   problem enlarged, sheet beside model). Fix what they show, then film and judge again.
4. Go to the next part only after `PART <part> PASS`.

Every stage judges again all the parts already done, so a part that spoils an earlier one is caught at once. A part
passes when it overlaps its sheet area 90% in every view, sits within 2% of the height, has the colours (median 6,
worst tenth 15), the lines (80%) and the detail of the sheet, and does not stick out of or fall short of the sheet's
outline anywhere by more than 2 pixels.

After the blockout, a part that is still a few boxes, balls or tubes is refused (C10, under 1000 vertices and not
built by `hull.py`). Every round you film and judge counts toward the twelve, under any folder name.

**Twelve failed rounds of one stage is a stop.** `check-part` refuses a thirteenth round (C9). Show the owner
`compare.png` and `details.png`, say what you cannot match, and ask. Only the owner's own words, written in
`characters/<id>.json` as `"moreRounds": { "<part>": [{ "words": "..." }] }`, give twelve rounds more.

## Step 7 - whole, export, the last gate

```
node <base>/scripts/check-part.mjs --character characters/<id>.json --round .work/character/<id>/round-NN --stage whole
blender -b --factory-startup --python-exit-code 1 --python <base>/scripts/export_glb.py -- characters/<id>.json
node <base>/scripts/check-character.mjs --character characters/<id>.json
```

`check-character.mjs` trusts nothing earlier. It checks the sheet (K1) and the part map (K2) again, checks that every
stage passed in order (K3), films the model **as it is now** and judges it whole (K4), and checks that every export is
`export_glb.py`'s export of this very `.blend` (K5). Only after `CHARACTER PASS`, show the owner
`.work/character/<id>/final/` (the four views) and `final/check-whole/compare.png`, and ask whether it is their
character. A change to the model after that needs `check-character.mjs` again.

Other skills take the character only through:

```
node <base>/scripts/check-character.mjs --verify .work/character/<id>/character-report.json --model models/<id>.glb
```

It exits 0 only when that report passed and the file is the `.blend` it judged or one of its exports.

## Step 8 - filming the character for a video or a turntable

A video shows the character the owner said yes to, in the very look it was judged in. Film it only with `film.py`:

```
blender -b --factory-startup --python-exit-code 1 --python <base>/scripts/film.py -- characters/<id>.json --out .work/film/<shot> [--clip walk] [--orbit 360] [--frames 1-48] [--size 1920x1080] [--background #f4efe6]
```

It refuses a character without `CHARACTER PASS` or a model changed after it, and films with render_views.py's own
cel colour, shadow tone and ink line, at the same line width on the body, with an orthographic camera that follows
the character. `--clip` plays an action of the model's armature, such as the walk the owner asked for, and
`--orbit 360` turns the camera all the way around. Never light the model with studio lights and its raw materials,
never add bloom, soft shadows or ambient occlusion over it, and never film another copy of it: each of those makes
a plastic or clay figure, another character. Lay the frames into the video as they are (`motion-and-video`), and
give that skill's spec the `film.json` next to the frames. Before the video is shown, open frame 1, a middle frame
and the last one and set them beside `refs/<id>/turnaround/sheet.png`: the same face, eyes drawn on the face, the
same colours and the same line.

```
node <base>/scripts/check-character.mjs --verify .work/character/<id>/character-report.json --model models/<id>.blend --film .work/film/<shot>/film.json
```

## Codes

| Code | Gate | Refuses |
|---|---|---|
| T1 picture | turnaround | a view missing, not a PNG, not cut out, empty or too wide |
| T2 back | turnaround | the back is not the front seen from behind (mirrored outlines under 90%) |
| T3 sides | turnaround | the left and the right are not one character turned (under 90%) |
| T4 lines | turnaround | fewer than 4 landmarks, one missing, or one more than 2% of the height apart between views |
| T5 colour | turnaround | a view has a colour area the front does not have |
| T6 yes | turnaround | the owner's words missing, or a view changed after their yes |
| T7 made | turnaround | a view is a picture a program made, such as a render |
| T8 one side | turnaround | no `oneSided` list, a flipped view not declared in `mirror`, or a mirror of a character with a part on one side |
| U1 overlap | part map | one area claimed by two parts |
| U2 left over | part map | more than 2% of a view in no part |
| U3 empty | part map | a part with no pixels in a view not marked hidden |
| U4 seed | part map | a seed outside the character or on a line; an empty or repeated list |
| U5 stale | part map | the turnaround did not pass, or changed after it ran |
| C0 order | stage | the stage before has not passed, or the round is of another model or sheet |
| C1 shape | stage | a part under 90% overlap (whole 95%, blockout 85%) |
| C2 missing | stage | the sheet has it here and the model does not, or the model falls short of the outline |
| C3 extra | stage | the model has it where the sheet does not, or sticks out of the outline |
| C4 colour | stage | colours off overall, or one area the wrong colour |
| C5 dirt | stage | specks or noise where the sheet is clean |
| C6 detail | stage | the sheet has eyes, a pattern or lines and the model is blank there |
| C7 lines | stage | the drawn lines match under 80% |
| C8 size | stage | an edge of a part more than 2% of the height off (4% in the blockout) |
| C9 rounds | stage | twelve failed rounds without the owner's words for more |
| C10 boxes | stage | after the blockout, a part still made of a few boxes, balls or tubes, not built from the sheet |
| K1 to K5 | character | the sheet, the parts, the stages, the model now, the exports (Step 7) |

## Stop conditions

Stop and ask the owner when:

- there is no picture from the owner, or they have not said yes to the turnaround sheet
- a made view still fails the turnaround gate after three tries
- a stage refuses twelve rounds (C9)
- Blender is not in `GameTools/tools.json` (never download it)
- the owner's picture and their words disagree (the words say a red scarf, the picture has none)
- the owner asked for the character in 3D or in Blender and the model cannot reach `CHARACTER PASS`: say so plainly.
  Never hand over the sheet, a reference scene or a video of pictures as if it were the 3D result

Never loosen a limit, mark an approval yourself, judge against a picture the owner did not approve, or show a model
that has not passed as if it were the character.

## What it cannot do

It judges the four views of the sheet. A three-quarter view is checked by the owner looking at the result, so offer
them the model turning slowly once it passes. It judges the pose of the sheet. Clips and poses come from the game or
video skill that takes the model, which films it again in its own gate.

## Report

Tell the owner, in their language:

- which stage the character is at, and the last `PART` or `CHARACTER` line
- the paths of the pictures to look at
- what is still not matching, in plain words
- what you need from them (a yes, a view, more rounds)
