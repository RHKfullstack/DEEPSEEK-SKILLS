---
name: game-genre-idle-rpg
description: Use when building an idle, AFK or auto-battler RPG with hero teams, stages and bosses, gear and loot, pets, chests, offline income, quests and achievements. Ships a tested deterministic core, data-driven screens with living 2D or 3D characters, a data template, and check-rpg.mjs, which plays the chapters as a scripted player and refuses walls, bad pacing, weak bosses, currencies without a sink, broken saves and impossible or double-paying quests.
---

# Game Genre: Idle RPG

An idle or auto-battler RPG is a team of heroes that fights stage after stage on its own. Between
fights the player levels heroes, equips loot, opens chests and collects pets, and the game keeps
earning while it is closed. This skill holds the systems of that genre:

- a tested, deterministic core (`templates/core`)
- data-driven Phaser screens (`templates/game/src`)
- a data template (`templates/rpg-data.template.json`)
- a gate, `scripts/check-rpg.mjs`, that plays the first chapters as a scripted player and refuses:
  - a wall
  - pacing that is too fast
  - a weak boss
  - a currency nothing spends
  - a save that breaks

Every `scripts/` and `templates/` path below resolves against the base directory the loader
reports for this skill (`<base>`). `<engine-base>` and `<art-base>` are the base directories of
`game-engine-web` and `game-art-pipeline`.

## Rule zero

1. **Load order.** The skills are loaded in this order:
   - `game-design`: what the game is
   - `game-art-pipeline`: the art bible, every image and the inventory
   - `game-living-2d` for a 2D or cartoon game, `game-engine-godot` for a 3D one: what makes the characters
     live. The owner decides; ask when their words do not say
   - `game-engine-web`: Phaser 4, the probe, the UI kit and the runtime gate
   - then this skill
2. **The core decides; scenes only show.** Damage, rewards, costs, drops, unlocks, saves, offline
income, quest progress and quest claims are computed in `src/core`. That code is pure, deterministic, has no Phaser, and is
   covered by `core.test.mjs`. A scene that computes damage or a price is a second, untested game.
3. **Every balance number lives in `content/rpg-data.json`.** Scene code holds layout numbers only
   (positions, sizes, tween times), never stats, prices or rewards.
4. **Done takes six exit codes and a look.** Each of these must exit `0`:
   - the core tests
   - `check-puppets` (2D) or `check-godot --web` (3D)
   - `check-art`
   - `vite build`
   - `check-runtime`
   - `check-rpg`

   Then you look at the screenshots.

## Who owns what

| Ground | Owner |
|---|---|
| core systems, game data, the save, screens wiring, the economy simulation | **this skill** |
| the loop, the fantasy, the story, which numbers matter | `game-design` |
| every image, the inventory, scene layers and ambient motion | `game-art-pipeline` |
| the bodies of the characters | `game-living-2d` (2D) or `game-engine-godot` (3D) |
| Phaser setup, the probe, the UI kit, battle choreography, the runtime gate | `game-engine-web` |
| owner approval of the screenshots | `live-preview-gate` |

## Minimum content (`P02`)

A thinner game is a demo, not an idle RPG.

| What | Floor |
|---|---|
| heroes | 4, in at least 3 roles (`tank`, `dps`, `healer`, `support`), at least 1 unlocked at `start`, each with a skill |
| enemies | 6 normal ones, plus a boss for every chapter |
| chapters | 2, each with at least 5 stages; the last stage is `boss: true` with the boss in its last wave |
| gear | 4 slots, at least 2 items per slot, 3 rarities |
| pets | 2 |
| currencies | 2: a soft one (levels) and a premium one (chests) |
| shop | a chest that spends the premium currency |
| offline | idle income with a cap |
| quests | at least one main, daily, weekly and achievement quest; each names a real target, has a positive count and pays a real currency at least once |
| screens | hub, battle, heroes, bag, shop, settings, quests |
| sound | an attack and a voice of its own for every hero and enemy; a sound for every skill; an sfx for crit, coin, levelup, click and heal; music in the hub and in every fight scene |

**The order of work.** The heroes, enemies and pets are living bodies made from their pictures: with bones in
the picture itself in a 2D game, on a Godot stage under the Phaser menus in a 3D one.

