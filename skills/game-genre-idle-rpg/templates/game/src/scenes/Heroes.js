import Phaser from "phaser";
import { core, idx, save, persist } from "../state.js";
import { button, text, toast } from "../ui.js";
import { menuBackdrop, driftBackdrop, sfx } from "./common.js";

export class Heroes extends Phaser.Scene {
  constructor() {
    super(idx.data.screens.heroes);
  }

  create() {
    menuBackdrop(this, "Heroes");
    const s = save(this);
    Object.keys(s.heroes).forEach((id, i) => {
      const hero = idx.heroes.get(id);
      const y = 190 + i * 130;
      const portrait = this.add.image(200, y + 50, hero.art).setOrigin(0.5, 1).setScale(0.5);
      this.tweens.add({ targets: portrait, y: y + 44, duration: 900 + i * 120, yoyo: true, repeat: -1, ease: "Sine.inOut" });
      text(this, 420, y, hero.name, 28);
      const info = text(this, 420, y + 36, "", 22);
      const levelUp = button(this, 900, y + 16, "", () => {
        if (core.levelUpHero(idx, s, id)) {
          persist(this.registry);
          sfx(this, "levelup");
          refresh();
        } else toast(this, "Not enough gold");
      }, { w: 300 });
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
