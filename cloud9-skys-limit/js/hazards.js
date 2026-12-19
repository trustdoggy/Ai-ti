// Hazard entities for CLOSE CALL.
// Each hazard moves through three phases: telegraph -> active (lethal) -> fade.
// `sdf(px, py)` returns the signed distance from the player's center to the
// hazard's lethal region (negative = inside). The game uses it both for hits
// (distance <= 0) and for grazes (0 < distance <= grazeBand).

import { COLORS, HAZARD } from './config.js';
import { rangeOf } from './rng.js';

const TAU = Math.PI * 2;

export function distToSegment(px, py, x1, y1, x2, y2) {
  const dx = x2 - x1;
  const dy = y2 - y1;
  const l2 = dx * dx + dy * dy;
  let t = l2 > 0 ? ((px - x1) * dx + (py - y1) * dy) / l2 : 0;
  t = Math.max(0, Math.min(1, t));
  return Math.hypot(px - (x1 + t * dx), py - (y1 + t * dy));
}

function rgba(hex, a) {
  const n = parseInt(hex.slice(1), 16);
  return `rgba(${(n >> 16) & 255},${(n >> 8) & 255},${n & 255},${Math.max(0, Math.min(1, a))})`;
}

function easeOutCubic(t) {
  return 1 - Math.pow(1 - t, 3);
}

class BaseHazard {
  constructor(kind, tele, act, fade) {
    this.kind = kind;
    this.t = 0;
    this.tTele = tele;
    this.tAct = act;
    this.tFade = fade;
    this.phase = 'tele';
    this.grazed = false;
    this.done = false;
    this.age = 0;
  }

  advance(dt) {
    this.t += dt;
    this.age += dt;
    let fired = false;
    if (this.phase === 'tele' && this.t >= this.tTele) {
      this.phase = 'active';
      this.t = 0;
      fired = true;
    }
    if (this.phase === 'active' && this.t >= this.tAct) {
      this.phase = 'fade';
      this.t = 0;
    }
    if (this.phase === 'fade' && this.t >= this.tFade) {
      this.phase = 'done';
      this.done = true;
    }
    return fired;
  }

  get lethal() {
    return this.phase === 'active';
  }

  get progress() {
    if (this.phase === 'tele') return Math.min(1, this.t / this.tTele);
    return 1;
  }

  sdf() {
    return Infinity;
  }

  draw() {}
}

/* ------------------------------------------------------------------ BEAM */
export class Beam extends BaseHazard {
  constructor(rng, arena, teleMul = 1) {
    const h = HAZARD.beam;
    super('beam', h.tele * teleMul, h.act, h.fade);
    this.halfWidth = h.halfWidth;
    this.px = rangeOf(rng, arena.x0 + 70, arena.x1 - 70);
    this.py = rangeOf(rng, arena.y0 + 70, arena.y1 - 70);
    this.angle = rng() * Math.PI;
    this.cos = Math.cos(this.angle);
    this.sin = Math.sin(this.angle);
    this.x1 = this.px - this.cos * h.length;
    this.y1 = this.py - this.sin * h.length;
    this.x2 = this.px + this.cos * h.length;
    this.y2 = this.py + this.sin * h.length;
    this.color = COLORS.magenta;
    this.hum = 0;
  }

  update(dt, _env) {
    return this.advance(dt);
  }

  sdf(px, py) {
    if (!this.lethal) return Infinity;
    return distToSegment(px, py, this.x1, this.y1, this.x2, this.y2) - this.halfWidth;
  }

