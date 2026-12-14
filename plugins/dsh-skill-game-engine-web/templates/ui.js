// Owns the UI kit: panels, buttons, bars, slots and toasts, all drawn from inventory art. Every text
// style comes from the game's art bible, so the HUD uses that game's font, ink, paper and type scale.
// A button without a handler throws, a target under 44 CSS px throws, and a missing art-bible token
// throws instead of falling back to a built-in look.
//
// Every button implements the same five states - default, hover, pressed, focus and disabled - and
// records its rectangle in scene.__hud so the runtime gate can measure it (probe.js hud()).
import Phaser from "phaser";

export const UI = { panel: "ui_panel", button: "ui_button", barFrame: "ui_bar_frame", barFill: "ui_bar_fill", slice: 24 };
/** The states every control implements, in the order the runtime gate lists them. */
export const BUTTON_STATES = ["default", "hover", "pressed", "focus", "disabled"];
/** Every interactive target is at least this many CSS px on both axes. */
export const MIN_TARGET_PX = 44;
const ROLES = ["caption", "body", "button", "toast", "title", "display"];
const HEX = /^#[0-9a-f]{6}$/i;
const FOCUS_RING_PX = 6; // how far the focus ring stands outside the control
const FOCUS_SCALE = 1.03; // the focused control grows a little, on top of the ring
const HOVER_SCALE = 1.05;
const PRESS_SCALE = 0.94;
const TWEEN_MS = { hover: 90, press: 60 };
const DISABLED_ALPHA = 0.45; // a disabled control sits in the 40-50% band
const KEY_GUARD_MS = 120; // one key press, one effect
let clickSound = null;
let hud = null;
let inkTint = 0xffffff;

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
  inkTint = Phaser.Display.Color.HexStringToColor(hud.ink).color;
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

/**
 * The per-scene HUD registry, reset when the scene shuts down so a restart cannot pile up stale rows.
 * probe.js hud() reads it; one row is { label, x, y, w, h, states } in page CSS pixels.
 */
function hudRegistry(scene) {
  if (!Array.isArray(scene.__hud)) {
    scene.__hud = [];
    scene.events.once("shutdown", () => {
      scene.__hud = [];
      scene.__hudKeys = false;
    });
  }
  return scene.__hud;
}

/** TAB and Shift+TAB move focus, ENTER or SPACE activates it: focus is the keyboard ring, not the pointer. */
function keyboardNav(scene) {
  if (scene.__hudKeys || !scene.input || !scene.input.keyboard) return;
  const keys = scene.input.keyboard;
  scene.__hudKeys = true;
  const captured = [
    keys.addKey(Phaser.Input.Keyboard.KeyCodes.TAB, true, false),
    keys.addKey(Phaser.Input.Keyboard.KeyCodes.ENTER, false, false),
    keys.addKey(Phaser.Input.Keyboard.KeyCodes.SPACE, false, false),
  ];
  const shift = keys.addKey(Phaser.Input.Keyboard.KeyCodes.SHIFT, false, false);
  const live = () => (scene.__hud || []).map((row) => row.node).filter((node) => node && !node.disabled);
  const step = (delta) => {
    const list = live();
    if (!list.length) return;
    const at = list.findIndex((node) => node.focused);
    const next = at === -1 ? 0 : (at + delta + list.length) % list.length;
    list.forEach((node, i) => node.setFocus(i === next));
  };
  const activateFocused = () => {
    const node = live().find((x) => x.focused);
    if (node) node.activate();
  };
  // One press, one effect: a held key repeats and the browser can deliver more than one event per press,
  // so a repeat flag and a short guard window collapse them. Focus moves and activation are separate.
  const guard = { tab: 0, enter: 0, space: 0 };
  const ready = (slot, event) => {
    if (event && event.repeat) return false;
    const now = scene.game.loop.time;
    if (now - guard[slot] < KEY_GUARD_MS) return false;
    guard[slot] = now;
    return true;
  };
  const onTab = (event) => {
    if (ready("tab", event)) step(shift.isDown ? -1 : 1);
  };
  const onActivate = (slot) => (event) => {
    if (ready(slot, event)) activateFocused();
  };
  const onEnter = onActivate("enter");
  const onSpace = onActivate("space");
  keys.addCapture([Phaser.Input.Keyboard.KeyCodes.TAB, Phaser.Input.Keyboard.KeyCodes.ENTER, Phaser.Input.Keyboard.KeyCodes.SPACE]);
  keys.on("keydown-TAB", onTab);
  keys.on("keydown-ENTER", onEnter);
  keys.on("keydown-SPACE", onSpace);
  scene.events.once("shutdown", () => {
    keys.off("keydown-TAB", onTab);
    keys.off("keydown-ENTER", onEnter);
    keys.off("keydown-SPACE", onSpace);
    keys.removeCapture([Phaser.Input.Keyboard.KeyCodes.TAB, Phaser.Input.Keyboard.KeyCodes.ENTER, Phaser.Input.Keyboard.KeyCodes.SPACE]);
    for (const key of [...captured, shift]) keys.removeKey(key);
  });
}

