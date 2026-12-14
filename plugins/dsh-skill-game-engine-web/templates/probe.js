// Owns the runtime contract the content gate reads: window.__game.scenes(), goto(key), probe(),
// buttons(), hud() and state().
import Phaser from "phaser";

const INTERNAL_TEXTURES = new Set(["__DEFAULT", "__WHITE", "__NORMAL"]);
const SIG_DIGITS = 2;

function signature(o) {
  return [o.x, o.y, o.scaleX, o.scaleY, o.rotation, o.alpha, o.tilePositionX, o.tilePositionY]
    .map((v) => (typeof v === "number" ? v.toFixed(SIG_DIGITS) : ""))
    .concat(o.frame ? String(o.frame.name) : "")
    .join("|");
}

function collect(list, out) {
  for (const o of list) {
    if (o.visible === false) continue;
    if (o instanceof Phaser.GameObjects.Container || o instanceof Phaser.GameObjects.Layer) collect(o.list, out);
    else out.push(o);
  }
}

/**
 * How a living 2D body is bent now: the turn of each of its bones against the body it hangs on. A picture that only
 * slides, hops or grows keeps the same numbers for ever, so the gate can tell the two apart.
 */
function bendOf(o) {
  const { bones, turns } = o.puppet;
  return { id: o.puppetOf, turns: bones.filter((b) => b.of >= 0).map((b) => +(turns[b.i] - turns[b.of]).toFixed(3)) };
}

/** Every character on screen and the scenery under its feet; null when only the far background is there. */
function standing(scene) {
  const { width, height } = scene.scale;
  const cam = scene.cameras.main;
  const seen = (o) => ({ x: (o.x - cam.scrollX * o.scrollFactorX - cam.width / 2) * cam.zoom + cam.width / 2, y: (o.y - cam.scrollY * o.scrollFactorY - cam.height / 2) * cam.zoom + cam.height / 2 });
  const top = [];
  const layersFirst = (list) => list.forEach((o) => (o instanceof Phaser.GameObjects.Layer ? layersFirst(o.list) : top.push(o)));
  layersFirst(scene.children.list);
  const bodyOf = (o) => (o instanceof Phaser.GameObjects.Container ? o.list.find((c) => c.puppetOf)?.puppetOf : null);
  const scenery = top.filter((o) => o instanceof Phaser.GameObjects.Image && o.visible && o.displayWidth >= width * 0.9 && o.displayHeight < height * 0.95);
  const covers = (o, at) => {
    const p = seen(o);
    const u = ((at.x - p.x) / (o.displayWidth * cam.zoom) + o.originX) * o.frame.realWidth;
    const v = ((at.y - p.y) / (o.displayHeight * cam.zoom) + o.originY) * o.frame.realHeight;
    return u >= 0 && v >= 0 && u < o.frame.realWidth && v < o.frame.realHeight && scene.textures.getPixelAlpha(Math.floor(u), Math.floor(v), o.texture.key) > 127;
  };
  const out = [];
  for (const o of top) {
    const id = bodyOf(o) ?? (o instanceof Phaser.GameObjects.Image && o.originY > 0.9 && o.displayWidth < width * 0.6 ? o.texture.key : null);
    if (!id || !o.visible || o.alpha < 0.5) continue;
    const at = seen(o);
    if (at.x < 0 || at.x >= width || at.y < 0 || at.y >= height) continue; // still walking in
    at.y -= 2;
    out.push({ id, on: scenery.filter((l) => covers(l, at)).pop()?.texture.key ?? null });
  }
  return out;
}

function topOf(o) {
  let top = o;
  while (top.parentContainer) top = top.parentContainer;
  return top;
}

/**
 * overlays: scenes that run on top of every world scene (a HUD), never a goto target.
 * state: what the player owns and sees, as plain JSON; defaults to everything in game.registry.
 */
