// Owns a living 2D character in a Phaser 4.2+ scene: its body, its shadow, and what a fight asks of it.
// The body is the sprite sheet Blender filmed (sprites.mjs), or a picture cut into a bending mesh (puppet.mjs).
// This file only says when and where.
//
//   preload:  loadPuppet(this, asset)                       asset.sprites = "public/sprites/<id>.json" (or asset.puppet)
//   create:   const hero = new PuppetBody(this, x, groundY, "char_x", { height: 190, faces: "right" })
//   play:     hero.walkTo(400)   hero.strike(foe, () => showDamage(), { skill: "whirl" })   foe.hurt()   foe.fall()
//             hero.cheer()   hero.act("pose:kneel")   for the story: any clip or pose the sheet has
//
// It is a Container whose origin is between the feet. setScale, setDepth, setAlpha and tweens work on it.
import Phaser from "phaser";
import { Puppet } from "./puppet.mjs";
import { Sprites, isSheet } from "./sprites.mjs";

const RUN_SPEED = 1700; // how fast a fighter dashes to its target, in game pixels a second at height 200
const HOLD = 0.1; // seconds the blow stays on its target before the fighter goes back
const WIDEST = 1.2; // a body is at most this much wider than the height asked for
const HIT_STOP = 0.055; // both bodies stand still this long when a blow lands; it makes the blow heavy
const FLASH = 0.6; // how much light a hit adds: 1 is all white
const FLASH_MS = 80;
const keyOf = (id) => `puppet:${id}`;
const web = (path) => path.replace(/^public\//, "");

/** Queues the body file and its texture. Call it for every asset of the inventory that has `sprites` or `puppet`. */
export function loadPuppet(scene, asset) {
  const body = asset.sprites ?? asset.puppet;
  scene.load.json(keyOf(asset.id), web(body));
  scene.load.image(keyOf(asset.id), web(body).replace(/\.json$/, ".png"));
}

export const hasPuppet = (scene, id) => scene.cache.json.exists(keyOf(id));

let born = 0;

export class PuppetBody extends Phaser.GameObjects.Container {
  constructor(scene, x, y, id, { height = 190, faces = "right" } = {}) {
    super(scene, x, y);
    const data = scene.cache.json.get(keyOf(id));
    if (!data) throw new Error(`puppet-body: ${id} has no loaded body; call loadPuppet() for it in preload()`);
    this.id = id;
    this.puppet = isSheet(data) ? new Sprites(data) : new Puppet(data, { seed: ++born });
    this.fit = Math.min(height / data.size[1], (height * WIDEST) / data.size[0]); // a wide beetle is not twice as big as a hero
    this.tall = data.size[1] * this.fit;
    this.wide = data.size[0] * this.fit;
    this.speed = 1; // the battle speed of the game; set it and every clip, dash and fall follows
    this.home = x;
    this.frozen = 0;
    this.blow = null;
    this.trip = null;
    this.was = { x, y };
    const texture = scene.textures.get(keyOf(id));
    if (!texture.has("shade")) texture.add("shade", 0, ...data.shade);
    if (!texture.has("trail")) texture.add("trail", 0, ...data.trail);
    if (isSheet(data)) data.frames.forEach((f, i) => texture.has(`f${i}`) || texture.add(`f${i}`, 0, ...f));
    this.shadow = scene.add.image(0, 0, keyOf(id), "shade").setDisplaySize(this.wide * 0.85, this.wide * 0.17);
    this.mesh = this.makeMesh(scene, id);
    this.add([this.shadow, this.mesh]);
    this.setSize(this.wide, this.tall);
    this.face(faces);
    this.tick = this.tick.bind(this);
    scene.add.existing(this);
    scene.events.on("update", this.tick);
    this.once("destroy", () => scene.events.off("update", this.tick));
    this.draw();
  }

  makeMesh(scene, id) {
    if (this.puppet.sheet) {
      const { anchor, frame } = this.puppet.data;
      const image = new Phaser.GameObjects.Image(scene, 0, 0, keyOf(id), this.puppet.frameName).setOrigin(anchor[0] / frame[0], anchor[1] / frame[1]);
      image.puppetOf = id; // the runtime gate finds the body by this name
      image.puppet = this.puppet;
      return image;
    }
    const { points, quads } = this.puppet;
    const pairs = [];
    const triangles = [];
    for (let i = 0; i < quads.length; i += 4) {
      const [a, b, c, d] = quads.slice(i, i + 4);
      pairs.push(a, b, c, 0, b, c, d, 0);
      triangles.push(a, b, c, 0, b, d, c, 0);
    }
    const mesh = new Phaser.GameObjects.Mesh2D(scene, 0, 0, keyOf(id), points, triangles, true); // true: v runs down, as in the sheet
    mesh.indicesOrdered = pairs; // two triangles as one quad, so all bodies go to the graphics card together
    mesh.useOrderedIndices = true;
    mesh.puppetOf = id; // the runtime gate finds the body by this name
    mesh.puppet = this.puppet;
    return mesh;
  }

  /** Turns the body to look "left" or "right", whatever way it was drawn. */
  face(side) {
    this.looks = side === "left" ? -1 : 1;
    this.turned = this.looks * this.puppet.fwd; // -1 when the picture is mirrored
    this.mesh.setScale(this.fit * this.turned, this.fit);
    return this;
  }

  /** Where the top of the head is now, for a health bar or a number. */
  get topY() {
    const up = this.puppet.sheet ? this.puppet.top * this.fit : this.tall * (1 + this.puppet.hover);
    return this.y - (up + 6) * this.scaleY;
  }

  get busy() {
    return !!this.blow;
  }

  idle() {
    this.puppet.play("idle");
    return this;
  }

  walk() {
    this.puppet.play("walk");
    return this;
  }

  cheer() {
    this.puppet.play("win");
    return this;
  }

  /** Plays any clip or pose the body has, for the story: "pose:kneel", "skill:whirl", "talk". It stays until the next one. */
  act(name) {
    if (!this.can(name)) throw new Error(`puppet-body: ${this.id} has no clip called ${name}`);
    this.puppet.play(name);
    return this;
  }

  can(name) {
    return this.puppet.sheet ? this.puppet.has(name) : ["idle", "walk", "win", "appear", "attack", "skill", "hurt", "fall"].includes(name);
  }

  /** Drops in from above with a squash, for a new fighter or a new hero in the team. */
  enter() {
    this.puppet.play("appear");
    return this;
  }

  /** Walks to x at the speed its own feet make, then stands. Never move a walking body with a tween: its feet slide. */
  walkTo(x, done, { pace = 1 } = {}) {
    this.trip = { x, done, pace };
    this.home = x;
    this.face(x < this.x ? "left" : "right");
    return this.walk();
  }

  /**
   * One blow: goes to the target (or sends something to it), hits, goes back. onHit runs at the moment of contact:
   * draw the number, move the health bar and play the sound there, never before.
   */
  strike(target, onHit = () => {}, { skill = false, shot } = {}) {
    this.finish();
    this.trip = null;
    this.face(target.x < this.x ? "left" : "right");
    const named = typeof skill === "string" && this.puppet.sheet && this.puppet.has(`skill:${skill}`);
    const name = named ? `skill:${skill}` : skill ? "skill" : "attack";
    const style = this.puppet.data.attack.how;
    const stays = this.puppet.ranged && style !== "whip";
    const reach = style === "whip" ? this.tall * 0.95 : (this.wide + target.wide) * 0.36;
    const goal = stays ? this.x : target.x - this.looks * reach;
    const far = Math.abs(goal - this.x);
    const run = far < 12 ? 0 : Phaser.Math.Clamp(far / (RUN_SPEED * Math.sqrt(this.tall / 200)), 0.12, 0.32);
    this.blow = { name, target, onHit, stays, shot: shot ?? this.puppet.data.attack.shot, from: this.x, goal, run, t: 0, told: false, stage: run ? "go" : "hit" };
    this.level = this.depth;
    this.setDepth(this.level + 1);
    if (run) this.walk();
    else this.puppet.play(name);
    return this;
  }

  /** Ends a blow at once; its onHit still runs, so no damage is ever lost. */
  finish() {
    const b = this.blow;
    if (!b) return;
    this.blow = null;
    this.setDepth(this.level);
    this.idle();
    if (!b.told) b.onHit();
  }

  hurt({ strong = false } = {}) {
    this.flash();
    if (!this.blow && !this.down) this.puppet.play("hurt", { power: strong ? 1.5 : 1 });
    return this;
  }

  /** Throws the body on its back, then fades it out. */
  fall(done) {
    this.finish();
    this.down = true;
    this.trip = null;
    const seconds = this.puppet.play("fall") / this.speed;
    this.scene.tweens.add({ targets: this, alpha: 0, delay: seconds * 1000 + 250 / this.speed, duration: 350 / this.speed, onComplete: () => done?.() });
    return this;
  }

  /** Lights the body up without hiding its face. */
  flash(light = FLASH) {
    const level = Math.round(255 * light);
    this.mesh.setTint(Phaser.Display.Color.GetColor(level, level, level)).setTintMode(Phaser.TintModes.ADD);
    this.scene.time.delayedCall(FLASH_MS, () => this.mesh.active && this.mesh.clearTint());
    return this;
  }

  /** Stands still for a moment. */
  stop(seconds) {
    this.frozen = Math.max(this.frozen, seconds);
    return this;
  }

  tick(_time, ms) {
    let dt = Math.min(ms / 1000, 0.1);
    if (this.frozen > 0) {
      this.frozen -= dt;
      if (this.frozen > 0) return;
      dt = -this.frozen;
    }
    dt *= this.speed;
    if (this.trip) this.goOn(dt);
    if (this.blow) this.fight(dt);
    if (!this.active) return; // an onHit may have taken this body away
    const { puppet } = this;
    puppet.drag.x = ((this.x - this.was.x) / Math.max(dt, 1e-4) / this.fit) * this.turned * 0.5;
    this.was.x = this.x;
    for (const what of puppet.step(dt)) {
      if (what === "hit") this.land();
      else if (what === "land") this.emit("land", this);
    }
    this.draw();
  }

  goOn(dt) {
    const { x, done, pace } = this.trip;
    const step = this.puppet.pace * this.fit * pace * dt;
    if (Math.abs(x - this.x) > step) {
      this.x += Math.sign(x - this.x) * step;
      return;
    }
    this.x = x;
    this.trip = null;
    this.idle();
    done?.(this);
  }

  fight(dt) {
    const b = this.blow;
    b.t += dt;
    if (b.stage === "go") {
      const k = Math.min(1, b.t / b.run);
      this.x = b.from + (b.goal - b.from) * k * k * (3 - 2 * k);
      if (k < 1) return;
      Object.assign(b, { stage: "hit", t: 0 });
      this.idle();
      this.puppet.play(b.name);
    } else if (b.stage === "hold" && b.t > HOLD && !b.stays) {
      Object.assign(b, { stage: "back", t: 0, from: this.x, run: Phaser.Math.Clamp(Math.abs(this.home - this.x) / 1500, 0.12, 0.3) });
    } else if (b.stage === "back") {
      const k = Math.min(1, b.t / b.run);
      this.x = b.from + (this.home - b.from) * k * k * (3 - 2 * k);
      if (k === 1) this.end();
    } else if (b.stage === "hold" && b.stays && b.t > 0.35) this.end();
  }

  end() {
    this.blow = null;
    this.setDepth(this.level);
    this.idle();
  }

  /** The moment of the blow: it lands now, or what was thrown leaves now. */
  land() {
    const b = this.blow;
    if (!b || b.told) return;
    if (b.stays) this.throw(b);
    else this.contact(b);
    Object.assign(b, { stage: "hold", t: 0 });
  }

  contact(b) {
    b.told = true;
    this.stop(HIT_STOP / this.speed);
    b.target.stop?.(HIT_STOP / this.speed);
    b.onHit();
  }

  throw(b) {
    b.told = true;
    const hand = this.puppet.tip(this.puppet.weapon ?? this.puppet.striker);
    const x = this.x + hand[0] * this.fit * this.turned;
    const y = this.y + hand[1] * this.fit;
    const to = { x: b.target.x, y: b.target.y - (b.target.tall ?? 100) * 0.45 };
    const drawn = b.shot && this.scene.textures.exists(b.shot);
    const shot = drawn ? this.scene.add.image(x, y, b.shot) : this.scene.add.image(x, y, keyOf(this.id), "trail").setBlendMode(Phaser.BlendModes.ADD);
    const size = this.tall * (drawn ? 0.28 : 0.22);
    shot.setDisplaySize(drawn ? (size * shot.width) / shot.height : size * 2.6, size).setDepth(this.level + 2).setRotation(Math.atan2(to.y - y, to.x - x));
    const ms = (Phaser.Math.Clamp(Math.hypot(to.x - x, to.y - y) / 1500, 0.1, 0.4) * 1000) / this.speed;
    this.scene.tweens.add({
      targets: shot, ...to, duration: ms, ease: "Quad.in",
      onComplete: () => {
        shot.destroy();
        b.target.stop?.(HIT_STOP / this.speed);
        b.onHit();
      },
    });
  }

  draw() {
    const { puppet, shadow } = this;
    if (puppet.sheet && this.mesh.frame.name !== puppet.frameName) this.mesh.setFrame(puppet.frameName);
    const high = Math.max(0, -puppet.root.y / puppet.height); // the higher it is, the smaller and paler its shadow
    shadow.setPosition(puppet.middle * this.fit * this.turned, 0).setAlpha(1 - Math.min(0.6, high));
    shadow.setDisplaySize(this.wide * 0.85 * (1 - Math.min(0.45, high)), this.wide * 0.17 * (1 - Math.min(0.45, high)));
  }
}
