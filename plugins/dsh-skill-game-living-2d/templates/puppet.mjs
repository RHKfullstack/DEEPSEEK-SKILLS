// Owns how a living 2D body moves: bones, springs, blinking and every clip. No engine and no clock of its
// own, so the game, the motion board and the gate all run this same file.
//
//   const p = new Puppet(data);            data: what rig2d.py wrote
//   p.play("attack"); p.step(dt);          returns what happened: "hit" when a blow lands, "end", "land"
//   p.points                               x, y, u, v for every mesh point, feet at 0,0, y down
//
// "Forward" is where the character looks. A clip never says left or right.

const TAU = Math.PI * 2;
const BLEND = 0.12; // seconds to slide from one base clip into the next
const TRAIL_STEPS = 7;
const TRAIL_LIFE = 0.11;
const MAX_STEP = 1 / 60; // a long frame is cut up, so springs never explode
const UNCUT_TURN = 0.62; // an arm that was not cut free cannot turn further without tearing the body
const SPRING = { hz: 2.6, damp: 0.22, pull: 1.7, most: 0.6 };
const RANGED = new Set(["cast", "shoot", "flap", "whip"]);

const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
const wrap = (a) => a - TAU * Math.round(a / TAU);
const smooth = (t) => t * t * (3 - 2 * t);
const snap = (t) => 1 - (1 - t) ** 3;

/** Walks through [time, value] keys. A third entry "snap" arrives fast and settles; the rest ease both ways. */
function keys(t, list) {
  if (t <= list[0][0]) return list[0][1];
  for (let i = 1; i < list.length; i++) {
    if (t > list[i][0]) continue;
    const k = (t - list[i - 1][0]) / (list[i][0] - list[i - 1][0]);
    return list[i - 1][1] + (list[i][1] - list[i - 1][1]) * (list[i][2] === "snap" ? snap(k) : smooth(k));
  }
  return list[list.length - 1][1];
}

export class Puppet {
  constructor(data, { seed = 1 } = {}) {
    this.data = data;
    this.fwd = data.faces === "left" ? -1 : 1;
    this.height = data.size[1];
    this.weight = Math.max(0.5, data.weight ?? 1);
    this.hover = data.moves === "fly" ? (data.hover || 8) / 100 : 0;
    this.seed = (seed * 2654435761) >>> 0 || 1;
    const [gx, gy] = data.ground;
    this.bones = data.bones.map((b, i) => {
      const dx = b.b[0] - b.a[0];
      const dy = b.b[1] - b.a[1];
      return { ...b, i, ax: b.a[0] - gx, ay: b.a[1] - gy, bx: b.b[0] - gx, by: b.b[1] - gy, len: Math.max(1, Math.hypot(dx, dy)), rest: Math.atan2(dy, dx), phase: (i * 2.4) % TAU };
    });
    const role = (name) => this.bones.filter((b) => b.role === name);
    this.body = role("body")[0];
    this.upright = Math.abs(this.body.by - this.body.ay) > Math.abs(this.body.bx - this.body.ax);
    this.legs = role("leg").sort((a, b) => a.bx - b.bx);
    this.arms = role("arm");
    this.wings = role("wing");
    this.jaws = role("jaw");
    this.tails = role("tail");
    this.head = role("head")[0];
    this.striker = this.bones.find((b) => b.id === data.attack.with) ?? this.arms[0] ?? this.head ?? this.body;
    this.weapon = this.bones.find((b) => b.role === "weapon" && b.of === this.striker.i) ?? null;
    const n = this.bones.length;
    this.pose = new Float64Array(n * 5); // per bone: turn, along, across, dx, dy
    this.root = { x: 0, y: 0, turn: 0, sx: 0, sy: 0 };
    this.turns = new Float64Array(n); // the whole turn of each bone now
    this.mats = new Float64Array(n * 6);
    this.top = [1, 0, 0, 1, 0, 0];
    this.soft = new Map();
    for (const b of [...role("loose"), ...this.tails]) this.soft.set(b.i, { b, q: 0, w: 0, seen: false, px: 0, py: 0, vx: 0, vy: 0, turn: 0 });
    this.time = this.random() * 3;
    this.base = { name: "idle", t: this.random() * 2 };
    this.last = null;
    this.act = null;
    this.blinkAt = 1 + this.random() * 3;
    this.shut = 0;
    this.trail = [];
    this.drag = { x: 0, y: 0 }; // how fast the game carries the body (picture pixels a second), so hair lags behind
    this.build();
    this.solve(0);
    this.skin();
  }

  random() {
    this.seed = (Math.imul(this.seed, 1664525) + 1013904223) >>> 0;
    return this.seed / 4294967296;
  }

  /** True when the blow flies to the target instead of the body going there. */
  get ranged() {
    return RANGED.has(this.data.attack.how);
  }

  stepRate() {
    return (this.legs.length > 2 ? 2.6 : 1.7) / Math.sqrt(this.weight);
  }

  stride() {
    return this.legs.length ? Math.max(this.height * 0.045, Math.min(...this.legs.map((l) => l.len)) * 0.42) : 0;
  }

  /** How fast the feet walk, in picture pixels a second. Carry the body at this speed and no foot slides. */
  get pace() {
    return this.legs.length && this.data.moves !== "hop" && this.data.moves !== "fly" ? 4 * this.stride() * this.stepRate() : this.height * 0.42;
  }

