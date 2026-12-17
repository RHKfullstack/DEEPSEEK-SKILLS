---
name: game-art-pipeline
description: "Use when a game needs characters, enemies, bosses, townspeople, props, effects or world scenes such as an arena, battle, city or map, or when a build shows shapes or one flat background where art should be. Generates concept art with generate_image from one art bible or cuts out the owner's own picture, holds every Blender-built character and place against the owner's reference picture, makes custom music and a sound of its own for every fighter, and gates the inventory."
---

# Game Art Pipeline

A game the player can see is made of art. A coloured circle with a health bar is not a character, and
one painted picture behind the fighters is not a world. This skill makes the concept pictures of every
character, enemy, boss, townsperson, prop, effect and place with the `generate_image` tool from **one art
bible** (or takes the owner's own pictures), cuts them out, records them in `content/game-content.json`,
and refuses the pack while any of it is still a placeholder. Characters and places the game is played in
are then built in Blender after those pictures and held against them (Steps 4c and 4d). It also makes
the music and sound effects (Step 4b).

**The owner has the idea; this skill does the work.** Ask what a character should look like and what
the game should sound like before making either. Use their words. Then show the result and wait for
their yes:

| What | First | Then | After the owner's yes |
|---|---|---|---|
| a character | the owner gives its picture, or `generate_image` makes one from their words | show the pictures | it is built in Blender until it matches the picture: filmed into a sprite sheet by `game-living-2d` in a 2D game, played by `game-engine-godot` in a 3D one |
| a place the game is played in | the owner gives its picture, or `generate_image` makes one from their words | show the pictures | it is built in Blender until it matches the picture (Step 4d), then rendered into layers (2D) or played as the stage (3D) |
| music and sounds | `tools/sound/make.mjs` makes them | show the sound board, a page they listen to | the game plays them |

**2D or 3D is the owner's choice.** Read it from their words, and ask when they do not say. Either way the
character in the scene is a living body, never a picture that slides about: "2D" and "cartoon"
are a style, not a wish for still pictures. Only an owner who wants pictures that do not move gets them:
quote their words in `artBible.stillCharacters` (`A15`).

Every `scripts/` and `templates/` path below resolves against the base directory the loader reports
for this skill (`<base>`).

## Rule zero — the three things that are never shipped

1. **An entity drawn by code.** No `add.rectangle`, `add.circle`, `add.graphics`, `fillRect`,
   `fillCircle`, `arc`, `generateTexture` or `new PIXI.Graphics` for a character, enemy, NPC, prop,
   effect or piece of world. The gate scans the source and refuses each line (`A12`). A health-bar
   fill inside UI art is the one normal exception, waived by `file` + `line` + reason.
2. **A world that is one picture.** Every scene has at least three layers (back, middle, front),
   at least three ambient motions of at least two kinds, and a number the runtime gate must see
   moving (`A10`). Arena, battle, city, town, map and dungeon all follow this.
3. **Art that is not in one style.** Every prompt starts with the same `artBible.stylePrefix`
   (`A05`). A prompt typed from scratch drifts, and two drifted heroes look like two games.

## Who owns what

| Ground | Owner |
|---|---|
| the art bible, the inventory, generation, cut-out, music and sound effects, this static gate | **this skill** |
| the living body of a 2D game: the picture cut into parts, with bones | `game-living-2d` |
| the 3D body built in Blender to copy the owner's picture, and the Godot stage it moves on | `game-engine-godot` |
| holding a built character against the owner's picture (`check-likeness.mjs`) | **this skill**, used by `game-engine-godot` |
| putting the art on screen, scenes, motion, battle choreography, the runtime gate | `game-engine-web` |
| which heroes, enemies and systems the game has, loop, economy, balance | `game-design` |
| the licence record a store build needs (`generated` rows) | `game-assets` |
| owner approval of the screenshots | `live-preview-gate` |

## The image tool, as it really is

Read from `profiles/desktop/tools/imgen-mcp.js`: `generate_image` takes `prompt`, `provider`,
`model` and `output_path` — nothing else. So:

- **No reference image.** Style consistency comes only from the identical style prefix.
- **No size parameter.** Resizing is `key_sprite.py`'s job.
- **No transparency.** Every cut-out asset is generated on one flat key colour and keyed.
- **Format depends on the provider.** `evomap` (`gemini-3.1-flash-image`, `gemini-3-pro-image`,
  `gemini-2.5-flash-image`) returns PNG; `bitdeer` (`seedream-5.0-lite`) returns JPEG. Prefer
  `evomap` for sprites: PNG keeps clean edges.
- **The tool is in the desktop profile only.** If `generate_image` is not in this session, stop
  (Stop condition 1). Never replace art with shapes because the tool is missing.
- **Pictures only.** The image server has `generate_image` and `generate_video`. There is no 3D-model
  tool, and none is wanted: a 3D character is built in Blender to copy the owner's picture
  (`game-engine-godot`).

**The owner's picture is the reference.** When the owner sends a picture of a character, that picture is
the character: cut it out and build after it, and never regenerate, redraw or "improve" it. Never make a
sample reference, a placeholder or an example, and never use a picture from a pack, the web, an earlier
game or a test fixture as one. A character without the owner's picture or their yes to one waits until
they give it.

## Step 1 — the art bible, once per game

Copy `<base>/templates/game-content.template.json` to `content/game-content.json`. Write `screen` first: `tall`
for a phone held upright, `wide` for a computer. The owner decides, and every scene picture is made for that
shape. Then fill `artBible`:

| Field | Write |
|---|---|
| `stylePrefix` | one sentence, at least 80 characters: medium, rendering, proportions, line, lighting, mood |
| `palette` | five or more `#RRGGBB` the whole game uses |
| `proportions` | e.g. chibi, head 40% of height, 2.5 heads tall |
| `outline` | line colour and weight, and where there is none |
| `lighting` | key light direction and rim light |
| `negative` | what must never appear: text, watermark, frame, extra limbs |
| `keyColor` | a colour no asset comes near, normally `#ff00ff`; never a palette colour. With pink or purple characters take `#00ff00`, with green ones keep the magenta |

If the owner names an existing commercial game as the model, take its **genre and mechanics** (idle
auto-battle, gear drops, stage progression). Its characters, names, story and art are not
reproduced; write original ones in the bible and the inventory.

## Step 2 — the inventory before any pixel

List every asset and every scene in `content/game-content.json` before generating. The asset `id` is
also the engine texture key. Each asset carries `kind` (`character`, `npc`, `enemy`, `boss`, `prop`,
`fx`, `ui`, `icon`, `layer`, `background`), a `description` of at least 40 characters (who or what,
outfit or material, colours, pose), `source`, and the shipped `file`.

Floor for a playable RPG slice, unless `game-design` declares more: two heroes, three enemies, one
boss, two townspeople, and two scenes — one battle or arena, one town, city or hub — each with three
or more layers.

UI art (`ui`) is a nine-slice frame: solid inside so text reads, with rounded or ornamented corners
keyed to transparency (all four corners clear). The UI kit in `game-engine-web` needs four of them:
`ui_panel`, `ui_button`, `ui_bar_frame` and `ui_bar_fill`.

Write this in the `description` of every button and panel, because the kit stretches the picture to each
size and puts words on it: the middle is one calm tone with no leaf, knot, ring, grain or highlight; all
ornament is in the corners and small, at most an eighth of the height, or it is stretched; seen straight
from the front, wide for a button (three times as wide as high). A picture with a busy middle is refused
(`A19`).

In a 2D game each character, enemy, boss and pet has `"sprites": "public/sprites/<id>.json"`, the sheet
`game-living-2d` films from its Blender model (`A15`, `A18`). Its scenes are ordinary ones, with layers,
and the layers of every scene the game is played in are rendered by Blender from a place built after the
owner's picture (Step 4d, `A20`). The layer that is the ground may say where feet go: `"stand": 0.4` is 40%
down its picture. Build that layer with grass, path or floor across its whole width, because the fighters
stand on it (`R18`).

A scene played by living 3D characters names the design of its stage: `"living": "stage3d/design.json"`.
The `cast` names in that file are the asset ids of the pictures (`A14`). Such a scene needs no `layers`
and no `ambient`, because the stage itself moves.

Every other scene lists `layers` back to front (at least one `background`), `actors` (on screen when the
scene opens on a fresh save - the runtime gate looks for every one), optional `spawns` (actors the
scene puts on screen later from game data, such as the enemies of later stages), `ambient` motions
(`tween`, `particles`, `spritesheet`, `parallax`, `path`, `light`, `filter`, `tilescroll`, each with
`targets` and a `note`) and `minAnimated`. What to put in each scene kind:

| Scene | Layers | Ambient that makes it alive |
|---|---|---|
| arena / battle | sky, stands or cliffs, floor, foreground pillars | crowd bob, banner sway, torch embers, sky drift, fighters breathing |
| city / town / hub | sky, far houses, street, foreground props | walkers on paths, chimney smoke, lantern sway, birds, water shimmer |
| world map | sea or sky, landmass, path, cloud layer | cloud drift, node pulse, ship or bird on a path |
| dungeon | back wall, pillars, floor, foreground chains | torch flicker light, dust motes, dripping particles |
| menu | background, logo art | one slow motion at least |

## Step 3 — generate, one asset per call

1. Print the canonical prompt: `node <base>/scripts/check-art.mjs --root . --prompt <id>`.
2. Call `generate_image` with that prompt, the bible's `provider` and `model`, and
   `output_path: art/raw/<id>.png` (`.jpg` for bitdeer). Keep the raw file: it is the proof of
   generation (`A09`) and the input for re-keying.
3. Look at the result. If your model can open images, open it; otherwise say so in the report and
   hand the screenshots to the owner. Regenerate when it shows text, a watermark or a label in a corner,
   extra limbs, a cut-off body, the wrong colours, or a background that is not flat — same prompt, with the
   specific fix appended at the end. Never remove the style prefix to "fix" an image.
4. Record `prompt` (exactly as sent), `model` and `raw` on the asset.

For a character, ask in its `description` for a picture a body can be made from: the whole body standing,
both feet on the ground and a little apart, both arms away from the sides with background between arm and
body, the weapon held out to the side and not across the body, nothing floating around. The clips of the
living body give the poses; do not generate pose pictures.

## Step 4 — cut out and size

```powershell
python <base>/scripts/key_sprite.py art/raw/<id>.png public/assets/<kind>/<id>.png --height 256
```

| Kind | Option |
|---|---|
| character, npc, enemy, boss that gets a body | `--height 512` |
| the same in a game with still pictures | `--height 256` |
| prop, icon, fx | `--height 160` |
| layer | `--width 1920` |
| background | `--no-key --width 1920` |

Exit `3`: the background is not one flat colour — regenerate. Exit `4`: almost nothing or almost
everything was removed — the subject touches the frame or the key is wrong; regenerate with a
clearer margin. `--tolerance` may move between 40 and 110 for a stubborn edge, never further. Never
edit alpha by code to get past this step.

## Step 4b — sound

A game with no sound feels unfinished, and a game whose every sword, whip and sting makes the same beep
feels cheap. There are no presets here: the sound is designed for this game, from the owner's words.

**1. Ask.** What should the game sound like, which instruments, how should the attacks and the bosses
feel? If the owner gives only a few words, write three short directions and let them choose. Write their
words in `owner.words`.

**2. Design it** in `content/sound.json`. Copy the maker first; `--list` prints every name you can use:

```powershell
Copy-Item -Recurse <base>/scripts/sound tools/sound
node tools/sound/make.mjs --list
```

| Field | Meaning |
|---|---|
| `owner` | `{ words, approved }`: what they asked for, and what they said after listening |
| `title`, `identity` | the game, and one sentence on what its world sounds like: its materials and instruments |
| `space` | `{ size, wet, bright }` from 0 to 1: the room everything is heard in |
| `music.<id>` | `{ name, about, tempo, beats?, swing?, order, sections, bed? }` |
| `sections.<name>` | `{ bars, chords: "Em \| C G \| Am \| B7", parts: [...] }` |
| a part | `{ play: "flute", notes: "D5:1 G5:0.5 r:0.5" }` a tune, as note:beats; `as: "hold"` chords; `as: "broken", pattern: "1 3 5 3"` chord notes one by one; `as: "bass"` or `"pulse"` or a drum, with `rhythm: "X..x..o."` for one bar. Also `around`, `gain`, `swell: [0.4, 1]`, `fill` |
| `sfx.<id>` | `{ who?, name, about, layers: [...], loud?, room? }` |
| a layer | `{ do: "hit", on: "bark", size: 1.5, hard: 1, at: 0.02, gain: 0.8 }`. `swing` air, `crack` whip, `hit` a material, `thump` weight, `scatter` bits that fly, `squelch` slime, `buzz` wings, `cry` a voice, `sparkle` and `tune` notes, `rise`, `rumble`. Their own words are in `effects.mjs` |

Rules that make it sound like one real game:

- **One theme.** Write a tune of 4 to 8 bars that can be hummed. The hub plays it whole; the battle plays it
  in minor and faster; the boss turns it over, low and slow; level-up plays its first notes.
- **At least two sections and four parts**, and 45 seconds or more before the loop repeats.
- **Build a blow from what really happens:** what swings, what it hits, what flies off, and weight. A vine
  cracks and drops leaves; a slug slaps wet; a trunk shakes the ground. Two fighters never share one.
- **A fighter has** `attack` (it starts with the contact, because it plays when the blow lands), `voice`
  (hurt and fall) and, for a weapon or wings, `swing`. Name them on its picture's asset:
  `"sounds": { "attack": "atk_x", "voice": "vox_x", "swing": "swing_x" }`.
- Bosses are louder (`loud: -13`), larger (`size` 3 or more) and longer than others (`loud` is -15 if not given).
- Coins, buttons and rewards are notes of the key the music is in.

**3. Make it and let the owner listen.** You cannot hear. Never say that it sounds good; say what you made:

```powershell
node tools/sound/make.mjs --design content/sound.json
node tools/sound/make.mjs --design content/sound.json --board .work/sound-board.html
```

The page has a button for every sound, beside the picture of the one who makes it. Give it to the owner
and wait. Change what they name, with `--only <id>`, and make the page again: a sound that changed needs
a new yes (`A16`). Write their answer in `owner.approved`.

**4. List it.** One asset for each sound:

```json
{ "id": "atk_fernwhip", "kind": "sfx", "description": "a long vine that cracks and slaps, with leaves shaken loose",
  "source": "procedural", "generator": "tools/sound/make.mjs",
  "command": "node tools/sound/make.mjs --design content/sound.json --only atk_fernwhip",
  "file": "public/audio/atk_fernwhip.ogg", "alt": "public/audio/atk_fernwhip.mp3" }
```

If the owner wants real recorded instruments or sounds, use one of the next two ways for those and keep
the rest. Ask first: one costs money, the other downloads files.

**Music from `generate_video`.** The video tool writes a clip with native audio:
`wan3.0-video` makes up to 30 s, h264 + AAC. Every call is billed per second and cannot be
cancelled. **Ask the owner before each call**, and state the model, `seconds` and `size` (`480P` is
the cheapest; the picture is thrown away). Write the prompt for sound, not picture, and include the
asset description verbatim, for example: "Instrumental background music only, no voices, no
dialogue, no sound effects: a calm major-key village loop with a warm pad and a bouncy lead. A
still, softly lit village square."

Then cut the audio out:

```powershell
node <base>/scripts/music-from-video.mjs --in art/raw/music_town.mp4 --out public/audio/music_town.ogg --seconds 24
```

It cuts the audio, normalises it to -16 LUFS, fades both ends so the loop point does not click, and
writes `.ogg` plus `.mp3`. Record the asset as `source: "generated"`, with:

- `model`
- `prompt`: exactly as sent
- `raw`: the `.mp4`, which is the proof of generation
- `file` and `alt`

Listen to the result, or say in the report that you could not.

**A licensed track** (CC0 or bought) goes through `game-assets` like any licensed file.

Each scene names its sounds:

| Field | Meaning |
|---|---|
| `music` | the loop that plays when the scene opens; the runtime gate checks that it is playing (`R12`) |
| `altMusic` | loops the scene switches to from game data, such as boss music |
| `sfx` | the effects the scene plays |

A sound that no scene and no fighter lists is refused (`A11`). The gate decodes every sound with ffprobe and ffmpeg,
which must be on PATH (`winget install Gyan.FFmpeg`).

## Step 4c — is the built character the one in the picture?

Every character, 2D or 3D, is built first with **`character-from-picture`**: a turnaround sheet of front,
left, right and back views that the owner approves, a blockout, then one part at a time with the head and face
first, each matched in all four views in the look of the picture (never clay), until `CHARACTER PASS`. The
image tool only makes the owner's reference and the missing views of its turnaround, after asking. It never
makes the character itself. What follows checks the character once more as the game draws it.

A 3D character is drawn by the game alone, with the game's own shading, outline and light, from the side
and in the pose its reference shows (`-- --likeness` in `game-engine-godot`), and held against the cut-out
reference:

```powershell
node <base>/scripts/check-likeness.mjs --reference refs/<id>.png --render .work/likeness/<id>.png --out .work/likeness/<id>.likeness --name <id>
```

Both pictures must be cut out PNGs. It fits the render onto the reference by size and place, then
refuses any difference:

| Code | Refused when |
|---|---|
| L1 | less than 95% of the two silhouettes overlap |
| L2 | a part of the reference is missing |
| L3 | the render has a part the reference does not |
| L4 | colours are off: median distance above 6 or the worst tenth above 15 (CIE Lab), or a patch of wrong colour |
| L5 | dirt: noise, scratches or specks where the reference is clean |
| L6 | detail lost: eyes, a pattern or lines the render left blank |
| L7 | the lines inside the character match less than 80% |

Exit `0` `LIKENESS PASS`, `1` `LIKENESS FAIL`, `2` usage error. It writes `report.json`, `compare.png`
(reference, render, heat map with a box on every problem) and `details.png` (each problem box of the
reference beside the same box of the render, enlarged), and adds a line to `rounds.jsonl` on each run.
Open both pictures every round and look at every pair. The limits have no option to change them, and
nothing is shown to the owner before `LIKENESS PASS`. A 2D character is filmed the same way by
`render_sprites.py --likeness` of `game-living-2d`.

## Step 4d — is the built place the one in the picture?

The place the game is played in is built in Blender after the owner's picture of it, never pasted in as a
picture. Seen from the camera the picture was seen from, it is held against that picture as a whole:

```powershell
node <base>/scripts/check-place.mjs --reference refs/<place>.png --render <the place drawn> --out .work/place/<place> --name <place>
```

Both pictures fill their frame. It takes out a small camera difference first, then refuses:

| Code | Refused when |
|---|---|
| W1 | the big shapes and lines of the place match less than 70% |
| W2 | colours are off: median distance above 8 or the worst tenth above 16, or one area has the wrong colour |
| W3 | something is there in one picture and not in the other: a house, a tree, a rock, a path |
| W4 | dirt: noise, scratches or specks where the reference is clean |
| W5 | another shape of picture, or a camera moved, turned or zoomed more than 2% |
| W6 | detail lost: windows, planks or leaves the render left blank |

It writes `compare.png`, `details.png`, `report.json` and a line in `rounds.jsonl`, like Step 4c. Look at
both every round, fix the place in Blender, and show nothing before `PLACE PASS`. After 12 failed rounds,
stop and show the owner the pictures and the problems.

**In a 2D game** the place is rendered into its layers with Blender, all from the same camera:

```powershell
& $blender --background --factory-startup --python-exit-code 1 --python <base>/scripts/render_place.py -- content/places/<place>.json --out public/places
node <base>/scripts/check-place.mjs --reference refs/<place>.png --render public/places/<place>.view.png
```

`content/places/<place>.json` names `model` (the `.blend`), `camera`, `reference`, `reference_given` (the
owner's words when they gave it), `size` (the reference's proportions) and `layers` back to front, each
with an `id` and the `collections` of the `.blend` in it; every object of the place is in one layer.
Each layer becomes an asset of kind `background` (the first) or `layer`, with `"source": "in-house"`,
`"author": "Blender, render_place.py"`, `"sourcePath": "<the .blend>"`, `"file": "public/places/<layer id>.png"`
and `"place": "public/places/<place>.json"`. `check-art` holds the view against the reference again and
checks that the layers stack back into it (`A20`). **In a 3D game** `game-engine-godot` draws its stage
from `stage.view` and holds it against `stage.reference` (`G15`).

## Step 5 — the gate

```powershell
node <base>/scripts/check-art.mjs --root .
```

Exit `0` pass, `1` refused, `2` usage error. `--json` returns the findings.

| Code | Refused when |
|---|---|
| A01 | inventory missing, not JSON, wrong `schemaVersion`, no game title |
| A02 | any value is still `TODO`, `REPLACE`, `PLACEHOLDER`, lorem, dummy or `<angle brackets>` |
| A03 | the art bible is thin: short style prefix, fewer than five colours, missing fields, key colour in the palette |
| A04 | no assets, a bad or duplicated id, an unknown kind, a description under 40 characters |
| A05 | provenance: a generated asset without model or prompt, a prompt without the style prefix, the description or the key colour; drawing code passed off as `in-house`; `procedural` used for anything but `fx`, `ui`, `music` or `sfx`; procedural sound without its `command` |
| A06 | the file is missing, not a PNG, or too small for its kind |
| A07 | the bytes are a placeholder: not cut out, corners not transparent, subject erased, too few colours or too little shading, one colour covering most of it |
| A08 | the same image used as two assets |
| A09 | no raw model output on disk, or the shipped file is the raw file un-keyed |
| A10 | a scene with too few layers, no background, no hero or enemy in a battle, nobody in a town, fewer than three ambient motions or one kind of motion |
| A11 | a character, enemy, layer or background that appears in no scene's layers, actors or spawns; an effect nothing uses; a sound no scene lists |
| A12 | source code draws a primitive shape or carries placeholder wording; a waiver with no hit |
| A13 | a sound that is not .ogg/.mp3/.wav/.m4a, does not decode, is the wrong length for its kind, or is silent |
| A14 | a `living` scene whose design file, cast member, 3D model or place is missing |
| A15 | a character, enemy or boss without a body (`sprites`, `puppet`, or a `living` scene) and without the owner's words in `artBible.stillCharacters` |
| A16 | a made sound that `content/sound.json` does not design; no owner's words or no yes; a sound changed after the owner heard it; music without a tune, with one section, or with fewer than four parts |
| A17 | a fighter without its own `sounds.attack` and `sounds.voice`, or two fighters that share a sound |
| A18 | a `sprites` sheet that is missing, names another character, or was not filmed by `render_sprites.py`; a `puppet` cut from another picture than the one on disk |
| A19 | a button or a panel with a restless middle: words on it cannot be read |
| A20 | a layer of a place the game is played in that is a picture pasted in, not a layer `render_place.py` rendered; a place unlike the owner's picture of it, whose reference is missing, never given or made by a program, whose `.blend` changed, or whose layers do not stack into its view |

Proof the gates still refuse: `node <base>/scripts/run-fixtures.mjs` → `CASES 54 | MISMATCH 0`. The
fixtures paint test figures and places in a temporary folder to prove the gates. They are not references and never
go into a game.

## Stop conditions

1. **`generate_image` is not in this session and the owner supplied no art.** Stop and say so. Do
   not draw shapes, do not use emoji, do not ship "art coming later".
2. **No art bible.** Do not generate a single asset before `artBible` is filled.
3. **An asset fails three generations.** Stop, report the prompt and what is wrong each time.
4. **`key_sprite.py` refuses twice for the same asset.** Regenerate the image; do not widen
   tolerance past 110.
5. **The gate refuses.** Fix the art or the inventory. Never edit a threshold or delete a scene to
   pass.
6. **No picture from the owner for a character or a place.** Ask for it, or make one from their words and
   wait for their yes. Never make one up to start with, and never put a generated picture in as the place.

## Definition of done

- `check-art.mjs --root .` exits 0 and prints `-> PASS` with the asset and scene counts.
- Every asset was looked at after keying, or the report says the model could not view images.
- `game-engine-web`'s runtime gate exits 0 on the same inventory.
- Before a store build, each generated file has a `generated` row in `game-assets`' manifest,
  naming the provider's terms as `licenseFile`.

## What the gate cannot decide

Whether the art is beautiful, whether two heroes really share a style, and whether the picture shows
what the description says. The bytes prove a cut-out, illustrated image exists; a person looks at
the screenshots (`live-preview-gate`) and decides whether it is good.
