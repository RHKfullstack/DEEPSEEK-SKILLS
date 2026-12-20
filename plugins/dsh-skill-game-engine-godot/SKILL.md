---
name: game-engine-godot
description: "Use when the owner asks for a 3D game whose characters must move like living bodies, in a browser or a Windows exe (2D games use game-living-2d). Each character comes from character-from-picture first, and its passed model is rigged, given clips and put on stage here. Blender builds the place, and Godot only puts things on stage. Has a tool finder, a design-sheet template and check-godot.mjs, which refuses a character or place unlike its reference, a model that never passed, and statues."
---

# Game Engine: Godot and Blender

This skill builds games on a real engine. Use it whenever characters must move like living bodies, in
a Windows `.exe` and **in a browser**: action, fighting, adventure, platform games, idle and
auto-battler RPGs.

**The owner's picture is the reference, and the character is a copy of it.** Every character is made first
with **`character-from-picture`**: a turnaround sheet the owner approves, a blockout, then one part at a time
with the head first, each matched in front, left, right and back views, until `check-character.mjs` prints
`CHARACTER PASS`. This skill takes that passed model, rigs it and gives it clips inside its own `.blend` (then
runs `check-character.mjs` again), and puts it on stage. An image model makes pictures only; there is no
3D-model service. The place is built here, in **Blender**, after the owner's picture of it. **Godot is only
the stage**: it loads what Blender made, lights it, moves it, tests it and exports the game. It never makes a
character, a place or scenery of its own.

**Open Godot only for a game the owner asked for.** When they ask for a character, a model or a picture
turned into 3D, and no game, use `character-from-picture` alone: no Godot, no scene, no arena, no demo.

**2D or 3D is the owner's choice.** This skill is the 3D one. When they ask for a 2D game, or name a game
that is 2D, load `game-living-2d` instead: it makes their pictures live without Godot. Never make a 2D game
3D because this skill can.

For a browser game, load `game-engine-web` too and read "A game in a browser" below.

Blender 5 makes and changes every 3D model without opening a window. Godot 4 runs, lights, animates,
tests and exports the game. Both work fully from the command line, so you can build and check a game
yourself.

Every `scripts/` path below resolves against the base directory the loader printed with this skill.
It is written `<base>`.

## Step 1: Look at the computer first

Run this before anything else, in every session and every project. Prefer the `gametools` MCP server
when its tools are loaded (`mcp__gametools__tools_status`); otherwise run the same catalogue directly:

```
node <base>/scripts/game-tools.mjs status
```

| Result | Do this |
|---|---|
| `READY` | Use the path it prints. Do not download it again, and do not search for another copy. |
| `MISSING` | Run `ensure <id>` (`tools_ensure` through the MCP server). It prints the file, the source and the size, and downloads nothing. |
| `only an older one` | Tell the owner which version is there. Install the newer one only if they agree. |

`ensure <id> --yes` installs a listed, free, open-source, pinned tool without asking again. Everything else goes to the
owner first: an unlisted, unknown, paid or proprietary tool, a licence to accept, an administrator prompt. Never fetch a
tool with `curl`, `winget`, `git clone` or a browser. Read `<base>/references/tools.md` before you install anything, use the
`gametools` MCP server, take a restore point or start a database.

In commands, take the path from the tool instead of typing it:

```
node <base>/scripts/game-tools.mjs path godot
```

On Windows, use the `_console.exe` next to that path for command-line work. The plain `.exe` prints
nothing to the terminal.

## Step 2: The owner decides the design

The style, the characters, the colours, the place and the words come from the owner. You have no
default style. Chibi is not the standard because the free characters happen to be chibi, and the last
game's look is not the next game's look.

1. **Read what they asked for.** If they did not name a style, ask before you build: cartoon, chibi,
   anime, realistic, or something of their own. Ask about the characters and the place in the same
   question.
2. **Copy the template** and rename its `gitignore` to `.gitignore`:

   ```
   cp -r <base>/templates/living-game <project>
   ```

