// The auto-battle. The core decides every hit; this scene only animates the events the core returns.
// One class per battle scene key: screens.battle plus every chapter's own scene.
import Phaser from "phaser";
import { core, idx, save, persist } from "../state.js";
import { bar, button, floatingNumber, hudTokens, text } from "../ui.js";
import { CORNER, FX, MID, SCREEN, TITLE_Y, drawLayers, driftingSky, own, playMusic, sfx, skillSound, sway, walletHeader } from "./common.js";

const PAN = SCREEN.tall ? 60 : 160; // how far the camera wanders; everybody stays in the view at both ends
const across = (x) => (x * SCREEN.w) / 1280 + PAN / 2;
const ALLY_X = [500, 390, 280, 170].map(across);
const ENEMY_X = [860, 980, 1100, 1220].map(across);
const SPARK = 40; // how high one spark is, whatever the size of its picture
export const GROUND = SCREEN.tall ? 950 : 640;
export const WORLD_W = SCREEN.w + PAN;

/**
 * The hit flash fills the sprite with the brighter of the two HUD tokens, so it reads on any art and
 * a palette change retunes it. Floating numbers and banners use the ink through ui.js: a kind of event
 * is told apart by its label and size, never by a colour typed into a scene.
 */
function flashTint() {
  const { ink, paper } = hudTokens();
  const [a, b] = [ink, paper].map((hex) => Phaser.Display.Color.HexStringToColor(hex));
  const light = (c) => 0.2126 * c.red + 0.7152 * c.green + 0.0722 * c.blue;
  return (light(a) >= light(b) ? a : b).color;
}

export const battleSceneKeys = () => [...new Set([idx.data.screens.battle, ...idx.data.chapters.map((c) => c.scene).filter(Boolean)])];

/** The scene that stages a fight for this stage: its chapter's scene, else screens.battle. */
export function battleSceneFor(stageId) {
  const chapter = idx.data.chapters.find((c) => c.id === idx.stageById.get(stageId).chapter);
  return chapter.scene ?? idx.data.screens.battle;
}

