// The hub and the battle with living 2D characters (bones inside the owner's own pictures). The core still decides
// every hit; a number, a health bar and a sound are shown only when the blow is seen to land.
// Used when the characters of the inventory have `puppet`; see the skill game-living-2d. It lays itself out for a wide
// or a tall screen, on the ground line of Battle.js.
import Phaser from "phaser";
import { idx, save } from "../state.js";
import { bar, floatingNumber } from "../ui.js";
import { PuppetBody, hasPuppet } from "../puppet-body.js";
import { Hub } from "./Hub.js";
import { GROUND, WORLD_W, battleSceneFor, makeBattleScene } from "./Battle.js";
import { SCREEN, content, drawLayers, driftingSky, embers, own, sfx, skillSound, sway } from "./common.js";

const TALL = 190; // a fighter's height; a boss is BOSS times that
const BOSS = 1.75;
const PET = 92;
const ROWS = [26, -14, 40, 2]; // who stands nearer, so a team of four stays readable
const BAR = { w: 100, h: 14 };
const FALL_WAIT = 900; // a fallen wave is seen to fall before the next one comes

/** The actors of this scene's inventory that nobody placed yet: they live at the edge of it too. */
function bystanders(scene, shown, y, across = [0.28, 0.73], width = SCREEN.w) {
  const actors = content.scenes.find((s) => s.id === scene.scene.key)?.actors ?? [];
  return actors.filter((id) => !shown.has(id)).map((id, i) => {
    const x = width * across[i % 2];
    if (hasPuppet(scene, id)) return new PuppetBody(scene, x, y, id, { height: 150, faces: i % 2 ? "left" : "right" });
    const prop = scene.add.image(x, y, id).setOrigin(0.5, 1);
    return prop.setScale(140 / prop.height);
  });
}

export class PuppetHub extends Hub {
  drawWorld() {
    const { width, height } = this.scale;
    const ground = height * (SCREEN.tall ? 0.73 : 0.88);
    const layers = drawLayers(this, { ground });
    sway(this, layers);
    this.clouds = driftingSky(this, layers[0]);
    this.cast = this.add.layer(); // sorted by who stands nearer; the HUD stays above all of them
    const s = save(this);
    const cast = [...s.team.map((id) => [idx.heroes.get(id).art, TALL * 0.95]), ...s.pets.slice(0, 2).map((id) => [idx.pets.get(id).art, PET])];
    cast.forEach(([art, tall], i) => {
      const y = ground + ROWS[i % ROWS.length];
      const body = new PuppetBody(this, width * (0.15 + 0.14 * i), y, art, { height: tall }).setDepth(y);
      this.cast.add(body);
      this.stroll(body);
    });
    this.cast.add(bystanders(this, new Set(cast.map(([art]) => art)), height * (SCREEN.tall ? 0.79 : 0.98)).map((b) => b.setDepth(height)));
    embers(this, height * 0.95);
  }

  /** Walks somewhere, stands a while or shows off, and goes on. */
  stroll(body) {
    body.walkTo(Phaser.Math.Between(this.scale.width * 0.12, this.scale.width * 0.88), () => {
      if (Math.random() < 0.3) body.cheer();
      this.time.delayedCall(Phaser.Math.Between(900, 2600), () => body.active && this.stroll(body));
    });
  }
}