  draw(ctx, _env) {
    const p = this.progress;
    if (this.phase === 'tele') {
      const flick = 0.55 + 0.45 * Math.sin(this.t * 36);
      // guide line
      ctx.save();
      ctx.globalCompositeOperation = 'lighter';
      ctx.strokeStyle = rgba(this.color, 0.14 + 0.22 * p);
      ctx.lineWidth = 2;
      ctx.setLineDash([14, 12]);
      ctx.lineDashOffset = -this.t * 90;
      ctx.beginPath();
      ctx.moveTo(this.x1, this.y1);
      ctx.lineTo(this.x2, this.y2);
      ctx.stroke();
      // charge core: collapses toward the strike line as it charges
      ctx.setLineDash([]);
      const w = (1 - p) * 26 + 2;
      ctx.strokeStyle = rgba(COLORS.white, (0.35 + 0.5 * p) * flick);
      ctx.lineWidth = w;
      ctx.beginPath();
      ctx.moveTo(this.x1, this.y1);
      ctx.lineTo(this.x2, this.y2);
      ctx.stroke();
      // endpoint markers
      ctx.fillStyle = rgba(this.color, 0.85);
      for (const [ex, ey] of [[this.x1, this.y1], [this.x2, this.y2]]) {
        ctx.beginPath();
        ctx.arc(ex, ey, 6 + 6 * p, 0, TAU);
        ctx.fill();
      }
      ctx.restore();
    } else if (this.phase === 'active') {
      const k = 1 - this.t / this.tAct;
      ctx.save();
      ctx.globalCompositeOperation = 'lighter';
      ctx.lineCap = 'round';
      ctx.strokeStyle = rgba(this.color, 0.45 * k + 0.25);
      ctx.lineWidth = this.halfWidth * 6;
      ctx.beginPath();
      ctx.moveTo(this.x1, this.y1);
      ctx.lineTo(this.x2, this.y2);
      ctx.stroke();
      ctx.strokeStyle = rgba(this.color, 0.9);
      ctx.lineWidth = this.halfWidth * 2.2;
      ctx.beginPath();
      ctx.moveTo(this.x1, this.y1);
      ctx.lineTo(this.x2, this.y2);
      ctx.stroke();
      ctx.strokeStyle = rgba(COLORS.white, 1);
      ctx.lineWidth = this.halfWidth * 1.1;
      ctx.beginPath();
      ctx.moveTo(this.x1, this.y1);
      ctx.lineTo(this.x2, this.y2);
      ctx.stroke();
      ctx.restore();
    } else if (this.phase === 'fade') {
      const k = 1 - this.t / this.tFade;
      ctx.save();
      ctx.globalCompositeOperation = 'lighter';
      ctx.strokeStyle = rgba(this.color, 0.4 * k);
      ctx.lineWidth = this.halfWidth * 3 * k + 1;
      ctx.beginPath();
      ctx.moveTo(this.x1, this.y1);
      ctx.lineTo(this.x2, this.y2);
      ctx.stroke();
      ctx.restore();
    }
  }
}

/* ----------------------------------------------------------------- BLAST */
export class Blast extends BaseHazard {
  constructor(rng, arena, teleMul = 1) {
    const h = HAZARD.blast;
    super('blast', h.tele * teleMul, h.act, h.fade);
    const scale = Math.max(0.78, Math.min(1.15, Math.min(arena.w, arena.h) / 900));
    this.r = rangeOf(rng, h.rMin, h.rMax) * scale;
    this.x = rangeOf(rng, arena.x0 + this.r * 0.55, arena.x1 - this.r * 0.55);
    this.y = rangeOf(rng, arena.y0 + this.r * 0.55, arena.y1 - this.r * 0.55);
    this.color = COLORS.amber;
    this.hum = 0;
  }

  update(dt, _env) {
    return this.advance(dt);
  }

  sdf(px, py) {
    if (!this.lethal) return Infinity;
    return Math.hypot(px - this.x, py - this.y) - this.r;
  }

