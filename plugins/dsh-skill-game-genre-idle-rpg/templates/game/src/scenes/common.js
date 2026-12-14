// Owns what every screen shares: the scene's own layers from the inventory, the wallet header, the
// menu backdrop with its own motion, and the way back to the hub.
import content from "../../content/game-content.json";
import { idx, save } from "../state.js";
import { button, panel, text } from "../ui.js";

export { content };
export const FX = content.assets.find((a) => a.kind === "fx")?.id;
const defOf = (key) => content.scenes.find((s) => s.id === key);

/**
 * Draws the scene's inventory layers, far to near: the background fills the view, every other layer
 * sits on the bottom edge at the world width. Returns the images, far first.
 */
export function drawLayers(scene, { width = 1280, parallax = [] } = {}) {
  const def = defOf(scene.scene.key);
  return def.layers.map((id, i) => {
    const kind = content.assets.find((a) => a.id === id).kind;
    const img = kind === "background" ? scene.add.image(width / 2, 360, id).setDisplaySize(width, 720) : scene.add.image(width / 2, 720, id).setOrigin(0.5, 1);
    if (kind !== "background") img.setScale(width / img.width);
    if (parallax[i] !== undefined) img.setScrollFactor(parallax[i]);
    return img;
  });
}

let music = null;

/** Plays the scene's music (or the one given), looping; the same track keeps playing across scenes. */
export function playMusic(scene, key = defOf(scene.scene.key)?.music) {
  if (!key || !scene.cache.audio.exists(key)) return;
  if (music && music.key === key && music.isPlaying) return;
  music?.stop();
  music?.destroy();
  music = scene.sound.add(key, { loop: true, volume: 0.45 });
  music.play();
}

// The same blow twice in a row is never quite the same sound.
const sound = (scene, key, volume) => key && scene.cache.audio.exists(key) && scene.sound.play(key, { volume, detune: (Math.random() - 0.5) * 160 });

/** Plays the sfx the data names for a role every fighter shares (crit, coin, levelup, click, heal). */
export const sfx = (scene, role, volume = 0.7) => sound(scene, idx.data.sounds?.[role], volume);

/** Plays what only this fighter sounds like: `swing`, `attack` or `voice`, named by its picture in the inventory. */
export const own = (scene, art, what, volume = 0.6) => sound(scene, content.assets.find((a) => a.id === art)?.sounds?.[what], volume);

/** Plays the sound of one skill. */
export const skillSound = (scene, id, volume = 0.7) => sound(scene, idx.skills.get(id)?.sound, volume);

export function walletHeader(scene) {
  const rows = idx.data.currencies.map((c, i) => {
    const x = 980 + i * 160;
    scene.add.image(x, 40, c.icon).setDisplaySize(40, 40).setScrollFactor(0);
    return [c.id, text(scene, x + 62, 40, "", 24).setScrollFactor(0)];
  });
  const refresh = () => rows.forEach(([id, t]) => t.setText(String(save(scene).wallet[id])));
  refresh();
  scene.registry.events.on("changedata-saveRev", refresh);
  scene.events.once("shutdown", () => scene.registry.events.off("changedata-saveRev", refresh));
}

export function embers(scene, y = 740) {
  if (!FX) return null;
  return scene.add.particles(0, 0, FX, { x: { min: 0, max: 1280 }, y, speedY: { min: -50, max: -20 }, lifespan: 6000, scale: { start: 0.35, end: 0 }, alpha: { start: 0.7, end: 0 }, frequency: 180, blendMode: "ADD" });
}

export function menuBackdrop(scene, title) {
  scene.backdrop = scene.add.tileSprite(640, 360, 1280, 720, defOf(scene.scene.key).layers[0]);
  embers(scene);
  panel(scene, 640, 400, 1160, 560);
  text(scene, 640, 40, title, 40);
  button(scene, 110, 40, "Back", () => scene.scene.start(idx.data.screens.hub), { w: 160, h: 56 });
  walletHeader(scene);
  playMusic(scene);
}

export function driftBackdrop(scene, delta) {
  if (scene.backdrop) scene.backdrop.tilePositionX += delta * 0.01;
}
