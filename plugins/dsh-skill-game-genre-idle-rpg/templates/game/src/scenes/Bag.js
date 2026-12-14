import Phaser from "phaser";
import { core, idx, save, persist } from "../state.js";
import { button, slot, text, toast } from "../ui.js";
import { MID, SCREEN, control, menuBackdrop, driftBackdrop } from "./common.js";

const GRID = SCREEN.tall ? { x: 120, y: 300, in: 5, step: 120 } : { x: 200, y: 220, in: 8, step: 125 };

export class Bag extends Phaser.Scene {
  constructor() {
    super(idx.data.screens.bag);
  }

  create() {
    menuBackdrop(this, "Bag");
    const s = save(this);
    if (s.bag.length === 0) text(this, MID, SCREEN.h / 2, "Win battles to find gear", 30);
    s.bag.slice(0, 24).forEach((entry, i) => {
      const item = idx.items.get(entry.item);
      const x = GRID.x + (i % GRID.in) * GRID.step;
      const y = GRID.y + Math.floor(i / GRID.in) * 140;
      slot(this, x, y, item.icon);
      text(this, x, y + 58, entry.rarity, 18);
    });
    button(this, MID, SCREEN.tall ? 1140 : 640, "Equip best", () => {
      core.autoEquip(idx, s);
      persist(this.registry);
      toast(this, "Best gear equipped");
    }, { ...control(280), disabled: s.bag.length === 0 });
  }

  update(_t, delta) {
    driftBackdrop(this, delta);
  }
}
