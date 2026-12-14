// Owns persistence: a versioned save with a checksum, migrations for old versions, and two storage
// slots so one corrupted write never loses the player's progress.

import { newQuestState } from "./quests.mjs";

export const SAVE_VERSION = 2;

/** version -> function that returns the save at version + 1. Add one entry per format change. */
const MIGRATIONS = {
  1: (old) => ({ ...old, version: 2, quests: newQuestState(old.lastSeen || 0) }),
};

export class SaveError extends Error {}

/** FNV-1a, 32 bit: detects a truncated or hand-edited save, not an attacker. */
export function checksum(text) {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h.toString(16).padStart(8, "0");
}

export function serialize(save) {
  const data = JSON.stringify(save);
  return JSON.stringify({ v: save.version, sum: checksum(data), data });
}

export function deserialize(text) {
  let envelope;
  try {
    envelope = JSON.parse(text);
  } catch {
    throw new SaveError("save is not JSON");
  }
  if (typeof envelope?.data !== "string" || checksum(envelope.data) !== envelope.sum) throw new SaveError("save checksum mismatch");
  let save = JSON.parse(envelope.data);
  if (!Number.isInteger(save.version)) throw new SaveError("save has no version");
  if (save.version > SAVE_VERSION) throw new SaveError(`save version ${save.version} is newer than this build (${SAVE_VERSION})`);
  while (save.version < SAVE_VERSION) {
    const migrate = MIGRATIONS[save.version];
    if (!migrate) throw new SaveError(`no migration from save version ${save.version}`);
    save = migrate(save);
  }
  return save;
}

/** storage: anything with getItem/setItem, such as window.localStorage. */
export function createStore(storage, key = "save") {
  const backupKey = `${key}.backup`;
  const readable = (text) => {
    try {
      deserialize(text);
      return true;
    } catch {
      return false;
    }
  };
  return {
    load() {
      for (const slot of [key, backupKey]) {
        const text = storage.getItem(slot);
        if (text == null) continue;
        try {
          return { save: deserialize(text), slot };
        } catch {
          // fall through to the backup slot
        }
      }
      return { save: null, slot: null };
    },
    write(save) {
      const previous = storage.getItem(key);
      if (previous != null && readable(previous)) storage.setItem(backupKey, previous);
      storage.setItem(key, serialize(save));
    },
  };
}