3. **Fill in `design.json`.** Every `REPLACE` is a decision. Quote the owner in `owner.words`, in
   their own language. Leave `owner.approved` empty for now. Turn their word for the style into
   numbers:

   | Their word | Heads tall | `look.shading` |
   |---|---|---|
   | chibi | 1.5 to 3.3 | `soft` or `toon` |
   | cartoon | 3 to 6.5 | `toon` |
   | anime | 5 to 8.2 | `toon` |
   | realistic | 6.5 to 8.6 | `real` |
   | any other word | Ask, or show two pictures | what fits |

   The heads come from the owner's reference pictures, not from a pack.

4. **Build every character after its reference** (Step 3 and 3b). Only characters that pass
   `check-likeness.mjs` go into the line-up.
5. **Make the line-up picture**: the whole cast side by side, moving and lit as in the game.

   ```
   <godot console exe> --path <project> -- --lineup .work/lineup.png
   ```

6. **Open it, show it to the owner and ask.** Change what they want changed and make it again. After
   their yes, quote it in `owner.approved`. Then build the rest of the game.

Never write a quote the owner did not give. The skill guard compares both quotes with their messages,
and a yes counts only when it came after the picture. When a result does not match the style, change
the characters. Never change the owner's words, the style or `heads_tall`.

The template is a duel because a duel shows everything a body can do. It is not the game. For another
kind of game keep `body.gd`, `clip_loan.gd` and `look.gd`, and write your own rules, camera and
opponents. Keep four things, because the gate uses them: `design.json`, the groups `living` and
`player`, `--demo` and `--lineup`. Name each character's node after its entry in `cast`, and let the demo
reach everyone.

Put the characters and the place in `models/`, the owner's cut-out pictures in `refs/`, and sounds in
`audio/`. Sounds come from
`game-art-pipeline` Step 4b, made with `--formats wav --out audio`; music as `.ogg`. Give each member of
`cast` its own: `"sounds": { "swing": "...", "attack": "...", "voice": "..." }`, file names without `.wav`.
Everyone shares `crit` and `levelup`. `music` may be `""`.

## Step 3: The reference comes from the owner, the model from Blender

**Only the owner gives a reference.** It is the picture they sent, or a picture made with
`mcp__imgen__generate_image` from their words that they said yes to. Never make a sample reference, a
placeholder or an example to start with, and never take a picture from a pack, the web, an earlier game,
a test fixture or your own render as one. Without the owner's picture for a character, stop and ask for
it. A picture that shows one side only still is the reference: build the hidden sides so they fit it,
and ask the owner for another view before you guess a large part.

1. **Cut it out** with the art pipeline's keyer, which keeps every pixel of the character:

   ```
   python <art-base>/scripts/key_sprite.py <the owner's picture> <project>/refs/<who>.png --report <project>/refs/<who>.key.json
   ```

2. **Write it down** under the character in `design.json`: `"reference": "res://refs/<who>.png"` and
   `"reference_given"`: the owner's words when they gave or approved that picture, quoted.
3. **Make the character with `character-from-picture`** (turnaround sheet, blockout, the head first, then
   each part in four views) until `CHARACTER PASS`. Add the skeleton and the clips in its `.blend` with the
   starting points below, export with its `export_glb.py`, run its `rig_check.py` until `RIG PASS`, and run its
   `check-character.mjs` again. Name the
   export in `cast.<name>.model` and the report in `cast.<name>.character`
   (`.work/character/<id>/character-report.json`): `check-godot.mjs` refuses a model it did not pass (G16).
   Run Blender with the `gametools` MCP job `blender_script` when it is loaded, or with the command under
   "Blender without a window".

Starting points that live inside Blender. They give a skeleton and clips, never the look. Use them in the
character's own `.blend` after its parts have passed. A look they change must pass `character-from-picture`
again:

