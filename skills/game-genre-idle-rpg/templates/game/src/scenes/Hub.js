// The hub: the town lives (walkers, embers, drifting sky) and every screen is one click away.
import Phaser from "phaser";
import { idx, save } from "../state.js";
import { button, text, toast } from "../ui.js";
import { content, drawLayers, embers, playMusic, walletHeader } from "./common.js";
import { battleSceneFor } from "./Battle.js";

const NAV = [
  ["Battle", "battle"],
  ["Heroes", "heroes"],
  ["Bag", "bag"],
  ["Shop", "shop"],
  ["Settings", "settings"],
];

export class Hub extends Phaser.Scene {
  constructor() {
    super(idx.data.screens.hub);
  }

  create() {
    this.drawWorld();
    text(this, 640, 40, content.game, 40);
    walletHeader(this);
    playMusic(this);
    NAV.forEach(([label, role], i) => button(this, 160 + i * 240, 130, label, () => this.scene.start(role === "battle" ? battleSceneFor(save(this).stage) : idx.data.screens[role])));
    const gains = this.registry.get("offline");
    if (gains?.seconds > 60 && !this.registry.get("offlineShown")) {
      this.registry.set("offlineShown", true);
      toast(this, `Welcome back: ${Object.entries(gains.rewards).map(([c, n]) => `+${n} ${c}`).join(", ")}`);
    }
  }

  drawWorld() {
    const [sky] = drawLayers(this);
    this.clouds = this.add.tileSprite(640, 160, 1280, 320, sky.texture.key).setAlpha(0.3);
    this.children.moveTo(this.clouds, 1);
    save(this).team.forEach((id, i) => {
      const walker = this.add.image(220 + i * 140, 690, idx.heroes.get(id).art).setOrigin(0.5, 1).setScale(0.6);
      this.tweens.add({ targets: walker, x: 1060 - i * 110, duration: 7000 + i * 900, yoyo: true, repeat: -1, onYoyo: () => walker.setFlipX(true), onRepeat: () => walker.setFlipX(false) });
      this.tweens.add({ targets: walker, y: 684, duration: 260, yoyo: true, repeat: -1 });
    });
    embers(this, 700);
  }

  update(_t, delta) {
    this.clouds.tilePositionX += delta * 0.01;
  }
}