  draw(ctx, env) {
    const p = this.progress;
    const t = env.time;
    ctx.save();
    if (this.phase === 'tele') {
      ctx.globalCompositeOperation = 'lighter';
      // outer boundary (pulses as detonation nears)
      const pulse = p > 0.72 ? 0.7 + 0.3 * Math.sin(t * 46) : 1;
      ctx.strokeStyle = rgba(this.color, (0.42 + 0.5 * p) * pulse);
      ctx.lineWidth = 2.5 + 2 * p;
      ctx.beginPath();
      ctx.arc(this.x, this.y, this.r, 0, TAU);
      ctx.stroke();
      // charging fill: a circle that grows to the boundary
      const fillR = Math.max(0.001, this.r * easeOutCubic(p));
      const grad = ctx.createRadialGradient(this.x, this.y, 0, this.x, this.y, Math.max(1, fillR));
      grad.addColorStop(0, rgba(COLORS.white, 0.16 + 0.42 * p));
      grad.addColorStop(0.6, rgba(this.color, 0.2 + 0.3 * p));
      grad.addColorStop(1, rgba(this.color, 0.05 + 0.12 * p));
      ctx.fillStyle = grad;
      ctx.beginPath();
      ctx.arc(this.x, this.y, fillR, 0, TAU);
      ctx.fill();
      // charging front
      ctx.strokeStyle = rgba(COLORS.white, 0.55 + 0.35 * p);
      ctx.lineWidth = 2.5;
      ctx.beginPath();
      ctx.arc(this.x, this.y, fillR, 0, TAU);
      ctx.stroke();
      // centre mark
      ctx.fillStyle = rgba(COLORS.white, 0.7 + 0.3 * Math.sin(t * 22));
      ctx.beginPath();
      ctx.arc(this.x, this.y, 4 + 3 * p, 0, TAU);
      ctx.fill();
      // rim tick marks
      ctx.strokeStyle = rgba(COLORS.white, 0.55 + 0.35 * Math.sin(t * 24));
      ctx.lineWidth = 3;
      const ticks = 8;
      for (let i = 0; i < ticks; i++) {
        const a = (i / ticks) * TAU + t * 0.8;
        ctx.beginPath();
        ctx.moveTo(this.x + Math.cos(a) * (this.r - 10 - 6 * p), this.y + Math.sin(a) * (this.r - 10 - 6 * p));
        ctx.lineTo(this.x + Math.cos(a) * (this.r + 4 + 8 * p), this.y + Math.sin(a) * (this.r + 4 + 8 * p));
        ctx.stroke();
      }
    } else if (this.phase === 'active') {
      const k = 1 - this.t / this.tAct;
      ctx.globalCompositeOperation = 'lighter';
      const grad = ctx.createRadialGradient(this.x, this.y, 0, this.x, this.y, this.r);
      grad.addColorStop(0, rgba(COLORS.white, 0.95 * (0.5 + k * 0.5)));
      grad.addColorStop(0.7, rgba(this.color, 0.85));
      grad.addColorStop(1, rgba(this.color, 0.35 + 0.4 * k));
      ctx.fillStyle = grad;
      ctx.beginPath();
      ctx.arc(this.x, this.y, this.r, 0, TAU);
      ctx.fill();
      ctx.strokeStyle = rgba(COLORS.white, 0.9);
      ctx.lineWidth = 4;
      ctx.beginPath();
      ctx.arc(this.x, this.y, this.r + (1 - k) * 14, 0, TAU);
      ctx.stroke();
    } else if (this.phase === 'fade') {
      const k = 1 - this.t / this.tFade;
      ctx.globalCompositeOperation = 'lighter';
      ctx.strokeStyle = rgba(this.color, 0.7 * k);
      ctx.lineWidth = 3 + 8 * k;
      ctx.beginPath();
      ctx.arc(this.x, this.y, this.r + (1 - k) * 34, 0, TAU);
      ctx.stroke();
      ctx.fillStyle = rgba(this.color, 0.12 * k);
      ctx.beginPath();
      ctx.arc(this.x, this.y, this.r, 0, TAU);
      ctx.fill();
    }
    ctx.restore();
  }
}