| Start | Gives | Limit |
|---|---|---|
| The KayKit Adventurers pack (`kaykit-adventurers`, CC0) | A rigged body with 41 bones and 76 clips | Its own face and clothes are never the owner's character: reshape and repaint them |
| `scripts/sculpt.py` on a rigged body | Your own shapes, described from the reference, on that skeleton; keeps the clips the design names | Humanoid skeletons only: an insect or an animal becomes a mascot on two legs |
| `scripts/restyle.py` on a rigged body | Other proportions and colours; keeps the skeleton and every clip | Tested up to 4.4 heads tall |
| Your own `bpy` script | Any shape, cloth, hair, armour, weapon or place | Takes rounds; human faces need the most |
| A model the owner or an artist gives you | Their own hero | It is checked against its reference like any other |

**Restyle.** Put `restyle` under the character in `design.json`. The header of the script lists every
factor. It prints the colours the model uses and how many heads tall the result is:

```
<blender exe> --background --factory-startup --python-exit-code 1 --python <base>/scripts/restyle.py -- <project> all
```

**Sculpt.** Describe the reference as shapes in `cast.<name>.sculpt`: `{ picture, from, keep, parts }`,
where `picture` is the reference. The header of the script lists the shapes and the measures. It writes
`cast.<name>.model` and prints how many heads tall the body is. Run it again after you name a new clip:

```
<blender exe> --background --factory-startup --python-exit-code 1 --python <base>/scripts/sculpt.py -- <project> all
```

**A model without clips.** Put `"clips_from": "res://models/Knight.glb"` next to its `model`. The
template matches both skeletons by bone name and lends the clips. It is tested with KayKit and Mixamo
names, and also knows Unreal, VRM and Rigify names. For other names, list them under `"bones"`, for example `{ "head": "Bone_07" }`.

**A long leg takes a long step.** A `speed` of 4 fits two heads tall. Use about 5 to 6 for a taller
body, or it looks like it wades.

**The place.** It comes from the owner too: their picture of it, or their words and their yes to a
picture. Cut nothing out of it; keep it whole in `refs/<place>.png`, name it in `stage.reference` and quote
the owner's words for it in `stage.reference_given`. Build it in Blender after that picture, export it to
`models/<place>.glb` and name it in `stage.model`. Write in `stage.view` where the picture was seen from:
`{"from": [x, y, z], "at": [x, y, z], "fov": degrees}`. Then compare round by round, as for a character:

```
<godot exe> --resolution <reference width>x<reference height> --path <project> -- --place .work/place.png
node <art-base>/scripts/check-place.mjs --reference refs/<place>.png --render .work/place.png --out .work/place
```

The game draws its stage alone, with its own light, sky and fog, from `stage.view`. Open `compare.png` and
`details.png` every round, fix the place in Blender (or the look, or `stage.view`), and show nobody a place
that does not pass (`G15`). Never set up boxes, planes or CSG shapes in Godot as scenery, never put a
generated picture in as the place, and never reuse a place from another game.

List what a file really contains before you plan around it:

```
<godot console exe> --headless --path <project> --import
<godot console exe> --headless --path <project> --script <base>/scripts/measure-clips.gd -- res://models/Knight.glb
```

It exits 1 when the model has no skeleton or no clips.

## Step 3b: The game must draw it as the reference shows it

`character-from-picture` matched the model to the sheet in four views. Here the game's own shading, outline
and light are checked as well: a character is done when the game draws it the way the reference shows it,
not when it looks close.
What is compared is what the player sees: the model with the game's shading, outline and light. A model
that looks right in Blender can still fail here. Work in rounds, and in every round look at the details
yourself:

1. **Let the game draw it.** Under the character in `design.json`, name the side and the pose the
   reference shows: `"view": { "yaw": 0, "pitch": 0, "clip": "<a clip of the model>", "at": 0.4 }`
   (yaw turns it towards its own left, pitch looks from above, `at` is seconds into the clip). Export the
   model from Blender to `models/<who>.glb`, then:

   ```
   <godot console exe> --headless --path <project> --import
   <godot console exe> --path <project> -- --likeness .work/likeness
   ```

   It writes `.work/likeness/<who>.png` for every character, alone on clear pixels.
