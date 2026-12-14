// Owns deterministic main, daily, weekly and achievement quests: period keys, progress, and claiming
// rewards exactly once from the save's quest state.

import { earn } from "./economy.mjs";

export const QUEST_SCOPES = ["main", "daily", "weekly", "achievements"];
export const QUEST_EVENTS = ["wins", "stage", "boss", "chest", "level"];

const DAY_MS = 86_400_000;
// 1970-01-01 was a Thursday; shifting by 3 makes Monday the first day of each week bucket.
const WEEK_OFFSET_DAYS = 3;
const DAYS_PER_WEEK = 7;

export function questPeriodKeys(now) {
  if (!Number.isFinite(now)) throw new Error(`quest clock must be a finite timestamp, got ${now}`);
  const daily = Math.floor(now / DAY_MS);
  return { daily, weekly: Math.floor((daily + WEEK_OFFSET_DAYS) / DAYS_PER_WEEK) };
}

export function isKnownQuestEvent(event) {
  return QUEST_EVENTS.includes(event);
}

export function isKnownQuestTarget(idx, event, target) {
  if (event === "wins" || event === "chest") return target === "any";
  if (event === "stage") return idx.stageById.has(target);
  if (event === "boss") return idx.enemies.get(target)?.boss === true;
  if (event === "level") return idx.heroes.has(target);
  return false;
}

function emptyScope(key) {
  return key === undefined ? { progress: {}, claimed: {} } : { key, progress: {}, claimed: {} };
}

function ensureScope(value, key) {
  const scope = value && typeof value === "object" && !Array.isArray(value) ? value : emptyScope(key);
  if (key !== undefined && !Number.isFinite(scope.key)) scope.key = key;
  if (!scope.progress || typeof scope.progress !== "object" || Array.isArray(scope.progress)) scope.progress = {};
  if (!scope.claimed || typeof scope.claimed !== "object" || Array.isArray(scope.claimed)) scope.claimed = {};
  return scope;
}

export function newQuestState(now = 0) {
  const keys = questPeriodKeys(now);
  const state = {};
  for (const scope of QUEST_SCOPES) {
    const periodic = scope === "daily" || scope === "weekly";
    state[scope] = emptyScope(periodic ? keys[scope] : undefined);
  }
  return state;
}

export function syncQuests(idx, save, now = save.lastSeen ?? 0) {
  const keys = questPeriodKeys(now);
  if (!save.quests || typeof save.quests !== "object" || Array.isArray(save.quests)) {
    save.quests = newQuestState(now);
  }
  const state = save.quests;
  for (const scope of QUEST_SCOPES) {
    const periodic = scope === "daily" || scope === "weekly";
    const slot = ensureScope(state[scope], periodic ? keys[scope] : undefined);
    state[scope] = slot;
    if (!periodic || keys[scope] <= slot.key) continue;
    slot.key = keys[scope];
    slot.progress = {};
    slot.claimed = {};
  }
  return state;
}

function periodIsBehind(scope, slot, keys) {
  return (scope === "daily" || scope === "weekly") && keys[scope] < slot.key;
}

function progressOf(slot, def) {
  const raw = slot.progress[def.id] ?? 0;
  return Math.min(def.count, Number.isFinite(raw) ? Math.max(0, raw) : 0);
}

function assertQuestEvent(idx, event, target) {
  if (!isKnownQuestEvent(event)) throw new Error(`unknown quest event "${event}"`);
  if (!isKnownQuestTarget(idx, event, target)) throw new Error(`unknown ${event} target "${target}"`);
}

export function recordQuestEvent(idx, save, event, target, amount = 1, now = save.lastSeen ?? 0) {
  assertQuestEvent(idx, event, target);
  if (!Number.isInteger(amount) || amount < 1) {
    throw new Error(`quest event amount must be a whole number >= 1, got ${amount}`);
  }
  syncQuests(idx, save, now);
  for (const def of idx.questDefs ?? []) {
    if (def.event !== event || def.target !== target) continue;
    const slot = save.quests[def.scope];
    const current = slot.progress[def.id] ?? 0;
    if (current >= def.count) continue;
    slot.progress[def.id] = Math.min(def.count, current + amount);
  }
  return save.quests;
}

export function questStatus(idx, save, now = save.lastSeen ?? 0) {
  const keys = questPeriodKeys(now);
  const state = syncQuests(idx, save, now);
  return (idx.questDefs ?? []).map((def) => {
    const slot = state[def.scope];
    const progress = progressOf(slot, def);
    const claimed = Boolean(slot.claimed[def.id]);
    const completed = progress >= def.count;
    return {
      id: def.id,
      name: def.name,
      scope: def.scope,
      event: def.event,
      target: def.target,
      count: def.count,
      reward: { ...(def.reward ?? {}) },
      progress,
      completed,
      claimed,
      claimable: completed && !claimed && !periodIsBehind(def.scope, slot, keys),
    };
  });
}

export function claimQuest(idx, save, questId, now = save.lastSeen ?? 0) {
  const keys = questPeriodKeys(now);
  const state = syncQuests(idx, save, now);
  const def = idx.questById?.get(questId) ?? (idx.questDefs ?? []).find((q) => q.id === questId);
  if (!def) return null;
  const slot = state[def.scope];
  if (periodIsBehind(def.scope, slot, keys)) return null;
  if (slot.claimed[def.id] || progressOf(slot, def) < def.count) return null;
  const reward = { ...(def.reward ?? {}) };
  // Preflight the whole reward before marking the claim or paying any part of it.
  for (const [currency, amount] of Object.entries(reward)) {
    if (!(currency in save.wallet)) throw new Error(`unknown currency "${currency}"`);
    if (!Number.isInteger(amount) || amount < 0) throw new Error(`amount must be a whole number >= 0, got ${amount}`);
  }
  slot.claimed[def.id] = true;
  for (const [currency, amount] of Object.entries(reward)) earn(save, currency, amount);
  return reward;
}

export function claimReadyQuests(idx, save, now = save.lastSeen ?? 0) {
  const keys = questPeriodKeys(now);
  const state = syncQuests(idx, save, now);
  const claimed = [];
  const total = {};
  for (const def of idx.questDefs ?? []) {
    const slot = state[def.scope];
    if (periodIsBehind(def.scope, slot, keys)) continue;
    if (slot.claimed[def.id] || progressOf(slot, def) < def.count) continue;
    const reward = claimQuest(idx, save, def.id, now);
    if (!reward) continue;
    claimed.push({ id: def.id, scope: def.scope, reward });
    for (const [currency, amount] of Object.entries(reward)) total[currency] = (total[currency] ?? 0) + amount;
  }
  return { claimed, total };
}