/* ----------------------------------------------------------------- SNIPE */
export class Snipe extends BaseHazard {
  constructor(rng, arena, teleMul = 1) {
    const h = HAZARD.snipe;
    super('snipe', h.tele * teleMul, h.act, h.fade);
    this.halfWidth = h.halfWidth;
    this.lockAt = this.tTele * 0.68; // tracks until here, then locks
    const side = Math.floor(rng() * 4);
    const inset = 12;
    if (side === 0) { this.x = rangeOf(rng, arena.x0, arena.x1); this.y = arena.y0 + inset; }
    else if (side === 1) { this.x = arena.x1 - inset; this.y = rangeOf(rng, arena.y0, arena.y1); }
    else if (side === 2) { this.x = rangeOf(rng, arena.x0, arena.x1); this.y = arena.y1 - inset; }
    else { this.x = arena.x0 + inset; this.y = rangeOf(rng, arena.y0, arena.y1); }
    this.angle = 0;
    this.locked = false;
    this.range = 3000;
    this.color = COLORS.red;
    this.hum = 0;
  }

  aimAt(px, py) {
    this.angle = Math.atan2(py - this.y, px - this.x);
  }

  update(dt, env) {
    const p = env.player;
    if (this.phase === 'tele') {
      if (!this.locked && this.t < this.lockAt) {
        // smooth tracking for readability
        const target = Math.atan2(p.y - this.y, p.x - this.x);
        let d = target - this.angle;
        while (d > Math.PI) d -= TAU;
        while (d < -Math.PI) d += TAU;
        this.angle += d * Math.min(1, dt * 14);
      } else if (!this.locked) {
        this.locked = true;
      }
    }
    return this.advance(dt);
  }

  sdf(px, py) {
    if (!this.lethal) return Infinity;
    const ex = this.x + Math.cos(this.angle) * this.range;
    const ey = this.y + Math.sin(this.angle) * this.range;
    return distToSegment(px, py, this.x, this.y, ex, ey) - this.halfWidth;
  }

  draw(ctx, env) {
    const t = env.time;
    const p = this.progress;
    const ex = this.x + Math.cos(this.angle) * this.range;
    const ey = this.y + Math.sin(this.angle) * this.range;
    ctx.save();
    if (this.phase === 'tele') {
      ctx.globalCompositeOperation = 'lighter';
      ctx.strokeStyle = rgba(this.color, this.locked ? 0.75 : 0.28 + 0.2 * p);
      ctx.lineWidth = this.locked ? 2.5 : 1.5;
      ctx.setLineDash(this.locked ? [] : [10, 14]);
      ctx.lineDashOffset = -t * 120;
      ctx.beginPath();
      ctx.moveTo(this.x, this.y);
      ctx.lineTo(ex, ey);
      ctx.stroke();
      ctx.setLineDash([]);
      // origin eye
      ctx.fillStyle = rgba(this.color, 0.9);
      ctx.beginPath();
      ctx.arc(this.x, this.y, 7 + 4 * p, 0, TAU);
      ctx.fill();
      // lock reticle
      ctx.strokeStyle = rgba(COLORS.white, this.locked ? 0.95 : 0.4);
      ctx.lineWidth = 2;
      const rr = 14 + 10 * (1 - p) + (this.locked ? 2 * Math.sin(t * 40) : 0);
      ctx.beginPath();
      ctx.arc(this.x, this.y, rr, 0, TAU);
      ctx.stroke();
      if (this.locked) {
        // lock flare at the locked direction
        ctx.strokeStyle = rgba(COLORS.white, 0.55 + 0.4 * Math.sin(t * 50));
        ctx.lineWidth = 1.5;
        ctx.beginPath();
        ctx.moveTo(this.x + Math.cos(this.angle) * 24, this.y + Math.sin(this.angle) * 24);
        ctx.lineTo(this.x + Math.cos(this.angle) * 74, this.y + Math.sin(this.angle) * 74);
        ctx.stroke();
      }
    } else if (this.phase === 'active') {
      const k = 1 - this.t / this.tAct;
      ctx.globalCompositeOperation = 'lighter';
      ctx.lineCap = 'round';
      ctx.strokeStyle = rgba(this.color, 0.5);
      ctx.lineWidth = this.halfWidth * 7;
      ctx.beginPath();
      ctx.moveTo(this.x, this.y);
      ctx.lineTo(ex, ey);
      ctx.stroke();
      ctx.strokeStyle = rgba(this.color, 0.95);
      ctx.lineWidth = this.halfWidth * 2.4;
      ctx.beginPath();
      ctx.moveTo(this.x, this.y);
      ctx.lineTo(ex, ey);
      ctx.stroke();
      ctx.strokeStyle = rgba(COLORS.white, 1);
      ctx.lineWidth = this.halfWidth * 1.15 * (0.6 + 0.4 * k);
      ctx.beginPath();
      ctx.moveTo(this.x, this.y);
      ctx.lineTo(ex, ey);
      ctx.stroke();
    } else if (this.phase === 'fade') {
      const k = 1 - this.t / this.tFade;
      ctx.globalCompositeOperation = 'lighter';
      ctx.strokeStyle = rgba(this.color, 0.5 * k);
      ctx.lineWidth = this.halfWidth * 3 * k + 1;
      ctx.beginPath();
      ctx.moveTo(this.x, this.y);
      ctx.lineTo(ex, ey);
      ctx.stroke();
    }
    ctx.restore();
  }
}