2. **Compare** with the art pipeline's gate:

   ```
   node <art-base>/scripts/check-likeness.mjs --reference <project>/refs/<who>.png --render <project>/.work/likeness/<who>.png --out <project>/.work/likeness/<who>.likeness --name <who>
   ```

3. **Look at both pictures it writes, every round.** `compare.png` shows the reference, the render and a
   heat map: blue is a part the render lacks, red a part it has too much, boxes mark every problem.
   `details.png` puts each problem box of the reference beside the same box of the render, enlarged.
   Go through every pair: the outline, the face, the eyes, the hair, every piece of clothing and armour,
   the weapon, the colours, the lines, and any dirt the reference does not have.
4. **Write the round down** in `.work/likeness/<who>.rounds.md`: the scores, each difference you saw in
   your own words, and what you change in Blender for it.
5. **Fix it**: shapes, colours and painted lines in Blender, the shading, outline width and colours in
   `look` of `design.json`. Export and go back to 1. Do not build an outline into the mesh: the game
   draws one (`look.outline`), and a second one doubles it. `scripts/render_likeness.py` shows the model
   in Blender while you shape it; it is a quick look and does not count.

| Code | The render differs from the reference |
|---|---|
| L1 | The outline: less than 95% of the two silhouettes overlap |
| L2 | A part of the reference is missing |
| L3 | The render has a part the reference does not |
| L4 | Colours: median distance above 6 or the worst tenth above 15 (CIE Lab), or a patch of wrong colour |
| L5 | Dirt: noise, scratches or specks where the reference is clean |
| L6 | Detail lost: eyes, a pattern or lines the render left blank |
| L7 | Drawn lines inside the character match less than 80% |

Hold to this:

- Show the owner nothing before the gate prints `LIKENESS PASS`: no preview, no "close enough", no
  "first pass".
- The limits cannot be changed. Never edit, crop, blur or repaint the reference or the render to pass,
  and never render the reference from your model.
- When it still fails after 12 rounds, do not deliver it. Tell the owner which codes are left, show
  `compare.png` and `details.png`, and ask what they want.
- After `LIKENESS PASS`, show the owner the reference and the game's picture side by side. Only after
  their yes put it in the line-up. Draw and compare again after every change to the model or the look;
  `check-godot.mjs` draws and compares once more (G14) on the game that ships.

## A game in a browser

Only for a browser game: read `<base>/references/browser.md`. The rules and menus stay in the page, and the world is a
Godot stage under it.

## Steps 4 and 5: Measure the clips, make the body live

Measure every clip with `measure-clips.gd` and write its `moves` and `strike` down, or the feet slide and the damage lands
at the wrong moment. Then build on the template's `body.gd`, which already blends clips, takes turns between two attack
slots, covers every direction, turns the head and makes contact felt. **Read `<base>/references/living-body.md` before you
change `body.gd` or write your own**: switching from one clip to the next makes a puppet, and the gate refuses it.

## Step 6: Run the gate, then look

Export the game to a folder that exists outside the project, then run the gate on the project and the
exported file:

```
<godot console exe> --headless --path <project> --export-release "Windows" <out.exe>
node <base>/scripts/check-godot.mjs --root <project> --exe <out.exe>
```

