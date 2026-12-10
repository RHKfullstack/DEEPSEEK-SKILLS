// Owns idle income while the game is closed: a share of the best cleared stage's reward, capped,
// and nothing for a clock that moved backwards.

function bestCleared(idx, save) {
  let best = null;
  for (const id of save.cleared) {
    const st = idx.stageById.get(id);
    if (st && (!best || st.order > best.order)) best = st;
  }
  return best;
}

export function offlineGains(idx, save, now) {
  const cfg = idx.data.offline;
  if (!cfg || now <= save.lastSeen) return { seconds: 0, rewards: {} };
  const seconds = Math.min((now - save.lastSeen) / 1000, cfg.capHours * 3600);
  const best = bestCleared(idx, save);
  const rewards = {};
  if (best) {
    const clears = (seconds / cfg.secondsPerClear) * cfg.rate;
    for (const [c, n] of Object.entries(best.reward ?? {})) rewards[c] = Math.floor(n * clears);
  }
  return { seconds: Math.floor(seconds), rewards };
}

/** Pays the gains and moves lastSeen forward; a clock set back never moves it back. */
export function claimOffline(idx, save, now, earnFn) {
  const gains = offlineGains(idx, save, now);
  for (const [c, n] of Object.entries(gains.rewards)) earnFn(save, c, n);
  if (now > save.lastSeen) save.lastSeen = now;
  return gains;
}