1. Data and core (Steps 1 and 2), then tune with `check-rpg`.
2. The concept picture of each character. The owner says yes or changes it.
3. A body from each picture, then the motion board (2D) or the line-up (3D) of all of them. The owner says yes.
4. The sounds, then the sound board. The owner says yes.
5. The screens (Step 4) and the gates (Step 5).

## Step 1 - the files

```powershell
New-Item -ItemType Directory -Force src, content
Copy-Item -Recurse <base>/templates/core src/core
Copy-Item -Recurse <base>/templates/game/src/* src/
Copy-Item <engine-base>/templates/probe.js, <engine-base>/templates/ui.js src/
Copy-Item <living-base>/templates/puppet.mjs, <living-base>/templates/sprites.mjs, <living-base>/templates/puppet-body.js src/
Copy-Item <godot-base>/templates/web/living-stage.js src/
Copy-Item <base>/templates/rpg-data.template.json content/rpg-data.json
```

`<living-base>` is the base directory of `game-living-2d`, `<godot-base>` that of `game-engine-godot`; they
lie beside this skill's own folder. The screens import all three files, so copy them in a 2D game too.

Only for a 3D game, add the stage, and set `run/main_scene="res://battle.tscn"` in `stage3d/project.godot`:

```powershell
Copy-Item -Recurse <godot-base>/templates/living-game stage3d
```

```
content/rpg-data.json      the game data (Step 2); every REPLACE value is replaced (P04)
content/game-content.json  the art inventory and scenes, written with game-art-pipeline (Step 3)
src/core/                  the systems: rng, data, stats, combat, economy, loot, save,
progression, offline, quests, index, core.test.mjs
src/state.js               core bridge: indexed data, save store, loadGame, persist
src/main.js                Phaser config and scene list
src/scenes/Preload.js      loads art and sound, binds the HUD to the art bible, installs the probe
src/scenes/Hub.js          the town: walking team, embers, drifting sky, navigation
src/scenes/Puppets.js      2D: the hub and the battles with living bodies; used when the characters have `sprites` (or `puppet`)
src/scenes/Living.js       3D: the hub and the battles on the stage; used for scenes with `living`
src/scenes/Battle.js       one class per battle scene key; with pictures that slide, only if the owner asked for that
src/scenes/Heroes.js       portraits, power, level-up buttons
src/scenes/Bag.js          owned gear, "Equip best"
src/scenes/Shop.js         the premium chest
src/scenes/Settings.js     sound, save now, reset (asks twice)
src/scenes/Quest.js       main, daily, weekly and achievement progress with Claim buttons
src/scenes/common.js       inventory layers, wallet header, menu backdrop, back button
src/puppet.mjs, src/sprites.mjs, src/puppet-body.js   from game-living-2d, unchanged: the bodies of a 2D game
public/sprites/            the sheets game-living-2d filmed from the Blender models
src/living-stage.js        from game-engine-godot, unchanged: talks to the 3D stage
stage3d/                   3D only: the Godot project of the stage, exported to public/stage/
src/probe.js               from game-engine-web, unchanged
src/ui.js                  from game-engine-web; bound to content.artBible in Preload.create()
```

The templates were assembled into fresh projects, in 2D on 2026-12-15, and passed the gates as they are.
Change them for the game: its names, its layout, its feel. Keep these rules while you do:

- every scene key comes from `screens` or from a chapter's `scene`
- every texture key is an inventory id
- every control does something

**How the player holds the game.** Ask the owner, or read it from the game they name. For a phone held upright write
`"screen": "tall"` at the top of `content/game-content.json`: every screen then lays itself out on 720x1280, with
the ways out of the hub under the thumb and controls a finger can hit. Without it the game is wide, 1280x720. New
screens take their places from `SCREEN`, `MID`, `TITLE_Y`, `CORNER` and `control` in `common.js`, never from typed
numbers for one shape of screen. The tall layout is proven with 2D bodies, not yet with a 3D stage.

The HUD is bound to the art bible. `Preload.create()` calls `setArtBible(content.artBible)`, so every
screen renders with the font families, ink, paper and type scale in `content/game-content.json`. Never
pass a font family or a colour to a screen and never copy a built-in one; a missing token throws at boot.

## Step 2 - the data (`content/rpg-data.json`)