| Code | It refuses |
|---|---|
| G01, G02 | A `REPLACE` left over; no words, no yes or no picture from the owner; a style that does not fit its numbers; a font this computer does not have |
| G03 | Any script, shader or import error |
| G04, G05 | A character without a skeleton; a clip or weapon the model does not have; one clip used for standing and running |
| G06 | A character whose measured proportions are not the owner's style |
| G07, G08, G09 | Bones that never move; a character the demo never shows; feet that slide; a pose that jumps |
| G10 | A key that does nothing |
| G11 | A flat or frozen picture; more than 16.7 ms a frame |
| G12 | An exported game that is missing, older than the project, or does not run |
| G13 | A web game that is missing, older, throws errors, shows statues, has the wrong light, is slow, stands still for more than 1.5 s while it is played, or is over 40 MB to download |
| G14 | A character without the owner's reference or their words for it, a reference that is a picture of a model, or a character that, drawn by the game alone with its own look, fails `check-likeness.mjs` |
| G15 | A place without the owner's picture of it, their words for it or `stage.view`, a reference a program made, or a stage that, drawn by the game alone from `stage.view`, fails `check-place.mjs` |
| G16 | A character without `cast.<name>.character`, or whose model is not the one `check-character.mjs` of `character-from-picture` passed (`--verify`): never made that way, changed after its pass, or a report that failed |

Fix the cause and run it again. The last run before you report must have the pictures, so without
`--no-shots`. `run-godot-fixtures.mjs` proves the gate itself after you change it.

The gate cannot see beauty. Do this too:

1. Open `.work/godot-check/sheet.png` and every `.work/godot-check/likeness/<who>.likeness/compare.png`,
   and compare them with the owner's words and pictures.
2. Read the `--demo` log. A fight where one side never lands a blow is not a fight. A player who is
   `healed` often means the game is too hard.
3. Record it, and look at 12 frames a second around one attack:

   ```
   <godot console exe> --path <project> --write-movie <out.avi> --fixed-fps 60 -- --demo
   ```

Always give a headless run an end, with `--quit-after` or a script that calls `quit()`. A script error
before `quit()` leaves Godot running forever.

## Step 7: Play it, improve it, play it again

A passed gate means it works, not that it is good. Load `game-quality-gate` and follow its playtest loop (3b)
before you hand the game over. When a hit, a jump or a pickup feels weak, load `game-client-2d` and use its game feel recipes.

## Blender without a window

```
<blender exe> --background --factory-startup --python-exit-code 1 --python <script.py> -- <out.glb>
```

- `--python-exit-code 1` makes a script error fail the command. Without it Blender exits 0.
- Export glTF with `bpy.ops.export_scene.gltf`. Join the meshes by material so the engine draws few
  objects.
- Place empties where the engine will add lights and particles, such as `Fire_0`, and find them by
  name in Godot.

## Look

- Choose the light before the colours: one key light, one weaker fill, and warm local lights.
- Use `TONE_MAPPER_AGX` or ACES, ambient occlusion, a little glow, and volumetric fog for depth.
- A plain box on the horizon reads as a placeholder. Give distant shapes a broken outline.
- Use a chosen font for the HUD, never the engine default.
- Keep the camera on the open side of the place and keep both fighters in the frame.

## Stop conditions

Stop and report instead of working around the problem when:

- a missing tool is not a listed, free, open-source, pinned catalogue tool, or its install is paid or
  proprietary, needs a licence or agreement, or raises an administrator prompt, and the owner has
  not agreed
- the owner has not named a style, or has not said yes to the line-up picture
- a character has no reference picture from the owner: ask for it, never make one up
- a character still fails `check-likeness.mjs` after 12 rounds: report what differs, deliver nothing
- the place has no picture from the owner, or still fails `check-place.mjs` after 12 rounds: ask, or report what differs
- the owner asks for a hero you cannot build in Blender to match their picture
- the owner wants 2D characters: this template is 3D, so go on with `game-living-2d`
- the owner asked for a character and no game: use `character-from-picture` and open no Godot
- a paid pack, a paid editor licence or a billed image run is needed
- the game copies the characters, names or art of an existing game

## Report

Start with the owner's words, their reference pictures, and the line-up they approved. For each
character give the last `LIKENESS` line, the number of rounds, and `compare.png`. Say which tools were already installed and
which were downloaded. Give the exported file, the recording, the last line of the gate and what you saw
in the frames. Name what is not done yet.
