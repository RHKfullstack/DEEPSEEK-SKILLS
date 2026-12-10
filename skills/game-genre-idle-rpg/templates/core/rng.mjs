// Owns seeded randomness: every battle, drop and chest can be replayed from its seed.

/** mulberry32 - small, fast, and identical on every JavaScript engine. */
export function createRng(seed) {
  let s = seed >>> 0 || 0x9e3779b9;
  const next = () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  return {
    next,
    chance: (p) => next() < p,
    int: (min, max) => min + Math.floor(next() * (max - min + 1)),
    /** Picks one entry by its `weight`; weights need not sum to 1. */
    weighted(entries) {
      const total = entries.reduce((n, e) => n + e.weight, 0);
      let r = next() * total;
      for (const e of entries) {
        r -= e.weight;
        if (r < 0) return e;
      }
      return entries[entries.length - 1];
    },
  };
}