export const makePuppetBattle = (key) =>
  class PuppetBattle extends makeBattleScene(key) {
    drawWorld() {
      super.drawWorld();
      this.cast = this.add.layer(); // sorted by who stands nearer; bars, numbers and the HUD stay above all of them
      if (this.sparks) this.children.bringToTop(this.sparks);
    }

    /** The first stands in front, the others behind and a little up or down. */
    place(i, foe) {
      const off = SCREEN.w * (0.13 + (SCREEN.tall ? 0.095 : 0.087) * i);
      return { x: WORLD_W / 2 + (foe ? off : -off), y: GROUND + ROWS[i % ROWS.length] };
    }

    enterFighters(s) {
      this.waiting = []; // what must not be shown before the blows on their way have landed
      this.hold = false;
      for (const b of this.idleActors ?? []) b.destroy();
      const snap = this.battle.snapshot();
      snap.allies.forEach((u, i) => this.spawn(u, i, false));
      snap.enemies.forEach((u, i) => this.spawn(u, i, true));
      this.pets = s.pets.slice(0, 2).map((id, i) => new PuppetBody(this, this.place(2 * i, false).x + 30, GROUND + 78, idx.pets.get(id).art, { height: PET }).setDepth(GROUND + 78));
      this.cast.add(this.pets);
      const shown = new Set([...this.units.values()].map((u) => u.art));
      // a foe of another stage does not stand about in this one; only a visit out of order (the runtime gate) sees them
      if (battleSceneFor(this.stageId) === this.scene.key) content.assets.filter((a) => a.kind === "enemy" || a.kind === "boss").forEach((a) => shown.add(a.id));
      // a tall screen has room below the fight; on a wide one they stand behind everybody, at the edges
      const below = SCREEN.tall;
      const aside = below ? bystanders(this, shown, GROUND + (this.scale.height - GROUND) * 0.6) : bystanders(this, shown, GROUND - 30, [0.05, 0.95], WORLD_W);
      this.idleActors = aside.map((b) => b.setDepth(below ? GROUND + 90 : 0));
      this.cast.add(this.idleActors);
    }

    /** Everyone walks in from their own side of the screen. */
    spawn(unit, i, foe) {
      const boss = idx.enemies.get(unit.id)?.boss;
      const { x, y } = this.place(i, foe);
      const faces = foe ? "left" : "right";
      const body = new PuppetBody(this, x + (foe ? 1 : -1) * this.scale.width * 0.5, y, unit.art, { height: TALL * (boss ? BOSS : 1), faces }).setDepth(y);
      this.cast.add(body);
      body.walkTo(x, () => body.face(faces), { pace: 3.2 });
      this.units.set(unit.uid, { uid: unit.uid, art: unit.art, body, hp: bar(this, x, 0, BAR.w, BAR.h, unit.hp / unit.maxHp) });
    }

    removeUnit(u) {
      u.body.destroy();
      u.hp.destroy();
    }

    update(_t, delta) {
      if (this.clouds) this.clouds.tilePositionX += delta * 0.01;
      if (!this.battle || !this.waiting) return;
      const speed = this.registry.get("speed");
      let moving = false;
      let entering = false; // the rules wait until both sides stand in their places
      for (const u of this.units.values()) {
        u.body.speed = speed;
        if (u.gone) continue;
        entering ||= !!u.body.trip;
        moving ||= u.body.busy;
        u.hp.setPosition(u.body.x - BAR.w / 2, u.body.topY - 20);
      }
      for (const p of this.pets) p.speed = speed;
      if (this.waiting.length && !moving) this.waiting.shift()();
      if (this.battle.done || this.waiting.length || this.hold || entering) return;
      const events = this.battle.step((delta / 1000) * speed);
      if (events.length) this.show(events);
    }

    /** Gives every blow what it does, so the number comes out of the hit and not out of the clock. */
    show(events) {
      const snap = this.battle.snapshot();
      const left = new Map([...snap.allies, ...snap.enemies].map((u) => [u.uid, u.hp / u.maxHp]));
      const blows = [];
      for (const e of events) {
        if (e.type === "attack" || e.type === "skill") blows.push({ e, does: [] });
        else if (e.type === "wave") e.wave > 1 && this.waiting.push(() => this.nextWave(snap.enemies));
        else if (e.type === "end") this.waiting.push(() => this.closing(e.won));
        else if (blows.length) blows[blows.length - 1].does.push({ ...e, left: left.get(e.target) });
        else this.play({ ...e, left: left.get(e.target) });
      }
      for (const { e, does } of blows) {
        const src = this.units.get(e.source);
        const dst = this.units.get(does.find((d) => d.type === "damage")?.target ?? e.target);
        const land = () => does.forEach((d) => this.play(d));
        if (!src || src.gone) {
          land();
          continue;
        }
        if (e.type === "skill") this.announce(src, e.skill);
        else own(this, src.art, "swing", 0.5);
        if (dst && !dst.gone && dst !== src) src.body.strike(dst.body, land, { skill: e.type === "skill" });
        else {
          src.body.puppet.play("skill"); // a healing or a shield has nobody to run to
          this.time.delayedCall((src.body.puppet.hitTime("skill") * 1000) / src.body.speed, land);
        }
      }
    }

    announce(src, id) {
      skillSound(this, id);
      const icon = this.add.image(src.body.x, src.body.topY - 60, idx.skills.get(id).icon).setDisplaySize(56, 56);
      this.tweens.add({ targets: icon, y: icon.y - 30, alpha: 0, duration: 700, onComplete: () => icon.destroy() });
    }

    /** One result, at the moment the blow lands. */
    play(e) {
      const u = this.units.get(e.target);
      if (!u || u.gone) return;
      const { body } = u;
      if (e.type === "death") {
        u.gone = true;
        u.hp.destroy();
        own(this, u.art, "voice", 0.7);
        this.sparks?.explode(10, body.x, body.y - body.tall * 0.4);
        body.fall();
        return;
      }
      const says = { damage: e.crit ? `${e.amount}!` : `${e.amount}`, heal: `+${e.amount}`, shield: "Shield", buff: `${(e.stat ?? "atk").toUpperCase()} +${Math.round(e.pct * 100)}%` };
      floatingNumber(this, body.x + Phaser.Math.Between(-26, 26), body.topY - 34, says[e.type], null, e.crit ? 38 : 28);
      if (e.left !== undefined) u.hp.set(e.left);
      if (e.type === "heal") sfx(this, "heal", 0.5);
      if (e.type !== "damage") return;
      body.hurt({ strong: e.crit });
      this.sparks?.explode(e.crit ? 7 : 3, body.x, body.y - body.tall * 0.45);
      if (!e.skill) own(this, this.units.get(e.source)?.art, "attack");
      if (!e.crit) return;
      sfx(this, "crit");
      own(this, u.art, "voice", 0.5);
      this.cameras.main.shake(110, 0.005);
    }

    nextWave(enemies) {
      this.hold = true;
      this.time.delayedCall(FALL_WAIT / this.registry.get("speed"), () => {
        for (const [uid, u] of this.units) if (uid.startsWith("e")) this.units.delete(uid) && this.removeUnit(u);
        enemies.forEach((u, i) => this.spawn(u, i, true));
        this.hold = false;
      });
    }

    closing(won) {
      for (const [uid, u] of this.units) if (uid.startsWith("e") !== won && !u.gone) u.body.cheer();
      this.time.delayedCall(500, () => this.finish(won));
    }
  };
