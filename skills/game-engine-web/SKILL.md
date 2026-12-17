---
name: game-engine-web
description: Use when building a browser or HTML5 game, or when a game is one HTML file drawing shapes on a canvas. Builds on Phaser 4 with Vite, loads every texture from the art inventory, makes painted worlds move in layers, puts living 2D characters in them or menus over a living 3D stage, and proves it in headless Chrome with check-runtime.mjs.
---

# Game Engine Web

A browser game runs on a real engine, not on a canvas drawn by hand. This skill builds 2D games on
**Phaser 4 with Vite**, loads every texture from the inventory `game-art-pipeline` wrote, turns every
scene - arena, battle, city, town, map, dungeon - into a layered world that moves, and proves it in
a headless browser with `scripts/check-runtime.mjs`.

**Characters live here too, in 2D or in 3D as the owner asked.** A picture that slides about is not a
character; only an owner who asked for still pictures gets them.

In a **2D** game load `game-living-2d`: each picture gets bones and bends as a mesh in the Phaser scene.

- `src/puppet.mjs`, `src/sprites.mjs` and `src/puppet-body.js` come from that skill, `Preload` calls `loadPuppet` for each asset
- the number, the bar and the sound come in `onHit`, at the moment the weapon touches
- the ground layer lies under the feet; layers stacked on the bottom edge leave everybody in the sky (`R18`)

In a **3D** game load `game-engine-godot`: the bodies move on a Godot stage under a see-through Phaser
canvas, and Phaser draws the menus, bars, numbers and buttons over it.

- the game config has `transparent: true`, and `Preload` awaits `stage.start(...)` from `living-stage.js`
- a scene with `living` in the inventory sends its battle events to the stage, and draws the number, the
  bar and the sound only when the stage says the blow was seen

Every `scripts/` path below resolves against the base directory the loader reports for this skill
(`<base>`). `<art-base>` is `game-art-pipeline`'s base directory.

## Rule zero

1. **The engine is Phaser 4.** `npm view phaser version` reported `4.2.1` on 2026-12-10. A single
   `game.html` with `ctx.fillRect` is not a game build, and Phaser 3 code is not Phaser 4 code: models
   remember v3, and several v3 calls no longer exist (table below).
2. **No art in code.** Every texture loads from `content/game-content.json` with the asset id as the
   key. Shapes, `Graphics`, and textures made at runtime are refused (`A12`, `R05`, `R09`).
3. **Every inventory scene is a Phaser scene with the same key, and it moves.** The runtime gate
   visits each one and refuses a still picture (`R06`, `R08`).
4. **Done is three exit codes and a look.** `check-art` 0, `vite build` 0, `check-runtime` 0, and
   the screenshots it wrote were looked at.

## Who owns what

| Ground | Owner |
|---|---|
| project setup, scenes, world motion, battle choreography, the HUD drawn on the canvas, the runtime gate | **this skill** |
| the HUD's craft rules: the state list, the 44 px floor, tokens, contrast and the rejection list | `ui-design` |
| the art bible, every image, the inventory, the static gate | `game-art-pipeline` |
| what the game is: loop, systems, balance numbers the battle uses | `game-design` |
| idle and auto-battler RPG systems: core, data, save, screens, economy simulation | `game-genre-idle-rpg` |
| input buffering, frame data, camera feel at release | `game-client-2d` |
| frame-time percentiles, memory, load time at release | `game-quality-gate` |
| owner approval of the screenshots | `live-preview-gate` |

## Step 1 - the project

```powershell
npm init -y
npm install phaser@4
npm install -D vite
```

```
index.html                      one <div id="game">, one module script
content/game-content.json       written by game-art-pipeline
public/assets/...               written by game-art-pipeline (key_sprite.py output)
src/main.js                     game config and scene list - nothing else
src/probe.js                    copied verbatim from <base>/templates/probe.js (the runtime contract)
src/ui.js                       copied from <base>/templates/ui.js (HUD bound to the tokens, five states)
src/scenes/Preload.js           loads the inventory, then installs the probe
src/scenes/<SceneId>.js         one class per inventory scene, key = inventory id
src/scenes/Hud.js               optional overlay scene, passed to installProbe as an overlay
```