/** CSS px per game unit on each axis, or null before the canvas has a layout to measure. */
function cssScale(scene) {
  const rect = scene.game.canvas.getBoundingClientRect();
  const scale = scene.game.scale;
  if (!(rect.width > 0) || !(rect.height > 0) || !(scale.width > 0) || !(scale.height > 0)) return null;
  return { sx: rect.width / scale.width, sy: rect.height / scale.height };
}

/**
 * A control's game-unit box as page CSS pixels. The two sizes are different: Phaser's scale.width is
 * the game size in game units (ScaleManager#width returns gameSize.width, the config size), while the
 * canvas rectangle is the CSS display size, so the ratio between them is CSS px per game unit. A
 * 30-unit button on a 640x360 game shown in a 1280x720 canvas therefore measures 60 CSS px, not 30.
 * Measured per call, so a resized window reports the size the player is touching right now.
 */
export function hudRect(scene, node, w, h) {
  const rect = scene.game.canvas.getBoundingClientRect();
  const { sx, sy } = cssScale(scene) || { sx: 1, sy: 1 };
  const cam = scene.cameras.main;
  const bounds = node.getBounds();
  const px = (bounds.centerX - cam.scrollX * (node.scrollFactorX ?? 1) - cam.width / 2) * cam.zoom + cam.width / 2 + cam.x;
  const py = (bounds.centerY - cam.scrollY * (node.scrollFactorY ?? 1) - cam.height / 2) * cam.zoom + cam.height / 2 + cam.y;
  return { x: rect.left + px * sx, y: rect.top + py * sy, w: w * cam.zoom * sx, h: h * cam.zoom * sy };
}

/**
 * A declared control size as the CSS px a thumb actually hits, together with the unit it measured.
 * Before layout there is no rectangle, so the declared game units are the only measurement there is
 * and the caller says so rather than passing them off as CSS px.
 */
function targetSize(scene, w, h) {
  const placement = cssScale(scene);
  if (!placement) return { w: Number(w), h: Number(h), unit: "game px", sx: 1, sy: 1 };
  return { w: Number(w) * placement.sx, h: Number(h) * placement.sy, unit: "CSS px", sx: placement.sx, sy: placement.sy };
}

const roundPx = (value) => Math.round(value * 10) / 10;

/**
 * A nine-slice button with all five states. default, hover, pressed and focus are pointer or keyboard
 * driven; disabled dims the frame with the ink token and never fires the handler. The row it records
 * in scene.__hud carries the states it really implements, so the runtime gate measures the real thing.
 */
