// Fixture harness for the shipped UI kit. It mounts templates/ui.js on a stub Phaser scene so the
// real module is exercised: build.mjs copies templates/ui.js into the page byte for byte, and this
// file supplies only the objects the kit calls. Never a second ui.js, never a re-implemented rule.
//
// Two entry points:
//   mount({ kind: "kit" | "kitfail" }, canvas)      - the real button(), its states, its throw, its disabled path
//   mount({ kind: "scaled", ... }, canvas)          - the kit's own hudRect() for a scaled canvas

import { BUTTON_STATES, button, hudRect, setArtBible } from "./ui.js";

export const ART_BIBLE = {
  fonts: { body: "Cinzel, serif", display: "Cinzel Decorative, serif" },
  typeScale: { caption: 14, body: 18, button: 22, toast: 20, title: 34, display: 48 },
  ink: "#120c18",
  paper: "#f4e9d8",
};

/** One stub display object: only the methods ui.js calls, each returning the object like Phaser does. */
function part(kind) {
  const o = {
    kind,
    x: 0,
    y: 0,
    scaleX: 1,
    scaleY: 1,
    alpha: 1,
    visible: true,
    text: "",
    data: {},
    input: { enabled: false },
    handlers: {},
    setTint() {
      return o;
    },
    clearTint() {
      return o;
    },
    setVisible(flag) {
      o.visible = !!flag;
      return o;
    },
    setAlpha(value) {
      o.alpha = value;
      return o;
    },
    setScale(value) {
      o.scaleX = value;
      o.scaleY = value;
      return o;
    },
    setInteractive() {
      o.input = { enabled: true };
      return o;
    },
    disableInteractive() {
      o.input = { enabled: false };
      return o;
    },
    setData(key, value) {
      o.data[key] = value;
      return o;
    },
    getData(key) {
      return o.data[key];
    },
    setOrigin() {
      return o;
    },
    setText(value) {
      o.text = value;
      return o;
    },
    setDisplaySize() {
      return o;
    },
    setDepth() {
      return o;
    },
    setPosition(x, y) {
      o.x = x;
      o.y = y;
      return o;
    },
    on(event, fn) {
      (o.handlers[event] = o.handlers[event] || []).push(fn);
      return o;
    },
    fire(event) {
      for (const fn of o.handlers[event] || []) fn();
      return o;
    },
  };
  return o;
}

function container(x, y, list) {
  const c = part("container");
  c.x = x;
  c.y = y;
  c.list = list;
  c.scrollFactorX = 1;
  c.scrollFactorY = 1;
  c.getBounds = () => ({ centerX: c.x, centerY: c.y, width: 0, height: 0 });
  return c;
}

/** The stub scene: one camera at the game size, the page's real canvas, and the objects the kit asks for. */
export function stubScene(canvas, gameW, gameH) {
  const scene = {
    events: { once() {}, on() {} },
    cameras: { main: { scrollX: 0, scrollY: 0, zoom: 1, width: gameW, height: gameH, x: 0, y: 0 } },
    game: { canvas, scale: { width: gameW, height: gameH } },
    add: {
      nineslice: () => part("nineslice"),
      image: () => part("image"),
      text: () => part("text"),
      container: (x, y, list) => container(x, y, list),
    },
    tweens: { add: () => ({}) },
    input: { keyboard: { addKey: () => ({ isDown: false }), addCapture() {}, removeCapture() {}, removeKey() {}, on() {}, off() {} } },
    registry: { set() {}, get() {} },
    cache: { audio: { exists: () => false } },
    sound: { play() {} },
  };
  return scene;
}

/** A scaled control: the declared box is in game units, and hudRect() turns it into page CSS px. */
export function scaledControl(options) {
  const world = {
    game: { canvas: options.canvas, scale: { width: options.gameW, height: options.gameH } },
    cameras: { main: { scrollX: 0, scrollY: 0, zoom: 1, width: options.gameW, height: options.gameH, x: 0, y: 0 } },
  };
  const node = { scrollFactorX: 1, scrollFactorY: 1, getBounds: () => ({ centerX: options.gx, centerY: options.gy }) };
  const row = { label: options.label, x: 0, y: 0, w: options.gw, h: options.gh, states: BUTTON_STATES.slice() };
  row.place = () => Object.assign(row, hudRect(world, node, options.gw, options.gh));
  row.place();
  return row;
}

/**
 * Mounts the real kit and asserts the three facts the fixture suite pins:
 * five states with the right names, a control under 44 px throws, a disabled control never fires.
 * A failed fact is a console.error, which the runtime gate reports as R01, so it cannot pass.
 */