Build with `npx vite build` (writes `dist/`); develop with `npx vite --host 127.0.0.1`.

## Step 2 - read Phaser's own docs before writing a scene

Phaser 4.2.1 ships 28 agent docs at `node_modules/phaser/skills/<topic>/SKILL.md`. Read
`v3-to-v4-migration` before the first scene, then the topic for each task: `scenes`,
`loading-assets`, `sprites-and-images`, `tweens`, `particles`, `cameras`, `filters-and-postfx`,
`animations`, `time-and-timers`, `scale-and-responsive`, `input-keyboard-mouse-touch`,
`text-and-bitmaptext`. Before calling any API, find it in `node_modules/phaser/types/phaser.d.ts`.

The v3 habits that break, from the migration doc:

| v3 habit | Phaser 4 |
|---|---|
| `setTintFill(c)` | `setTint(c).setTintMode(Phaser.TintModes.FILL)`; undo with `clearTint().setTintMode(Phaser.TintModes.MULTIPLY)` |
| `preFX` / `postFX` | `obj.enableFilters()`, then `obj.filters.internal.addGlow(...)` (WebGL only) |
| `Bloom`, `Shine` FX | `Phaser.Actions.AddEffectBloom()`, `Phaser.Actions.AddEffectShine()` |
| `BitmapMask` | the `Mask` filter |
| `Mesh`, `Plane` | removed |
| `Geom.Point`, `Math.PI2` | `Vector2`, `Math.TAU` |
| `Create.GenerateTexture`, `TextureManager.generate` | removed (and refused here anyway) |
| `type: Phaser.CANVAS` | Canvas is deprecated; use `Phaser.AUTO` |

## Step 3 - boot, preload, probe

```js
// src/main.js
new Phaser.Game({
  type: Phaser.AUTO, parent: "game", width: 1280, height: 720, backgroundColor: "#120c18",
  scale: { mode: Phaser.Scale.FIT, autoCenter: Phaser.Scale.CENTER_BOTH },
  scene: [Preload, Hub, BattleArena /* every inventory scene */],
});
```

```js
// src/scenes/Preload.js
import content from "../../content/game-content.json";
import { setArtBible } from "../ui.js";

preload() {
  const url = (p) => p.replace(/^public\//, "");
  for (const a of content.assets) {
    if (a.kind === "music" || a.kind === "sfx") this.load.audio(a.id, [a.file, a.alt].filter(Boolean).map(url));
    else this.load.image(a.id, url(a.file));
  }
}
create() {
  setArtBible(content.artBible); // HUD font, ink, paper and type scale come from the art bible
  // load the save into this.registry here (see game-genre-idle-rpg), then:
  installProbe(this.game); // installProbe(this.game, { overlays: ["Hud"] }) with a HUD scene
  this.scene.start("Hub");
}
```

**Install the probe at the end of `Preload.create()`, never in `main.js`.** The runtime gate starts
visiting scenes the moment `window.__game` exists; installed in `main.js`, it jumps into a scene
before the textures and the save are loaded, and the scene crashes (verified 2026-12-10: `Cannot read
properties of undefined (reading 'team')`, then every later `goto` timed out).

The contract `templates/probe.js` installs, and the runtime gate reads:

| Call | Returns |
|---|---|
| `scenes()` | every world scene key (overlays excluded) |
| `goto(key)` | starts that scene, resolves on its `CREATE` event |
| `probe()` | active scenes, texture keys on screen, image and shape counts, how many objects moved since the last call, and `audio`: loaded sound keys, the keys playing, whether the sound manager is locked |
| `buttons()` | every enabled interactive object with its label and its centre in page coordinates |
| `hud()` | every enabled HUD control with `label`, `x`, `y`, `w`, `h` in page CSS pixels and the `states` it implements |
| `state()` | what the player owns and sees as plain JSON - by default everything in `game.registry` |

Keep game state in `this.registry` (the save, the speed toggle, the last toast) so `state()` sees
every change a click makes. Copy `templates/probe.js` byte for byte; do not rewrite it.

## Step 4 - make the world move

Each `ambient` entry in the inventory becomes code. Every snippet below ran without an error in
Phaser 4.2.1 in the verification build of 2026-12-10.

