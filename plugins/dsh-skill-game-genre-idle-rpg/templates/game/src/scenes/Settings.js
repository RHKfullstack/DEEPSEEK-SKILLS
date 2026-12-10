import Phaser from "phaser";
import { core, idx, persist } from "../state.js";
import { button, toast } from "../ui.js";
import { menuBackdrop, driftBackdrop } from "./common.js";

export class Settings extends Phaser.Scene {
  constructor() {
    super(idx.data.screens.settings);
  }

  create() {
    menuBackdrop(this, "Settings");
    const sound = button(this, 640, 260, "", () => {
      this.registry.set("sound", !this.registry.get("sound"));
      this.sound.mute = !this.registry.get("sound");
      label();
    }, { w: 320 });
    const label = () => sound.setCaption(`Sound: ${this.registry.get("sound") ? "On" : "Off"}`);
    label();
    button(this, 640, 380, "Save now", () => {
      persist(this.registry);
      toast(this, "Progress saved");
    }, { w: 320 });
    let armed = false;
    const reset = button(this, 640, 500, "Reset progress", () => {
      if (!armed) {
        armed = true;
        reset.setCaption("Tap again to reset");
        return;
      }
      this.registry.set("save", core.newSave(idx, Date.now()));
      persist(this.registry);
      armed = false;
      reset.setCaption("Reset progress");
      toast(this, "Progress reset");
    }, { w: 320 });
  }

  update(_t, delta) {
    driftBackdrop(this, delta);
  }
}
