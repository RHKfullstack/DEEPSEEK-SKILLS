---
name: game-living-2d
description: "Use when a 2D or cartoon game needs characters that live. Cuts the owner's own picture, or one they approved, into parts, keeps every pixel of it, puts bones in it, and makes it breathe, blink, walk, strike with its own weapon, take hits, fall and cheer in Phaser 4, with no 3D and no frame animation. Ships the rig tool, the motion runtime, a motion board the owner approves, and check-puppets.mjs, which refuses pictures that only slide."
---

# Game Living 2D

A 2D cartoon game does not need flat pictures that slide about. This skill takes **one picture** of a
character, cuts it into parts, puts bones inside it and makes it live: it breathes, blinks, walks on its
own feet, swings its own weapon, is thrown back by a hit, falls and cheers. Hair, leaves and tails follow
on springs. It stays exactly the picture the owner approved, because every pixel comes from it.

It runs in Phaser 4.2 or newer as a bending mesh (`Mesh2D`). It needs no Godot, no extra download and no
drawn animation frames, and it works in a browser, in a desktop build and on a phone.

| File | What it is |
|---|---|
| `scripts/rig2d.py` | cuts a picture into a body with bones, from a small `RIG.json` you write |
| `templates/rig.template.json` | the shape of that file |
| `templates/puppet.mjs` | how a body moves: bones, springs, blinking, every clip. No engine in it |
| `templates/puppet-body.js` | the body in a Phaser scene: walk, strike, hurt, fall, cheer, shadow |
| `scripts/motion-board.mjs` | one page where the owner watches every character move |
| `scripts/check-puppets.mjs` | the gate: plays every clip and measures it |

Every `scripts/` and `templates/` path resolves against the base directory the loader reports for this
skill (`<base>`). `<art-base>` is the base of `game-art-pipeline`, `<engine-base>` of `game-engine-web`,
`<rpg-base>` of `game-genre-idle-rpg`.

## 2D or 3D is the owner's choice

Ask, or read it from what they already said. Never turn a 2D game into 3D.

| The owner wants | Use |
|---|---|
| a 2D cartoon, a side view with pictures, or a game they name that is 2D | **this skill** |
| 3D characters, a camera that turns, a 3D world | `game-engine-godot` |
| pictures that do not move at all | neither; quote their words in `artBible.stillCharacters` |

"2D" is not a wish for still pictures. In a 2D game every character, enemy, boss and pet gets a body.

## Step 1 - a picture that can be cut

**The picture is the owner's.** It is the picture they sent, or one `game-art-pipeline` made from their
words that they said yes to. The body is cut from that picture itself, every pixel, so the character in the
game is exactly their picture. Never redraw, regenerate, trace, repaint or "clean up" it, never draw a part
with shapes, and never make a sample or placeholder picture to start with. A character without the owner's
picture waits until they give it. `check-art` refuses a body cut from any other picture than the one on
disk (`A18`).

`game-art-pipeline` makes the pictures and the owner says yes to them first. A picture is easy to bring to
life when its `description` in the inventory asks for:

- the whole body, standing, with both feet on the ground and the legs a little apart
- the arms **away from the body**, with empty background between the arm and the side
- the weapon held out to the side, not across the body or the face
- wings, tail and ears spread so each one can be seen
- open eyes, a clear dark outline, nothing floating around the body
- `keyColor` far from every colour of the character: a pink flower on a magenta background loses petals

Cut it out with `key_sprite.py --height 512` (bosses too). Pictures that exist already work as they are;
limbs that lie on the body are then left uncut and move less.

## Step 2 - write the rig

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

## Step 3 - cut it, and look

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

## Step 4 - the owner watches them move

```powershell
node <base>/scripts/motion-board.mjs --dir public/puppets --content content/game-content.json --out .work/motion-board.html
```

Open the page yourself first and go through Stand, Walk, Attack, Hit and Defeat. Then give it to the owner
and **stop and wait**. Write in `content/motion.json`:

```json
{ "owner": { "words": "how they want the characters to move and fight", "approved": "what they said after watching" } }
```

Use only words the owner really said. If they want a change, change the rig, make the board again and ask
again. A character that changed after their yes is refused (`P07`).

## Step 5 - in the game

```powershell
Copy-Item <base>/templates/puppet.mjs, <base>/templates/puppet-body.js src/
Copy-Item <engine-base>/templates/probe.js src/
```

Load with `loadPuppet(this, asset)` for every asset that has `puppet`, beside its picture. Then:

```js
const hero = new PuppetBody(this, 200, groundY, "char_x", { height: 190, faces: "right" });
hero.walkTo(400);                                   // on its own feet, at their speed
hero.strike(foe, () => showDamage(foe), { skill });  // goes there, hits, comes back
foe.hurt({ strong: crit });
foe.fall(() => next());
hero.cheer();
```

- **The number, the health bar and the sound belong in `onHit`.** It runs at the moment of contact. A
  number that comes before the blow makes the whole fight look fake.
- **Never move a walking body with a tween.** Use `walkTo`, or its feet slide.
- `faces` is where it should look now; a foe on the right looks `left`. Do not call `setFlipX`.
- Set `body.speed` to the battle speed of the game. Call nothing else each frame; it updates itself.
- `body.topY` is where its head is, for the bar and the number. The origin is between the feet.
- A boss is 1.6 to 1.9 times as tall as a hero, a pet about half.

An idle or auto-battle RPG has all of this ready: `src/scenes/Puppets.js` of `game-genre-idle-rpg` is the
hub with strolling heroes and the battle with blows that land, for a wide or a tall screen. Use it instead
of writing your own. In a game that has its own `Battle.js`, put `export` before `const GROUND` there.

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
| P01 | nothing has a body, a body file is missing, or a prop was given one |
| P02 | fewer than four bones, or only a body and a head: a doll |
| P03 | `attack.with` names no bone |
| P04 | it stands like a picture: almost nothing moves while it waits |
| P05 | its blow never lands, lands too late, or its weapon hardly moves against its own body |
| P06 | a clip tears the picture: too much of the mesh is stretched too far |
| P07 | the owner never got the motion board, or a body changed after they saw it |
| P08 | the owner's words or their yes are missing in `content/motion.json` |

`check-art` also refuses a character without a body (`A15`) and a body made from another picture (`A18`).
`check-runtime` refuses a flat picture where a body belongs or a body that does not bend (`R17`), and
characters that stand in the air (`R18`).

Proof that the gate still refuses: `node <base>/scripts/run-fixtures.mjs` prints `CASES 9 | MISMATCH 0`.

After the gates, open the pictures in `.work/game-runtime/` and take a few in the middle of a fight. A gate
cannot see whether a pose is ugly.

## Stop conditions

Stop and report instead of working around the problem when:

- a character has no picture from the owner, or the owner has not said yes to it: ask, never make one up
- the owner has not said yes to the pictures, or not to the motion board
- after four honest tries the check picture of a character is still wrong: its arms lie on its body, so ask
  for a new picture with the pose of Step 1 and say why
- the owner wants a move that bones in one picture cannot show, such as turning around to show the back
- Python or a library is missing and the owner has not agreed to install it

## What it cannot do

It moves the picture that exists. A character cannot turn to show its other side, open a hand that is drawn
shut, or change its clothes. For that, make a second picture. Faces blink but do not talk.

## Report

Say which characters live and how each one attacks, what the owner said about the motion board, and the last
line of each gate. Name the characters whose limbs could not be cut and what a new picture would fix.
