// Owns what every screen shares: the scene's own layers from the inventory, the wallet header, the
// menu backdrop with its own motion, and the way back to the hub.
import content from "../../content/game-content.json";
import { idx, save } from "../state.js";
import { button, panel, text } from "../ui.js";

export { content };
/** How the player holds the game: `"screen": "tall"` in the inventory is a phone held upright, anything else is wide. */
export const SCREEN = content.screen === "tall" ? { tall: true, w: 720, h: 1280 } : { tall: false, w: 1280, h: 720 };
export const MID = SCREEN.w / 2;
export const TITLE_Y = SCREEN.tall ? 150 : 40; // an upright screen has no room for the title beside the wallet
/** The size of a small corner button; on a phone the canvas is drawn at about half size, so it is bigger there. */
export const CORNER = SCREEN.tall ? { x: 104, y: 56, w: 176, h: 88 } : { x: 110, y: 40, w: 160, h: 56 };
/** The size of a control in a menu: `w` is what it needs on a wide screen. */
export const control = (w) => (SCREEN.tall ? { w, h: 92 } : { w });

export const FX = content.assets.find((a) => a.kind === "fx")?.id;
const defOf = (key) => content.scenes.find((s) => s.id === key);

const SPARE = 1.06; // a layer that sways is a little wider than the view, so its ends never show
const TUCK = 0.2; // how deep the far layers are tucked behind the floor

/** Which layer the characters stand on: the one with `stand`, else the one named for it, else the one before the front. */
function floorOf(layers) {
  const named = (test) => layers.findLastIndex((a, i) => i > 0 && test(a));
  const told = named((a) => a.stand !== undefined);
  if (told > 0) return told;
  const by = named((a) => /floor|ground|path|road|deck|street/i.test(a.id));
  return by > 0 ? by : layers.length > 3 ? layers.length - 2 : layers.length - 1;
}

/**
 * Draws the scene's inventory layers, far to near. With `ground` (where the feet are) they become a stage: the floor
 * lies under the feet, what is behind it stands on its far edge, and what is in front rises from the bottom without
 * covering the feet. `stand` of a floor asset says how far down its picture the feet go (0 to 1, else the middle).
 * Returns the images, far first, each with `part`: "sky", "back", "floor" or "front".
 */
export function drawLayers(scene, { width = scene.scale.width, ground, parallax = false } = {}) {
  const { height } = scene.scale;
  const layers = defOf(scene.scene.key).layers.map((id) => content.assets.find((a) => a.id === id));
  const at = ground === undefined ? -1 : floorOf(layers);
  const put = (a, y) => scene.add.image(width / 2, y, a.id).setOrigin(0.5, 1);
  const size = (id) => scene.textures.get(id).getSourceImage();
  let far = height; // the far edge of the floor
  if (at > 0) {
    const pic = size(layers[at].id);
    const tall = Math.max((width / pic.width) * pic.height, height * 0.2);
    far = ground - tall * (layers[at].stand ?? 0.5);
    layers[at].tall = tall;
  }
  const DRIFT = { sky: 0.2, back: 0.5, floor: 1, front: 1.12 };
  return layers.map((a, i) => {
    let img;
    if (i === 0) {
      img = scene.add.image(width / 2, height / 2, a.id);
      img.setScale(Math.max(width / img.width, height / img.height)); // fills the screen without squeezing the picture
      img.part = "sky";
    } else if (at < 0) {
      img = put(a, height);
      img.setScale(width / img.width);
      img.part = "back";
    } else if (i < at) {
      img = put(a, far + TUCK * layers[at].tall - (at - 1 - i) * height * 0.04);
      img.setScale((width / img.width) * SPARE);
      img.part = "back";
    } else if (i === at) {
      img = put(a, far + a.tall);
      img.setScale(a.tall / img.height);
      img.part = "floor";
      // the floor goes on towards the viewer until the bottom edge
      for (let y = far + a.tall * 1.5; y < height + a.tall * 0.5; y += a.tall * 0.5) put(a, y).setScale(img.scale).setScrollFactor(parallax ? DRIFT.floor : 1);
    } else {
      img = put(a, height);
      img.setScale((width / img.width) * SPARE);
      img.y = Math.max(height, ground + height * 0.07 + img.displayHeight);
      img.part = "front";
    }
    if (parallax) img.setScrollFactor(DRIFT[img.part]);
    return img;
  });
}

/** The living part of the scenery: far and near layers sway slowly. The floor never moves, or every foot would slide. */
export function sway(scene, layers) {
  layers.filter((l) => l.part === "back" || l.part === "front").forEach((l, i) => scene.tweens.add({ targets: l, x: l.x + l.displayWidth * 0.018 * (i % 2 ? -1 : 1), duration: 2600 + i * 700, yoyo: true, repeat: -1, ease: "Sine.inOut" }));
}

/** A second sky that drifts over the first one and fades out towards the ground, so no edge shows. */
export function driftingSky(scene, sky) {
  const { width, height } = scene.scale;
  const clouds = scene.add.tileSprite(width / 2, height * 0.25, width * 1.3, height * 0.5, sky.texture.key).setAlpha(0.35, 0.35, 0, 0);
  scene.children.moveTo(clouds, scene.children.getIndex(sky) + 1);
  return clouds;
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
    const x = SCREEN.w - (SCREEN.tall ? 340 : 300) + i * 160;
    scene.add.image(x, CORNER.y, c.icon).setDisplaySize(40, 40).setScrollFactor(0);
    return [c.id, text(scene, x + 62, CORNER.y, "", 24).setScrollFactor(0)];
  });
  const refresh = () => rows.forEach(([id, t]) => t.setText(String(save(scene).wallet[id])));
  refresh();
  scene.registry.events.on("changedata-saveRev", refresh);
  scene.events.once("shutdown", () => scene.registry.events.off("changedata-saveRev", refresh));
}

export function embers(scene, y = SCREEN.h + 20) {
  if (!FX) return null;
  return scene.add.particles(0, 0, FX, { x: { min: 0, max: SCREEN.w }, y, speedY: { min: -50, max: -20 }, lifespan: 6000, scale: { start: 0.35, end: 0 }, alpha: { start: 0.7, end: 0 }, frequency: 180, blendMode: "ADD" });
}

export function menuBackdrop(scene, title) {
  const layers = drawLayers(scene);
  sway(scene, layers);
  scene.backdrop = driftingSky(scene, layers[0]);
  embers(scene);
  if (SCREEN.tall) panel(scene, MID, 720, 680, 1040);
  else panel(scene, MID, 400, 1160, 560);
  text(scene, MID, TITLE_Y, title, 40);
  button(scene, CORNER.x, CORNER.y, "Back", () => scene.scene.start(idx.data.screens.hub), { w: CORNER.w, h: CORNER.h });
  walletHeader(scene);
  playMusic(scene);
}

export function driftBackdrop(scene, delta) {
  if (scene.backdrop) scene.backdrop.tilePositionX += delta * 0.01;
}
