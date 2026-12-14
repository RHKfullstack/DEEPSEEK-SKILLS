import Phaser from "phaser";
import { core, idx, save, persist } from "../state.js";
import { button, slot, text, toast } from "../ui.js";
import { MID, SCREEN, control, menuBackdrop, driftBackdrop, sfx } from "./common.js";

const AT = SCREEN.tall ? { chest: 500, size: 240, words: 700, button: 840 } : { chest: 300, size: 160, words: 430, button: 540 };

export class Shop extends Phaser.Scene {
  constructor() {
    super(idx.data.screens.shop);
  }

  create() {
    menuBackdrop(this, "Shop");
    const chest = idx.data.shop.chest;
    const currency = idx.data.currencies.find((c) => c.id === chest.currency);
    const sample = idx.loot.get(chest.table).entries.find((e) => e.item);
    const preview = slot(this, MID, AT.chest, sample ? idx.items.get(sample.item).icon : currency.icon, AT.size);
    this.tweens.add({ targets: preview, angle: { from: -4, to: 4 }, duration: 900, yoyo: true, repeat: -1 });
    text(this, MID, AT.words, "Gear chest: one random item", 28);
    button(this, MID, AT.button, `Open - ${chest.price} ${currency.name}`, () => {
      const drops = core.buyChest(idx, save(this), Date.now() & 0xfffff, Date.now());
      if (!drops) return toast(this, `Not enough ${currency.name}`);
      persist(this.registry);
      sfx(this, "coin");
      toast(this, `Found: ${drops.map((d) => (d.item ? `${d.rarity} ${idx.items.get(d.item).name}` : `${d.amount} ${d.currency}`)).join(", ")}`);
    }, { ...control(SCREEN.tall ? 440 : 360), icon: currency.icon });
  }

  update(_t, delta) {
    driftBackdrop(this, delta);
  }
}
