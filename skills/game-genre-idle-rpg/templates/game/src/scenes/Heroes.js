import Phaser from "phaser";
import { core, idx, save, persist } from "../state.js";
import { button, text, toast } from "../ui.js";
import { PuppetBody, hasPuppet } from "../puppet-body.js";
import { SCREEN, control, menuBackdrop, driftBackdrop, sfx } from "./common.js";

const TALL = 120; // of a portrait, whatever the size of its picture

const ROW = SCREEN.tall ? { y: 290, step: 160, portrait: 118, words: 285, button: 530 } : { y: 190, step: 130, portrait: 200, words: 420, button: 900 };

export class Heroes extends Phaser.Scene {
  constructor() {
    super(idx.data.screens.heroes);
  }

  create() {
    menuBackdrop(this, "Heroes");
    const s = save(this);
    Object.keys(s.heroes).forEach((id, i) => {
      const hero = idx.heroes.get(id);
      const y = ROW.y + i * ROW.step;
      const portrait = hasPuppet(this, hero.art)
        ? new PuppetBody(this, ROW.portrait, y + 50, hero.art, { height: TALL })
        : this.add.image(ROW.portrait, y + 50, hero.art).setOrigin(0.5, 1);
      if (!portrait.puppet) portrait.setScale(TALL / portrait.height);
      if (!portrait.puppet) this.tweens.add({ targets: portrait, y: y + 44, duration: 900 + i * 120, yoyo: true, repeat: -1, ease: "Sine.inOut" });
      text(this, ROW.words, y, hero.name, 28);
      const info = text(this, ROW.words, y + 36, "", SCREEN.tall ? 20 : 22);
      const levelUp = button(this, ROW.button, y + 16, "", () => {
        if (core.levelUpHero(idx, s, id, Date.now())) {
          persist(this.registry);
          sfx(this, "levelup");
          refresh();
        } else toast(this, "Not enough gold");
      }, control(SCREEN.tall ? 270 : 300));
      const refresh = () => {
        const stats = core.heroUnitStats(idx, s, id);
        const cost = core.heroLevelCost(idx, s, id);
        info.setText(`${hero.role}  Lv ${s.heroes[id].level}  Power ${core.unitPower(stats)}`);
        levelUp.setCaption(cost ? `Level up - ${cost.amount} gold` : "Max level");
        levelUp.setDisabled(!cost);
      };
      refresh();
    });
  }

  update(_t, delta) {
    driftBackdrop(this, delta);
  }
}