export function button(scene, x, y, label, onClick, { w = 220, h = 64, icon = null, size = "button", disabled = false } = {}) {
  if (typeof onClick !== "function") throw new Error(`button "${label}" has no handler`);
  // The floor is 44 CSS px, and game units stop being CSS px once the canvas is scaled: a 44-unit
  // control on a 0.5x canvas is 22 CSS px. So the size is measured the way hudRect() measures it,
  // and the message names the unit it really measured when the two differ.
  const sized = targetSize(scene, w, h);
  if (!(sized.w >= MIN_TARGET_PX) || !(sized.h >= MIN_TARGET_PX)) {
    const game = sized.unit === "CSS px" && (sized.sx !== 1 || sized.sy !== 1) ? ` (${w}x${h} game units)` : "";
    throw new Error(`button "${label}" is ${roundPx(sized.w)}x${roundPx(sized.h)} ${sized.unit}${game}; every interactive target is at least ${MIN_TARGET_PX} ${sized.unit} on both axes`);
  }
  const ring = scene.add.nineslice(0, 0, UI.panel, undefined, w + FOCUS_RING_PX * 2, h + FOCUS_RING_PX * 2, UI.slice, UI.slice, UI.slice, UI.slice);
  ring.setTint(inkTint).setVisible(false);
  const bg = scene.add.nineslice(0, 0, UI.button, undefined, w, h, UI.slice, UI.slice, UI.slice, UI.slice);
  const parts = [ring, bg];
  if (icon) parts.push(scene.add.image(-w / 2 + h / 2 + 4, 0, icon).setDisplaySize(h - 18, h - 18));
  const caption = text(scene, icon ? h / 4 : 0, 0, label, size);
  parts.push(caption);
  const c = scene.add.container(x, y, parts);
  c.disabled = false;
  c.focused = false;
  bg.setInteractive({ useHandCursor: true });
  bg.setData("label", label);
  const to = (scale, duration) => scene.tweens.add({ targets: c, scale, duration });
  const entry = { label: String(label), x: 0, y: 0, w, h, states: BUTTON_STATES.slice() };
  const place = () => Object.assign(entry, hudRect(scene, c, w, h));
  Object.defineProperty(entry, "node", { value: c });
  Object.defineProperty(entry, "place", { value: place });
  hudRegistry(scene).push(entry);
  keyboardNav(scene);
  place();

  c.setFocus = (flag = true) => {
    c.focused = !!flag && !c.disabled;
    ring.setVisible(c.focused);
    c.setScale(c.focused ? FOCUS_SCALE : 1);
    return c;
  };
  c.setDisabled = (flag = true) => {
    c.disabled = !!flag;
    if (c.disabled) {
      bg.disableInteractive();
      c.setFocus(false);
      c.setAlpha(DISABLED_ALPHA);
      bg.setTint(inkTint);
    } else {
      bg.setInteractive({ useHandCursor: true });
      c.setAlpha(1);
      bg.clearTint();
    }
    return c;
  };
  c.activate = () => {
    if (c.disabled) return;
    to(HOVER_SCALE, TWEEN_MS.press);
    if (clickSound && scene.cache.audio.exists(clickSound)) scene.sound.play(clickSound, { volume: 0.6 });
    onClick();
  };
  c.setCaption = (s) => {
    caption.setText(s);
    bg.setData("label", s);
    entry.label = String(s);
  };
  bg.on("pointerover", () => {
    if (c.disabled) return;
    c.setFocus(false); // the pointer never leaves a ring behind: focus belongs to the keyboard
    to(HOVER_SCALE, TWEEN_MS.hover);
  });
  bg.on("pointerout", () => {
    if (!c.disabled) to(1, TWEEN_MS.hover);
  });
  bg.on("pointerdown", () => {
    if (!c.disabled) to(PRESS_SCALE, TWEEN_MS.press);
  });
  bg.on("pointerup", () => c.activate());
  if (disabled) c.setDisabled(true);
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
  const t = text(scene, scene.scale.width / 2, 210, message, "toast", { font: "display", align: "center", wordWrap: { width: scene.scale.width * 0.9 } }).setDepth(1000);
  scene.tweens.add({ targets: t, y: 170, alpha: 0, delay: 900, duration: 500, onComplete: () => t.destroy() });
}

/** The number of a blow: it pops out big, settles, then floats away. A thick outline keeps it readable on any art. */
export function floatingNumber(scene, x, y, value, color = null, size = "toast") {
  const t = text(scene, x + Phaser.Math.Between(-16, 16), y, value, size, color ? { color } : {}).setDepth(900);
  const { ink, paper } = hudTokens();
  const px = parseFloat(t.style.fontSize);
  const bright = (hex) => Phaser.Display.Color.HexStringToColor(hex).v;
  const [light, dark] = bright(ink) > bright(paper) ? [ink, paper] : [paper, ink];
  t.setFontStyle("bold").setColor(color ?? light).setStroke(dark, Math.max(4, px * 0.24));
  t.setScale(0.4).setAngle(Phaser.Math.Between(-8, 8));
  scene.tweens.chain({
    targets: t,
    tweens: [
      { scale: 1.35, duration: 90, ease: "Back.out" },
      { scale: 1, duration: 110 },
      { y: y - 64, alpha: 0, delay: 180, duration: 520, ease: "Cubic.in" },
    ],
    onComplete: () => t.destroy(),
  });
}
