---
name: game-living-2d
description: "Use when a 2D or cartoon game needs characters that live. Each one goes through Blender. A model is built after the owner's picture until it passes check-likeness, then filmed from the side, cel-shaded with an ink line, into a sprite sheet with every clip, skill and story pose. Ships render_sprites.py, the Phaser body, a motion board the owner approves, and check-puppets.mjs, which films the model again and refuses sheets unlike the owner's picture."
---

# Game Living 2D

A 2D cartoon game does not need flat pictures that slide about. Every character of a 2D game goes **through
Blender**: a model is built after the owner's picture until it is that character, it gets a skeleton and clips (stand,
walk, run, strike, every skill, hurt, fall, cheer, and the poses the story needs), and Blender films it from the side,
cel-shaded with an ink line, into a sprite sheet. The game plays that sheet. Because every frame is the model, the
character keeps its face and clothes in every move, and a new skill or a new pose is one more clip, not a new drawing.

It runs in Phaser 4.2 or newer and works in a browser, in a desktop build and on a phone.

| File | What it is |
|---|---|
| `scripts/render_sprites.py` | Blender films the model into a sheet: every clip, side view, cel shading, ink line |
| `scripts/check-sheet.mjs` | what `check-puppets` asks of a sheet, and the likeness: it films the model again and holds it against the owner's picture |
| `templates/sprites.mjs` | which frame shows, when a blow lands. No engine in it |
| `templates/puppet-body.js` | the body in a Phaser scene: walk, strike, skills, hurt, fall, cheer, story poses, shadow |
| `scripts/motion-board.mjs` | one page where the owner watches every character move, every skill and pose included |
| `scripts/check-puppets.mjs` | the gate: plays every clip and measures it |
| `scripts/rig2d.py`, `templates/puppet.mjs`, `templates/rig.template.json` | a cut-out body, only when the owner asks for one (below) |

Every `scripts/` and `templates/` path resolves against the base directory the loader reports for this
skill (`<base>`). `<art-base>` is the base of `game-art-pipeline`, `<engine-base>` of `game-engine-web`,
`<rpg-base>` of `game-genre-idle-rpg`, `<godot-base>` of `game-engine-godot`. Blender is the one in
`GameTools/tools.json`; never download another.

## 2D or 3D is the owner's choice

Ask, or read it from what they already said. Never turn a 2D game into 3D: the model is only how the 2D
character is drawn, the game stays flat and seen from the side.

| The owner wants | Use |
|---|---|
| a 2D cartoon, a side view with pictures, or a game they name that is 2D | **this skill** |
| 3D characters, a camera that turns, a 3D world | `game-engine-godot` |
| pictures that do not move at all | neither; quote their words in `artBible.stillCharacters` |

"2D" is not a wish for still pictures. In a 2D game every character, enemy, boss and pet gets a body.

## Step 1 - the owner's picture

**The picture is the owner's.** It is the picture they sent, or one `game-art-pipeline` made from their
words that they said yes to. It is the reference the model is built after. Never redraw, regenerate or
"clean up" it, and never make a sample or placeholder picture to start with: a character without the
owner's picture waits until they give it. Cut it out with `<art-base>/scripts/key_sprite.py` so it stands
on clear pixels. A picture from the front, the whole body standing, is the easiest to build after; the
owner may give a side view or a turn-around too.

## Step 2 - build it in Blender, until it is the character in the picture

Make the character with **`character-from-picture`**, the way an artist does: a turnaround sheet of front,
left, right and back that the owner approves, a blockout, then one part at a time (the head and face first,
then the hair, the body, the arms, the legs), each matched in all four views, in the look of the picture
(flat cel colour and ink, never clay), until its `check-character.mjs` prints `CHARACTER PASS`. Then give
it a skeleton and clips in its own `.blend` (`<godot-base>/scripts/restyle.py`, `sculpt.py`, the KayKit
skeletons in GameTools), run its `rig_check.py` until `RIG PASS`, and run `check-character.mjs` again. Name its report in `character` of the sprite
spec: `check-puppets` refuses a sheet filmed from any other model (`P14`). Then compare the side the game
shows, round after round, and fix what differs:

```powershell
$blender = (Get-Content "$HOME/GameTools/tools.json" -Raw | ConvertFrom-Json).blender.path
& $blender --background --factory-startup --python-exit-code 1 --python <base>/scripts/render_sprites.py -- content/sprites/<id>.json --likeness .work/likeness/<id>.png
node <art-base>/scripts/check-likeness.mjs --reference art/refs/<id>.png --render .work/likeness/<id>.png
```