/* ----------------------------------------------------------------- SWEEP */
export class Sweep extends BaseHazard {
  constructor(rng, arena, teleMul = 1) {
    const h = HAZARD.sweep;
    super('sweep', h.tele * teleMul, h.act, h.fade);
    const scale = Math.max(0.8, Math.min(1.1, Math.min(arena.w, arena.h) / 900));
    this.halfWidth = h.halfWidth;
    this.cx = rangeOf(rng, arena.x0 + arena.w * 0.28, arena.x1 - arena.w * 0.28);
    this.cy = rangeOf(rng, arena.y0 + arena.h * 0.28, arena.y1 - arena.h * 0.28);
    this.inner = h.inner * scale;
    this.reach = h.reach * scale;
    this.startAngle = rng() * TAU;
    this.dir = rng() < 0.5 ? 1 : -1;
    this.speed = rangeOf(rng, h.spinMin, h.spinMax) * this.dir;
    this.angle = this.startAngle;
    this.color = COLORS.violet;
    this.hum = 0;
  }

  update(dt, _env) {
    if (this.phase === 'active') this.angle = this.startAngle + this.speed * this.t;
    return this.advance(dt);
  }

  _geom(angle) {
    const c = Math.cos(angle);
    const s = Math.sin(angle);
    return [this.cx + c * this.inner, this.cy + s * this.inner, this.cx + c * (this.inner + this.reach), this.cy + s * (this.inner + this.reach)];
  }

  sdf(px, py) {
    if (!this.lethal) return Infinity;
    const [ax, ay, bx, by] = this._geom(this.angle);
    return distToSegment(px, py, ax, ay, bx, by) - this.halfWidth;
  }