export function mountKit(canvas, spec) {
  const scene = stubScene(canvas, spec.gameW, spec.gameH);
  setArtBible(ART_BIBLE);
  const facts = [];
  const check = (name, ok, detail) => {
    facts.push({ name, ok, detail });
    if (!ok) console.error(`kit assertion failed: ${name} - ${detail}`);
    return ok;
  };
  let clicks = 0;
  const control = button(scene, spec.x, spec.y, spec.label, () => { clicks++; }, { w: spec.w, h: spec.h, disabled: true });
  const row = scene.__hud[0];
  const wanted = ["default", "hover", "pressed", "focus", "disabled"];
  check("five states registered with the right names", row.states.join(",") === wanted.join(","), `registered ${row.states.join("/")}`);
  check("BUTTON_STATES is the five the gate requires", BUTTON_STATES.join(",") === wanted.join(","), `exported ${BUTTON_STATES.join("/")}`);
  // The kitfail case inverts this one expectation, so the suite proves a failed fact reaches the gate.
  const wantedCount = spec.invertStateCount ? wanted.length - 1 : wanted.length;
  check("the registered state count", row.states.length === wantedCount, `${row.states.length} states, expected ${wantedCount}`);
  let thrown = null;
  try {
    button(scene, 90, 90, "Tiny", () => {}, { w: 30, h: 30 });
  } catch (e) {
    thrown = e;
  }
  check("a control under 44 px throws", thrown instanceof Error && /44/.test(thrown.message), thrown ? thrown.message : "no throw");
  // Before the canvas has a layout there is no rectangle to measure, so the floor falls back to the
  // declared game units and the message says so instead of passing them off as CSS px.
  let noLayout = null;
  try {
    button(stubScene(document.createElement("canvas"), 1280, 720), 90, 90, "Early", () => {}, { w: 30, h: 30 });
  } catch (e) {
    noLayout = e;
  }
  check("before layout the floor falls back to game units", noLayout instanceof Error && /game px/.test(noLayout.message), noLayout ? noLayout.message : "no throw");
  const before = clicks;
  control.activate();
  row.node.list[1].fire("pointerup");
  const disabledFired = clicks - before;
  check("a disabled control does not fire its handler", disabledFired === 0, `handler ran ${disabledFired} time(s)`);
  control.setDisabled(false);
  control.activate();
  check("re-enabling lets it fire once", clicks - before === 1, `handler ran ${clicks - before} time(s)`);
  return { row, facts };
}

export function mount(spec, canvas) {
  if (spec.kind === "scaled" || spec.kind === "scaled-button") return mountScaled(canvas, spec);
  const kit = mountKit(canvas, spec);
  return { row: kit.row, state: { kind: spec.kind, facts: kit.facts, box: { x: kit.row.x, y: kit.row.y, w: kit.row.w, h: kit.row.h } } };
}

const roundPx = (value) => Math.round(value * 10) / 10;

/**
 * The kit on a scaled canvas. Two facts, and which one a case proves depends on its kind:
 * a control whose game units are at the floor is under 44 CSS px at 0.5x and must be refused by
 * button(); a 30-unit control is 60 CSS px at 2x and must be built by button(). The measured row is
 * returned either way, so the runtime gate judges the same control the kit just measured.
 */
export function mountScaled(canvas, spec) {
  setArtBible(ART_BIBLE);
  const facts = [];
  const check = (name, ok, detail) => {
    facts.push({ name, ok, detail });
    if (!ok) console.error(`kit assertion failed: ${name} - ${detail}`);
    return ok;
  };
  const rect = canvas.getBoundingClientRect();
  const sx = rect.width / spec.gameW;
  const sy = rect.height / spec.gameH;
  if (spec.floorUnits) {
    const want = roundPx(spec.floorUnits * sx);
    let thrown = null;
    try {
      button(stubScene(canvas, spec.gameW, spec.gameH), 90, 90, "Floor", () => {}, { w: spec.floorUnits, h: spec.floorUnits });
    } catch (e) {
      thrown = e;
    }
    const message = thrown instanceof Error ? thrown.message : "no throw";
    check(`a ${spec.floorUnits}-game-unit control is ${want}x${want} CSS px here, so the kit refuses it`, thrown instanceof Error && message.includes(`${want}x${want} CSS px`), message);
  }
  if (spec.kind === "scaled-button") {
    const scene = stubScene(canvas, spec.gameW, spec.gameH);
    let control = null;
    let failure = null;
    try {
      control = button(scene, spec.cx, spec.cy, spec.label, () => {}, { w: spec.units, h: spec.units });
    } catch (e) {
      failure = e;
    }
    const want = roundPx(spec.units * sx);
    check(`a ${spec.units}-game-unit control is ${want}x${want} CSS px here, so the kit accepts it`, !!control, failure ? failure.message : "accepted");
    if (control) return { row: scene.__hud[0], state: { kind: spec.kind, facts, box: { x: scene.__hud[0].x, y: scene.__hud[0].y, w: scene.__hud[0].w, h: scene.__hud[0].h } } };
  }
  const row = scaledControl({ canvas, gameW: spec.gameW, gameH: spec.gameH, gw: spec.gw || spec.units, gh: spec.gh || spec.units, gx: spec.gx ?? spec.cx, gy: spec.gy ?? spec.cy, label: spec.label });
  return { row, state: { kind: spec.kind, facts, box: { x: row.x, y: row.y, w: row.w, h: row.h } } };
}
