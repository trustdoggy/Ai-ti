// CLOSE CALL — deterministic simulation core.
// The Game class owns the whole run: player motion, the seeded hazard
// director, grazing/hit rules, scoring and overtime. It has no DOM or canvas
// dependencies; js/main.js drives it with a fixed timestep and renders it
// through js/render.js, which keeps the rules unit-testable in isolation.

import { PLAYER, SCORE, rankFor, phaseFor } from './config.js';
import { mulberry32, hashString, rangeOf, pick, seedCode } from './rng.js';
import { spawnHazard } from './hazards.js';

export const STEP = 1 / 120; // fixed simulation step (seconds)

export class Game {
  constructor(handlers = {}) {
    this.handlers = handlers;
    this.state = 'idle'; // idle | countdown | playing | over
    this.hazards = [];
    this.world = Game.makeWorld(1600, 900);
    this.seedKey = '';
    this._initRun();
  }

  /** Logical arena for a given logical surface size. */
  static makeWorld(w, h) {
    const margin = Math.max(16, Math.min(44, Math.min(w, h) * 0.04));
    const arena = {
      x0: margin, y0: margin, x1: w - margin, y1: h - margin,
      w: w - margin * 2, h: h - margin * 2,
      cx: w / 2, cy: h / 2,
    };
    return { w, h, arena };
  }

  setWorld(world) {
    this.world = world;
    if (this.state === 'idle' || this.state === 'over') {
      const a = this.world.arena;
      this.player.x = this.player.tx = a.cx;
      this.player.y = this.player.ty = a.cy;
    }
    this._clampPlayer();
  }

  _initRun() {
    this.elapsed = 0;
    this.overtime = false;
    this.score = 0;
    this.chain = 0;
    this.chainTimer = 0;
    this.maxChain = 0;
    this.grazes = 0;
    this.closest = Infinity;
    this.hits = 0;
    this.hp = PLAYER.hp;
    this.invuln = 0;
    this.hazards.length = 0;
    this.nextSpawnAt = 1.15;
    this.countdown = 0;
    this._lastCount = 0;
    this.pointerArmed = false;
    this.keys = { left: false, right: false, up: false, down: false };
    const a = this.world.arena;
    this.player = { x: a.cx, y: a.cy, tx: a.cx, ty: a.cy, trail: [] };
  }

  /** Begin a new run. The seed decides the whole hazard schedule. */
  start(seedKey) {
    this.seedKey = String(seedKey);
    this.rng = mulberry32(hashString(this.seedKey));
    this._initRun();
    this.state = 'countdown';
    this.countdown = 1.8;
    this._lastCount = 4;
    this._emit('start', { seedKey: this.seedKey, code: this.seedCode });
  }

  get seedCode() {
    return seedCode(this.seedKey);
  }

  abort() {
    this.state = 'idle';
    this.hazards.length = 0;
  }

  _emit(name, payload) {
    const fn = this.handlers && this.handlers[name];
    if (typeof fn === 'function') fn(payload);
  }

  /** Pointer target in logical coordinates. */
  setPointer(x, y) {
    const p = this.player;
    p.tx = x;
    p.ty = y;
    this.pointerArmed = true;
  }

  setKey(name, down) {
    if (name in this.keys) this.keys[name] = !!down;
  }

  _clampPlayer() {
    const a = this.world.arena;
    const m = PLAYER.radius + 2;
    const p = this.player;
    p.x = Math.max(a.x0 + m, Math.min(a.x1 - m, p.x));
    p.y = Math.max(a.y0 + m, Math.min(a.y1 - m, p.y));
  }

  step(dt) {
    if (this.state === 'countdown') {
      this.countdown -= dt;
      const n = Math.max(1, Math.ceil(this.countdown / 0.6));
      if (n !== this._lastCount) {
        this._lastCount = n;
        this._emit('countdownTick', n);
      }
      // players may already line up their comet during the countdown
      this._movePlayer(dt);
      if (this.countdown <= 0) {
        this.state = 'playing';
        this.elapsed = 0;
        this.nextSpawnAt = 1.15;
        this._emit('go');
      }
      return;
    }
    if (this.state !== 'playing') return;

    this.elapsed += dt;
    this._movePlayer(dt);
    this._direct();

    const env = { player: this.player, arena: this.world.arena, time: this.elapsed };
    const band = PLAYER.grazeBand;
    for (let i = this.hazards.length - 1; i >= 0; i--) {
      const h = this.hazards[i];
      if (this.state !== 'playing') break;
      const fired = h.update(dt, env);
      if (fired) this._emit('fire', h);
      if (h.lethal) {
        const d = h.sdf(this.player.x, this.player.y);
        if (d <= 0) {
          if (this.invuln <= 0) this._takeHit(h);
        } else if (d <= band && !h.grazed && this.invuln <= 0) {
          h.grazed = true;
          this._graze(h, d);
        }
      }
      if (h.done) this.hazards.splice(i, 1);
    }
    if (this.state !== 'playing') return;

    this.score += SCORE.perSecond * dt;

    if (this.invuln > 0) this.invuln = Math.max(0, this.invuln - dt);

    if (this.chain > 0) {
      this.chainTimer -= dt;
      if (this.chainTimer <= 0) {
        this.chain = 0;
        this.chainTimer = 0;
        this._emit('chainLost');
      }
    }

    if (!this.overtime && this.elapsed >= SCORE.regulation) {
      this.overtime = true;
      this.score += SCORE.overtimeBonus;
      this._emit('overtime', { bonus: SCORE.overtimeBonus });
    }
  }

