// Owns how a character filmed in Blender moves in a 2D game: which frame of its sheet shows now, when its blow lands,
// when it lands from a jump. No engine and no clock of its own, so the game, the motion board and the gate all run it.
// It answers the same questions as Puppet, so PuppetBody runs either one.
//
//   const s = new Sprites(data);           data: what render_sprites.py wrote
//   s.play("attack"); s.step(dt);          returns what happened: "hit" when a blow lands, "end", "land"
//   s.frame                                the frame of the sheet to show; its feet are at data.anchor
//
// "Forward" is right: render_sprites.py films every character looking right, and the body mirrors it.

const SHEET_LOOPS = new Set(["idle", "walk", "run", "win"]);
const SHEET_RANGED = new Set(["shot", "cast", "shoot", "whip"]);
const SHEET_STAYS = (name) => name === "fall" || name.startsWith("pose:");
const SHEET_STAND_IN = { run: "walk", win: "idle", appear: "idle" }; // a clip the model was not given plays the nearest one

export const isSheet = (data) => data?.tool === "render_sprites.py";

export class Sprites {
  constructor(data) {
    if (!isSheet(data)) throw new Error("sprites: this file was not written by render_sprites.py");
    this.data = data;
    this.sheet = true;
    this.fwd = 1;
    this.height = data.size[1];
    this.hover = 0;
    this.base = { name: "idle", t: 0 };
    this.act = null;
    this.root = { x: 0, y: 0, turn: 0, sx: 0, sy: 0 };
    this.drag = { x: 0, y: 0 };
    this.middle = 0;
    this.weapon = null;
    this.striker = null;
    this.frame = data.standing;
    // The runtime gate measures bodies by their bones; for a sheet the frame on screen is the one that turns.
    this.bones = [{ i: 0, of: -1, id: "sheet" }, { i: 1, of: 0, id: "frame" }];
    this.turns = [0, this.frame];
  }

  get ranged() {
    return SHEET_RANGED.has(this.data.attack?.how);
  }

  /** How fast the feet walk, in sheet pixels a second. Carry the body at this speed and no foot slides. */
  get pace() {
    return this.data.anims.walk.pace ?? this.height * 0.42;
  }

  /** How far the top of the head is above the feet now, in sheet pixels. */
  get top() {
    return this.data.top[this.frame];
  }

  get frameName() {
    return `f${this.frame}`;
  }

  /** Every clip and pose this character has: idle, walk, attack, skill:<name>, pose:<name>, ... */
  get names() {
    return Object.keys(this.data.anims);
  }

  has(name) {
    return !!this.find(name);
  }

  find(name) {
    const { anims } = this.data;
    if (anims[name]) return name;
    if (name === "skill") return Object.keys(anims).find((k) => k.startsWith("skill:")) ?? "attack";
    if (SHEET_STAND_IN[name] && anims[SHEET_STAND_IN[name]]) return SHEET_STAND_IN[name];
    return null;
  }

  /** "idle", "walk", "run" and "win" go on until another one comes. The rest run once. Returns their seconds. */
  play(name, { speed = 1 } = {}) {
    const key = this.find(name);
    if (!key) throw new Error(`sprites: ${this.data.id} has no clip called ${name}; it has ${this.names.join(", ")}`);
    const a = this.data.anims[key];
    if (a.loop || SHEET_LOOPS.has(key)) {
      this.act = null;
      if (this.base.name !== key) this.base = { name: key, t: 0 };
      this.show();
      return 0;
    }
    this.act = { name: key, a, t: 0, speed, told: false, landed: false, over: false };
    this.show();
    return a.frames.length / a.fps / speed;
  }

  /** Seconds from the start of a blow until it lands. */
  hitTime(name = "attack", speed = 1) {
    const a = this.data.anims[this.find(name)];
    return (a.hit ?? 0) / a.fps / speed;
  }

  step(dt) {
    const out = [];
    this.base.t += dt;
    const act = this.act;
    if (act) {
      act.t += dt * act.speed;
      const { a } = act;
      if (a.hit != null && !act.told && act.t >= a.hit / a.fps) {
        act.told = true;
        out.push("hit");
      }
      if (a.land != null && !act.landed && act.t >= a.land / a.fps) {
        act.landed = true;
        out.push("land");
      }
      if (act.t >= a.frames.length / a.fps && !act.over) {
        act.over = true;
        out.push("end");
        if (!SHEET_STAYS(act.name)) this.act = null;
      }
    }
    this.show();
    return out;
  }

  show() {
    const act = this.act;
    if (act) {
      const { frames, fps } = act.a;
      this.frame = frames[Math.min(frames.length - 1, Math.floor(act.t * fps))];
    } else {
      const a = this.data.anims[this.base.name];
      this.frame = a.frames[Math.floor(this.base.t * a.fps) % a.frames.length];
    }
    this.turns[1] = this.frame;
    this.root.y = -(this.data.lift[this.frame] ?? 0);
  }

  /** Where the striking hand is at the moment of the blow, from the feet, y down. */
  tip() {
    const a = this.act?.a ?? this.data.anims.attack;
    return a.hand ?? [this.height * 0.3, -this.height * 0.55];
  }
}
