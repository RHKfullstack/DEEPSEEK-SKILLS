import Phaser from "phaser";
import content from "../content/game-content.json";
import { Preload } from "./scenes/Preload.js";
import { Hub } from "./scenes/Hub.js";
import { battleSceneKeys, makeBattleScene } from "./scenes/Battle.js";
import { LivingHub, makeLivingBattle } from "./scenes/Living.js";
import { Heroes } from "./scenes/Heroes.js";
import { Bag } from "./scenes/Bag.js";
import { Shop } from "./scenes/Shop.js";
import { Settings } from "./scenes/Settings.js";

// A scene with `living` in the inventory is played by 3D characters on the stage under this canvas.
const living = new Set(content.scenes.filter((s) => s.living).map((s) => s.id));
const battles = battleSceneKeys().map((key) => (living.has(key) ? makeLivingBattle(key) : makeBattleScene(key)));
const hub = living.size ? LivingHub : Hub;

new Phaser.Game({
  type: Phaser.AUTO,
  parent: "game",
  width: 1280,
  height: 720,
  transparent: living.size > 0,
  ...(living.size ? {} : { backgroundColor: content.artBible.paper }), // the art bible's backing colour, never a literal
  scale: { mode: Phaser.Scale.FIT, autoCenter: Phaser.Scale.CENTER_BOTH },
  scene: [Preload, hub, ...battles, Heroes, Bag, Shop, Settings],
});
