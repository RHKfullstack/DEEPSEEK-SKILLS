// Owns the core's public surface. Scenes import from here; the balance gate (check-rpg.mjs) imports
// the same file, so the game that ships is the game that was simulated.

import { earn } from "./economy.mjs";
import { claimOffline as claim } from "./offline.mjs";

export { createRng } from "./rng.mjs";
export { indexData, nextStageId } from "./data.mjs";
export { heroStats, enemyStats, unitPower, teamPower } from "./stats.mjs";
export { createBattle, damageFormula, STEP, DEFAULT_TIME_LIMIT } from "./combat.mjs";
export { upgradeCost, earn, spend } from "./economy.mjs";
export { rollTable } from "./loot.mjs";
export { SAVE_VERSION, SaveError, checksum, serialize, deserialize, createStore } from "./save.mjs";
export { offlineGains } from "./offline.mjs";
export {
  newQuestState, questPeriodKeys, syncQuests, recordQuestEvent, questStatus, claimQuest, claimReadyQuests,
} from "./quests.mjs";
export {
  newSave, canFight, heroUnitStats, teamUnits, stageWaves, startStageBattle, fightStage, grantDrops,
  applyResult, heroLevelCost, levelUpHero, equip, autoEquip, buyChest,
} from "./progression.mjs";

export const claimOffline = (idx, save, now) => claim(idx, save, now, earn);