  build() {
    const { parts, lids, sheet, trail, ground } = this.data;
    const points = [];
    const quads = [];
    this.seats = [];
    const push = (p, lid) => {
      const first = points.length / 4;
      for (let k = 0; k < p.xy.length; k += 2) {
        points.push(0, 0, (p.xy[k] + p.uv[0]) / sheet[0], (p.xy[k + 1] + p.uv[1]) / sheet[1]);
        this.seats.push({ x: p.xy[k] - ground[0], y: p.xy[k + 1] - ground[1], on: p.on[k / 2], lid });
      }
      for (const q of p.quads) quads.push(first + q);
    };
    for (const p of parts) push(p, false);
    for (const p of lids) push(p, true);
    this.ribbon = points.length / 4;
    for (let k = 0; k <= TRAIL_STEPS; k++) {
      const u = (trail[0] + 1 + ((trail[2] - 2) * k) / TRAIL_STEPS) / sheet[0];
      points.push(0, 0, u, (trail[1] + 1) / sheet[1], 0, 0, u, (trail[1] + trail[3] - 1) / sheet[1]);
      const at = this.ribbon + k * 2;
      if (k) quads.push(at - 2, at, at - 1, at + 1);
    }
    const rows = this.seats.map((s) => s.y).sort((a, b) => a - b);
    this.crown = rows[Math.floor(rows.length * 0.12)]; // where its back is, below the feelers and the leaves
    this.points = points;
    this.quads = quads; // four points each: upper left, upper right, lower left, lower right
  }

  /** "idle", "walk" and "win" go on until another one comes. The rest run once over them. Returns their seconds. */
  play(name, { speed = 1, power = 1 } = {}) {
    if (BASE[name]) {
      if (this.base.name === name) return 0;
      this.last = { ...this.base, left: BLEND };
      this.base = { name, t: 0 };
      return 0;
    }
    const blow = name === "attack" || name === "skill";
    const clip = CLIPS[blow ? this.data.attack.how : name];
    if (!clip) throw new Error(`puppet: no clip called ${name}`);
    const pace = speed / this.slowness(name, clip);
    this.act = { name, clip, t: 0, speed: pace, power: name === "skill" ? power * 1.3 : power, told: false, over: false };
    this.trail.length = 0;
    return clip.time / pace;
  }

  slowness(name, clip) {
    return (clip.heavy ? this.weight ** 0.35 : 1) * (name === "skill" ? 1.18 : 1);
  }

  /** Seconds from the start of a blow until it lands. */
  hitTime(name = "attack", speed = 1) {
    const clip = CLIPS[this.data.attack.how];
    return (clip.hit * this.slowness(name, clip)) / speed;
  }

  step(dt) {
    const out = [];
    for (let left = Math.min(dt, 0.25); left > 1e-9; left -= MAX_STEP) this.tick(Math.min(left, MAX_STEP), out);
    this.skin();
    return out;
  }

  tick(dt, out) {
    this.time += dt;
    this.base.t += dt;
    if (this.last) {
      this.last.t += dt;
      this.last.left -= dt;
      if (this.last.left <= 0) this.last = null;
    }
    this.blinkAt -= dt;
    this.shut = Math.max(0, this.shut - dt);
    if (this.blinkAt <= 0) {
      this.shut = 0.11;
      this.blinkAt = this.random() < 0.2 ? 0.25 : 1.8 + this.random() * 3.6;
    }
    const before = this.root.y;
    this.pose.fill(0);
    Object.assign(this.root, { x: 0, y: 0, turn: 0, sx: 0, sy: 0 });
    const a = this.act;
    const calm = a ? 1 - (a.clip.over ?? 0.75) * Math.min(1, a.t * 12) * (a.clip.stay ? 1 : clamp((a.clip.time - a.t) * 8, 0, 1)) : 1;
    const fresh = this.last ? 1 - smooth(clamp(this.last.left / BLEND, 0, 1)) : 1;
    BASE[this.base.name](this, this.base.t, calm * fresh);
    if (this.last) BASE[this.last.name](this, this.last.t, calm * (1 - fresh));
    this.root.y -= this.hover * this.height;
    if (a) {
      a.t += dt * a.speed;
      a.clip.run(this, Math.min(a.t, a.clip.time), a.power);
      if (a.clip.hit && !a.told && a.t >= a.clip.hit) {
        a.told = true;
        out.push("hit");
      }
      if (a.clip.shut) this.shut = Math.max(this.shut, 0.02);
      if (a.t >= a.clip.time && !a.over) {
        a.over = true;
        out.push("end");
        if (!a.clip.stay) this.act = null;
      }
    }
    if (!this.hover && before < -this.height * 0.03 && this.root.y >= -this.height * 0.012) out.push("land");
    this.solve(dt);
    this.mark(dt);
  }

  /** Adds to a bone: turn (forward), longer along itself, wider across, moved forward and down. */
  add(bone, turn = 0, along = 0, across = 0, dx = 0, dy = 0) {
    if (!bone) return;
    const k = bone.i * 5;
    this.pose[k] += turn * this.fwd;
    if (bone.role === "arm" && !bone.cut) this.pose[k] = clamp(this.pose[k], -UNCUT_TURN, UNCUT_TURN);
    this.pose[k + 1] += along;
    this.pose[k + 2] += across;
    this.pose[k + 3] += dx * this.fwd;
    this.pose[k + 4] += dy;
  }

