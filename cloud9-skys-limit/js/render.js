// Canvas renderer: background, arena, hazards, the comet player and FX.
// Logical coordinates fill the viewport; k maps logical units to CSS pixels.

import { COLORS, PLAYER } from './config.js';
import { Game } from './game.js';

const TAU = Math.PI * 2;

function rgba(hex, a) {
  const n = parseInt(hex.slice(1), 16);
  return `rgba(${(n >> 16) & 255},${(n >> 8) & 255},${n & 255},${Math.max(0, Math.min(1, a))})`;
}

export class Renderer {
  constructor(canvas) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d', { alpha: false });
    this.dpr = 1;
    this.k = 1;
    this.world = null;
    this.time = 0;
    this.ambient = [];
    this.cssW = 1;
    this.cssH = 1;
    for (let i = 0; i < 46; i++) {
      this.ambient.push({
        x: Math.random(), y: Math.random(),
        r: 0.6 + Math.random() * 2.2,
        s: 0.008 + Math.random() * 0.02,
        a: 0.08 + Math.random() * 0.3,
        hue: Math.random() < 0.5 ? COLORS.cyan : COLORS.violet,
      });
    }
  }

  resize() {
    const rect = this.canvas.getBoundingClientRect();
    const cw = Math.max(1, rect.width);
    const ch = Math.max(1, rect.height);
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    this.cssW = cw;
    this.cssH = ch;
    this.dpr = dpr;
    this.canvas.width = Math.round(cw * dpr);
    this.canvas.height = Math.round(ch * dpr);
    const landscape = cw >= ch;
    const bw = landscape ? 1600 : 900;
    const bh = landscape ? 900 : 1400;
    this.k = Math.min(cw / bw, ch / bh);
    const w = cw / this.k;
    const h = ch / this.k;
    this.world = Game.makeWorld(w, h);
    return this.world;
  }

  toLogical(clientX, clientY) {
    const rect = this.canvas.getBoundingClientRect();
    return {
      x: (clientX - rect.left) / this.k,
      y: (clientY - rect.top) / this.k,
    };
  }

  _roundRect(ctx, x, y, w, h, r) {
    const rr = Math.min(r, w / 2, h / 2);
    ctx.beginPath();
    ctx.moveTo(x + rr, y);
    ctx.arcTo(x + w, y, x + w, y + h, rr);
    ctx.arcTo(x + w, y + h, x, y + h, rr);
    ctx.arcTo(x, y + h, x, y, rr);
    ctx.arcTo(x, y, x + w, y, rr);
    ctx.closePath();
  }

  draw(game, fx, dt, opts = {}) {
    const ctx = this.ctx;
    const t = (this.time += dt);
    const reduce = !!opts.reduceFlash;
    const { w, h, arena } = this.world;

    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.setTransform(this.dpr * this.k, 0, 0, this.dpr * this.k, 0, 0);
    ctx.globalAlpha = 1;
    ctx.globalCompositeOperation = 'source-over';

    // ---- background -------------------------------------------------
    const bg = ctx.createLinearGradient(0, 0, w * 0.35, h);
    bg.addColorStop(0, '#070b1d');
    bg.addColorStop(0.55, COLORS.bg0);
    bg.addColorStop(1, '#05081a');
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, w, h);

    // drifting nebula glows
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    const gx = w * (0.5 + 0.28 * Math.sin(t * 0.11));
    const gy = h * (0.45 + 0.22 * Math.cos(t * 0.09));
    const neb = ctx.createRadialGradient(gx, gy, 0, gx, gy, Math.max(w, h) * 0.55);
    neb.addColorStop(0, 'rgba(54,231,255,0.075)');
    neb.addColorStop(0.5, 'rgba(142,107,255,0.05)');
    neb.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = neb;
    ctx.fillRect(0, 0, w, h);
    const gx2 = w * (0.5 + 0.36 * Math.sin(t * 0.07 + 2.1));
    const gy2 = h * (0.55 + 0.3 * Math.cos(t * 0.06 + 1.3));
    const neb2 = ctx.createRadialGradient(gx2, gy2, 0, gx2, gy2, Math.max(w, h) * 0.45);
    neb2.addColorStop(0, 'rgba(255,61,154,0.05)');
    neb2.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = neb2;
    ctx.fillRect(0, 0, w, h);
    ctx.restore();

    // grid
    ctx.save();
    const step = 72;
    const offX = (t * 7) % step;
    const offY = (t * 4) % step;
    ctx.strokeStyle = 'rgba(120,150,255,0.055)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    for (let x = -offX; x < w + step; x += step) { ctx.moveTo(x, 0); ctx.lineTo(x, h); }
    for (let y = -offY; y < h + step; y += step) { ctx.moveTo(0, y); ctx.lineTo(w, y); }
    ctx.stroke();
    ctx.restore();

    // ambient motes
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    for (const m of this.ambient) {
      m.y -= m.s * dt * 8;
      if (m.y < -0.02) { m.y = 1.02; m.x = Math.random(); }
      const x = m.x * w;
      const y = m.y * h;
      ctx.fillStyle = rgba(m.hue, m.a * (0.6 + 0.4 * Math.sin(t * 1.3 + m.x * 20)));
      ctx.beginPath();
      ctx.arc(x, y, m.r, 0, TAU);
      ctx.fill();
    }
    ctx.restore();

    // ---- arena panel -------------------------------------------------
    this._roundRect(ctx, arena.x0, arena.y0, arena.w, arena.h, 26);
    ctx.save();
    ctx.fillStyle = 'rgba(9,14,34,0.62)';
    ctx.fill();
    const edge = ctx.createLinearGradient(arena.x0, arena.y0, arena.x1, arena.y1);
    edge.addColorStop(0, 'rgba(54,231,255,0.55)');
    edge.addColorStop(0.5, 'rgba(142,107,255,0.32)');
    edge.addColorStop(1, 'rgba(255,61,154,0.45)');
    ctx.strokeStyle = edge;
    ctx.lineWidth = 2;
    ctx.stroke();
    ctx.restore();

    // corner brackets
    ctx.save();
    ctx.strokeStyle = rgba(COLORS.cyan, 0.85);
    ctx.lineWidth = 3;
    const bl = 26;
    const corners = [
      [arena.x0 + 12, arena.y0 + 12, 1, 1],
      [arena.x1 - 12, arena.y0 + 12, -1, 1],
      [arena.x0 + 12, arena.y1 - 12, 1, -1],
      [arena.x1 - 12, arena.y1 - 12, -1, -1],
    ];
    for (const [cx, cy, sx, sy] of corners) {
      ctx.beginPath();
      ctx.moveTo(cx + sx * bl, cy);
      ctx.lineTo(cx, cy);
      ctx.lineTo(cx, cy + sy * bl);
      ctx.stroke();
    }
    ctx.restore();

    // ---- playfield ----------------------------------------------------
    ctx.save();
    this._roundRect(ctx, arena.x0, arena.y0, arena.w, arena.h, 26);
    ctx.clip();

    const env = { time: t, arena, reduceFlash: reduce };

    if (game && game.state !== 'idle') {
      for (const hz of game.hazards) hz.draw(ctx, env);
      this._drawPlayer(ctx, game, t);
    }
    if (fx) fx.draw(ctx);

    ctx.restore(); // clip

    // ---- screen effects ----------------------------------------------
    if (fx) {
      if (fx.flash > 0.001) {
        ctx.save();
        ctx.globalCompositeOperation = 'lighter';
        ctx.fillStyle = rgba(fx.flashColor, fx.flash * (reduce ? 0.07 : 0.26));
        ctx.fillRect(0, 0, w, h);
        ctx.restore();
      }
      if (reduce) {
        // soft edge tint instead of flashing
        if (fx.flash > 0.001) {
          ctx.save();
          ctx.strokeStyle = rgba(COLORS.red, Math.min(0.5, fx.flash * 0.5));
          ctx.lineWidth = 14;
          ctx.strokeRect(0, 0, w, h);
          ctx.restore();
        }
      }
    }

    // vignette
    const vig = ctx.createRadialGradient(w / 2, h / 2, Math.min(w, h) * 0.35, w / 2, h / 2, Math.max(w, h) * 0.75);
    vig.addColorStop(0, 'rgba(0,0,0,0)');
    vig.addColorStop(1, 'rgba(0,0,0,0.55)');
    ctx.fillStyle = vig;
    ctx.fillRect(0, 0, w, h);

    // low-shield warning tint
    if (game && game.state === 'playing' && game.hp === 1 && !reduce) {
      const a = 0.05 + 0.05 * Math.sin(t * 6);
      ctx.save();
      const warn = ctx.createRadialGradient(w / 2, h / 2, Math.min(w, h) * 0.3, w / 2, h / 2, Math.max(w, h) * 0.7);
      warn.addColorStop(0, 'rgba(0,0,0,0)');
      warn.addColorStop(1, rgba(COLORS.red, a * 3));
      ctx.fillStyle = warn;
      ctx.fillRect(0, 0, w, h);
      ctx.restore();
    }
  }

  _drawPlayer(ctx, game, t) {
    const p = game.player;
    const r = PLAYER.radius;
    const band = PLAYER.grazeBand;
    const invuln = game.invuln > 0;
    const blink = invuln ? (Math.sin(t * 34) > 0 ? 0.35 : 1) : 1;

    ctx.save();
    ctx.globalCompositeOperation = 'lighter';

    // comet trail
    const trail = p.trail;
    for (let i = 0; i < trail.length; i++) {
      const q = trail[i];
      const k = (i + 1) / trail.length;
      ctx.fillStyle = rgba(COLORS.cyan, 0.05 + 0.16 * k * blink);
      ctx.beginPath();
      ctx.arc(q.x, q.y, r * (0.35 + 0.75 * k), 0, TAU);
      ctx.fill();
    }

    // graze band hint (the green ring players chase)
    ctx.strokeStyle = rgba(COLORS.lime, 0.30 * blink);
    ctx.lineWidth = 1.4;
    ctx.setLineDash([4, 6]);
    ctx.lineDashOffset = -t * 18;
    ctx.beginPath();
    ctx.arc(p.x, p.y, r + band, 0, TAU);
    ctx.stroke();
    ctx.setLineDash([]);

    // nested rings of the hit box
    ctx.strokeStyle = rgba(COLORS.cyan, 0.5 * blink);
    ctx.lineWidth = 1.2;
    ctx.beginPath();
    ctx.arc(p.x, p.y, r, 0, TAU);
    ctx.stroke();

    // glow
    const halo = ctx.createRadialGradient(p.x, p.y, 0, p.x, p.y, r * 3.4);
    halo.addColorStop(0, `rgba(234,242,255,${0.9 * blink})`);
    halo.addColorStop(0.28, rgba(COLORS.cyan, 0.85 * blink));
    halo.addColorStop(0.62, rgba(COLORS.cyan, 0.22 * blink));
    halo.addColorStop(1, rgba(COLORS.cyan, 0));
    ctx.fillStyle = halo;
    ctx.beginPath();
    ctx.arc(p.x, p.y, r * 3.4, 0, TAU);
    ctx.fill();

    // core
    ctx.fillStyle = `rgba(255,255,255,${blink})`;
    ctx.beginPath();
    ctx.arc(p.x, p.y, r * 0.62, 0, TAU);
    ctx.fill();

    // rotating orbit ticks (reads as "alive" even when standing still)
    ctx.strokeStyle = rgba(COLORS.cyan, 0.75 * blink);
    ctx.lineWidth = 2;
    for (let i = 0; i < 3; i++) {
      const a = t * 2.4 + (i * TAU) / 3;
      ctx.beginPath();
      ctx.arc(p.x, p.y, r * 1.75, a, a + 0.6);
      ctx.stroke();
    }
    ctx.restore();
  }
}
