// QA / demo autoplay helper. Injected ONLY by the test harness; it is not part
// of the shipped game. It reads the live simulation through window.__CLOSE_CALL__
// and returns the next pointer target: a grid search that stays clear of every
// telegraphed hazard, plus band candidates that step into the graze ring when
// a strike is about to resolve.
(function () {
  const TAU = Math.PI * 2;

  function distToSegment(px, py, x1, y1, x2, y2) {
    const dx = x2 - x1, dy = y2 - y1;
    const l2 = dx * dx + dy * dy;
    let t = l2 > 0 ? ((px - x1) * dx + (py - y1) * dy) / l2 : 0;
    t = Math.max(0, Math.min(1, t));
    return Math.hypot(px - (x1 + t * dx), py - (y1 + t * dy));
  }

  function risk(h, x, y) {
    switch (h.kind) {
      case 'blast':
        return Math.hypot(x - h.x, y - h.y) - h.r;
      case 'beam':
        return distToSegment(x, y, h.x1, h.y1, h.x2, h.y2) - h.halfWidth;
      case 'snipe': {
        if (!h.locked) return Infinity; // still tracking; sidestep once it locks
        const ex = h.x + Math.cos(h.angle) * h.range;
        const ey = h.y + Math.sin(h.angle) * h.range;
        return distToSegment(x, y, h.x, h.y, ex, ey) - h.halfWidth;
      }
      case 'sweep': {
        let m = Infinity;
        const n = 6;
        const horizon = h.phase === 'active' ? Math.min(h.tAct - h.t, 1.0) : 1.0;
        for (let i = 0; i <= n; i++) {
          const tt = (horizon * i) / n;
          const ang = h.phase === 'active'
            ? h.startAngle + h.speed * (h.t + tt)
            : h.startAngle + h.speed * tt;
          const ax = h.cx + Math.cos(ang) * h.inner;
          const ay = h.cy + Math.sin(ang) * h.inner;
          const bx = h.cx + Math.cos(ang) * (h.inner + h.reach);
          const by = h.cy + Math.sin(ang) * (h.inner + h.reach);
          const d = distToSegment(x, y, ax, ay, bx, by) - h.halfWidth;
          if (d < m) m = d;
        }
        return m;
      }
      case 'spark': {
        const lead = h.phase === 'tele' ? Math.max(0, h.tTele - h.t) + 0.45 : 0.45;
        const a = h.__arena || { x0: 0, y0: 0, x1: 4000, y1: 4000 };
        const px = Math.max(a.x0 + h.radius, Math.min(a.x1 - h.radius, h.x + h.vx * lead));
        const py = Math.max(a.y0 + h.radius, Math.min(a.y1 - h.radius, h.y + h.vy * lead));
        return Math.hypot(x - px, y - py) - h.radius - 18; // homing + bounce buffer
      }
      default:
        return Infinity;
    }
  }

  function sweepAngleAt(h, tt) {
    return h.phase === 'active'
      ? h.startAngle + h.speed * (h.t + tt)
      : h.startAngle + h.speed * tt;
  }

  function bandCandidates(h, dists, out) {
    if (h.kind === 'blast' || h.kind === 'spark') {
      const r = h.kind === 'blast' ? h.r : h.radius;
      for (const d of dists) {
        for (let i = 0; i < 28; i++) {
          const a = (i / 28) * TAU;
          out.push([h.x + Math.cos(a) * (r + d), h.y + Math.sin(a) * (r + d)]);
        }
      }
    } else if (h.kind === 'beam' || (h.kind === 'snipe' && h.locked)) {
      const x1 = h.kind === 'beam' ? h.x1 : h.x;
      const y1 = h.kind === 'beam' ? h.y1 : h.y;
      const x2 = h.kind === 'beam' ? h.x2 : h.x + Math.cos(h.angle) * 1800;
      const y2 = h.kind === 'beam' ? h.y2 : h.y + Math.sin(h.angle) * 1800;
      const L = Math.hypot(x2 - x1, y2 - y1) || 1;
      const nx = -(y2 - y1) / L;
      const ny = (x2 - x1) / L;
      for (const d of dists) {
        const off = h.halfWidth + d;
        for (let s = 0; s <= L; s += 90) {
          const px = x1 + ((x2 - x1) * s) / L;
          const py = y1 + ((y2 - y1) * s) / L;
          out.push([px + nx * off, py + ny * off]);
          out.push([px - nx * off, py - ny * off]);
        }
      }
    } else if (h.kind === 'sweep') {
      const horizon = h.phase === 'active' ? Math.min(h.tAct - h.t, 1.0) : 1.0;
      for (const d of dists) {
        const off = h.halfWidth + d;
        for (let k = 0; k <= 8; k++) {
          const tt = (horizon * k) / 8;
          const ang = sweepAngleAt(h, tt);
          const cx = Math.cos(ang), cy = Math.sin(ang);
          const nx = -cy, ny = cx;
          for (let j = 0; j <= 5; j++) {
            const rr = h.inner + ((h.reach * j) / 5);
            out.push([h.cx + cx * rr + nx * off, h.cy + cy * rr + ny * off]);
            out.push([h.cx + cx * rr - nx * off, h.cy + cy * rr - ny * off]);
          }
        }
      }
    }
  }

  function decide(opts) {
    const o = opts || {};
    const CC = window.__CLOSE_CALL__;
    const g = CC.game;
    const arena = g.world.arena;
    const p = g.player;
    const band = 30;
    const margin = 22;
    const live = g.hazards.filter((h) => h.phase !== 'fade' && h.phase !== 'done');
    if (!live.length) return { x: arena.cx, y: arena.cy, changed: false };
    for (const h of live) h.__arena = arena;

    const cands = [];
    const step = o.step || 44;
    for (let x = arena.x0 + margin; x <= arena.x1 - margin; x += step) {
      for (let y = arena.y0 + margin; y <= arena.y1 - margin; y += step) cands.push([x, y]);
    }
    cands.push([p.x, p.y]);
    // candidates close to a strike that is about to resolve
    const dists = [5, 10, 15, 20, 26, 29];
    for (const h of live) {
      const soon = h.lethal || (h.phase === 'tele' && (h.tTele - h.t) <= 0.34);
      if (!soon) continue;
      if (h.grazed) continue;
      bandCandidates(h, dists, cands);
    }

    const grazeDist = o.grazeDist == null ? 13 : o.grazeDist;
    let best = null;
    let bestScore = -Infinity;
    for (const [x, y] of cands) {
      if (x < arena.x0 + margin * 0.6 || x > arena.x1 - margin * 0.6 || y < arena.y0 + margin * 0.6 || y > arena.y1 - margin * 0.6) continue;
      let minR = Infinity;
      let appeal = 0;
      let targetKind = null;
      for (const h of live) {
        const r = risk(h, x, y);
        if (r < minR) minR = r;
        if (r > 0 && r <= band && !h.grazed) {
          const soon = h.lethal || (h.phase === 'tele' && (h.tTele - h.t) <= 0.34);
          if (soon) {
            const a = 1 - Math.abs(r - grazeDist) / band;
            if (a > appeal) { appeal = a; targetKind = h.kind; }
          }
        }
      }
      if (minR <= (o.safeMargin == null ? 9 : o.safeMargin)) continue;
      let score = Math.min(minR, o.cap == null ? 36 : o.cap);
      if (appeal > 0) score += (o.grazeWeight == null ? 46 : o.grazeWeight) * appeal;
      const d = Math.hypot(x - p.x, y - p.y);
      score -= d * 0.012;
      if (Math.abs(x - p.x) < 1 && Math.abs(y - p.y) < 1) score += 1.2;
      if (score > bestScore) { bestScore = score; best = { x, y, minR, appeal, targetKind }; }
    }
    if (!best) best = { x: arena.cx, y: arena.cy, minR: -1, appeal: 0, targetKind: null };
    best.changed = true;
    return best;
  }

  window.__BOT__ = { decide, risk, distToSegment };
})();