`--likeness` films the model in the pose and view of the owner's picture (`likeness` in the spec), in
the same cel shading and ink line as the sheet. Open `compare.png` and `details.png` every round and
write what you saw and changed in `.work/likeness/<id>.rounds.md`. Fix the model, never the limits.
After 12 rounds that still fail, stop and show the owner the pictures and the problems. Show nobody a
character that does not pass.

## Step 3 - film it

Write `content/sprites/<id>.json`:

```json
{
  "id": "char_knight", "model": "models/char_knight.blend",
  "reference": "art/refs/char_knight.png", "reference_given": "the owner's words when they gave this picture",
  "height": 220, "fps": 12, "faces": "right", "outline": 3, "ink": "#1c1410", "light": [0.62, 0.5],
  "hide": [], "attack": { "how": "melee" },
  "likeness": { "clip": "Idle", "frame": 0, "yaw": 0, "pitch": 0 },
  "clips": {
    "idle": { "clip": "Idle" }, "walk": { "clip": "Walking_A" }, "attack": { "clip": "1H_Melee_Attack_Chop" },
    "hurt": { "clip": "Hit_A" }, "fall": { "clip": "Death_A" }, "win": { "clip": "Cheer" }, "appear": { "clip": "Jump_Full_Short" },
    "skill:whirl": { "clip": "2H_Melee_Attack_Spin" }, "pose:kneel": { "clip": "Sit_Floor_Pose" }
  }
}
```

```powershell
& $blender --background --factory-startup --python-exit-code 1 --python <base>/scripts/render_sprites.py -- content/sprites/<id>.json --out public/sprites
```

| Field | Meaning |
|---|---|
| `clips` | the role in the game and the clip of the model. `idle`, `walk`, `attack`, `hurt`, `fall` are needed (an npc needs `idle` and `walk`); `run`, `win`, `appear` are welcome |
| `skill:<name>` | one clip per skill the owner named; `hit` is the second its blow lands, left out it is the farthest reach |
| `pose:<name>` | a still pose for the story: kneel, sit, point, sleep |
| `attack.how` | `melee` goes to the target, `shot` or `cast` sends something, `whip` reaches far |
| `height`, `fps` | pixels from the feet to the top of the head, and frames a second; lower them when the sheet does not fit 4096 |
| `hide` | meshes of the model that are not worn |

Then set on the asset: `"sprites": "public/sprites/<id>.json"`. **Open `public/sprites/<id>.png`**: every
clip is there, every frame is whole, the character looks right in each. Film it again after every change
to the model; the gate refuses a sheet of an older model.

## Step 4 - the owner watches them move

```powershell
node <base>/scripts/motion-board.mjs --dir public/sprites --content content/game-content.json --out .work/motion-board.html
```

Open the page yourself first and go through Stand, Walk, Attack, Hit, Defeat, every skill and every pose. Then give it to the owner
and **stop and wait**. Write in `content/motion.json`:

```json
{ "owner": { "words": "how they want the characters to move and fight", "approved": "what they said after watching" } }
```

Use only words the owner really said. If they want a change, change the model or its clips, film it again,
make the board again and ask again. A character that changed after their yes is refused (`P07`).

## Step 5 - in the game

```powershell
Copy-Item <base>/templates/puppet.mjs, <base>/templates/sprites.mjs, <base>/templates/puppet-body.js src/
Copy-Item <engine-base>/templates/probe.js src/
```

Load with `loadPuppet(this, asset)` for every asset that has `sprites` (or `puppet`), beside its picture. Then:

```js
const hero = new PuppetBody(this, 200, groundY, "char_x", { height: 190, faces: "right" });
hero.walkTo(400);                                   // on its own feet, at their speed
hero.strike(foe, () => showDamage(foe), { skill: "whirl" });  // goes there, hits with that skill, comes back
foe.hurt({ strong: crit });
foe.fall(() => next());
hero.cheer();
hero.act("pose:kneel");                             // the story: any clip or pose of the sheet; hero.can(name) asks first
```

- **The number, the health bar and the sound belong in `onHit`.** It runs at the moment of contact. A
  number that comes before the blow makes the whole fight look fake.
- **Never move a walking body with a tween.** Use `walkTo`, or its feet slide.
- `faces` is where it should look now; a foe on the right looks `left`. Do not call `setFlipX`.
- Never move a body with a picture of its own, never paint over a frame, and never put a picture made by the
  image model in place of a frame: every frame comes from the model (`P09`).
- Set `body.speed` to the battle speed of the game. Call nothing else each frame; it updates itself.
- `body.topY` is where its head is, for the bar and the number. The origin is between the feet.
- A boss is 1.6 to 1.9 times as tall as a hero, a pet about half.

