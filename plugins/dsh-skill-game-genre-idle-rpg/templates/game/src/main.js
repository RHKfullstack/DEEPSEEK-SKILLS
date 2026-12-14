import Phaser from "phaser";
import content from "../content/game-content.json";
import { Preload } from "./scenes/Preload.js";
import { Hub } from "./scenes/Hub.js";
import { battleSceneKeys, makeBattleScene } from "./scenes/Battle.js";
import { LivingHub, makeLivingBattle } from "./scenes/Living.js";
import { PuppetHub, makePuppetBattle } from "./scenes/Puppets.js";
import { Heroes } from "./scenes/Heroes.js";
import { Bag } from "./scenes/Bag.js";
import { Shop } from "./scenes/Shop.js";
import { Settings } from "./scenes/Settings.js";
import { Quest } from "./scenes/Quest.js";
import { SCREEN } from "./scenes/common.js";

// The owner chooses how the characters live. 2D: they have `puppet`, bones inside their own picture. 3D: a scene
// has `living`, and the stage under this canvas plays it.
const living = new Set(content.scenes.filter((s) => s.living).map((s) => s.id));
const puppets = content.assets.some((a) => a.puppet);
const battles = battleSceneKeys().map((key) => (living.has(key) ? makeLivingBattle : puppets ? makePuppetBattle : makeBattleScene)(key));
const hub = living.size ? LivingHub : puppets ? PuppetHub : Hub;

new Phaser.Game({
  type: Phaser.AUTO,
  parent: "game",
  width: SCREEN.w,
  height: SCREEN.h,
  transparent: living.size > 0,
  ...(living.size ? {} : { backgroundColor: content.artBible.paper }), // the art bible's backing colour, never a literal
  scale: { mode: Phaser.Scale.FIT, autoCenter: Phaser.Scale.CENTER_BOTH },
  scene: [Preload, hub, ...battles, Heroes, Bag, Shop, Settings, Quest],
});