  draw(ctx, env) {
    const t = env.time;
    const p = this.progress;
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    if (this.phase === 'tele') {
      // sweep preview arc
      const span = this.speed * this.tAct;
      ctx.strokeStyle = rgba(this.color, 0.16 + 0.2 * p);
      ctx.lineWidth = 2;
      ctx.setLineDash([6, 10]);
      ctx.beginPath();
      ctx.arc(this.cx, this.cy, this.inner + this.reach * 0.55, this.startAngle, this.startAngle + span, span < 0);
      ctx.stroke();
      ctx.setLineDash([]);
      // preview ghost of the arm at start
      const [ax, ay, bx, by] = this._geom(this.startAngle);
      ctx.strokeStyle = rgba(this.color, 0.35 + 0.45 * p);
      ctx.lineWidth = 2.5;
      ctx.beginPath();
      ctx.moveTo(ax, ay);
      ctx.lineTo(bx, by);
      ctx.stroke();
      // hub
      ctx.fillStyle = rgba(this.color, 0.9);
      ctx.beginPath();
      ctx.arc(this.cx, this.cy, 9 + 4 * Math.sin(t * 20), 0, TAU);
      ctx.fill();
      ctx.strokeStyle = rgba(COLORS.white, 0.8);
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.arc(this.cx, this.cy, 22, 0, TAU);
      ctx.stroke();
    } else if (this.phase === 'active') {
      // trailing ghosts
      for (let i = 4; i >= 1; i--) {
        const a = this.angle - this.speed * 0.035 * i;
        const [ax, ay, bx, by] = this._geom(a);
        ctx.strokeStyle = rgba(this.color, 0.16 * (5 - i) / 4);
        ctx.lineWidth = this.halfWidth * 2.2;
        ctx.lineCap = 'round';
        ctx.beginPath();
        ctx.moveTo(ax, ay);
        ctx.lineTo(bx, by);
        ctx.stroke();
      }
      const [ax, ay, bx, by] = this._geom(this.angle);
      ctx.strokeStyle = rgba(this.color, 0.55);
      ctx.lineWidth = this.halfWidth * 5.5;
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.moveTo(ax, ay);
      ctx.lineTo(bx, by);
      ctx.stroke();
      ctx.strokeStyle = rgba(this.color, 0.95);
      ctx.lineWidth = this.halfWidth * 2.2;
      ctx.beginPath();
      ctx.moveTo(ax, ay);
      ctx.lineTo(bx, by);
      ctx.stroke();
      ctx.strokeStyle = rgba(COLORS.white, 1);
      ctx.lineWidth = this.halfWidth * 1.1;
      ctx.beginPath();
      ctx.moveTo(ax, ay);
      ctx.lineTo(bx, by);
      ctx.stroke();
      ctx.fillStyle = rgba(this.color, 0.95);
      ctx.beginPath();
      ctx.arc(this.cx, this.cy, 12, 0, TAU);
      ctx.fill();
    } else if (this.phase === 'fade') {
      const k = 1 - this.t / this.tFade;
      const [ax, ay, bx, by] = this._geom(this.angle);
      ctx.strokeStyle = rgba(this.color, 0.45 * k);
      ctx.lineWidth = this.halfWidth * 3 * k + 1;
      ctx.beginPath();
      ctx.moveTo(ax, ay);
      ctx.lineTo(bx, by);
      ctx.stroke();
    }
    ctx.restore();
  }
}

/* ----------------------------------------------------------------- SPARK */
export class Spark extends BaseHazard {
  constructor(rng, arena, teleMul = 1, player = null) {
    const h = HAZARD.spark;
    super('spark', h.tele * teleMul, h.life, h.fade);
    this.radius = h.radius;
    const side = Math.floor(rng() * 4);
    const inset = 4;
    if (side === 0) { this.x = rangeOf(rng, arena.x0 + 30, arena.x1 - 30); this.y = arena.y0 + inset; }
    else if (side === 1) { this.x = arena.x1 - inset; this.y = rangeOf(rng, arena.y0 + 30, arena.y1 - 30); }
    else if (side === 2) { this.x = rangeOf(rng, arena.x0 + 30, arena.x1 - 30); this.y = arena.y1 - inset; }
    else { this.x = arena.x0 + inset; this.y = rangeOf(rng, arena.y0 + 30, arena.y1 - 30); }
    const speed = rangeOf(rng, h.speedMin, h.speedMax);
    const ang = player ? Math.atan2(player.y - this.y, player.x - this.x) : rng() * TAU;
    this.vx = Math.cos(ang) * speed;
    this.vy = Math.sin(ang) * speed;
    this.speed = speed;
    this.turn = h.turn;
    this.color = COLORS.cyan;
    this.hum = 0;
    this.trail = [];
  }