An idle or auto-battle RPG has all of this ready: `src/scenes/Puppets.js` of `game-genre-idle-rpg` is the
hub with strolling heroes and the battle with blows that land, for a wide or a tall screen. Use it instead
of writing your own. In a game that has its own `Battle.js`, put `export` before `const GROUND` there.

**The place is built in Blender too.** The layers of every place the game is played in come from a Blender
place built after the owner's picture of it, rendered with `<art-base>/scripts/render_place.py`; a picture
pasted in as the world is refused (`A20`, see `game-art-pipeline`).

**Put a stage under their feet.** `drawLayers(this, { ground })` of the same skill lays the floor layer
under the ground line, the far layers on its edge and the front layer below the feet. Layers that are only
stacked at the bottom of the screen hide the floor and leave the fighters standing in the sky (`R18`).

## Step 6 - the gates

```powershell
node <base>/scripts/check-puppets.mjs --root .
node <art-base>/scripts/check-art.mjs --root .
npx vite build
node <engine-base>/scripts/check-runtime.mjs --root . --dist dist
```

| Code | Refused when |
|---|---|
| P01 | nothing has a body, a body file is missing or not written by the tool, or a prop was given one |
| P02 | fewer than four bones, or only a body and a head: a doll |
| P03 | `attack.with` names no bone |
| P04 | it stands like a picture: almost nothing moves while it waits |
| P05 | its blow never lands, lands too late, or its weapon hardly moves against its own body |
| P06 | a clip tears the picture: too much of the mesh is stretched too far |
| P07 | the owner never got the motion board, or a body changed after they saw it |
| P08 | the owner's words or their yes are missing in `content/motion.json` |
| P09 | the sheet is of an older model, or a frame was changed after Blender wrote it |
| P10 | filmed again from the model that ships, it is not the character in the owner's picture; or the reference is missing, never given, or a picture a program made |
| P11 | a frame is empty, or the body touches the edge of its frame |
| P12 | its feet leave the ground line while it stands or walks, or it walks away inside its frame |
| P13 | a clip a fight needs is missing, or a clip that moves has one frame |
| P14 | the model it was filmed from is not the one `check-character.mjs` of `character-from-picture` passed: no `character` report in its spec, a report that failed, or a model changed after its pass |

P02 to P06 judge a cut-out body; P04, P05 and P09 to P14 judge a sheet. `check-puppets` runs Blender
itself for `P10` (`--blender`, `BLENDER` or `GameTools/tools.json`).

`check-art` also refuses a character without a body (`A15`) and a body made from another picture (`A18`).
`check-runtime` refuses a flat picture where a body belongs or a body that does not bend (`R17`), and
characters that stand in the air (`R18`).

Proof that the gate still refuses: `node <base>/scripts/run-fixtures.mjs` prints `CASES 22 | MISMATCH 0`. It films
the free KayKit knight of GameTools for the test only; that knight is never a reference and never ships.

Then play it: load `game-quality-gate` and follow its playtest loop (3b). For a hit that feels weak, load
`game-client-2d` and use its game feel recipes.

After the gates, open the pictures in `.work/game-runtime/` and take a few in the middle of a fight. A gate
cannot see whether a pose is ugly.

## A cut-out body, only when the owner asks for it

When the owner says, in their own words, that they want their drawing itself to bend (a paper-puppet look),
cut the picture into parts with bones instead of building a model. Quote their words in `content/motion.json`
`owner.words`. It moves the picture that exists: it cannot turn around, open a hand drawn shut or show a
new skill pose. Set `"puppet": "public/puppets/<id>.json"` on the asset instead of `sprites`.

A picture is easy to cut when its `description` in the inventory asks for:

- the whole body, standing, with both feet on the ground and the legs a little apart
- the arms **away from the body**, with empty background between the arm and the side
- the weapon held out to the side, not across the body or the face
- wings, tail and ears spread so each one can be seen
- open eyes, a clear dark outline, nothing floating around the body
- `keyColor` far from every colour of the character: a pink flower on a magenta background loses petals

Cut it out with `key_sprite.py --height 512` (bosses too). Pictures that exist already work as they are;
limbs that lie on the body are then left uncut and move less.

### Write the rig

Print the ruler and **open the picture it makes**. Across and down are percent of the picture.

```powershell
python <base>/scripts/rig2d.py --ruler public/assets/characters/char_x.png .work/ruler-char_x.png
```

Copy `<base>/templates/rig.template.json` to `content/rigs/<id>.json` and fill it in:

