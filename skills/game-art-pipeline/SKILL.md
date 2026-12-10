---
name: game-art-pipeline
description: Use when a game needs characters, enemies, bosses, townspeople, props, effects or world scenes such as an arena, battle, city or map, or when a build shows shapes or one flat background where art should be. Generates every asset with generate_image from one art bible, keys it to a transparent PNG, makes music and sound effects, and gates the inventory.
---

# Game Art Pipeline

A game the player can see is made of art. A coloured circle with a health bar is not a character, and
one painted picture behind the fighters is not a world. This skill makes every character, enemy,
boss, townsperson, prop, effect, world layer and background with the `generate_image` tool from **one
art bible**, cuts each one out to a transparent PNG, records it in `content/game-content.json`, and
refuses the pack while any of it is still a placeholder. It also makes the music and sound effects
(Step 4b).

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

## Step 1 — the art bible, once per game

Copy `<base>/templates/game-content.template.json` to `content/game-content.json` and fill
`artBible`:

| Field | Write |
|---|---|
| `stylePrefix` | one sentence, at least 80 characters: medium, rendering, proportions, line, lighting, mood |
| `palette` | five or more `#RRGGBB` the whole game uses |
| `proportions` | e.g. chibi, head 40% of height, 2.5 heads tall |
| `outline` | line colour and weight, and where there is none |
| `lighting` | key light direction and rim light |
| `negative` | what must never appear: text, watermark, frame, extra limbs |
| `keyColor` | a colour no asset uses, normally `#ff00ff`; never a palette colour |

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

Each scene lists `layers` back to front (at least one `background`), `actors` (on screen when the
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
   hand the screenshots to the owner. Regenerate when it shows text, extra limbs, a cut-off body,
   the wrong colours, or a background that is not flat — same prompt, with the specific fix appended
   at the end. Never remove the style prefix to "fix" an image.
4. Record `prompt` (exactly as sent), `model` and `raw` on the asset.

Animation comes from one image plus engine motion (`game-engine-web`). When a pose must change —
attack, hurt, cast — add it as its own asset (`hero_knight_attack`) with the same description plus
the pose.

## Step 4 — cut out and size

```powershell
python <base>/scripts/key_sprite.py art/raw/<id>.png public/assets/<kind>/<id>.png --height 256
```

| Kind | Option |
|---|---|
| character, npc, enemy | `--height 256` |
| boss | `--height 512` |
| prop, icon, fx | `--height 160` |
| layer | `--width 1920` |
| background | `--no-key --width 1920` |

Exit `3`: the background is not one flat colour — regenerate. Exit `4`: almost nothing or almost
everything was removed — the subject touches the frame or the key is wrong; regenerate with a
clearer margin. `--tolerance` may move between 40 and 110 for a stubborn edge, never further. Never
edit alpha by code to get past this step.

## Step 4b — sound

A game with no sound feels unfinished. Every scene that is played (hub, town, battle) has music, and
every battle beat and button has a sound effect. Sound assets use the kinds `music` (a loop, 8 to
600 s) and `sfx` (0.03 to 5 s), and they live in the same inventory as the art.

**The always-available path: procedural sound.** `scripts/make-audio.mjs` synthesizes sound from
oscillators, noise and envelopes. It is free and offline, and the same arguments always give the
same bytes. Copy it into the project, because the inventory must record a committed generator and
the exact command:

```powershell
Copy-Item <base>/scripts/make-audio.mjs tools/make-audio.mjs
node tools/make-audio.mjs --sfx hit --out public/audio/sfx_hit.wav
node tools/make-audio.mjs --music battle --bars 8 --out public/audio/music_battle.wav --formats ogg,mp3
node tools/make-audio.mjs --list
```

| Presets | Use |
|---|---|
| `--sfx` | `click`, `hit`, `crit`, `death`, `coin`, `levelup`, `skill`, `heal`, `whoosh` |
| `--music` | `town`, `battle`, `boss`, `menu`. Use `--bars 8` or more so a loop lasts at least 8 s; `--bpm` and `--seed` vary it |

Inventory entry for a procedural sound:

```json
{ "id": "music_battle", "kind": "music", "description": "a driving minor-key battle loop with bass, square lead and steady drums",
  "source": "procedural", "generator": "tools/make-audio.mjs",
  "command": "node tools/make-audio.mjs --music battle --bars 8 --out public/audio/music_battle.wav --formats ogg,mp3",
  "file": "public/audio/music_battle.ogg", "alt": "public/audio/music_battle.mp3" }
```

**The richer path: music from `generate_video`.** The video tool writes a clip with native audio:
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

A sound that no scene lists is refused (`A11`). The gate decodes every sound with ffprobe and ffmpeg,
which must be on PATH (`winget install Gyan.FFmpeg`).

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

Proof the gate still refuses: `node <base>/scripts/run-fixtures.mjs` → `CASES 15 | MISMATCH 0`
(twelve gate cases plus the keyer's three exit codes).

## Stop conditions

1. **`generate_image` is not in this session and the owner supplied no art.** Stop and say so. Do
   not draw shapes, do not use emoji, do not ship "art coming later".
2. **No art bible.** Do not generate a single asset before `artBible` is filled.
3. **An asset fails three generations.** Stop, report the prompt and what is wrong each time.
4. **`key_sprite.py` refuses twice for the same asset.** Regenerate the image; do not widen
   tolerance past 110.
5. **The gate refuses.** Fix the art or the inventory. Never edit a threshold or delete a scene to
   pass.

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
