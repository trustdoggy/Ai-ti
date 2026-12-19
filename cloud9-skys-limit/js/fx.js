// Lightweight particle / floating-text / screen-effect system rendered on the
// same canvas as the arena. Purely cosmetic: the simulation never reads it.

const TAU = Math.PI * 2;

function rgba(hex, a) {
  const n = parseInt(hex.slice(1), 16);
  return `rgba(${(n >> 16) & 255},${(n >> 8) & 255},${n & 255},${Math.max(0, Math.min(1, a))})`;
}

export class FX {
  constructor() {
    this.particles = [];
    this.texts = [];
    this.rings = [];
    this.shake = 0;
    this.shakeX = 0;
    this.shakeY = 0;
    this.flash = 0;
    this.flashColor = '#ffffff';
    this.impact = 0; // hit-stop timer
  }

  reset() {
    this.particles.length = 0;
    this.texts.length = 0;
    this.rings.length = 0;
    this.shake = 0;
    this.flash = 0;
    this.impact = 0;
  }

  burst(x, y, opts = {}) {
    const {
      count = 14, color = '#c6ff4a', speed = 260, life = 0.55,
      size = 3, spread = TAU, angle = 0, drag = 2.4, gravity = 0,
    } = opts;
    const room = Math.max(0, 420 - this.particles.length);
    const n = Math.min(count, room);
    for (let i = 0; i < n; i++) {
      const a = angle + (Math.random() - 0.5) * spread;
      const v = speed * (0.35 + Math.random() * 0.85);
      this.particles.push({
        x, y, vx: Math.cos(a) * v, vy: Math.sin(a) * v,
        life: life * (0.6 + Math.random() * 0.6), maxLife: life,
        color, size: size * (0.6 + Math.random() * 0.8), drag, gravity,
      });
    }
  }

  ring(x, y, opts = {}) {
    const { r0 = 10, r1 = 120, color = '#36e7ff', life = 0.45, width = 4 } = opts;
    this.rings.push({ x, y, r0, r1, color, life, maxLife: life, width });
  }

  text(x, y, str, opts = {}) {
    const { color = '#eaf2ff', size = 22, life = 0.9, vy = -60, weight = 700, font = "'Chakra Petch', sans-serif" } = opts;
    if (this.texts.length > 24) this.texts.shift();
    this.texts.push({ x, y, str, color, size, life, maxLife: life, vy, weight, font });
  }

  kick(amount = 8, flash = 0, color = '#ff4d5e') {
    this.shake = Math.max(this.shake, amount);
    if (flash > 0) { this.flash = Math.max(this.flash, flash); this.flashColor = color; }
  }

  impactFreeze(seconds) {
    this.impact = Math.max(this.impact, seconds);
  }

  update(dt) {
    for (let i = this.particles.length - 1; i >= 0; i--) {
      const p = this.particles[i];
      p.life -= dt;
      if (p.life <= 0) { this.particles.splice(i, 1); continue; }
      const d = Math.exp(-p.drag * dt);
      p.vx *= d;
      p.vy = p.vy * d + p.gravity * dt;
      p.x += p.vx * dt;
      p.y += p.vy * dt;
    }
    for (let i = this.texts.length - 1; i >= 0; i--) {
      const t = this.texts[i];
      t.life -= dt;
      if (t.life <= 0) { this.texts.splice(i, 1); continue; }
      t.y += t.vy * dt;
      t.vy *= Math.exp(-1.6 * dt);
    }
    for (let i = this.rings.length - 1; i >= 0; i--) {
      const r = this.rings[i];
      r.life -= dt;
      if (r.life <= 0) this.rings.splice(i, 1);
    }
    if (this.shake > 0) {
      this.shake = Math.max(0, this.shake - dt * 42);
      this.shakeX = (Math.random() - 0.5) * this.shake;
      this.shakeY = (Math.random() - 0.5) * this.shake;
    } else {
      this.shakeX = 0;
      this.shakeY = 0;
    }
    if (this.flash > 0) this.flash = Math.max(0, this.flash - dt * 3.2);
    if (this.impact > 0) this.impact = Math.max(0, this.impact - dt);
  }

  draw(ctx) {
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    for (const r of this.rings) {
      const k = 1 - r.life / r.maxLife;
      const rad = r.r0 + (r.r1 - r.r0) * (1 - Math.pow(1 - k, 2));
      ctx.strokeStyle = rgba(r.color, (1 - k) * 0.8);
      ctx.lineWidth = r.width * (1 - k) + 0.6;
      ctx.beginPath();
      ctx.arc(r.x, r.y, rad, 0, TAU);
      ctx.stroke();
    }
    for (const p of this.particles) {
      const a = Math.max(0, p.life / p.maxLife);
      ctx.fillStyle = rgba(p.color, a);
      ctx.beginPath();
      ctx.arc(p.x, p.y, p.size * (0.4 + 0.6 * a), 0, TAU);
      ctx.fill();
    }
    ctx.restore();

    for (const t of this.texts) {
      const k = t.life / t.maxLife;
      const a = Math.min(1, k * 2.2);
      const scale = 1 + (1 - Math.min(1, k * 4)) * 0.18;
      ctx.save();
      ctx.globalAlpha = a;
      ctx.fillStyle = t.color;
      ctx.font = `${t.weight} ${t.size * scale}px ${t.font}`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.shadowColor = t.color;
      ctx.shadowBlur = 14;
      ctx.fillText(t.str, t.x, t.y);
      ctx.restore();
    }
  }
}
