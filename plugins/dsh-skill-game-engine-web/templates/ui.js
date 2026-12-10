// Owns the UI kit: panels, buttons, bars, slots and toasts, all drawn from inventory art. A button
// without a handler throws, so a dead button cannot be built.
import Phaser from "phaser";

export const UI = { panel: "ui_panel", button: "ui_button", barFrame: "ui_bar_frame", barFill: "ui_bar_fill", slice: 24 };
let clickSound = null;

/** The sfx asset every button plays on release; it stays silent until the key is loaded. */
export function setClickSound(key) {
  clickSound = key;
}

export const FONT = { fontFamily: "Trebuchet MS, Verdana, sans-serif", color: "#fff6e0", stroke: "#2b1a0e", strokeThickness: 5 };

export function text(scene, x, y, value, size = 24, extra = {}) {
  return scene.add.text(x, y, value, { ...FONT, fontSize: `${size}px`, ...extra }).setOrigin(0.5);
}

export function panel(scene, x, y, w, h, key = UI.panel) {
  return scene.add.nineslice(x, y, key, undefined, w, h, UI.slice, UI.slice, UI.slice, UI.slice);
}

export function button(scene, x, y, label, onClick, { w = 220, h = 64, icon = null, size = 24 } = {}) {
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
  const t = text(scene, 640, 150, message, 30).setDepth(1000);
  scene.tweens.add({ targets: t, y: 110, alpha: 0, delay: 900, duration: 500, onComplete: () => t.destroy() });
}

export function floatingNumber(scene, x, y, value, color = "#ffffff", size = 30) {
  const t = text(scene, x, y, value, size, { color }).setDepth(900);
  scene.tweens.add({ targets: t, y: y - 70, alpha: 0, duration: 800, ease: "Cubic.out", onComplete: () => t.destroy() });
}