export function makeBattleScene(key) {
  return class Battle extends Phaser.Scene {
    constructor() {
      super(key);
    }

    create() {
      this.drawWorld();
      this.units = new Map();
      this.stageLabel = text(this, MID, TITLE_Y, "", 36).setScrollFactor(0);
      walletHeader(this);
      button(this, CORNER.x, CORNER.y, "Hub", () => this.scene.start(idx.data.screens.hub), { w: CORNER.w, h: CORNER.h }).setScrollFactor(0);
      const speed = button(this, CORNER.x, CORNER.y + CORNER.h + 14, `Speed x${this.registry.get("speed")}`, () => {
        this.registry.set("speed", this.registry.get("speed") === 1 ? 2 : 1);
        speed.setCaption(`Speed x${this.registry.get("speed")}`);
      }, { w: CORNER.w, h: CORNER.h }).setScrollFactor(0);
      this.startBattle();
    }

    drawWorld() {
      this.cameras.main.setBounds(0, 0, WORLD_W, SCREEN.h);
      const layers = drawLayers(this, { width: WORLD_W, ground: GROUND, parallax: true });
      sway(this, layers);
      this.clouds = driftingSky(this, layers[0]);
      this.tweens.add({ targets: this.cameras.main, scrollX: WORLD_W - SCREEN.w, duration: 9000, yoyo: true, repeat: -1, ease: "Sine.inOut" });
      this.sparks = FX ? this.add.particles(0, 0, FX, { speed: { min: 80, max: 220 }, lifespan: 600, scale: { start: SPARK / this.textures.get(FX).getSourceImage().height, end: 0 }, blendMode: "ADD", emitting: false }) : null;
    }

    startBattle() {
      for (const u of this.units.values()) this.removeUnit(u);
      this.units.clear();
      for (const p of this.pets ?? []) p.destroy();
      const s = save(this);
      this.stageId = s.stage;
      const stage = idx.stageById.get(this.stageId);
      playMusic(this, stage.boss && idx.data.sounds?.bossMusic ? idx.data.sounds.bossMusic : undefined);
      this.stageLabel.setText(`${stage.name ?? "Stage"} ${this.stageId}${stage.boss ? " - BOSS" : ""}`);
      this.battle = core.startStageBattle(idx, s, this.stageId, (Date.now() & 0xfffff) + 1);
      this.enterFighters(s);
    }

    enterFighters(s) {
      const snap = this.battle.snapshot();
      snap.allies.forEach((u, i) => this.spawn(u, ALLY_X[i], false));
      snap.enemies.forEach((u, i) => this.spawn(u, ENEMY_X[i], true));
      this.pets = s.pets.slice(0, 2).map((id, i) => {
        const pet = this.add.image(ALLY_X[0] + 70 - i * 60, GROUND + 40, idx.pets.get(id).art).setOrigin(0.5, 1).setScale(0.4);
        this.tweens.add({ targets: pet, y: pet.y - 14, duration: 520 + i * 90, yoyo: true, repeat: -1, ease: "Sine.inOut" });
        return pet;
      });
    }

    spawn(unit, x, foe, from = x) {
      const boss = idx.enemies.get(unit.id)?.boss;
      const img = this.add.image(from, GROUND, unit.art).setOrigin(0.5, 1).setScale(boss ? 0.9 : 0.72).setFlipX(foe);
      if (from !== x) this.tweens.add({ targets: img, x, duration: 500, ease: "Back.out" });
      this.tweens.add({ targets: img, scaleY: img.scaleY * 1.04, duration: 1200 + Math.random() * 400, yoyo: true, repeat: -1, ease: "Sine.inOut" });
      const hp = bar(this, x - 50, GROUND - img.displayHeight - 18, 100, 14, unit.hp / unit.maxHp);
      this.units.set(unit.uid, { uid: unit.uid, art: unit.art, img, hp, homeX: x });
    }

    removeUnit(u) {
      u.img.destroy();
      u.hp.destroy();
    }

    syncHp(u) {
      const snap = this.battle.snapshot();
      const live = [...snap.allies, ...snap.enemies].find((x) => x.uid === u.uid);
      if (live) u.hp.set(live.hp / live.maxHp);
    }

    update(_t, delta) {
      if (this.clouds) this.clouds.tilePositionX += delta * 0.01;
      if (!this.battle || this.battle.done) return;
      for (const e of this.battle.step((delta / 1000) * this.registry.get("speed"))) this.play(e);
    }

    play(e) {
      const src = this.units.get(e.source);
      const dst = this.units.get(e.target);
      const above = (u) => u.img.y - u.img.displayHeight;
      switch (e.type) {
        case "attack": {
          if (!src || !dst) break;
          own(this, src.art, "swing", 0.5);
          const dir = Math.sign(dst.homeX - src.homeX);
          this.tweens.add({ targets: src.img, x: src.homeX + dir * 60, duration: 110, yoyo: true, ease: "Quad.out" });
          break;
        }
        case "damage": {
          if (!dst) break;
          dst.img.setTint(flashTint()).setTintMode(Phaser.TintModes.FILL);
          this.time.delayedCall(80, () => dst.img.active && dst.img.clearTint().setTintMode(Phaser.TintModes.MULTIPLY));
          const dir = src ? Math.sign(dst.homeX - src.homeX) : 1;
          this.tweens.add({ targets: dst.img, x: dst.homeX + dir * 14, duration: 70, yoyo: true });
          floatingNumber(this, dst.img.x, above(dst), e.crit ? `${e.amount}!` : `${e.amount}`, null, e.crit ? 38 : 28);
          if (src && !e.skill) own(this, src.art, "attack");
          if (e.crit) {
            sfx(this, "crit");
            own(this, dst.art, "voice", 0.5);
            this.cameras.main.shake(100, 0.004);
          }
          this.syncHp(dst);
          break;
        }
        case "heal":
          if (dst) {
            floatingNumber(this, dst.img.x, above(dst), `+${e.amount}`);
            sfx(this, "heal", 0.5);
            this.syncHp(dst);
          }
          break;
        case "shield":
          if (dst) floatingNumber(this, dst.img.x, above(dst), "Shield", null, 24);
          break;
        case "buff":
          if (dst) floatingNumber(this, dst.img.x, above(dst), `ATK +${Math.round(e.pct * 100)}%`, null, 22);
          break;
        case "skill": {
          if (!src) break;
          skillSound(this, e.skill);
          const icon = this.add.image(src.img.x, above(src) - 50, idx.skills.get(e.skill).icon).setDisplaySize(56, 56);
          this.tweens.add({ targets: icon, y: icon.y - 30, alpha: 0, duration: 700, onComplete: () => icon.destroy() });
          this.tweens.add({ targets: src.img, scale: src.img.scale * 1.08, duration: 120, yoyo: true });
          break;
        }
        case "death":
          if (dst) {
            this.sparks?.explode(20, dst.img.x, dst.img.y - 40);
            own(this, dst.art, "voice", 0.7);
            dst.hp.destroy();
            this.tweens.add({ targets: dst.img, alpha: 0, scale: 0.3, duration: 400 });
          }
          break;
        case "wave":
          if (e.wave > 1) {
            for (const [uid, u] of this.units) {
              if (!uid.startsWith("e")) continue;
              this.removeUnit(u);
              this.units.delete(uid);
            }
            this.battle.snapshot().enemies.forEach((u, i) => this.spawn(u, ENEMY_X[i], true, ENEMY_X[i] + SCREEN.w / 4));
          }
          break;
        case "end":
          this.finish(e.won);
          break;
        default:
          break;
      }
    }

    finish(won) {
      const s = save(this);
      const stage = idx.stageById.get(this.stageId);
      const out = core.applyResult(idx, s, { stageId: this.stageId, won, seconds: this.battle.seconds }, Date.now() & 0xfffff, Date.now());
      persist(this.registry);
      const gains = Object.entries(stage.reward ?? {}).map(([c, n]) => `+${n} ${c}`).join(", ");
      const msg = won ? `Victory! ${gains}${out.drops.length ? `, ${out.drops.length} drop(s)` : ""}` : "Defeat - level up your heroes";
      if (won) sfx(this, "coin");
      const banner = text(this, MID, SCREEN.h * 0.42, msg, 44, { font: "display", align: "center", wordWrap: { width: SCREEN.w * 0.9 } }).setScrollFactor(0).setScale(0.6);
      this.tweens.add({ targets: banner, scale: 1, duration: 300, ease: "Back.out" });
      this.time.delayedCall(1600, () => {
        banner.destroy();
        const next = battleSceneFor(save(this).stage);
        if (next !== this.scene.key) this.scene.start(next);
        else this.startBattle();
      });
    }
  };
}
