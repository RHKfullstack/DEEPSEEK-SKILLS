// Owns the auto-battle: a fixed-step simulation that the scene drives with step(delta) and animates
// from the events it returns. The same code runs headless in the balance simulation.

import { createRng } from "./rng.mjs";

export const STEP = 0.1;
export const DEFAULT_TIME_LIMIT = 90;
const MAX_TICKS_PER_STEP = 50; // a hidden tab returns one huge delta; never replay more than 5 s at once

/** Damage before crit: attack times skill power, reduced by defence with diminishing returns. */
export function damageFormula(atk, power, def) {
  return (atk * power * 100) / (100 + Math.max(0, def));
}

export function createBattle({ idx, allies, waves, seed, timeLimit = DEFAULT_TIME_LIMIT }) {
  if (!allies?.length) throw new Error("battle needs at least one ally");
  if (!waves?.length || waves.some((w) => !w.length)) throw new Error("battle needs at least one non-empty wave");
  const rng = createRng(seed);
  let ticks = 0;
  let acc = 0;
  let wave = 0;
  let done = false;
  let won = false;
  const out = [];
  const time = () => Math.round(ticks * STEP * 10) / 10;
  const emit = (e) => out.push({ t: time(), ...e });

  const unit = (side, slot, spec) => ({
    uid: `${side}${wave}-${slot}`,
    side,
    slot,
    id: spec.id,
    art: spec.art,
    base: spec.stats,
    maxHp: spec.stats.hp,
    hp: spec.stats.hp,
    shield: 0,
    buffs: [],
    alive: true,
    attackTimer: 1 / spec.stats.spd,
    skills: (spec.skills ?? []).map((id) => {
      const def = idx.skills.get(id);
      return { def, timer: def.cooldown * 0.5 };
    }),
  });
  const team = allies.map((s, i) => unit("a", i, s));
  let foes = waves[0].map((s, i) => unit("e", i, s));
  emit({ type: "wave", wave: 1, waves: waves.length, enemies: foes.map((u) => u.uid) });

  const stat = (u, k) => u.base[k] * (1 + u.buffs.filter((b) => b.stat === k).reduce((n, b) => n + b.pct, 0));
  const living = (list) => list.filter((u) => u.alive);
  const sideOf = (u) => (u.side === "a" ? team : foes);
  const otherOf = (u) => (u.side === "a" ? foes : team);
  const lowest = (list) => living(list).sort((x, y) => x.hp / x.maxHp - y.hp / y.maxHp)[0];

  function pick(u, rule, hostile) {
    const pool = hostile ? otherOf(u) : sideOf(u);
    switch (rule) {
      case "self":
        return [u];
      case "all":
      case "allies":
        return living(pool);
      case "lowest":
        return [lowest(pool)].filter(Boolean);
      default:
        return living(pool).slice(0, 1); // "front"
    }
  }

  function hit(src, dst, power, skill) {
    let amount = damageFormula(stat(src, "atk"), power, stat(dst, "def"));
    const crit = rng.chance(Math.min(1, stat(src, "crit")));
    if (crit) amount *= stat(src, "critDmg");
    amount = Math.max(1, Math.round(amount));
    const absorbed = Math.min(dst.shield, amount);
    dst.shield -= absorbed;
    dst.hp = Math.max(0, dst.hp - (amount - absorbed));
    emit({ type: "damage", source: src.uid, target: dst.uid, amount, absorbed, crit, skill: skill ?? null });
    if (dst.hp === 0) {
      dst.alive = false;
      emit({ type: "death", target: dst.uid });
    }
  }

  function cast(u, def) {
    const hostile = def.kind === "damage";
    const targets = pick(u, def.target, hostile);
    if (!targets.length) return false;
    if (def.kind === "heal" && !targets.some((t) => t.hp < t.maxHp)) return false; // hold the heal until it matters
    emit({ type: "skill", source: u.uid, skill: def.id, targets: targets.map((t) => t.uid) });
    const amount = Math.round(stat(u, "atk") * def.power);
    for (const t of targets) {
      if (def.kind === "damage") hit(u, t, def.power, def.id);
      else if (def.kind === "heal") {
        const healed = Math.min(amount, t.maxHp - t.hp);
        t.hp += healed;
        emit({ type: "heal", source: u.uid, target: t.uid, amount: healed, skill: def.id });
      } else if (def.kind === "shield") {
        t.shield = Math.min(t.maxHp, t.shield + amount);
        emit({ type: "shield", source: u.uid, target: t.uid, amount, skill: def.id });
      } else if (def.kind === "buff") {
        t.buffs.push({ stat: def.stat, pct: def.pct, left: def.seconds });
        emit({ type: "buff", source: u.uid, target: t.uid, stat: def.stat, pct: def.pct, seconds: def.seconds, skill: def.id });
      }
    }
    return true;
  }

  function act(u) {
    if (!u.alive) return;
    u.buffs = u.buffs.filter((b) => (b.left -= STEP) > 0);
    for (const s of u.skills) {
      s.timer -= STEP;
      if (s.timer <= 0 && cast(u, s.def)) s.timer = s.def.cooldown;
    }
    u.attackTimer -= STEP;
    if (u.attackTimer <= 0) {
      const [target] = pick(u, "front", true);
      if (target) {
        emit({ type: "attack", source: u.uid, target: target.uid });
        hit(u, target, 1, null);
      }
      u.attackTimer += 1 / stat(u, "spd");
    }
  }

  function tick() {
    ticks++;
    for (const u of [...team, ...foes]) act(u);
    if (!living(team).length) finish(false, "defeat");
    else if (!living(foes).length) {
      if (wave + 1 < waves.length) {
        wave++;
        foes = waves[wave].map((s, i) => unit("e", i, s));
        emit({ type: "wave", wave: wave + 1, waves: waves.length, enemies: foes.map((u) => u.uid) });
      } else finish(true, "victory");
    } else if (ticks * STEP >= timeLimit) finish(false, "timeout");
  }

  function finish(result, reason) {
    done = true;
    won = result;
    emit({ type: "end", won, reason });
  }

  const view = (u) => ({ uid: u.uid, id: u.id, art: u.art, hp: u.hp, maxHp: u.maxHp, shield: u.shield, alive: u.alive });
  return {
    get done() {
      return done;
    },
    get won() {
      return won;
    },
    get seconds() {
      return time();
    },
    /** Advance by real seconds; returns the events to animate, oldest first. */
    step(dt) {
      acc += dt;
      let n = 0;
      while (acc >= STEP && !done && n < MAX_TICKS_PER_STEP) {
        tick();
        acc -= STEP;
        n++;
      }
      if (n === MAX_TICKS_PER_STEP) acc = 0;
      return out.splice(0);
    },
    /** Run to the end with no frame cap (headless simulation). */
    run() {
      while (!done) tick();
      return out.splice(0);
    },
    snapshot: () => ({ allies: team.map(view), enemies: foes.map(view), wave: wave + 1, waves: waves.length, seconds: time(), done, won }),
  };
}
