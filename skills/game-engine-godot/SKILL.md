---
name: game-engine-godot
description: "Use when building a 3D game, a Windows game exe, or any game whose characters must move like living bodies. Runs on Godot 4 and Blender from the command line. The owner decides the style (cartoon, chibi, realistic or any other) and approves a line-up picture first. Ships a finder for tools already installed, a template driven by the owner's design sheet, a Blender restyler, and check-godot.mjs, which refuses statues, sliding feet, dead keys and the wrong style."
---

# Game Engine: Godot and Blender

This skill builds games on a real engine. Use it when characters must move like living bodies: 3D
action, fighting, adventure, platform games, and any game that ships as a Windows `.exe`. A light 2D
game that opens from a link still belongs to `game-engine-web`.

Godot 4 runs, lights, animates, tests and exports the game. Blender 5 makes and changes 3D models
without opening a window. Both work fully from the command line, so you can build and check a game
yourself.

Every `scripts/` path below resolves against the base directory the loader printed with this skill.
It is written `<base>`.

## Step 1: Look at the computer first

Run this before anything else, in every session and every project:

```
node <base>/scripts/game-tools.mjs status
```

It looks for Godot, its export templates, Blender and the rigged starter characters. It checks its
own record, PATH, the Windows program list, Program Files, winget, scoop, Steam, Downloads and the
Desktop. A tool counts only when it answers with its version, so a folder left by an uninstall does
not count. It never touches the network.

| Result | Do this |
|---|---|
| `READY` | Use the path it prints. Do not download it again, and do not search for another copy. |
| `MISSING` | Run `ensure <id>`. It prints the file, the source and the size, and downloads nothing. |
| `only an older one` | Tell the owner which version is there. Install the newer one only if they agree. |

Show the owner the list and wait for a yes. Then run:

```
node <base>/scripts/game-tools.mjs ensure <id ...> --yes
```

It downloads only what is missing, checks it against the published checksum where there is one,
continues a broken download, and keeps the archives. Everything lands in one folder, `GameTools` in
the owner's home folder.

Never fetch Godot, Blender or the starter characters with `curl`, `Invoke-WebRequest`, `winget`,
`git clone` or a browser. The skill guard refuses it. `game-tools.mjs` is the only way in, because it
looks first.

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

   | Their word | Heads tall | `look.shading` | Characters that fit |
   |---|---|---|---|
   | chibi | 1.5 to 3.3 | `soft` or `toon` | The KayKit pack as it is (2.1) |
   | cartoon | 3 to 6.5 | `toon` | The KayKit pack through `restyle.py` |
   | anime | 5 to 8.2 | `toon` | Another rigged pack, or a model from the owner |
   | realistic | 6.5 to 8.6 | `real` | A model from the owner or an artist, another rigged pack, or armoured and masked figures from Blender |
   | any other word | Ask, or show two pictures | what fits | what fits |

4. **Make the line-up picture**: the whole cast side by side, moving and lit as in the game.

   ```
   <godot console exe> --path <project> -- --lineup .work/lineup.png
   ```

5. **Open it, show it to the owner and ask.** Change what they want changed and make it again. After
   their yes, quote it in `owner.approved`. Then build the rest of the game.

Never write a quote the owner did not give. The skill guard compares both quotes with their messages,
and a yes counts only when it came after the picture. When a result does not match the style, change
the characters. Never change the owner's words, the style or `heads_tall`.

The template is a duel because a duel shows everything a body can do. It is not the game. For another
kind of game keep `body.gd`, `clip_loan.gd` and `look.gd`, and write your own rules, camera and
opponents. Keep four things, because the gate uses them: `design.json`, the groups `living` and
`player`, `--demo` and `--lineup`. Name each character's node after its entry in `cast`, and let the demo
reach everyone.

Put the characters and the place in `models/` and sounds in `audio/`. The template plays sounds by name. Read the names in `main.gd` and take sounds from
`game-assets`. `music` may be `""`.

## Step 3: Choose where the characters come from

A living character needs a skeleton, skin weights and animation clips. Say which source you use
before you build.

| Source | Good for | Limit |
|---|---|---|
| The KayKit Adventurers pack (`kaykit-adventurers`, CC0) | Knight, Barbarian, Mage, Rogue, hooded Rogue; 41 bones and 76 clips each | Chibi, 2.1 heads tall |
| `scripts/restyle.py` on a rigged character | Cartoon proportions and other colours; keeps the skeleton and every clip | Same face and clothes; tested up to 4.4 heads tall |
| Another rigged glTF pack | A different style or creature | Needs the owner's yes, and its licence goes to `game-assets` |
| Blender from a script | Places, props, weapons, and figures in armour, masks or robes | Poor at human faces |
| A model the owner or an artist gives you | A hero nobody else has | It costs their time or money |

Tell the owner the limit plainly. A free pack gives a good-looking independent game, not a big-studio
hero. Never call a capsule, a box or an unanimated model a character.

**Restyle.** Put `restyle` under the character in `design.json`. The header of the script lists every
factor. It prints the colours the model uses and how many heads tall the result is:

```
<blender exe> --background --factory-startup --python-exit-code 1 --python <base>/scripts/restyle.py -- <project> all
```

