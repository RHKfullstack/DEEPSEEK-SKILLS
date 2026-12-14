import Phaser from "phaser";
import { core, idx, persist } from "../state.js";
import { button, toast } from "../ui.js";
import { MID, SCREEN, control, menuBackdrop, driftBackdrop } from "./common.js";

const row = (i) => (SCREEN.tall ? 440 + i * 150 : 260 + i * 120);

export class Settings extends Phaser.Scene {
  constructor() {
    super(idx.data.screens.settings);
  }

  create() {
    menuBackdrop(this, "Settings");
    const sound = button(this, MID, row(0), "", () => {
      this.registry.set("sound", !this.registry.get("sound"));
      this.sound.mute = !this.registry.get("sound");
      label();
    }, control(320));
    const label = () => sound.setCaption(`Sound: ${this.registry.get("sound") ? "On" : "Off"}`);
    label();
    button(this, MID, row(1), "Save now", () => {
      persist(this.registry);
      toast(this, "Progress saved");
    }, control(320));
    let armed = false;
    const reset = button(this, MID, row(2), "Reset progress", () => {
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
    }, control(320));
  }

  update(_t, delta) {
    driftBackdrop(this, delta);
  }
}