| Ambient kind | Phaser 4 |
|---|---|
| `parallax` | layers at `setScrollFactor(0.2)`, `(0.5)`, `1`; `cameras.main.setBounds(0, 0, worldW, 720)`; `tweens.add({ targets: this.cameras.main, scrollX: worldW - 1280, duration: 9000, yoyo: true, repeat: -1, ease: "Sine.inOut" })` |
| `tween` (breathing) | `f.setOrigin(0.5, 1)`; `tweens.add({ targets: f, scaleY: f.scaleY * 1.04, duration: 1400, delay: i * 230, yoyo: true, repeat: -1, ease: "Sine.inOut" })` |
| `tween` (crowd, lantern) | `{ targets: stands, y: stands.y - 4, duration: 420, yoyo: true, repeat: -1 }`; `{ targets: lantern, angle: { from: -6, to: 6 }, duration: 1300, yoyo: true, repeat: -1 }` |
| `path` (walkers) | `tweens.add({ targets: npc, x: toX, duration: 7000, yoyo: true, repeat: -1, onYoyo: () => npc.setFlipX(true), onRepeat: () => npc.setFlipX(false) })` plus a 260 ms `y` bob |
| `particles` | `this.add.particles(x, y, "spark_fx", { speedY: { min: -60, max: -20 }, lifespan: 2000, scale: { start: 0.35, end: 0 }, alpha: { start: 1, end: 0 }, frequency: 90, blendMode: "ADD" })` |
| `filter` / `light` | `boss.enableFilters(); const glow = boss.filters.internal.addGlow(0xff9a3c, 4, 0, 1); tweens.add({ targets: glow, outerStrength: 8, duration: 900, yoyo: true, repeat: -1 })` |
| `tilescroll` | `this.clouds = this.add.tileSprite(640, 150, 1280, 300, "city_sky")`; in `update(_t, delta)`: `this.clouds.tilePositionX += delta * 0.02` |
| `spritesheet` | only when the inventory has frame art: `this.anims.create(...)` and `sprite.play(...)` per `node_modules/phaser/skills/animations` |

Durations above are a starting feel, not balance: the timing of anything the player decides on comes
from `game-design`'s `balance.csv`.

## Step 5 - the battle beat

One image per fighter still makes a readable fight when every beat moves:

1. **Idle** - breathing tween, a different phase per fighter.
2. **Wind-up and lunge** - `tweens.add({ targets: attacker, x: homeX + 90, duration: 140, yoyo: true, ease: "Quad.out", onYoyo: impact })`.
3. **Impact** - `target.setTint(0xffffff).setTintMode(Phaser.TintModes.FILL)`, then after 80 ms
   `target.clearTint().setTintMode(Phaser.TintModes.MULTIPLY)`; an 18 px knockback tween;
   `this.cameras.main.shake(120, 0.004)`.
4. **Damage number** - `this.add.text(...)` with a stroke, tweened up 60 px and to alpha 0, destroyed
   on complete.
5. **Death** - scale and alpha tween out, `emitter.explode(24, x, y)` on the spark emitter.
6. **Turn clock** - when a genre core exists (`game-genre-idle-rpg`), the core owns the fight: call
   `battle.step((delta / 1000) * speed)` in `update()` and animate each event it returns (`attack`,
   `damage`, `heal`, `shield`, `buff`, `skill`, `death`, `wave`, `end`). Without a core,
   `this.time.addEvent({ delay, loop: true, callback })` with `delay` from the design's attack
   interval, never a literal invented here.

## Step 5b - screens and controls

Every screen is built from `src/ui.js` (copied from `<base>/templates/ui.js`; the drawing helpers were
verified in Phaser 4.2.1 on 2026-12-10). The HUD is bound to the game's art bible: call `setArtBible(content.artBible)` once in
`Preload.create()` before any screen opens. Font families, ink, paper and the type scale come from
`content/game-content.json`; a missing or invalid token throws and is never replaced by a built-in
font. The kit draws only inventory art, so the inventory needs four `ui` assets from
`game-art-pipeline`: `ui_panel`, `ui_button`, `ui_bar_frame`, `ui_bar_fill`.