export function installProbe(game, { overlays = [], state } = {}) {
  const last = new WeakMap();
  const lastCamera = new WeakMap();
  const isWorld = (key) => !overlays.includes(key);
  window.__game = {
    scenes: () => game.scene.getScenes(false).map((s) => s.scene.key).filter(isWorld),
    goto: (key) =>
      new Promise((resolve) => {
        for (const s of game.scene.getScenes(true)) if (isWorld(s.scene.key) && s.scene.key !== key) game.scene.stop(s.scene.key);
        game.scene.getScene(key).events.once(Phaser.Scenes.Events.CREATE, () => resolve(key));
        game.scene.start(key);
      }),
    probe: () => {
      const active = game.scene.getScenes(true);
      const objects = [];
      for (const s of active) collect(s.children.list, objects);
      const textures = new Set();
      let images = 0;
      let shapes = 0;
      let animated = 0;
      const bends = [];
      for (const o of objects) {
        if (o instanceof Phaser.GameObjects.Shape || o instanceof Phaser.GameObjects.Graphics) {
          shapes++;
          continue;
        }
        if (o instanceof Phaser.GameObjects.Text || o instanceof Phaser.GameObjects.BitmapText) continue;
        if (o instanceof Phaser.GameObjects.Particles.ParticleEmitter) {
          textures.add(o.texture.key);
          if (o.emitting && o.getAliveParticleCount() > 0) animated++;
          continue;
        }
        if (o.texture && !INTERNAL_TEXTURES.has(o.texture.key)) {
          textures.add(o.texture.key.replace(/^puppet:/, "")); // a living 2D body counts as the character it is
          images++;
        }
        const bend = o.puppetOf ? bendOf(o) : null;
        if (bend) bends.push(bend);
        const sig = bend ? bend.turns.join() : signature(o);
        if (last.has(o) && last.get(o) !== sig) animated++;
        last.set(o, sig);
      }
      for (const s of active) {
        const cam = s.cameras.main;
        const sig = `${cam.scrollX.toFixed(1)}|${cam.scrollY.toFixed(1)}|${cam.zoom.toFixed(3)}`;
        if (lastCamera.has(cam) && lastCamera.get(cam) !== sig) animated++;
        lastCamera.set(cam, sig);
      }
      const audio = { loaded: game.cache.audio.getKeys(), playing: game.sound.getAllPlaying().map((s) => s.key), locked: game.sound.locked };
      return { scenes: active.map((s) => s.scene.key), textures: [...textures], images, shapes, animated, puppets: bends, stands: active.flatMap(standing), audio };
    },
    /** Every enabled interactive object, with its centre in page (CSS pixel) coordinates. */
    buttons: () => {
      const rect = game.canvas.getBoundingClientRect();
      const sx = rect.width / game.scale.width;
      const sy = rect.height / game.scale.height;
      const out = [];
      for (const s of game.scene.getScenes(true)) {
        const objects = [];
        collect(s.children.list, objects);
        const cam = s.cameras.main;
        for (const o of objects) {
          if (!o.input || !o.input.enabled || o.alpha === 0) continue;
          const b = o.getBounds();
          const top = topOf(o);
          const x = (b.centerX - cam.scrollX * top.scrollFactorX - cam.width / 2) * cam.zoom + cam.width / 2 + cam.x;
          const y = (b.centerY - cam.scrollY * top.scrollFactorY - cam.height / 2) * cam.zoom + cam.height / 2 + cam.y;
          const label = (o.getData && o.getData("label")) || o.name || o.type;
          out.push({ scene: s.scene.key, label: String(label), x: rect.left + x * sx, y: rect.top + y * sy });
        }
      }
      return out;
    },
    /** Every HUD control with its rectangle in page CSS pixels and the states it implements. */
    hud: () => {
      const out = [];
      for (const s of game.scene.getScenes(true)) {
        for (const b of s.__hud || []) {
          if (b.node && b.node.disabled) continue; // a disabled control is not a target
          if (b.place) b.place(); // re-read the camera and the canvas, so a resize cannot go stale
          out.push({ label: b.label, x: b.x, y: b.y, w: b.w, h: b.h, states: b.states });
        }
      }
      return out;
    },
    state: () => JSON.parse(JSON.stringify(state ? state() : game.registry.getAll())),
  };
}