  _movePlayer(dt) {
    const p = this.player;
    const k = this.keys;
    const kx = (k.right ? 1 : 0) - (k.left ? 1 : 0);
    const ky = (k.down ? 1 : 0) - (k.up ? 1 : 0);
    if (kx !== 0 || ky !== 0) {
      const len = Math.hypot(kx, ky) || 1;
      p.x += (kx / len) * PLAYER.keySpeed * dt;
      p.y += (ky / len) * PLAYER.keySpeed * dt;
      p.tx = p.x;
      p.ty = p.y;
    } else {
      const f = 1 - Math.exp(-PLAYER.followRate * dt);
      p.x += (p.tx - p.x) * f;
      p.y += (p.ty - p.y) * f;
    }
    this._clampPlayer();
    p.trail.push({ x: p.x, y: p.y });
    if (p.trail.length > PLAYER.trailLength) p.trail.shift();
  }

  _direct() {
    let guard = 0;
    while (this.elapsed >= this.nextSpawnAt && guard < 8) {
      guard += 1;
      const ph = phaseFor(this.elapsed);
      const kind = pick(this.rng, ph.pool);
      this._spawn(kind, ph.tele);
      if (this.rng() < ph.multi) {
        let second = pick(this.rng, ph.pool);
        if (second === 'sweep' && kind === 'sweep') second = 'beam';
        if (second === 'blast' && kind === 'blast') second = 'beam';
        this._spawn(second, ph.tele);
      }
      this.nextSpawnAt = this.elapsed + rangeOf(this.rng, ph.gap[0], ph.gap[1]);
    }
  }

  _spawn(kind, teleMul) {
    const h = spawnHazard(kind, this.rng, this.world.arena, teleMul, this.player);
    this.hazards.push(h);
    this._emit('spawn', h);
    return h;
  }

  _graze(h, d) {
    this.chain += 1;
    this.chainTimer = SCORE.chainWindow;
    this.maxChain = Math.max(this.maxChain, this.chain);
    this.grazes += 1;
    if (d < this.closest) this.closest = d;
    const mult = this.overtime ? SCORE.overtimeMult : 1;
    const steps = Math.min(this.chain, SCORE.grazeChainCap) - 1;
    const pts = Math.round(SCORE.grazeBase * (1 + SCORE.grazeStep * steps) * mult);
    this.score += pts;
    this._emit('graze', {
      chain: this.chain, points: pts, clearance: d, kind: h.kind,
      x: this.player.x, y: this.player.y,
    });
    if (this.chain % 5 === 0) this._emit('milestone', this.chain);
  }

  _takeHit(h) {
    this.hp -= 1;
    this.hits += 1;
    this.chain = 0;
    this.chainTimer = 0;
    this.invuln = PLAYER.invuln;
    this._emit('hit', { hp: this.hp, kind: h.kind, x: this.player.x, y: this.player.y });
    if (this.hp <= 0) {
      this.state = 'over';
      this._emit('gameOver', this.summary());
    }
  }

  summary() {
    const total = Math.round(this.score);
    return {
      score: total,
      rank: rankFor(total),
      time: Math.round(this.elapsed * 10) / 10,
      overtime: this.overtime,
      overtimeElapsed: Math.max(0, Math.round((this.elapsed - SCORE.regulation) * 10) / 10),
      grazes: this.grazes,
      maxChain: this.maxChain,
      closest: this.closest === Infinity ? null : Math.round(this.closest * 10) / 10,
      hits: this.hits,
      hp: this.hp,
      seedKey: this.seedKey,
      seedCode: this.seedCode,
    };
  }

  /** Read-only snapshot for QA, the render layer and the attract screen. */
  snapshot() {
    return {
      state: this.state,
      elapsed: this.elapsed,
      overtime: this.overtime,
      score: Math.round(this.score),
      chain: this.chain,
      chainTimer: this.chainTimer,
      maxChain: this.maxChain,
      grazes: this.grazes,
      closest: this.closest === Infinity ? null : this.closest,
      hp: this.hp,
      invuln: this.invuln,
      countdown: this.countdown,
      player: { x: this.player.x, y: this.player.y, tx: this.player.tx, ty: this.player.ty },
      hazards: this.hazards.map((h) => ({
        kind: h.kind, phase: h.phase, x: h.x, y: h.y,
        t: h.t, tTele: h.tTele, tAct: h.tAct, grazed: h.grazed,
      })),
      arena: this.world.arena,
    };
  }
}
