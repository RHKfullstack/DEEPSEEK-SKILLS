// The hub and the battle with living 3D characters. The core still decides every hit; the stage under this canvas shows it
// with moving bodies, and only when a blow has been seen does this scene draw the number, the bar and the sound.
// The name of a character in the stage's design.json is its `art` id, the same id its picture has in the inventory.
import { idx, save } from "../state.js";
import { bar, floatingNumber } from "../ui.js";
import { stage } from "../living-stage.js";
import { Hub } from "./Hub.js";
import { makeBattleScene } from "./Battle.js";
import { own, sfx, skillSound } from "./common.js";

const BAR_W = 92;
const BAR_H = 14;
const brief = (u) => ({ uid: u.uid, id: u.art });

/** The stage stops drawing when the scene that uses it is left. */
function useStage(scene, hear = () => {}) {
  const off = stage.on(hear);
  scene.events.once("shutdown", () => {
    off();
    stage.send({ do: "rest" });
  });
}

export class LivingHub extends Hub {
  drawWorld() {
    useStage(this);
    const s = save(this);
    stage.send({ do: "gather", team: [...s.team.map((id) => idx.heroes.get(id).art), ...s.pets.slice(0, 2).map((id) => idx.pets.get(id).art)] });
  }

  update() {}
}

export const makeLivingBattle = (key) =>
  class LivingBattle extends makeBattleScene(key) {
    drawWorld() {
      useStage(this, (e) => this.play(e));
    }

    enterFighters(s) {
      const snap = this.battle.snapshot();
      [...snap.allies, ...snap.enemies].forEach((u) => this.spawn(u));
      const pets = s.pets.slice(0, 2).map((id, i) => ({ uid: `p0-${i}`, id: idx.pets.get(id).art }));
      stage.send({ do: "battle", allies: snap.allies.map(brief), foes: snap.enemies.map(brief), pets });
    }

    spawn(unit) {
      const hp = bar(this, -BAR_W, 0, BAR_W, BAR_H, unit.hp / unit.maxHp); // off screen until the stage says where
      this.units.set(unit.uid, { uid: unit.uid, art: unit.art, hp, x: -BAR_W, y: 0 });
    }

    removeUnit(u) {
      u.hp.destroy();
    }

    update(_t, delta) {
      const told = stage.state;
      for (const at of told.units) {
        const u = this.units.get(at.uid);
        if (!u || u.down) continue;
        Object.assign(u, stage.toGame(this.game, at.x, at.y));
        u.hp.setPosition(u.x - BAR_W / 2, u.y);
      }
      if (!this.battle || this.battle.done || told.busy) return;
      const speed = this.registry.get("speed");
      if (speed !== this.told) stage.send({ do: "speed", x: (this.told = speed) });
      const events = this.battle.step((delta / 1000) * speed);
      if (!events.length) return;
      const snap = this.battle.snapshot();
      const live = new Map([...snap.allies, ...snap.enemies].map((u) => [u.uid, u.hp / u.maxHp]));
      stage.send({ do: "events", events: events.map((e) => (e.type === "wave" ? { ...e, foes: snap.enemies.map(brief), units: snap.enemies } : { ...e, left: live.get(e.target) })) });
    }

    /** One event of the core, at the moment the stage has shown it. */
    play(e) {
      const u = this.units.get(e.type === "skill" || e.type === "swing" ? e.source : e.target);
      if (e.type === "wave") {
        if (e.wave < 2) return;
        for (const [uid, old] of this.units) if (uid.startsWith("e")) this.units.delete(uid) && this.removeUnit(old);
        e.units.forEach((x) => this.spawn(x));
      } else if (e.type === "end") this.finish(e.won);
      else if (!u || u.down) return;
      else if (e.type === "swing") own(this, u.art, "swing", 0.5);
      else if (e.type === "death") {
        u.down = true;
        this.removeUnit(u);
        own(this, u.art, "voice", 0.7);
      } else if (e.type === "skill") {
        skillSound(this, e.skill);
        const icon = this.add.image(u.x, u.y - 50, idx.skills.get(e.skill).icon).setDisplaySize(56, 56);
        this.tweens.add({ targets: icon, y: icon.y - 30, alpha: 0, duration: 700, onComplete: () => icon.destroy() });
      } else {
        const says = { damage: e.crit ? `${e.amount}!` : `${e.amount}`, heal: `+${e.amount}`, shield: "Shield", buff: `${(e.stat ?? "atk").toUpperCase()} +${Math.round(e.pct * 100)}%` };
        floatingNumber(this, u.x, u.y - 16, says[e.type], null, e.crit ? 38 : 28);
        if (e.type === "damage" && !e.skill) own(this, this.units.get(e.source)?.art, "attack");
        if (e.type === "damage" && e.crit) {
          sfx(this, "crit");
          own(this, u.art, "voice", 0.5);
        }
        if (e.type === "heal") sfx(this, "heal", 0.5);
        if (e.left !== undefined) u.hp.set(e.left);
      }
    }
  };