  /** Moves the whole body; what makes it taller makes it thinner. */
  move(x = 0, y = 0, turn = 0, tall = 0) {
    this.root.x += x * this.fwd;
    this.root.y += y;
    this.root.turn += turn * this.fwd;
    this.root.sy += tall;
    this.root.sx -= tall * 0.8;
  }

  /** The turn that brings a bone to an angle, the short way: 0 forward, 90 up, 180 back, -90 down (degrees). */
  aim(bone, degrees) {
    const now = this.fwd > 0 ? -bone.rest : bone.rest - Math.PI;
    return -wrap((degrees * Math.PI) / 180 - now);
  }

  solve(dt) {
    const { root, pose, turns, mats } = this;
    for (const b of this.bones) {
      const k = b.i * 5;
      let along = 1 + pose[k + 1];
      let across = 1 + pose[k + 2];
      let px = b.ax;
      let py = b.ay;
      let x;
      let y;
      let whole = pose[k];
      if (b.of < 0) {
        if (!this.upright) {
          px = (b.ax + b.bx) / 2;
          py = Math.max(b.ay, b.by);
        }
        x = px + pose[k + 3];
        y = py + pose[k + 4];
      } else {
        [x, y] = this.through(b.of, b.ax, b.ay);
        if (b.role === "leg") {
          // a leg joins a moving hip to a foot that stays where it was put
          const fx = b.bx + pose[k + 3] - x;
          const fy = b.by + pose[k + 4] - y;
          whole = wrap(Math.atan2(fy, fx) - b.rest);
          along = clamp(Math.hypot(fx, fy) / b.len, 0.45, 1.6);
          across = 1 + (1 - along) * 0.35;
        } else {
          whole += turns[b.of];
          const s = this.soft.get(b.i);
          if (s) whole += this.spring(s, x, y, whole, dt);
          x += pose[k + 3];
          y += pose[k + 4];
        }
      }
      turns[b.i] = whole;
      const c = Math.cos(b.rest); // stretch along the bone, then turn
      const s = Math.sin(b.rest);
      const a11 = along * c * c + across * s * s;
      const a12 = (along - across) * c * s;
      const a22 = along * s * s + across * c * c;
      const C = Math.cos(whole);
      const S = Math.sin(whole);
      const m = b.i * 6;
      mats[m] = C * a11 - S * a12;
      mats[m + 1] = C * a12 - S * a22;
      mats[m + 2] = S * a11 + C * a12;
      mats[m + 3] = S * a12 + C * a22;
      mats[m + 4] = x - mats[m] * px - mats[m + 1] * py;
      mats[m + 5] = y - mats[m + 2] * px - mats[m + 3] * py;
    }
    const c = Math.cos(root.turn);
    const s = Math.sin(root.turn);
    const sx = 1 + root.sx;
    const sy = 1 + root.sy;
    const mid = this.hover ? -this.height * 0.45 : 0; // a flier turns about its middle, the rest about their feet
    this.top = [c * sx, -s * sy, s * sx, c * sy, root.x + s * sy * mid, root.y + mid - c * sy * mid];
  }

  /** How far the middle of the body is from its feet, sideways; its shadow lies there. */
  get middle() {
    return this.tip(this.body, 0.5)[0] * 0.6 + (this.head ? this.tip(this.head, 0.3)[0] : this.tip(this.body)[0]) * 0.4;
  }

  through(i, x, y) {
    const { mats } = this;
    const m = i * 6;
    return [mats[m] * x + mats[m + 1] * y + mats[m + 4], mats[m + 2] * x + mats[m + 3] * y + mats[m + 5]];
  }

  /** A point of a bone as it is drawn: 0 at its start, 1 at its end, more beyond it. */
  tip(bone, far = 1) {
    const [x, y] = this.through(bone.i, bone.ax + (bone.bx - bone.ax) * far, bone.ay + (bone.by - bone.ay) * far);
    const r = this.top;
    return [r[0] * x + r[1] * y + r[4], r[2] * x + r[3] * y + r[5]];
  }

  /** Hair, leaves and tails hang on a spring and lag behind what carries them. */
  spring(s, ax, ay, turn, dt) {
    if (!dt) return s.q;
    const x = ax + this.root.x;
    const y = ay + this.root.y;
    if (!s.seen) Object.assign(s, { seen: true, px: x, py: y, turn });
    const vx = (x - s.px) / dt + this.drag.x;
    const vy = (y - s.py) / dt + this.drag.y;
    const fx = clamp((vx - s.vx) / dt, -9000, 9000);
    const fy = clamp((vy - s.vy) / dt, -9000, 9000);
    const spun = clamp(wrap(turn - s.turn), -0.5, 0.5);
    Object.assign(s, { px: x, py: y, vx, vy, turn });
    const dir = s.b.rest + turn + s.q;
    const stiff = s.b.stiff ?? 1;
    const push = ((Math.sin(dir) * fx - Math.cos(dir) * fy) * SPRING.pull) / this.height;
    const w0 = TAU * SPRING.hz * Math.sqrt(stiff);
    const breeze = (0.05 / stiff) * Math.sin(this.time * 1.9 + s.b.phase) + (s.b.role === "tail" ? 0.07 * Math.sin(this.time * 3.1) : 0);
    s.w = clamp(s.w + (push - w0 * w0 * (s.q - breeze) - 2 * SPRING.damp * w0 * s.w) * dt, -14, 14);
    s.q += s.w * dt - (spun * 0.35) / stiff;
    const most = this.soft.has(s.b.of) ? SPRING.most * 0.5 : SPRING.most; // a leaf on a stem bends with the stem
    return most * Math.tanh(s.q / most);
  }

