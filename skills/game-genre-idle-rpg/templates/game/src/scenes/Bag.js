import Phaser from "phaser";
import { core, idx, save, persist } from "../state.js";
import { button, slot, text, toast } from "../ui.js";
import { menuBackdrop, driftBackdrop } from "./common.js";

export class Bag extends Phaser.Scene {
  constructor() {
    super(idx.data.screens.bag);
  }

  create() {
    menuBackdrop(this, "Bag");
    const s = save(this);
    if (s.bag.length === 0) text(this, 640, 360, "Win battles to find gear", 30);
    s.bag.slice(0, 24).forEach((entry, i) => {
      const item = idx.items.get(entry.item);
      const x = 200 + (i % 8) * 125;
      const y = 220 + Math.floor(i / 8) * 140;
      slot(this, x, y, item.icon);
      text(this, x, y + 58, entry.rarity, 18);
    });
    button(this, 640, 640, "Equip best", () => {
      core.autoEquip(idx, s);
      persist(this.registry);
      toast(this, "Best gear equipped");
    }, { w: 280, disabled: s.bag.length === 0 });
  }

  update(_t, delta) {
    driftBackdrop(this, delta);
  }
}