| Helper | What it gives |
|---|---|
| `setArtBible(artBible)` | binds the HUD to the art bible tokens; call once in `Preload.create()` |
| `panel(scene, x, y, w, h)` | a nine-slice frame from `ui_panel` |
| `text(scene, x, y, value, size)` | a text object; `size` is a typeScale role (`caption`, `body`, `button`, `toast`, `title`, `display`) or px |
| `button(scene, x, y, label, onClick, { w, h, icon, disabled })` | nine-slice button with all five states; `setCaption()`, `setDisabled()`, `setFocus()` and `activate()` on the returned container; **throws without a handler or under 44 CSS px** |
| `bar(scene, x, y, w, h, ratio)` | HP or progress bar: `ui_bar_frame` plus the `ui_bar_fill` art cropped with `setCrop` - no rectangle, no waiver |
| `slot(scene, x, y, icon)` | an item or skill icon in a frame |
| `setClickSound(key)` | the `sfx` asset every button plays on release (call once in Preload) |
| `toast(scene, message)` | a short message, counted in the registry so the gate sees the click did something |
| `floatingNumber(scene, x, y, value, colour)` | damage, heal and buff numbers |

### The five states, and the floor under them

A HUD control is not finished when it draws. Every control implements the same five states, and the kit
owns them so a screen cannot forget one:

| State | What the player sees | Driven by |
|---|---|---|
| `default` | the nine-slice frame at rest, caption in the ink token | nothing |
| `hover` | the control grows to 1.05, no layout movement | pointer over |
| `pressed` | the control shrinks to 0.94 | pointer down |
| `focus` | a ring outside the frame, tinted from the art bible's ink token, plus a 1.03 lift | TAB or Shift+TAB; ENTER or SPACE activates |
| `disabled` | frame and caption at 45%, frame tinted with the ink token | `setDisabled(true)`; the handler never fires |

The rules a screen keeps:

- **Every interactive target is at least 44 CSS px on both axes.** `button()` throws below that rather
  than shipping a control a thumb cannot hit, and the runtime gate measures the rectangle it rendered
  (`R13`). A control that cannot be tapped is not a smaller design, it is a missing one.
- **Tokens only.** Colours, fonts and the type scale come from `setArtBible(content.artBible)`. A hex
  colour or a `font-family` in the game's `src/**` outside `ui.js` is a default, not a decision (`R15`).
- **A disabled control never fires its handler.** It also leaves `buttons()` and `hud()` until it is
  enabled again, so a disabled control is never counted as a dead one (`R10`) and never hovered by the
  gate (`R14`). Disable from the game's own data - a maxed hero, an empty bag - never from a mood.
- **Every control declares the states it implements.** `button()` writes all five into `scene.__hud`,
  which `hud()` reports; the gate refuses a control whose list omits default, hover, pressed or focus, or
  whose hover frame is byte-identical to its default frame (`R14`).
- `ui-design` owns the craft behind these numbers: the state matrix, the 44 px floor, the contrast pair,
  the type scale and the rejection list. Read it before inventing a look for a screen; this skill owns
  only how that look is drawn on a canvas.

Rules every screen keeps:

- Every control does something visible: it changes the screen, changes the game state, or shows a
  `toast` ("Not enough gold"). The runtime gate clicks every control and refuses one that does
  nothing (`R10`).
- Every menu has a way back, and a hub, town, city, map or menu scene has at least one control
  (`R11`).
- In a scene whose camera moves (parallax, drift, shake), every UI object gets `setScrollFactor(0)`;
  floating numbers stay in the world.
- Sound: a scene with `music` in the inventory starts it in `create()` (`this.sound.add(key, { loop: true })`).
  One track plays at a time: keep the same track playing when the next scene uses it, and stop the
  old one when the key changes. The sound toggle sets `this.sound.mute`, and that setting is
  restored at boot.
- A destructive action (reset, sell all) asks twice: the first click changes the caption to
  "Tap again to ...", the second acts.
- A control the game cannot act on right now is disabled, not a toast that says "no": the Shop chest
  stays enabled because "Not enough gold" is a real answer, while a bag with nothing in it disables
  "Equip best".