  /** The white streak behind a weapon while a blow is on its way. */
  mark(dt) {
    for (const t of this.trail) t.age += dt;
    while (this.trail.length && this.trail[this.trail.length - 1].age > TRAIL_LIFE) this.trail.pop();
    const a = this.act;
    if (!a?.clip.streak || a.t < a.clip.streak[0] || a.t > a.clip.streak[1]) return;
    const b = this.weapon ?? this.striker;
    this.trail.unshift({ age: 0, out: this.tip(b, 1.12), mid: this.tip(b, 0.2) });
  }

  skin() {
    const { points, seats, mats, top: r } = this;
    const shut = this.shut > 0;
    for (let i = 0; i < seats.length; i++) {
      const { x, y, on, lid } = seats[i];
      if (lid && !shut) {
        points[i * 4] = points[i * 4 + 1] = 0;
        continue;
      }
      let wx = 0;
      let wy = 0;
      for (let k = 0; k < on.length; k += 2) {
        const m = on[k] * 6;
        const w = on[k + 1];
        wx += w * (mats[m] * x + mats[m + 1] * y + mats[m + 4]);
        wy += w * (mats[m + 2] * x + mats[m + 3] * y + mats[m + 5]);
      }
      points[i * 4] = r[0] * wx + r[1] * wy + r[4];
      points[i * 4 + 1] = r[2] * wx + r[3] * wy + r[5];
    }
    const n = this.trail.length;
    for (let k = 0; k <= TRAIL_STEPS; k++) {
      const s = n > 1 ? this.trail[Math.round(((TRAIL_STEPS - k) / TRAIL_STEPS) * (n - 1))] : null;
      const at = (this.ribbon + k * 2) * 4;
      [points[at], points[at + 1]] = s ? s.out : [0, 0];
      [points[at + 4], points[at + 5]] = s ? s.mid : [0, 0];
    }
  }
}

function flutter(p, k) {
  const beats = p.hover ? 13 : 2.2 + 7 * k;
  p.wings.forEach((w, i) => {
    const beat = Math.sin(p.time * TAU * beats + i * 0.5);
    p.add(w, 0.24 * beat * k, 0, -0.28 * (0.5 + 0.5 * beat) * k);
  });
}

// What goes on until something else comes. k is how much of it shows.
const BASE = {
  idle(p, t, k) {
    const H = p.height;
    const w = (TAU * 0.5) / p.weight ** 0.25;
    const breath = Math.sin(t * w);
    if (p.hover) p.move(0, Math.sin(t * 2.6) * H * 0.028 * k, 0.03 * Math.sin(t * 1.3) * k);
    flutter(p, p.hover ? 1 : 0.1 * k);
    const deep = p.legs.length ? 0.024 : 0.032;
    p.add(p.body, 0.012 * Math.sin(t * w * 0.5) * k, deep * breath * k, -deep * 0.7 * breath * k);
    p.add(p.head, 0.026 * Math.sin(t * w - 0.9) * k, 0.008 * breath * k, 0, 0, -H * 0.004 * breath * k);
    p.arms.forEach((a, i) => p.add(a, (0.06 * Math.sin(t * w - 1.1 - i * 0.5) + 0.02) * k, 0, 0, 0, -H * 0.005 * breath * k));
    p.jaws.forEach((j, i) => p.add(j, 0.1 * Math.sin(t * w * 1.7 + i * 2.2) * k));
    p.add(p.weapon, 0.03 * Math.sin(t * w - 1.6) * k);
  },

  walk(p, t, k) {
    const H = p.height;
    const f = p.stepRate();
    if (p.hover) {
      p.move(0, Math.sin(t * 5) * H * 0.02 * k, 0.14 * k);
      flutter(p, 1);
      return;
    }
    if (p.legs.length && p.data.moves !== "hop") {
      const reach = p.stride();
      p.legs.forEach((l, i) => {
        const u = (t * f + (i % 2) * 0.5 + Math.floor(i / 2) * 0.12) % 1;
        const down = u < 0.5; // half the time the foot stands and the body passes over it
        const x = down ? reach * (1 - 4 * u) : -reach * Math.cos((u - 0.5) * TAU);
        const y = down ? 0 : -Math.sin((u - 0.5) * TAU) * H * (p.legs.length > 2 ? 0.035 : 0.05);
        p.add(l, 0, 0, 0, x * k, y * k);
      });
      const s = Math.sin(t * f * TAU);
      p.add(p.body, (0.07 + 0.02 * s) * k, 0.02 * Math.abs(s) * k, 0, 0, -H * 0.016 * Math.abs(s) * k);
      p.add(p.head, (-0.035 + 0.03 * Math.sin(t * f * TAU * 2 - 0.8)) * k);
      p.arms.forEach((a, i) => p.add(a, 0.42 * Math.sin(t * f * TAU + i * Math.PI) * k));
      return;
    }
    if (p.data.moves === "crawl") {
      const s = Math.sin(t * TAU * 0.9);
      p.add(p.body, 0, 0.07 * s * k, -0.05 * s * k);
      p.add(p.head, 0.06 * Math.cos(t * TAU * 0.9) * k, 0, 0, H * 0.02 * s * k);
      p.move(0, 0, 0, -0.02 * s * k);
      return;
    }
    const u = (t * 1.9) % 1;
    const up = Math.sin(Math.min(1, u / 0.78) * Math.PI);
    p.move(0, -up * H * 0.11 * k, 0.05 * Math.sin(u * TAU) * k, (u > 0.78 ? -0.1 * Math.sin(((u - 0.78) / 0.22) * Math.PI) : 0.05 * up) * k);
    p.legs.forEach((l) => p.add(l, 0, 0, 0, -H * 0.02 * up * k, -up * H * 0.02 * k));
    p.arms.forEach((a) => p.add(a, -0.35 * up * k));
    flutter(p, 0.8 * up * k);
  },

  win(p, t, k) {
    const H = p.height;
    const u = (t * 1.5) % 1;
    const up = Math.sin(Math.min(1, u / 0.7) * Math.PI);
    p.move(0, -H * 0.13 * up * k, 0.06 * Math.sin(t * 4.7) * k, (u > 0.7 ? -0.12 * Math.sin(((u - 0.7) / 0.3) * Math.PI) : 0.05 * up) * k);
    p.legs.forEach((l, i) => p.add(l, 0, 0, 0, (i % 2 ? 1 : -1) * H * 0.015 * up * k, -up * H * 0.02 * k));
    p.arms.forEach((a) => p.add(a, (p.aim(a, 60) * 0.8 + 0.2 * Math.sin(t * 14) * up) * k));
    p.add(p.head, (-0.08 + 0.07 * Math.sin(t * 9)) * k);
    flutter(p, p.hover ? 1 : k);
  },
};

