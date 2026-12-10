import Phaser from "phaser";
import { Preload } from "./scenes/Preload.js";
import { Hub } from "./scenes/Hub.js";
import { battleSceneKeys, makeBattleScene } from "./scenes/Battle.js";
import { Heroes } from "./scenes/Heroes.js";
import { Bag } from "./scenes/Bag.js";
import { Shop } from "./scenes/Shop.js";
import { Settings } from "./scenes/Settings.js";

new Phaser.Game({
  type: Phaser.AUTO,
  parent: "game",
  width: 1280,
  height: 720,
  backgroundColor: "#120c18",
  scale: { mode: Phaser.Scale.FIT, autoCenter: Phaser.Scale.CENTER_BOTH },
  scene: [Preload, Hub, ...battleSceneKeys().map(makeBattleScene), Heroes, Bag, Shop, Settings],
});
