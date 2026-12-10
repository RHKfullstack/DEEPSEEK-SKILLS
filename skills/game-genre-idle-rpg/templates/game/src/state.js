// Owns the bridge between the core and the scenes: the indexed data, the save in the registry, and
// persistence after every change.
import * as core from "./core/index.mjs";
import data from "../content/rpg-data.json";

export { core };
export const idx = core.indexData(data);
const store = core.createStore(window.localStorage, "idle-rpg-save");

export function loadGame(registry) {
  let { save } = store.load();
  if (!save) save = core.newSave(idx, Date.now());
  const gains = core.claimOffline(idx, save, Date.now());
  registry.set("save", save);
  registry.set("speed", registry.get("speed") ?? 1);
  registry.set("sound", registry.get("sound") ?? true);
  persist(registry);
  return gains;
}

export function persist(registry) {
  const save = registry.get("save");
  save.lastSeen = Date.now();
  store.write(save);
  registry.set("saveRev", (registry.get("saveRev") ?? 0) + 1);
}

export const save = (scene) => scene.registry.get("save");