## Step 6 - the gate

```powershell
node <art-base>/scripts/check-art.mjs --root .
npx vite build
node <base>/scripts/check-runtime.mjs --root . --dist dist
```

It starts Chrome or Edge headless (`--browser <exe>` to choose), serves `dist/` on 127.0.0.1, visits
each inventory scene with `__game.goto`, probes twice 700 ms apart, and writes
`.work/game-runtime/<scene>-a.png`, `-b.png` and `runtime-report.json`. Exit `0` pass, `1` refused,
`2` usage or no browser. `--url http://127.0.0.1:5173/` checks a running dev server instead.

| Code | Refused when |
|---|---|
| R01 | an uncaught exception, a `console.error`, or a same-origin request that failed or returned 4xx/5xx |
| R02 | `window.__game` with `scenes`, `goto`, `probe`, `buttons` and `state` did not appear within 20 s |
| R03 | an inventory scene is missing from the engine, or `goto` failed |
| R04 | a layer or actor from the inventory is not on screen under its asset id |
| R05 | shapes are more than 20% of the drawn objects, or nothing is drawn |
| R06 | fewer objects moved than the scene's `minAnimated` |
| R07 | the screen is blank or one flat colour |
| R08 | less than 0.3% of the screen changed between the two screenshots |
| R09 | a texture failed to load, or a texture key is not in the inventory |
| R10 | a control was clicked and neither the active scenes, `state()` nor the set of controls changed |
| R11 | a hub, town, city, map or menu scene has no control at all |
| R12 | a music or sfx asset is not in the audio cache, or neither a scene's `music` nor one of its `altMusic` is playing after it opens |
| R13 | a control whose rendered `w` or `h` is under 44 CSS px |
| R14 | a control whose `states` omits default, hover, pressed or focus, or whose hover frame is identical to its default frame |
| R16 | a `living` scene without a stage, without one of its actors on it, or with an actor that stands like a statue |
| R17 | an actor with `sprites` or a `puppet` in the inventory is on screen as a flat picture, or its body does not move |
| R18 | the feet of a living 2D actor are over no scenery layer: it stands in the sky |
| R15 | a colour literal (`#rrggbb`, `0xrrggbb`, `rgb()`) or a `font-family` in the game's `src/**` outside `src/ui.js`; an eight-digit `0x` constant counts only on a line that passes it to a colour call, so hash and RNG seeds are not colours |

A `living` scene needs no layers on the canvas (`R04`, `R05`); its moving bodies count for `R06`. The gate
uses the real graphics card for such a game.

Each `SCENE` line also prints frame-time p50 and p95 from a one-second sample. These are report-only:
headless software rendering is slower than a player's machine, so they never pass or fail a build.
Release frame numbers come from `game-quality-gate` on real hardware.

Then open the screenshots. A gate pass proves art is on screen and moving; only eyes prove it looks
good. The owner approves through `live-preview-gate`.

Proof the gate still refuses: `node <base>/scripts/run-fixtures.mjs` -> `CASES <n> | MISMATCH 0`, where
`<n>` is the number of cases in `scripts/fixtures/build.mjs`.

## Stop conditions

1. **`check-art` fails or the inventory is missing.** Do not write scenes with stand-in shapes "until
   the art arrives" - go back to `game-art-pipeline`.
2. **An API is not in `node_modules/phaser/types/phaser.d.ts`.** Do not guess from Phaser 3 memory;
   read the doc for that topic.
3. **`R02` or `R03`.** Fix the probe or the scene key. Never delete a scene from the inventory to pass.
4. **No Chrome or Edge (exit 2).** Say the runtime was not verified. Do not report the game done.
5. **`R06` or `R08`.** Add the motion the inventory promised. Never lower `minAnimated` below what the
   scene's `ambient` list describes.

## Definition of done

- `check-art.mjs` exit 0, `npx vite build` exit 0, `check-runtime.mjs` exit 0 - each command, its
  exit code and its last line go into the `project-quality-chain` evidence block.
- The screenshots in `.work/game-runtime/` were looked at, and the report names what each scene shows.
- Wrapping the same `dist/` for Android, iOS or a desktop window comes after this, never instead.
