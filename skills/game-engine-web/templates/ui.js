// Owns the UI kit: panels, buttons, bars, slots and toasts, all drawn from inventory art. Every text
// style comes from the game's art bible, so the HUD uses that game's font, ink, paper and type scale.
// A button without a handler throws, and a missing art-bible token throws instead of falling back to a
// built-in look.
import Phaser from "phaser";

export const UI = { panel: "ui_panel", button: "ui_button", barFrame: "ui_bar_frame", barFill: "ui_bar_fill", slice: 24 };
const ROLES = ["caption", "body", "button", "toast", "title", "display"];
const HEX = /^#[0-9a-f]{6}$/i;
let clickSound = null;
let hud = null;

function fail(message) {
  throw new Error(`ui: ${message}`);
}

function fontStack(fonts, role) {
  const value = fonts && fonts[role];
  if (typeof value !== "string" || !value.trim()) {
    fail(`artBible.fonts.${role} is missing or empty; the HUD takes its font from the art bible, not from a built-in default`);
  }
  return value.trim();
}

function colour(artBible, key) {
  const value = artBible[key];
  if (typeof value !== "string" || !value.trim()) {
    fail(`artBible.${key} is missing or empty; the HUD takes its ink and paper from the art bible`);
  }
  if (!HEX.test(value.trim())) fail(`artBible.${key} must be a #RRGGBB colour, got "${value}"`);
  return value.trim();
}

/**
 * Bind the HUD to the art bible: call once in Preload.create(), before any screen uses a helper.
 * Every token is required; a missing one is refused rather than replaced by a built-in look.
 */
export function setArtBible(artBible) {
  if (!artBible || typeof artBible !== "object") fail("setArtBible() needs content.artBible from content/game-content.json");
  const fonts = artBible.fonts;
  const scale = {};
  for (const role of ROLES) {
    const raw = artBible.typeScale && artBible.typeScale[role];
    const px = raw === undefined || raw === null || raw === "" ? NaN : Number(raw);
    if (!Number.isFinite(px) || px <= 0) {
      fail(`artBible.typeScale.${role} is missing or not a positive number (got ${JSON.stringify(raw)}); fill fonts and typeScale in content/game-content.json`);
    }
    scale[role] = px;
  }
  hud = Object.freeze({
    body: fontStack(fonts, "body"),
    display: fontStack(fonts, "display"),
    ink: colour(artBible, "ink"),
    paper: colour(artBible, "paper"),
    scale: Object.freeze(scale),
  });
  return hud;
}

/** The bound tokens; throws when setArtBible() has not run yet. */
export function hudTokens() {
  if (!hud) fail("the HUD tokens are not loaded; call setArtBible(content.artBible) in Preload.create() before a screen uses ui.js");
  return hud;
}

function fontSize(size) {
  const tokens = hudTokens();
  if (typeof size === "number" && Number.isFinite(size) && size > 0) return size;
  const px = tokens.scale[size];
  if (!px) fail(`"${size}" is not a typeScale role; known roles: ${Object.keys(tokens.scale).join(", ")}`);
  return px;
}

function styleFor(size, extra) {
  const tokens = hudTokens();
  const { font = "body", ...style } = extra;
  if (font !== "body" && font !== "display") fail(`font must be "body" or "display", got "${font}"`);
  if ("fontFamily" in style) fail(`fontFamily is bound to artBible.fonts.${font}; select the font role instead`);
  return { fontFamily: tokens[font], color: tokens.ink, stroke: tokens.paper, strokeThickness: 5, fontSize: `${fontSize(size)}px`, ...style };
}

/** The sfx asset every button plays on release; it stays silent until the key is loaded. */
export function setClickSound(key) {
  clickSound = key;
}

export function text(scene, x, y, value, size = "body", extra = {}) {
  return scene.add.text(x, y, value, styleFor(size, extra)).setOrigin(0.5);
}

export function panel(scene, x, y, w, h, key = UI.panel) {
  return scene.add.nineslice(x, y, key, undefined, w, h, UI.slice, UI.slice, UI.slice, UI.slice);
}

export function button(scene, x, y, label, onClick, { w = 220, h = 64, icon = null, size = "button" } = {}) {
  if (typeof onClick !== "function") throw new Error(`button "${label}" has no handler`);
  const bg = scene.add.nineslice(0, 0, UI.button, undefined, w, h, UI.slice, UI.slice, UI.slice, UI.slice);
  const parts = [bg];
  if (icon) parts.push(scene.add.image(-w / 2 + h / 2 + 4, 0, icon).setDisplaySize(h - 18, h - 18));
  const caption = text(scene, icon ? h / 4 : 0, 0, label, size);
  parts.push(caption);
  const c = scene.add.container(x, y, parts);
  bg.setInteractive({ useHandCursor: true });
  bg.setData("label", label);
  const to = (scale, duration) => scene.tweens.add({ targets: c, scale, duration });
  bg.on("pointerover", () => to(1.05, 90));
  bg.on("pointerout", () => to(1, 90));
  bg.on("pointerdown", () => to(0.94, 60));
  bg.on("pointerup", () => {
    to(1.05, 60);
    if (clickSound && scene.cache.audio.exists(clickSound)) scene.sound.play(clickSound, { volume: 0.6 });
    onClick();
  });
  c.setCaption = (s) => {
    caption.setText(s);
    bg.setData("label", s);
  };
  return c;
}

/** A frame with an art fill cropped to the ratio; no rectangles. */
export function bar(scene, x, y, w, h, ratio = 1) {
  const frame = scene.add.nineslice(x, y, UI.barFrame, undefined, w, h, 8, 8, 8, 8).setOrigin(0, 0.5);
  const fill = scene.add.image(x + 3, y, UI.barFill).setOrigin(0, 0.5);
  fill.setScale((w - 6) / fill.width, (h - 6) / fill.height);
  const set = (r) => fill.setCrop(0, 0, fill.width * Phaser.Math.Clamp(r, 0, 1), fill.height);
  set(ratio);
  return {
    set,
    setPosition(nx, ny) {
      frame.setPosition(nx, ny);
      fill.setPosition(nx + 3, ny);
    },
    destroy() {
      frame.destroy();
      fill.destroy();
    },
  };
}

export function slot(scene, x, y, icon, size = 88) {
  const frame = panel(scene, 0, 0, size, size);
  const img = scene.add.image(0, 0, icon).setDisplaySize(size - 20, size - 20);
  return scene.add.container(x, y, [frame, img]);
}

/** A short message; counted in the registry so the runtime gate sees that a click did something. */
export function toast(scene, message) {
  scene.registry.set("toast", message);
  scene.registry.set("toastCount", (scene.registry.get("toastCount") ?? 0) + 1);
  const t = text(scene, 640, 150, message, "toast", { font: "display" }).setDepth(1000);
  scene.tweens.add({ targets: t, y: 110, alpha: 0, delay: 900, duration: 500, onComplete: () => t.destroy() });
}

export function floatingNumber(scene, x, y, value, color = null, size = "toast") {
  const t = text(scene, x, y, value, size, color ? { color } : {}).setDepth(900);
  scene.tweens.add({ targets: t, y: y - 70, alpha: 0, duration: 800, ease: "Cubic.out", onComplete: () => t.destroy() });
}