| Field | Meaning |
|---|---|
| `id`, `picture` | the asset id and its `file` |
| `faces` | `left` or `right`: where the **drawn** character looks. The game turns it by itself |
| `moves` | `walk` (legs), `hop` (short or no legs), `crawl` (slug, worm), `fly` |
| `weight` | 1 for a hero; 1.5 slower and heavier; 2.2 for a stone boss |
| `hover` | only for `fly`: how high above the ground, in percent of its height |
| `eyes` | `[across, down, width, height]` of each eye; it blinks and shuts them when hit. Leave it out for drawn-shut or X eyes |
| `attack.how` | what the weapon does, see below |
| `attack.with` | the bone that does it: the arm that holds the weapon, or the head |
| `attack.shot` | optional: the asset id of what a `cast`, `shoot` or `flap` sends off |
| `bones` | `body` first, then everything else |

A bone is a line from its joint to its end:

```json
"armR": { "from": [68, 68], "to": [78, 73], "of": "body", "role": "arm", "cut": true, "behind": true }
```

| Field of a bone | Meaning |
|---|---|
| `role` | `body`, `head`, `arm`, `weapon`, `leg`, `wing`, `jaw`, `tail`, `loose` |
| `of` | the bone it hangs on: a weapon on its arm, hair and ears on the head |
| `cut` | `true` for what turns far: arms, weapons' arms, wings, insect legs, tails. Its children go with it |
| `behind` | `true` when that piece is drawn behind the body (the far arm, wings on the back) |
| `thick` | how thick the limb is, in percent of the height, when the tool guesses wrong; give a big head one (40 to 56) |
| `area` | `[[across, down], ...]` around a piece that the tool cannot tell from what it touches |
| `under` | for a front piece: `[[across, down], ...]` around the body it hides, which is then painted |
| `stiff` | 2 to 4 for a horn, a crown or a shell that hardly bends |

- `loose` is hair, leaves, antennae, scarves, skirts: they hang on springs. Use three to five on a head of
  leaves or hair; they make the difference between a doll and a character.
- The `body` goes from the hips up to the neck. The `head` goes from the neck to the top.
- Each leg goes from the hip to the sole.

Give every character its **own** way to attack. Two that fight the same way are one character:

| `how` | Looks like | `how` | Looks like |
|---|---|---|---|
| `slash` | a blade from above the shoulder down | `bite` | the head snaps forward, the jaws shut |
| `stab` | a spear, staff or dagger straight ahead | `ram` | scrabbles with its feet, then charges |
| `bash` | a shield or fist that grows into the hit | `sting` | a flier turns and strikes with its tail |
| `whip` | a lash that flies out long | `flap` | wings beat a gust at the target |
| `slam` | jumps, both arms up, hits the ground | `cast`, `shoot` | sends `shot` to the target |

### Cut it, and look

```powershell
python <base>/scripts/rig2d.py content/rigs/<id>.json --out public/puppets --check .work/rig-check
```

It takes less than a second for each. **Open `.work/rig-check/<id>.png` every time**: colours show which
piece owns what, and each piece stands alone beside it. Fix the rig until:

- each arm is whole, with its hand, its weapon and its own outline, and nothing of the body
- the piece called `rest` has no hole, no bite and no leftover line where an arm was
- the bones lie inside the limbs

| What you see | Change |
|---|---|
| a piece took a part of the body | a smaller `thick`, or an `area` around the piece |
| a piece lost its hand or weapon | move the end of the bone, make `thick` larger, or draw an `area` |
| a bite in the body behind a shield | `under` with the outline the body has there |
| a head that swallowed the collar | end its line higher, or give `thick` |

Then set on the asset: `"puppet": "public/puppets/<id>.json"`. Exit codes: `0` written, `2` a library is
missing (it prints the pip line), `3` the rig cannot work, with the reason.

## Stop conditions

Stop and report instead of working around the problem when:

- a character has no picture from the owner, or the owner has not said yes to it: ask, never make one up
- after 12 honest rounds the model is still not the character in the picture: show the owner both and ask
- the owner has not said yes to the pictures, or not to the motion board
- a cut-out body still tears after four honest tries: ask for a new picture and say why
- Blender, Python or a library is missing and the owner has not agreed to install it

## What it cannot do

It films the model from the side. A move the model has no clip for, it cannot show: give the model that clip
in Blender first. It does not judge whether a walk is funny; the owner does, on the motion board.

## Report

Say which characters live, their skills and poses, the last likeness round of each (the problems left: none),
what the owner said about the motion board, and the last line of each gate.
