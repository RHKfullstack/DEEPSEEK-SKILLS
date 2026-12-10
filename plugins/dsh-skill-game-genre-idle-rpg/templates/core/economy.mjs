// Owns the wallet: whole numbers only, never negative, and a running total of every currency earned
// and spent, which the balance simulation reads to prove each currency has a sink.

export function upgradeCost(curve, level) {
  return Math.round(curve.base * Math.pow(curve.growth, level - 1));
}

function check(save, currency, amount) {
  if (!(currency in save.wallet)) throw new Error(`unknown currency "${currency}"`);
  if (!Number.isInteger(amount) || amount < 0) throw new Error(`amount must be a whole number >= 0, got ${amount}`);
}

export function earn(save, currency, amount) {
  check(save, currency, amount);
  save.wallet[currency] += amount;
  save.totals.earned[currency] = (save.totals.earned[currency] ?? 0) + amount;
}

/** Returns false and changes nothing when the wallet cannot pay. */
export function spend(save, currency, amount) {
  check(save, currency, amount);
  if (save.wallet[currency] < amount) return false;
  save.wallet[currency] -= amount;
  save.totals.spent[currency] = (save.totals.spent[currency] ?? 0) + amount;
  return true;
}