// How a whole body goes into a blow: back and low, then out and long, then home.
function lunge(p, t, at, end, power, back, out, lean) {
  const H = p.height;
  p.move(
    keys(t, [[0, 0], [at * 0.62, -back * H], [at, out * H * power, "snap"], [at + 0.1, out * H * 0.9 * power], [end, 0]]),
    0,
    keys(t, [[0, 0], [at * 0.62, -lean * 0.55], [at, lean * power, "snap"], [at + 0.12, lean * 0.8], [end, 0]]),
    keys(t, [[0, 0], [at * 0.62, -0.1], [at, 0.09 * power, "snap"], [at + 0.07, -0.07], [at + 0.17, 0.02], [end, 0]]),
  );
}

// The head whips after the body, and the feet go apart to hold the weight.
function brace(p, t, at, end, deep = 1) {
  p.add(p.head, keys(t, [[0, 0], [at * 0.7, -0.12 * deep], [at + 0.03, 0.14 * deep, "snap"], [end, 0]]));
  const wide = keys(t, [[0, 0], [at * 0.8, 0.3], [at, 1, "snap"], [at + 0.14, 1], [end, 0]]) * p.height * 0.045;
  const last = Math.max(1, p.legs.length - 1);
  p.legs.forEach((l, i) => p.add(l, 0, 0, 0, ((i / last) * 2 - 1) * wide * p.fwd));
}

const others = (p, turn) => p.arms.forEach((a) => a !== p.striker && p.add(a, turn));

