import Phaser from "phaser";
import content from "../../content/game-content.json";
import { idx, loadGame } from "../state.js";
import { installProbe } from "../probe.js";
import { setArtBible, setClickSound } from "../ui.js";
import { stage } from "../living-stage.js";
import { loadPuppet } from "../puppet-body.js";

const SOUND = new Set(["music", "sfx"]);
const url = (p) => p.replace(/^public\//, "");

export class Preload extends Phaser.Scene {
  constructor() {
    super("Preload");
  }

  preload() {
    for (const a of content.assets) {
      if (SOUND.has(a.kind)) this.load.audio(a.id, [a.file, a.alt].filter(Boolean).map(url));
      else this.load.image(a.id, url(a.file));
      if (a.sprites || a.puppet) loadPuppet(this, a);
    }
  }

  async create() {
    setArtBible(content.artBible); // the HUD font, ink, paper and type scale come from the art bible
    this.registry.set("offline", loadGame(this.registry));
    this.sound.mute = !this.registry.get("sound");
    setClickSound(idx.data.sounds?.click);
    if (content.scenes.some((s) => s.living)) await stage.start(this.game.canvas.parentElement);
    installProbe(this.game); // only now: every texture and the 3D stage are loaded, and the save is in the registry
    this.scene.start(idx.data.screens.hub);
  }
}
