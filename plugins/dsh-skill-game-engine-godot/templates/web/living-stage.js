// Owns the living 3D stage under the page: loads the exported Godot game, tells it what happened, hears when it has been
// seen, and says where everybody stands, so the page can hang its bars and numbers on them. No rules live here.
//
//   import { stage } from "./living-stage.js";
//   await stage.start(game.canvas.parentElement);          the exported game is in public/stage/
//   stage.send({ do: "battle", allies: [{ uid, id }], foes: [{ uid, id }] });      id is a name in cast of design.json
//   stage.send({ do: "events", events });                  attack, skill, damage, heal, shield, buff, death, wave, end
//   const off = stage.on((event) => {});                   when that event has been seen on screen
//   stage.state                                            { ready, mode, busy, fps, units: [{ uid, who, x, y, foot, moved }] }
const bridge = (window.livingStage = window.livingStage ?? {});
const hearers = new Set();
let canvas = null;
let begun = null;
let raw = null;
let state = { ready: false, busy: true, units: [] };

bridge.shown = (json) => {
  for (const e of JSON.parse(json)) for (const f of [...hearers]) f(e);
};

const loadScript = (src) =>
  new Promise((ok, no) => {
    const s = Object.assign(document.createElement("script"), { src, onload: ok, onerror: () => no(new Error(`${src} is missing: export the Godot preset "Web" to public/stage/index.html`)) });
    document.head.append(s);
  });

async function begin(above, path) {
  canvas = Object.assign(document.createElement("canvas"), { id: "living-stage" });
  Object.assign(canvas.style, { position: "fixed", inset: "0", zIndex: "0", pointerEvents: "none", visibility: "hidden" });
  document.body.prepend(canvas);
  if (above) Object.assign(above.style, { position: "relative", zIndex: "1" });
  await loadScript(`${path}index.js`);
  const Engine = globalThis.Engine;
  if (!Engine.isWebGLAvailable(2)) throw new Error("this browser has no WebGL 2, which the 3D stage needs");
  await new Engine({ canvas, executable: `${path}index`, mainPack: `${path}index.pck`, canvasResizePolicy: 2, focusCanvas: false, args: [] }).startGame();
  while (!stage.state.ready) await new Promise((r) => setTimeout(r, 50));
}

export const stage = {
  /** Loads the 3D stage once; `above` is the element that holds the game's own canvas. */
  start: (above, path = "stage/") => (begun ??= begin(above, path)),
  /** Sends a command. Any command that shows something also makes the stage visible. */
  send(command) {
    canvas.style.visibility = command.do === "rest" ? "hidden" : "visible";
    bridge.send(JSON.stringify(command));
  },
  on(hear) {
    hearers.add(hear);
    return () => hearers.delete(hear);
  },
  get state() {
    if (bridge.state && bridge.state !== raw) state = JSON.parse((raw = bridge.state));
    return state;
  },
  unit: (uid) => stage.state.units.find((u) => u.uid === uid),
  /** A place on the stage (0..1) in the coordinates of a Phaser game that lies over it. */
  toGame(game, x, y) {
    const box = game.canvas.getBoundingClientRect();
    return { x: ((x * window.innerWidth - box.left) * game.scale.width) / box.width, y: ((y * window.innerHeight - box.top) * game.scale.height) / box.height };
  },
};
