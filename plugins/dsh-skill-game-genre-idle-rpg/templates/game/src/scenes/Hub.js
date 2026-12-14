// The hub: the town lives (walkers, embers, drifting sky) and every screen is one click away.
import Phaser from "phaser";
import { idx, save } from "../state.js";
import { button, text, toast } from "../ui.js";
import { MID, SCREEN, TITLE_Y, content, drawLayers, driftingSky, embers, playMusic, sway, walletHeader } from "./common.js";
import { battleSceneFor } from "./Battle.js";

const NAV = [
  ["Battle", "battle"],
  ["Quests", "quests"],
  ["Heroes", "heroes"],
  ["Bag", "bag"],
  ["Shop", "shop"],
  ["Settings", "settings"],
];

/** Where a way out of the hub stands: in a row on top, or under the thumb on a phone, with the fight as the big one. */
function navAt(i) {
  if (!SCREEN.tall) return { x: 128 + i * 205, y: 130, w: 194, h: 64 };
  return i === 0 ? { x: MID, y: 1104, w: 420, h: 104 } : { x: 78 + (i - 1) * 141, y: 1216, w: 132, h: 88 };
}

export class Hub extends Phaser.Scene {
  constructor() {
    super(idx.data.screens.hub);
  }

  create() {
    this.drawWorld();
    text(this, MID, TITLE_Y, content.game, 40);
    walletHeader(this);
    playMusic(this);
    NAV.forEach(([label, role], i) => {
      const { x, y, ...size } = navAt(i);
      button(this, x, y, label, () => this.scene.start(role === "battle" ? battleSceneFor(save(this).stage) : idx.data.screens[role]), size);
    });
    const gains = this.registry.get("offline");
    if (gains?.seconds > 60 && !this.registry.get("offlineShown")) {
      this.registry.set("offlineShown", true);
      toast(this, `Welcome back: ${Object.entries(gains.rewards).map(([c, n]) => `+${n} ${c}`).join(", ")}`);
    }
  }

  drawWorld() {
    const ground = SCREEN.tall ? 960 : 690;
    const layers = drawLayers(this, { ground });
    sway(this, layers);
    this.clouds = driftingSky(this, layers[0]);
    save(this).team.forEach((id, i) => {
      const walker = this.add.image(SCREEN.w * 0.17 + i * 110, ground, idx.heroes.get(id).art).setOrigin(0.5, 1).setScale(0.6);
      this.tweens.add({ targets: walker, x: SCREEN.w * 0.83 - i * 80, duration: 7000 + i * 900, yoyo: true, repeat: -1, onYoyo: () => walker.setFlipX(true), onRepeat: () => walker.setFlipX(false) });
      this.tweens.add({ targets: walker, y: ground - 6, duration: 260, yoyo: true, repeat: -1 });
    });
    embers(this, ground + 10);
  }

  update(_t, delta) {
    this.clouds.tilePositionX += delta * 0.01;
  }
}