**A model without clips.** Put `"clips_from": "res://models/Knight.glb"` next to its `model`. The
template matches both skeletons by bone name and lends the clips. It is tested with KayKit and Mixamo
names, and also knows Unreal, VRM and Rigify names. For other names, list them under `"bones"`, for example `{ "head": "Bone_07" }`.

**A long leg takes a long step.** A `speed` of 4 fits two heads tall. Use about 5 to 6 for a taller
body, or it looks like it wades.

`examples/make_sentinel.py` builds a realistic armoured figure from nothing, and
`examples/make_arena.py` builds a place. Learn the method from them and build what the owner asked for.
Do not put the example warden, reaver or ruin in their game.

List what a file really contains before you plan around it:

```
<godot console exe> --headless --path <project> --import
<godot console exe> --headless --path <project> --script <base>/scripts/measure-clips.gd -- res://models/Knight.glb
```

It exits 1 when the model has no skeleton or no clips.

## Step 4: Measure the clips, then write the numbers down

`measure-clips.gd` prints two things for every clip:

- `moves`: the ground speed at which the planted foot stands still. Play the clip at
  `body speed / clip speed`, or the feet slide.
- `strike`: the moment the hand is fastest. Put the damage there. It is not the start of the clip.

A long weapon peaks a little after the hand does. Look at the frames around the strike and correct it.

Measured on the KayKit Adventurers pack:

| Clip | Value |
|---|---|
| `Running_A` | 4.4 m/s forward |
| `Running_B` | 2.3 m/s forward |
| `Walking_A` | 0.74 m/s forward |
| `Running_Strafe_Left`, `Running_Strafe_Right` | 4.4 m/s at 60 degrees from the front, not 90 |

The same pack, once imported:

- The model faces +Z. The character's own right is -X.
- Every clip arrives with looping off. Turn it on for idle, run, strafe and block.
- Every weapon, shield and hat is attached and visible. Hide the ones this character does not carry.

## Step 5: Make the body live

Switching from one clip to the next makes a puppet. `body.gd` in the template builds the whole graph. Keep
all of this when you change it or write your own:

1. **Blend everything.** Use an `AnimationTree` with an `AnimationNodeBlendTree`. Movement is a
   `AnimationNodeBlendSpace2D`; attacks, hits and dodges are `AnimationNodeOneShot` with a fade in
   near 0.09 s and a fade out near 0.14 s.
2. **Use two slots in turn** for attacks, and two for hits. One blow then blends into the next. With a
   single slot, a combo or a second hit snaps back to the start.
3. **Cover every direction.** Three clips played forwards and backwards give six directions. Pick the
   nearest, turn the hips through the rest of the angle, and turn the spine back by the same amount.
   The legs go where the body goes while the chest stays on the opponent.
4. **Let go of the action clip** as soon as the body is free to walk. Otherwise the legs stay in the
   attack pose while the body glides.
5. **Filter the guard pose** to the spine, arms and head, so the legs keep walking under a raised
   shield. Do the same for a hit that does not stop the body, such as a blocked one.
6. **Follow with the head.** `LookAtModifier3D` on the head bone, limited to about 130 degrees.
7. **Move what hangs.** A rigid cape needs a vertex shader that lags more the lower the point is, fed
   with the body's speed and turn.
8. **Make contact felt.** Both fighters freeze for 0.05 to 0.09 s on a hit. Add a push, a flash,
   sparks, a small camera shake and a sound.
9. **Follow the real speed.** When a wall stops the body, remove that part of the velocity before it
   drives the legs.

Set `callback_mode_process` to manual and call `advance()` yourself. The freeze then stops the
animation too, and a fast blade can be sampled several times in one tick.

An opponent needs its own will: it reacts late, blocks or dodges some blows, circles, waits, and
strikes back after it is hit. One that stands still while it is beaten is a target, not an opponent.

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

Fix the cause and run it again. The last run before you report must have the pictures, so without
`--no-shots`. `run-godot-fixtures.mjs` proves the gate itself after you change it.

The gate cannot see beauty. Do this too:

1. Open `.work/godot-check/sheet.png` and compare it with the owner's words.
2. Read the `--demo` log. A fight where one side never lands a blow is not a fight. A player who is
   `healed` often means the game is too hard.
3. Record it, and look at 12 frames a second around one attack:

   ```
   <godot console exe> --path <project> --write-movie <out.avi> --fixed-fps 60 -- --demo
   ```

Always give a headless run an end, with `--quit-after` or a script that calls `quit()`. A script error
before `quit()` leaves Godot running forever.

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
- Keep the camera on the open side of the arena and keep both fighters in the frame.

## Stop conditions

Stop and report instead of working around the problem when:

- a tool is missing and the owner has not agreed to the download
- the owner has not named a style, or has not said yes to the line-up picture
- the owner asks for a style or a hero that none of the sources above can give
- the owner wants 2D characters with skeletons: this template is 3D, so agree on the method first
- a paid pack, a paid editor licence or a billed image run is needed
- the game copies the characters, names or art of an existing game

## Report

Start with the owner's words and the line-up they approved. Say which tools were already installed and
which were downloaded. Give the exported file, the recording, the last line of the gate and what you saw
in the frames. Name what is not done yet.