  update(dt, env) {
    const p = env.player;
    const arena = env.arena;
    if (this.phase === 'active') {
      // gentle homing
      const want = Math.atan2(p.y - this.y, p.x - this.x);
      const cur = Math.atan2(this.vy, this.vx);
      let d = want - cur;
      while (d > Math.PI) d -= TAU;
      while (d < -Math.PI) d += TAU;
      const turn = Math.max(-this.turn * dt, Math.min(this.turn * dt, d));
      const a = cur + turn;
      this.vx = Math.cos(a) * this.speed;
      this.vy = Math.sin(a) * this.speed;
      this.x += this.vx * dt;
      this.y += this.vy * dt;
      // bounce off the arena walls so the spark stays a threat
      if (this.x < arena.x0 + this.radius) { this.x = arena.x0 + this.radius; this.vx = Math.abs(this.vx); }
      if (this.x > arena.x1 - this.radius) { this.x = arena.x1 - this.radius; this.vx = -Math.abs(this.vx); }
      if (this.y < arena.y0 + this.radius) { this.y = arena.y0 + this.radius; this.vy = Math.abs(this.vy); }
      if (this.y > arena.y1 - this.radius) { this.y = arena.y1 - this.radius; this.vy = -Math.abs(this.vy); }
      this.trail.push({ x: this.x, y: this.y });
      if (this.trail.length > 12) this.trail.shift();
    }
    return this.advance(dt);
  }

  sdf(px, py) {
    if (!this.lethal) return Infinity;
    return Math.hypot(px - this.x, py - this.y) - this.radius;
  }

  draw(ctx, env) {
    const t = env.time;
    ctx.save();
    if (this.phase === 'tele') {
      const p = this.progress;
      ctx.globalCompositeOperation = 'lighter';
      ctx.strokeStyle = rgba(this.color, 0.4 + 0.5 * p);
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.arc(this.x, this.y, this.radius * (1.9 - 0.9 * p), 0, TAU);
      ctx.stroke();
      ctx.fillStyle = rgba(this.color, 0.4 * p);
      ctx.beginPath();
      ctx.arc(this.x, this.y, this.radius * p, 0, TAU);
      ctx.fill();
    } else if (this.phase === 'active') {
      ctx.globalCompositeOperation = 'lighter';
      for (let i = 0; i < this.trail.length; i++) {
        const q = this.trail[i];
        const k = (i + 1) / this.trail.length;
        ctx.fillStyle = rgba(this.color, 0.10 * k);
        ctx.beginPath();
        ctx.arc(q.x, q.y, this.radius * (0.5 + 0.6 * k), 0, TAU);
        ctx.fill();
      }
      const grad = ctx.createRadialGradient(this.x, this.y, 0, this.x, this.y, this.radius * 1.9);
      grad.addColorStop(0, rgba(COLORS.white, 0.95));
      grad.addColorStop(0.42, rgba(this.color, 0.9));
      grad.addColorStop(1, rgba(this.color, 0));
      ctx.fillStyle = grad;
      ctx.beginPath();
      ctx.arc(this.x, this.y, this.radius * 1.9, 0, TAU);
      ctx.fill();
      ctx.strokeStyle = rgba(COLORS.white, 0.8);
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.arc(this.x, this.y, this.radius * (0.96 + 0.05 * Math.sin(t * 14)), 0, TAU);
      ctx.stroke();
    } else if (this.phase === 'fade') {
      const k = 1 - this.t / this.tFade;
      ctx.globalCompositeOperation = 'lighter';
      ctx.fillStyle = rgba(this.color, 0.5 * k);
      ctx.beginPath();
      ctx.arc(this.x, this.y, this.radius * k, 0, TAU);
      ctx.fill();
    }
    ctx.restore();
  }
}

const FACTORY = {
  beam: (rng, arena, teleMul) => new Beam(rng, arena, teleMul),
  blast: (rng, arena, teleMul) => new Blast(rng, arena, teleMul),
  snipe: (rng, arena, teleMul) => new Snipe(rng, arena, teleMul),
  sweep: (rng, arena, teleMul) => new Sweep(rng, arena, teleMul),
  spark: (rng, arena, teleMul, player) => new Spark(rng, arena, teleMul, player),
};

export function spawnHazard(kind, rng, arena, teleMul, player) {
  const fn = FACTORY[kind] || FACTORY.beam;
  return fn(rng, arena, teleMul, player);
}