// What happens once. hit: when the blow lands; streak: while the weapon leaves a trail; over: how much it
// hides the clip below it; heavy: a heavier body takes longer; stay: the last pose is kept.
const CLIPS = {
  slash: { time: 0.62, hit: 0.24, streak: [0.16, 0.3], heavy: true, run(p, t, k) {
    lunge(p, t, 0.24, 0.62, k, 0.06, 0.16, 0.2);
    brace(p, t, 0.24, 0.62);
    const wind = p.aim(p.striker, 125);
    const turn = 2.8 * Math.min(1.1, k);
    const H = p.height;
    p.add(p.striker, keys(t, [[0, 0], [0.16, wind], [0.24, wind + turn, "snap"], [0.36, wind + turn * 1.03], [0.62, 0]]), 0, 0, keys(t, [[0, 0], [0.16, 0.02 * H], [0.22, 0.12 * H * k, "snap"], [0.34, 0.07 * H], [0.62, 0]]), keys(t, [[0, 0], [0.16, -0.05 * H], [0.24, 0, "snap"], [0.62, 0]]));
    const long = keys(t, [[0, 0], [0.16, 0.1], [0.22, 0.55 * k, "snap"], [0.34, 0.15], [0.62, 0]]); // a fast blade looks longer
    p.add(p.weapon, keys(t, [[0, 0], [0.16, -0.5], [0.2, -0.7], [0.27, 0.35, "snap"], [0.62, 0]]), long, long * 0.3);
    others(p, keys(t, [[0, 0], [0.16, 0.35], [0.24, -0.6, "snap"], [0.62, 0]]));
  } },
  stab: { time: 0.58, hit: 0.22, streak: [0.15, 0.26], heavy: true, run(p, t, k) {
    const H = p.height;
    lunge(p, t, 0.22, 0.58, k, 0.08, 0.22, 0.16);
    brace(p, t, 0.22, 0.58);
    const point = p.aim(p.striker, 2);
    p.add(p.striker, keys(t, [[0, 0], [0.13, point * 0.75], [0.22, point, "snap"], [0.34, point], [0.58, 0]]), 0, 0, keys(t, [[0, 0], [0.13, -0.09 * H], [0.22, 0.1 * H * k, "snap"], [0.34, 0.08 * H], [0.58, 0]]));
    if (p.weapon) p.add(p.weapon, keys(t, [[0, 0], [0.13, 1], [0.34, 1], [0.58, 0]]) * clamp(wrap(p.aim(p.weapon, 0) - point), -2.2, 2.2));
    others(p, keys(t, [[0, 0], [0.22, -0.5, "snap"], [0.58, 0]]));
  } },
  bash: { time: 0.64, hit: 0.25, heavy: true, run(p, t, k) {
    const H = p.height;
    lunge(p, t, 0.25, 0.64, k, 0.09, 0.24, 0.26);
    brace(p, t, 0.25, 0.64, 1.2);
    const big = keys(t, [[0, 0], [0.16, -0.06], [0.25, 0.22 * k, "snap"], [0.38, 0.14], [0.64, 0]]);
    p.add(p.striker, keys(t, [[0, 0], [0.16, -0.25], [0.25, 0.2, "snap"], [0.64, 0]]), big, big, keys(t, [[0, 0], [0.16, -0.05 * H], [0.25, 0.15 * H, "snap"], [0.38, 0.11 * H], [0.64, 0]]), keys(t, [[0, 0], [0.25, -0.05 * H, "snap"], [0.64, 0]]));
    others(p, keys(t, [[0, 0], [0.16, 0.4], [0.25, -0.8, "snap"], [0.64, 0]]));
  } },
  whip: { time: 0.74, hit: 0.3, streak: [0.2, 0.36], heavy: true, run(p, t, k) {
    lunge(p, t, 0.3, 0.74, k, 0.06, 0.08, 0.18);
    brace(p, t, 0.3, 0.74);
    const wind = p.aim(p.striker, 115);
    const arm = keys(t, [[0, 0], [0.2, wind], [0.3, wind + 1.95, "snap"], [0.42, wind + 1.8], [0.74, 0]]);
    p.add(p.striker, arm);
    // the lash flies straight out, whatever the arm does
    if (p.weapon) p.add(p.weapon, keys(t, [[0, 0], [0.18, 0.1], [0.28, 1, "snap"], [0.44, 1], [0.74, 0]]) * wrap(p.aim(p.weapon, -3) - arm), keys(t, [[0, 0], [0.2, -0.1], [0.3, 1.5 * k, "snap"], [0.42, 1.1], [0.6, 0], [0.74, 0]]), keys(t, [[0, 0], [0.3, -0.5, "snap"], [0.42, -0.4], [0.6, 0], [0.74, 0]]));
  } },
  slam: { time: 0.95, hit: 0.42, heavy: true, run(p, t, k) {
    const H = p.height;
    p.move(
      keys(t, [[0, 0], [0.24, -0.05 * H], [0.42, 0.14 * H * k, "snap"], [0.6, 0.13 * H], [0.95, 0]]),
      keys(t, [[0, 0], [0.12, 0], [0.31, -0.15 * H * k], [0.42, 0], [0.95, 0]]),
      keys(t, [[0, 0], [0.28, -0.15], [0.42, 0.22, "snap"], [0.6, 0.16], [0.95, 0]]),
      keys(t, [[0, 0], [0.12, -0.13], [0.3, 0.1], [0.42, -0.2 * k, "snap"], [0.55, 0.05], [0.68, -0.02], [0.95, 0]]),
    );
    p.arms.forEach((a) => {
      const up = p.aim(a, 80);
      p.add(a, keys(t, [[0, 0], [0.28, up], [0.42, up * 0.12, "snap"], [0.6, up * 0.08], [0.95, 0]]), keys(t, [[0, 0], [0.3, 0.12], [0.42, 0.2, "snap"], [0.95, 0]]));
    });
    p.add(p.head, keys(t, [[0, 0], [0.28, -0.22], [0.42, 0.24, "snap"], [0.6, 0.14], [0.95, 0]]), 0, 0, keys(t, [[0, 0], [0.28, -0.03 * H], [0.42, 0.05 * H, "snap"], [0.95, 0]]));
    const lift = keys(t, [[0, 0], [0.31, 1], [0.42, 0], [0.95, 0]]);
    p.legs.forEach((l, i) => p.add(l, 0, 0, 0, (i % 2 ? 1 : -1) * H * 0.02 * lift, -H * 0.02 * lift));
    flutter(p, lift);
  } },
  bite: { time: 0.56, hit: 0.22, heavy: true, run(p, t, k) {
    const H = p.height;
    lunge(p, t, 0.22, 0.56, k, 0.07, 0.2, 0.14);
    p.add(p.head, keys(t, [[0, 0], [0.14, -0.26], [0.22, 0.24 * k, "snap"], [0.3, 0.16], [0.56, 0]]), keys(t, [[0, 0], [0.14, -0.05], [0.22, 0.07, "snap"], [0.56, 0]]), 0, keys(t, [[0, 0], [0.14, -0.05 * H], [0.22, 0.1 * H * k, "snap"], [0.3, 0.07 * H], [0.56, 0]]), keys(t, [[0, 0], [0.14, -0.03 * H], [0.22, 0.02 * H, "snap"], [0.56, 0]]));
    p.jaws.forEach((j, i) => p.add(j, (i % 2 ? 1 : -1) * keys(t, [[0, 0], [0.15, 0.5], [0.22, -0.35, "snap"], [0.3, 0.1], [0.56, 0]])));
    p.arms.forEach((a) => p.add(a, keys(t, [[0, 0], [0.14, -0.4], [0.22, 0.5, "snap"], [0.56, 0]])));
    p.legs.forEach((l, i) => p.add(l, 0, 0, 0, (i % 2 ? 1 : -1) * keys(t, [[0, 0], [0.22, H * 0.025, "snap"], [0.56, 0]])));
    flutter(p, keys(t, [[0, 0], [0.12, 1], [0.35, 1], [0.56, 0]]));
  } },
  ram: { time: 0.66, hit: 0.27, heavy: true, run(p, t, k) {
    const H = p.height;
    p.move(
      keys(t, [[0, 0], [0.18, -0.12 * H], [0.27, 0.26 * H * k, "snap"], [0.35, 0.2 * H], [0.66, 0]]),
      keys(t, [[0, 0], [0.22, 0], [0.26, -0.03 * H], [0.32, -0.05 * H], [0.42, 0], [0.66, 0]]),
      keys(t, [[0, 0], [0.18, 0.07], [0.27, 0.12, "snap"], [0.35, -0.14], [0.66, 0]]),
      keys(t, [[0, 0], [0.18, -0.14], [0.25, 0.02], [0.27, 0.1], [0.34, -0.1], [0.45, 0.03], [0.66, 0]]),
    );
    p.add(p.head, keys(t, [[0, 0], [0.18, 0.22], [0.27, 0.1, "snap"], [0.34, -0.2], [0.66, 0]]), 0, 0, keys(t, [[0, 0], [0.18, -0.04 * H], [0.27, 0.05 * H, "snap"], [0.66, 0]]));
    const run = Math.sin(t * 60) * keys(t, [[0, 0], [0.05, 1], [0.24, 1], [0.32, 0]]); // the feet scrabble before it goes
    p.legs.forEach((l, i) => p.add(l, 0, 0, 0, (i % 2 ? 1 : -1) * run * H * 0.035, -Math.max(0, (i % 2 ? 1 : -1) * run) * H * 0.02));
    p.arms.forEach((a) => p.add(a, keys(t, [[0, 0], [0.27, -0.6, "snap"], [0.66, 0]])));
  } },
  sting: { time: 0.74, hit: 0.31, heavy: true, run(p, t, k) {
    const H = p.height;
    p.move(
      keys(t, [[0, 0], [0.18, -0.1 * H], [0.31, 0.24 * H * k, "snap"], [0.4, 0.2 * H], [0.74, 0]]),
      keys(t, [[0, 0], [0.2, -0.16 * H], [0.31, 0.02 * H, "snap"], [0.4, 0], [0.74, 0]]),
      keys(t, [[0, 0], [0.15, 0.3], [0.31, -1.35, "snap"], [0.42, -1.2], [0.74, 0]]),
      keys(t, [[0, 0], [0.18, -0.06], [0.31, 0.08, "snap"], [0.74, 0]]),
    );
    p.tails.forEach((b) => p.add(b, keys(t, [[0, 0], [0.18, 0.15], [0.31, -0.3, "snap"], [0.74, 0]]), keys(t, [[0, 0], [0.31, 0.3, "snap"], [0.74, 0]])));
  } },
  flap: { time: 0.8, hit: 0.34, over: 0.4, heavy: true, run(p, t, k) {
    const H = p.height;
    p.move(keys(t, [[0, 0], [0.34, -0.05 * H], [0.8, 0]]), keys(t, [[0, 0], [0.24, -0.16 * H], [0.5, -0.12 * H], [0.8, 0]]), keys(t, [[0, 0], [0.24, -0.2], [0.34, 0.16, "snap"], [0.8, 0]]));
    p.wings.forEach((w) => p.add(w, keys(t, [[0, 0], [0.24, -0.9], [0.34, 0.8 * k, "snap"], [0.45, 0.5], [0.8, 0]]), keys(t, [[0, 0], [0.24, 0.15], [0.8, 0]])));
    p.add(p.head, keys(t, [[0, 0], [0.24, -0.15], [0.34, 0.15, "snap"], [0.8, 0]]));
  } },
  cast: { time: 0.86, hit: 0.4, over: 0.5, run(p, t, k) {
    const H = p.height;
    p.move(
      keys(t, [[0, 0], [0.3, -0.02 * H], [0.4, 0.05 * H, "snap"], [0.86, 0]]),
      keys(t, [[0, 0], [0.12, 0], [0.34, -0.09 * H * k], [0.5, -0.07 * H], [0.74, 0], [0.86, 0]]),
      keys(t, [[0, 0], [0.32, -0.09], [0.4, 0.1, "snap"], [0.86, 0]]),
      keys(t, [[0, 0], [0.12, -0.1], [0.34, 0.07], [0.44, 0.03], [0.74, -0.06], [0.86, 0]]),
    );
    p.arms.forEach((a, i) => {
      const up = clamp(p.aim(a, 55), -1.9, 1.9);
      p.add(a, keys(t, [[0, 0], [0.32, up * (i ? 0.85 : 1)], [0.4, up * 0.45, "snap"], [0.86, 0]]), 0, 0, 0, keys(t, [[0, 0], [0.32, -0.02 * H], [0.86, 0]]));
    });
    p.add(p.head, keys(t, [[0, 0], [0.32, -0.12], [0.42, 0.1, "snap"], [0.86, 0]]));
    const off = keys(t, [[0, 0], [0.12, 0], [0.34, 1], [0.74, 0], [0.86, 0]]);
    p.legs.forEach((l) => p.add(l, 0, 0, 0, 0, -H * 0.012 * off));
  } },
  shoot: { time: 0.6, hit: 0.24, over: 0.6, run(p, t, k) {
    const H = p.height;
    const point = p.aim(p.striker, 4);
    p.add(p.striker, keys(t, [[0, 0], [0.16, point], [0.24, point], [0.28, point - 0.35 * k, "snap"], [0.6, 0]]), 0, 0, keys(t, [[0, 0], [0.24, 0], [0.28, -0.06 * H, "snap"], [0.6, 0]]));
    p.move(keys(t, [[0, 0], [0.24, 0.01 * H], [0.29, -0.05 * H, "snap"], [0.6, 0]]), 0, keys(t, [[0, 0], [0.24, 0.03], [0.29, -0.12, "snap"], [0.6, 0]]), keys(t, [[0, 0], [0.24, 0], [0.29, -0.06, "snap"], [0.6, 0]]));
    p.add(p.head, keys(t, [[0, 0], [0.2, 0.05], [0.29, -0.12, "snap"], [0.6, 0]]));
  } },

  hurt: { time: 0.36, over: 0.6, shut: true, run(p, t, k) {
    const H = p.height;
    p.move(keys(t, [[0, 0], [0.06, -0.07 * H * k, "snap"], [0.16, -0.05 * H], [0.36, 0]]), 0, keys(t, [[0, 0], [0.06, -0.17 * k, "snap"], [0.18, -0.08], [0.36, 0]]), keys(t, [[0, 0], [0.05, -0.12 * k, "snap"], [0.16, 0.06], [0.26, -0.02], [0.36, 0]]));
    p.add(p.head, keys(t, [[0, 0], [0.08, -0.2 * k, "snap"], [0.2, 0.08], [0.36, 0]]));
    p.arms.forEach((a, i) => p.add(a, keys(t, [[0, 0], [0.08, (i % 2 ? 0.5 : -0.5) * k, "snap"], [0.36, 0]])));
    p.jaws.forEach((j, i) => p.add(j, (i % 2 ? 1 : -1) * keys(t, [[0, 0], [0.08, 0.35, "snap"], [0.36, 0]])));
  } },
  fall: { time: 0.85, over: 1, shut: true, stay: true, run(p, t) {
    const H = p.height;
    const down = p.hover * H; // a flier drops out of the air
    const slim = p.data.size[0] < H * 1.15; // a slim body lies on its back, a wide one rolls over with its legs up
    const flat = slim ? (p.hover ? 1 : 1.35) : 2.95;
    const bed = slim ? -p.data.size[0] * 0.36 * Math.sin(flat) : (p.hover ? 0.1 * -H : p.crown);
    p.move(
      keys(t, [[0, 0], [0.42, (slim ? 0.18 : -0.1) * H, "snap"], [0.85, (slim ? 0.16 : -0.12) * H]]),
      keys(t, [[0, 0], [0.2, -0.16 * H + bed * 0.5, "snap"], [0.46, down + bed], [0.56, down + bed - 0.04 * H], [0.68, down + bed]]),
      keys(t, [[0, 0], [0.46, -flat], [0.6, -flat * 1.06], [0.85, -flat]]),
      keys(t, [[0, 0], [0.07, -0.12, "snap"], [0.2, 0.08], [0.46, -0.16], [0.6, 0.02], [0.85, -0.05]]),
    );
    p.arms.forEach((a, i) => p.add(a, keys(t, [[0, 0], [0.2, i % 2 ? 1 : -1], [0.5, i % 2 ? 0.5 : -0.6], [0.85, i % 2 ? 0.6 : -0.7]])));
    p.add(p.head, keys(t, [[0, 0], [0.1, -0.25, "snap"], [0.46, -0.05], [0.56, -0.22], [0.85, -0.15]]));
    p.legs.forEach((l, i) => p.add(l, 0, 0, 0, (i % 2 ? 1 : -1) * keys(t, [[0, 0], [0.2, 0.05 * H], [0.5, 0.02 * H], [0.85, 0.03 * H]]), keys(t, [[0, 0], [0.2, -0.04 * H], [0.85, -0.01 * H]])));
  } },
  appear: { time: 0.5, over: 0.3, run(p, t) {
    const H = p.height;
    p.move(0, keys(t, [[0, -0.55 * H], [0.2, 0], [0.5, 0]]), 0, keys(t, [[0, 0.16], [0.18, 0.12], [0.24, -0.2, "snap"], [0.36, 0.07], [0.5, 0]]));
    p.arms.forEach((a) => p.add(a, keys(t, [[0, -0.9], [0.2, -0.7], [0.28, 0.3, "snap"], [0.5, 0]])));
    p.add(p.head, keys(t, [[0, 0], [0.2, -0.08], [0.27, 0.14, "snap"], [0.5, 0]]));
  } },
};

export const CLIP_NAMES = ["idle", "walk", "attack", "skill", "hurt", "fall", "win", "appear"];
export const ATTACK_STYLES = Object.keys(CLIPS).filter((n) => CLIPS[n].hit);