| Field | Shape and meaning |
|---|---|
| `teamSize`, `timeLimit` | heroes in a fight (default 4); seconds before a fight is lost on time (default 90) |
| `pacing.factor` | how far from `targetMinutes` a boss clear may land, 1.1 to 3 (default 2) |
| `currencies[]` | `{ id, name, icon }`; the icon is an `icon` asset |
| `heroes[]` | `{ id, name, role, art, unlock: "start" \| "firstClear", base, growth, skills[] }` |
| `base` | `{ hp, atk, def, spd, crit, critDmg }`: `spd` in attacks per second (0.2 to 5), `crit` a chance 0 to 1, `critDmg` a multiplier >= 1 |
| `growth` | per-level multipliers for `hp`, `atk`, `def`, each 1 to 2 |
| `skills[]` | `{ id, name, icon, kind, target, power, cooldown }`; `kind` is `damage`, `heal`, `shield` or `buff`; `target` is `front`, `all`, `allies`, `lowest` or `self`; a buff adds `stat`, `pct` and `seconds` |
| `enemyGrowth` | per-`enemyLevel` multipliers for enemy `hp`, `atk`, `def` |
| `enemies[]` | `{ id, name, art, base, skills?, boss? }` |
| `chapters[]` | `{ id, name, scene, stages[] }`; `scene` is a `battle` or `arena` scene in the inventory |
| `stages[]` | `{ id, enemyLevel, waves: [[enemyId, ...], ...], reward: { currency: n }, loot, targetMinutes, boss?, firstClear? }` |
| `firstClear` | one-time `{ <currency>: n, hero?, pet? }`; this is how heroes and pets unlock |
| `gear` | `slots[]`; `rarities[]` as `{ id, mult, weight }`; `items[]` as `{ id, slot, name, icon, stats }`. In `stats`, `hp`, `atk` and `def` are fractions (0.1 is +10%) times the rarity `mult`; `spd`, `crit` and `critDmg` are added flat |
| `loot[]` | `{ id, rolls, entries[], pity? }`; an entry is `{ item }`, `{ currency, amount }` or `{ none: true }`, each with a `weight`; `pity: { afterRolls, guarantee }` |
| `pets[]` | `{ id, name, art, bonus }`; `bonus` holds fractions of `hp`, `atk` and `def` shared by the whole team |
| `shop.chest` | `{ currency, price, table }` |
| `upgrades.heroLevel` | `{ currency, base, growth, maxLevel }`; the cost of level L is `round(base x growth^(L-1))` |
| `offline` | `{ capHours, rate, secondsPerClear }`: while closed, the best cleared stage's reward x `rate`, once per `secondsPerClear`, capped at `capHours` |
| `quests` | `{ main:[], daily:[], weekly:[], achievements:[] }`; each `{ id, name, event, target, count, reward }`. Events: `wins` (target `any`), `stage` (stage id), `boss` (boss enemy id in a boss stage's last wave), `chest` (target `any`), `level` (hero id). `count` is a positive whole number; `reward` pays positive whole amounts of real currencies |
| `screens` | `{ hub, battle, heroes, bag, shop, settings, quests }`, each a scene id in the inventory |
| `skills[].sound` | the `sfx` asset made for that skill |
| `sounds` | `{ crit, coin, levelup, click, heal }`, what every fighter shares, each an `sfx` asset; optional `bossMusic`, a `music` asset played on boss stages |

`targetMinutes` is the designer's intended play time for a stage. Boss clears are checked against
the running total (`P08`). Write the numbers from `game-design` first, then tune them with the
simulation (Step 5). Do not invent them in scene code.

## Step 3 - art and scenes in the inventory

Every visible thing has an asset of the right kind (`P03`):

| Data | Asset kind |
|---|---|
| hero `art` | `character` |
| normal enemy `art` | `enemy` |
| boss `art` | `boss` |
| pet `art` | `character`, `npc` or `prop` |
| item `icon`, currency `icon` | `icon` |
| skill `icon` | `icon` or `fx` |

**2D:** every hero, enemy, boss and pet has `"sprites": "public/sprites/<id>.json"`, filmed from its Blender
model by `game-living-2d`; each skill of a hero is a `skill:<name>` clip of its sheet and `strike(foe, onHit,
{ skill: "<name>" })` plays it. The hub and the fight scenes are ordinary scenes with layers that Blender rendered
from places built after the owner's pictures (`render_place.py`, `A20` of `game-art-pipeline`); the `layer` that
is the ground carries `stand`, how far down its picture the feet go (0.4 when it says nothing). `drawLayers` lays
the stage out around that line.

**3D:** the hub and every fight scene carry `"living": "stage3d/design.json"`. The `cast` of that design uses the
same ids as the `art` fields above.

A pet that never fights is kind `npc`.

Sound: each hero's and enemy's picture asset names `sounds: { attack, voice, swing? }`. Add the `sfx`
assets that `sounds` and `skills[].sound` name in the data, plus a `music` loop for the hub, every fight scene and
the menus (`game-art-pipeline` Step 4b). A fight scene lists the boss music in `altMusic`.

UI art: the four nine-slice frames `game-engine-web`'s UI kit needs. FX: one `fx` asset for embers
and hit sparks.

Each scene in `game-content.json` lists:

- `actors`: what a **fresh save** shows when the scene opens. For example, the battle scene lists
  the starting heroes and the enemies of stage 1-1, and the hub lists the starting team.
- `spawns`: every other hero, pet or enemy the data can put there later.

Rules for these lists:

- A battle scene lists every hero, every pet and every enemy of the chapters fought in it (`P14`).
- `spawns` lists only art the data uses (`P03`). The art gate counts `spawns` as appearing in the
  scene (`A11`).
- The runtime gate looks only for `actors` on screen (`R04`).

## Step 4 - how the screens work

- **Boot.** `Preload.create()` loads the save (`loadGame`), then claims offline income. Only after
  that does it install the probe and start the hub. Installed earlier, the runtime gate enters a
  scene before the save exists.
- **State.** The save, `speed`, `sound`, `saveRev` and the last toast live in `this.registry`.
  `persist(registry)` writes the save after every change and bumps `saveRev`, and the wallet header
  redraws on `changedata-saveRev`. The store keeps a backup slot and falls back to it when the main
  copy is corrupt.
- **Saves and quests.** The save format is version 2. `deserialize` migrates a version 1 save by adding empty
  quest state and keeps its wallet, heroes, stage, loot and totals. Quest progress lives in the save as
  `main` and `achievements` forever, and `daily` / `weekly` under a UTC day key and a Monday-start week key
  from the game clock. When the key advances the period resets; a clock set backwards never resets or pays.
  `applyResult` records `wins`, `stage` and `boss` events; `buyChest` records `chest`; `levelUpHero` records
  `level`; each takes the game time in milliseconds. `core.questStatus(idx, save, now)` is the only list the
  Quest screen draws; `core.claimQuest(idx, save, id, now)` marks the claim before paying and returns the
  reward once or `null`. The core never claims automatically: the screen button or the simulation does.
- **Battle.** `core.startStageBattle(idx, save, save.stage, seed)` returns a battle. `update()` calls
  `battle.step((delta / 1000) * speed)` and animates every event it returns:

  | Event | Animation |
  |---|---|
  | `attack` | lunge |
  | `damage` | flash in the brighter HUD token, knockback, floating number (larger and marked `!` on a crit), screen shake on a crit, HP bar |
  | `heal` | `+n` number |
  | `shield` | `Shield` label |
  | `buff` | `ATK +n%` label |
  | `skill` | icon pop |
  | `death` | spark burst and fade |
  | `wave` | the next enemies slide in |
  | `end` | `core.applyResult`, `persist`, a result banner, then the next fight |

  When the next stage belongs to a chapter with another scene, the battle starts that scene.
- **Sound.** Every scene starts its music through `playMusic` in `common.js`; a boss stage switches to
  `sounds.bossMusic`. A blow plays the striker's own `attack`, a great blow and a fall play the `voice` of
  the one who took it, and a skill plays its own sound. Level-up and chest purchases play their role. Every
  button plays `sounds.click`.
- **Controls.** Every control changes the screen or the game state, or shows a toast ("Not enough
  gold"). The runtime gate clicks each one (`R10`). A reset asks twice.

## Step 5 - tests, gates and tuning

```powershell
node --test "src/core/*.test.mjs"
node <living-base>/scripts/check-puppets.mjs --root .
node <art-base>/scripts/check-art.mjs --root .
npx vite build
node <engine-base>/scripts/check-runtime.mjs --root . --dist dist
node <base>/scripts/check-rpg.mjs --root .
```

In a 3D game these two take the place of `check-puppets`, before `vite build`:

```powershell
<godot exe> --headless --path stage3d --export-release Web ../public/stage/index.html
node <godot-base>/scripts/check-godot.mjs --root stage3d --web public/stage
```

Pass the tests as a glob. On Node 24, `node --test src/core` with a directory fails to find them.

`check-rpg` validates the data. It loads `src/core/index.mjs`, then plays the chapters as a
scripted player that:

- spends everything: chests, then the best gear, then the cheapest level-up
- claims every completed quest (its rewards join the same wallet and are spent and counted by P08 and P10)
- fights the current stage using game-clock milliseconds for quest periods
- farms the last cleared stage after a loss

It prints a `BOSS` line per chapter and a last line ending in `-> PASS` or `-> FAIL`. Its report is
`.work/game-rpg/sim-report.json`. Exit `0` pass, `1` refused, `2` usage.

The codes in the first group (`P01` to `P06`) block the simulation.

| Code | Refused when |
|---|---|
| P01 | `rpg-data.json` is missing or is not JSON |
| P02 | the content is below the minimums above |
| P03 | an art reference is missing, is the wrong kind, or a `spawns` id is not used by the data |
| P04 | a `REPLACE` value from the template is still there |
| P05 | a stat, growth, cooldown, price or rate is out of range |
| P06 | `src/core` is missing, does not load, or lacks an export |
| P07 | a wall: a stage still not cleared after 400 attempts or 3x its time budget |
| P08 | a boss is cleared faster or slower than its chapter's `targetMinutes` total, beyond `pacing.factor` |
| P09 | a boss fight is shorter than 1.5x the chapter's median normal fight |
| P10 | a currency is earned but less than 25% of it is ever spent, a wallet went negative, or the core threw during the run |
| P11 | the save does not round-trip, a tampered save loads, a newer save loads, or the backup does not restore |
| P12 | offline income ignores its cap, pays nothing for a long absence, pays for a clock set back, or moves `lastSeen` backwards |
| P13 | the same seed does not give the same simulation |
| P14 | a screen or a chapter scene is missing or the wrong kind, or a fighter is not listed in its battle scene |
| P15 | the core tests fail or are missing |
| P16 | a hero or enemy without an `attack` and a `voice` of its own, a skill without a `sound`, a `sounds` role that is missing or is not an `sfx` asset, `bossMusic` is not a `music` asset, or the hub or a fight scene has no `music` |
| P17 | a quest or achievement cannot be finished by the scripted player or its matching events, has no positive count, names an unknown event or target, pays nothing or the wrong amount, pays twice, or a quest group is missing |

Tune with the data, never with the gate:

| Finding | Fix in the data |
|---|---|
| `P07` wall | lower `enemyGrowth`, raise `reward`, lower `upgrades.heroLevel.growth`, or add a gear drop before the wall |
| `P08` too fast | raise `enemyGrowth` or the boss `base`, or lower `reward` |
| `P08` too slow | the reverse of "too fast" |
| `P09` weak boss | raise the boss `hp` or `def`, or give it a skill |
| `P10` | add a sink: a chest price, a level cost in that currency, or a lower faucet |

Never lower a threshold, shorten the simulation or remove a stage to get a pass.

Proof that the gate still refuses: `node <base>/scripts/run-fixtures.mjs` should print
`CASES 20 | MISMATCH 0`. The four new P17 cases prove it refuses an unknown quest target, a quest
the scripted player can never finish, a reward that pays nothing, and a core mutant that pays a
reward twice.

## Stop conditions

Stop and report instead of working around the problem when:

- `game-design` has no loop or numbers yet (ask for them; do not invent a design)
- art is missing and `generate_image` is not available (`game-art-pipeline` says what to do)
- a gate keeps failing after three honest data changes (report the `sim-report.json` numbers)
- the owner asks for a mechanic the core does not have, such as PvP, gacha banners or guilds. Add it
  to the core with tests first; never build it in a scene.

## Definition of done

1. `content/rpg-data.json` meets the minimums, and has no `REPLACE` left.
2. `node --test "src/core/*.test.mjs"` passes.
3. Each of these exits `0`:
   - `check-puppets` (2D) or `check-godot --web` (3D)
   - `check-art`
   - `npx vite build`
   - `check-runtime`
   - `check-rpg`
4. The `BOSS` lines are in the report.
5. The screenshots in `.work/game-runtime/` were opened and they show:
   - the hub alive, with bodies that bend and stand on the ground, and not pictures that slide
   - music playing in each scene (`probe.audio.playing` in `runtime-report.json`)
   - the battle with fighters, bars and numbers
   - every menu with its controls
6. The owner approved through `live-preview-gate`.
