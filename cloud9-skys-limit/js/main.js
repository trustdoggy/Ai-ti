// CLOSE CALL — UI controller: screens, input, HUD, leaderboard and the
// fixed-timestep loop that drives the simulation and the renderer.

import { COLORS, SCORE, PLAYER, VERSION, GAME_TITLE, phaseFor, LEADERBOARD } from './config.js';
import { Game, STEP } from './game.js';
import { Renderer } from './render.js';
import { FX } from './fx.js';
import { Sfx } from './audio.js';
import * as LB from './leaderboard.js';
import { dailySeedKey, dayStamp, seedCode } from './rng.js';

const $ = (id) => document.getElementById(id);
const params = new URLSearchParams(location.search);
const MODE_BOARD = params.get('board') === '1';
const KIOSK = params.get('kiosk') === '1';
const SEED_PARAM = params.get('seed');

function esc(str) {
  return String(str).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

let toastTimer = 0;
function toast(msg) {
  const el = $('toast');
  if (!el) return;
  el.textContent = msg;
  el.classList.add('is-on');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.remove('is-on'), 2600);
}

/* ================================================================ BOARD-ONLY WINDOW */
if (MODE_BOARD) {
  initBoardStage();
} else {
  initGame();
}

function boardStageData() {
  const key = SEED_PARAM || dailySeedKey();
  const todayKey = dailySeedKey();
  return { code: seedCode(key), day: dayStamp(), isToday: key === todayKey };
}

function renderBoardStage() {
  const { code, day } = boardStageData();
  $('stage-seed').textContent = code;
  $('stage-date').textContent = day;
  const entries = LB.loadEntries();
  const board = LB.todayBoard(entries, code);
  const list = $('stage-list');
  const empty = $('stage-empty');
  list.innerHTML = '';
  if (!board.length) {
    empty.hidden = false;
    return;
  }
  empty.hidden = true;
  board.forEach((e, i) => {
    const li = document.createElement('li');
    li.className = 'stage-row';
    li.innerHTML = `<span class="rk">${String(i + 1).padStart(2, '0')}</span><span class="nm">${esc(e.name)}</span><span class="sc">${e.score.toLocaleString('en-US')}</span><span class="ch">×${e.chain}</span>`;
    list.appendChild(li);
  });
}

function initBoardStage() {
  document.body.dataset.mode = 'board';
  document.title = 'CLOSE CALL — Booth Scoreboard';
  renderBoardStage();
  // live updates from the game window (localStorage fires `storage` in other tabs)
  window.addEventListener('storage', (e) => {
    if (!e.key || e.key === LEADERBOARD.key) renderBoardStage();
  });
  try {
    const bc = new BroadcastChannel('closecall');
    bc.onmessage = () => renderBoardStage();
  } catch (err) { /* optional */ }
  setInterval(renderBoardStage, 20000);
}

/* ================================================================ MAIN GAME */
function initGame() {
  const canvas = $('arena');
  const renderer = new Renderer(canvas);
  let world = renderer.resize();
  const fx = new FX();
  const sfx = new Sfx();
  const settings = LB.loadSettings();
  sfx.setMuted(!settings.sound);

  let screen = 'title';
  let runSeedKey = '';
  let runSeedCode = '';
  let overDeadline = 0;
  let lastOverSummary = null;
  let overShownAt = 0;
  let lastSavedId = null;
  let nameEntryActive = false;
  let boardReturn = 'title';
  let boardTab = 'today';
  let idleSince = performance.now();
  let touchOffset = null;
  let bc = null;
  try { bc = new BroadcastChannel('closecall'); } catch (err) { bc = null; }

  /* -------------------------------------------------- game handlers */
  const game = new Game({
    countdownTick: (n) => {
      sfx.beep();
      showCount(n);
    },
    go: () => {
      sfx.go();
      sfx.startDrone();
      setScreen('playing');
    },
    spawn: (h) => {
      sfx.spawn(h.kind);
    },
    fire: (h) => {
      sfx.fire(h.kind);
      if (h.kind === 'blast') {
        fx.ring(h.x, h.y, { r0: h.r * 0.5, r1: h.r * 1.55, color: COLORS.amber, life: 0.45, width: 7 });
        fx.burst(h.x, h.y, { count: 22, color: COLORS.amber, speed: 380, life: 0.5, size: 3.2 });
        fx.kick(4);
      } else if (h.kind === 'beam') {
        fx.burst(h.px, h.py, { count: 12, color: COLORS.magenta, speed: 300, life: 0.35, size: 2.6 });
      } else if (h.kind === 'snipe') {
        fx.burst(h.x, h.y, { count: 10, color: COLORS.red, speed: 260, life: 0.3, size: 2.4 });
        fx.kick(2);
      }
    },
    graze: (g) => {
      sfx.graze(g.chain);
      fx.burst(g.x, g.y, {
        count: 8 + Math.min(12, g.chain),
        color: COLORS.lime,
        speed: 190 + Math.min(260, g.chain * 12),
        life: 0.45, size: 2.4,
      });
      fx.ring(g.x, g.y, { r0: 12, r1: 42 + Math.min(52, g.chain * 2.2), color: COLORS.lime, life: 0.32, width: 2.5 });
      fx.text(g.x, g.y - 46, `+${g.points}`, { color: COLORS.lime, size: 20 + Math.min(14, g.chain * 0.6), life: 0.72, vy: -74 });
      pulseClass($('hud-chain'), 'is-hot');
    },
    milestone: (n) => {
      sfx.milestone();
      fx.text(game.player.x, game.player.y - 98, `CHAIN ×${n}`, { color: COLORS.amber, size: 34, life: 1.0, vy: -40 });
      fx.kick(4);
    },
    hit: (ev) => {
      sfx.hit();
      fx.kick(22, 1, COLORS.red);
      fx.impactFreeze(0.08);
      fx.burst(ev.x, ev.y, { count: 30, color: COLORS.red, speed: 460, life: 0.6, size: 3.4 });
      fx.ring(ev.x, ev.y, { r0: 10, r1: 250, color: COLORS.red, life: 0.5, width: 8 });
      fx.text(ev.x, ev.y - 54, ev.hp > 0 ? 'SHIELD DOWN' : 'CLUTCH FAILED', { color: COLORS.red, size: 30, life: 1.1, vy: -30 });
      updateHp();
    },
    chainLost: () => {
      pulseClass($('hud-chain'), 'is-cold');
    },
    overtime: (ev) => {
      sfx.overtime();
      const c = renderer.world.arena;
      fx.text(c.cx, c.cy - 40, 'OVERTIME ×2', { color: COLORS.amber, size: 66, life: 1.7, vy: -14 });
      fx.text(c.cx, c.cy + 26, `+${ev.bonus} SURVIVAL BONUS`, { color: COLORS.ink, size: 26, life: 1.6, vy: -10 });
      fx.ring(c.cx, c.cy, { r0: 40, r1: Math.max(c.w, c.h) * 0.75, color: COLORS.amber, life: 0.9, width: 10 });
      fx.kick(10, 0.5, COLORS.amber);
      pulseClass(document.body, 'is-overtime');
    },
    gameOver: (summary) => {
      lastOverSummary = summary;
      sfx.death();
      sfx.stopDrone();
      fx.kick(26, 1, COLORS.white);
      fx.impactFreeze(0.12);
      const p = game.player;
      fx.burst(p.x, p.y, { count: 44, color: COLORS.cyan, speed: 520, life: 0.9, size: 3.6 });
      fx.burst(p.x, p.y, { count: 20, color: COLORS.white, speed: 300, life: 0.7, size: 2.8 });
      fx.ring(p.x, p.y, { r0: 12, r1: 340, color: COLORS.cyan, life: 0.8, width: 6 });
      overDeadline = performance.now() + 900;
    },
  });
  game.setWorld(world);

  /* -------------------------------------------------- helpers */
  function setScreen(name) {
    screen = name;
    document.body.dataset.screen = name;
    noteActivity();
    if (name === 'title') refreshTitle();
    if (name !== 'how' && name !== 'board') closeDialogs();
  }

  function closeDialogs() { /* reserved for future dialogs */ }

  function noteActivity() {
    idleSince = performance.now();
  }

  function pulseClass(el, cls) {
    if (!el) return;
    el.classList.remove(cls);
    // force restart of the animation
    void el.offsetWidth;
    el.classList.add(cls);
    setTimeout(() => el.classList.remove(cls), 520);
  }

  function showCount(n) {
    const el = $('count-number');
    el.textContent = String(n);
    el.style.animation = 'none';
    void el.offsetWidth;
    el.style.animation = '';
  }

  function seedKeyToday() {
    return SEED_PARAM ? String(SEED_PARAM) : dailySeedKey();
  }

  /* -------------------------------------------------- title */
  function refreshTitle() {
    const code = seedCode(seedKeyToday());
    $('title-seed').textContent = code;
    $('title-date').textContent = SEED_PARAM ? 'CUSTOM SEED' : dayStamp();
    const board = LB.todayBoard(LB.loadEntries(), code);
    $('title-best').textContent = board.length
      ? `${board[0].score.toLocaleString('en-US')} · ${board[0].name}`
      : '— — —';
    const ts = $('toggle-sound');
    ts.setAttribute('aria-pressed', String(!!settings.sound));
    ts.querySelector('b').textContent = settings.sound ? 'ON' : 'OFF';
    const tf = $('toggle-flash');
    tf.setAttribute('aria-pressed', String(!!settings.reduceFlash));
    tf.querySelector('b').textContent = settings.reduceFlash ? 'ON' : 'OFF';
  }

  /* -------------------------------------------------- run lifecycle */
  function startRun(seedOverride) {
    sfx.ensure();
    if (!settings.sound) sfx.setMuted(true);
    runSeedKey = seedOverride != null ? String(seedOverride) : seedKeyToday();
    game.start(runSeedKey);
    runSeedCode = game.seedCode;
    fx.reset();
    lastSavedId = null;
    nameEntryActive = false;
    $('name-entry').hidden = true;
    $('hud-seed').textContent = runSeedCode;
    $('hud-phase').textContent = phaseFor(0).name;
    $('hud-phase').classList.remove('is-overtime');
    $('hud-time').classList.remove('is-hot');
    hpCache = -1;
    updateHp();
    showCount(3);
    setScreen('count');
    if (bc) bc.postMessage({ type: 'run-start' });
  }

  function pause() {
    if (screen !== 'playing') return;
    setScreen('pause');
    sfx.ui();
  }

  function resume() {
    if (screen !== 'pause') return;
    setScreen('playing');
    sfx.ui();
  }

  function quitToTitle() {
    game.abort();
    fx.reset();
    sfx.stopDrone();
    setScreen('title');
  }

  /* -------------------------------------------------- HUD */
  let hpCache = -1;
  function updateHp() {
    const wrap = $('hud-hp');
    if (hpCache === game.hp && wrap.children.length === PLAYER.hp) return;
    hpCache = game.hp;
    wrap.innerHTML = '';
    for (let i = 0; i < PLAYER.hp; i++) {
      const pip = document.createElement('i');
      if (i >= game.hp) pip.className = 'is-lost';
      wrap.appendChild(pip);
    }
  }

  const hudCache = { score: '', chain: '', time: '', phase: '', sub: '' };
  function setHud(el, key, value) {
    if (hudCache[key] !== value) {
      hudCache[key] = value;
      el.textContent = value;
    }
  }

  function updateHud() {
    setHud($('hud-score'), 'score', String(Math.floor(game.score)).padStart(6, '0'));
    const chainStr = `CHAIN ${game.chain}`;
    if (hudCache.chain !== chainStr) {
      hudCache.chain = chainStr;
      $('hud-chain').innerHTML = `CHAIN <b>${game.chain}</b>`;
    }
    const fill = game.chain > 0 ? Math.max(0, Math.min(1, game.chainTimer / SCORE.chainWindow)) : 0;
    $('hud-chain-fill').style.width = `${(fill * 100).toFixed(1)}%`;

    if (game.overtime) {
      const ot = Math.max(0, game.elapsed - SCORE.regulation);
      setHud($('hud-time'), 'time', `+${ot.toFixed(1)}s`);
      setHud($('hud-phase'), 'phase', 'OVERTIME');
      setHud($('hud-sub'), 'sub', 'GRAZE POINTS ×2');
      $('hud-time').classList.add('is-hot');
      $('hud-phase').classList.add('is-overtime');
    } else {
      const rem = Math.max(0, SCORE.regulation - game.elapsed);
      const secs = Math.ceil(rem);
      setHud($('hud-time'), 'time', `${Math.floor(secs / 60)}:${String(secs % 60).padStart(2, '0')}`);
      setHud($('hud-phase'), 'phase', phaseFor(game.elapsed).name);
      setHud($('hud-sub'), 'sub', 'UNTIL OVERTIME');
      $('hud-time').classList.remove('is-hot');
      $('hud-phase').classList.remove('is-overtime');
    }
  }

  /* -------------------------------------------------- game over / results */
  function showOver(s) {
    overShownAt = performance.now();
    lastOverSummary = s;
    const entries = LB.loadEntries();
    const qualifies = LB.wouldQualify(entries, s.score, s.seedCode);
    $('over-kicker').textContent = s.overtime ? 'RUN COMPLETE · OVERTIME' : 'RUN COMPLETE';
    $('over-score').textContent = s.score.toLocaleString('en-US');
    $('over-rank').textContent = s.rank.name;
    $('over-rank-note').textContent = s.rank.note;
    $('stat-time').textContent = `${s.time.toFixed(1)}s` + (s.overtime ? ` (+${s.overtimeElapsed.toFixed(1)}s)` : '');
    $('stat-grazes').textContent = String(s.grazes);
    $('stat-chain').textContent = `×${s.maxChain}`;
    $('stat-close').textContent = s.closest == null ? '—' : `${s.closest.toFixed(1)} px`;
    $('side-seed').textContent = `SEED ${s.seedCode}`;
    nameEntryActive = qualifies;
    $('name-entry').hidden = !qualifies;
    if (qualifies) resetNameEntry();
    renderOverBoard(entries, null);
    setScreen('over');
    if (qualifies) sfx.milestone();
  }

  function renderOverBoard(entries, savedId) {
    const s = lastOverSummary;
    if (!s) return;
    const wrap = $('over-board');
    let rows = LB.todayBoard(entries, s.seedCode).slice(0, 5);
    const list = rows.map((e) => ({ ...e }));
    if (savedId) {
      const idx = list.findIndex((e) => e.id === savedId);
      if (idx >= 0) list[idx]._me = true;
    } else if (nameEntryActive) {
      // show the pending run in its sorted position
      const pending = { id: '__pending', name: nameChars.join(''), score: s.score, chain: s.maxChain, _me: true, _pending: true };
      list.push(pending);
      list.sort((a, b) => b.score - a.score);
      list.length = Math.min(list.length, 5);
    }
    if (!list.length) {
      wrap.innerHTML = '<div class="mini-empty">No runs yet today — set the first score.</div>';
      return;
    }
    wrap.innerHTML = list.map((e, i) => `
      <div class="mini-row${e._me ? ' is-me' : ''}">
        <span class="rk">${String(i + 1).padStart(2, '0')}</span>
        <span class="nm">${esc(e.name)}</span>
        <span class="sc">${e.score.toLocaleString('en-US')}</span>
      </div>`).join('');
  }

  /* -------------------------------------------------- name entry */
  let nameChars = ['A', 'A', 'A'];
  let nameSlot = 0;

  function resetNameEntry() {
    const prev = LB.initials();
    nameChars = (prev && prev.length === LEADERBOARD.nameLength) ? prev.toUpperCase().split('') : ['A', 'A', 'A'];
    nameSlot = 0;
    renderNameSlots();
  }

  function renderNameSlots() {
    document.querySelectorAll('#name-slots .slot').forEach((el, i) => {
      el.textContent = nameChars[i] || '·';
      el.classList.toggle('is-active', i === nameSlot);
    });
  }

  function typeLetter(ch) {
    if (!nameEntryActive) return;
    if (nameSlot >= LEADERBOARD.nameLength) nameSlot = LEADERBOARD.nameLength - 1;
    nameChars[nameSlot] = ch;
    nameSlot = Math.min(LEADERBOARD.nameLength, nameSlot + 1);
    sfx.ui();
    renderNameSlots();
  }

  function backspace() {
    if (nameEntryActive) {
      if (nameSlot > 0) {
        nameSlot -= 1;
        nameChars[nameSlot] = 'A';
      }
      sfx.ui();
      renderNameSlots();
    }
  }

  function confirmName() {
    if (!nameEntryActive || !lastOverSummary) return;
    const s = lastOverSummary;
    const name = nameChars.join('').toUpperCase().slice(0, LEADERBOARD.nameLength).padEnd(LEADERBOARD.nameLength, 'A');
    const res = LB.addEntry({
      name, score: s.score, chain: s.maxChain, time: s.time, grazes: s.grazes,
      closest: s.closest, seedCode: s.seedCode, day: dayStamp(),
    });
    lastSavedId = res.item.id;
    nameEntryActive = false;
    $('name-entry').hidden = true;
    LB.saveInitials(name);
    renderOverBoard(res.list, lastSavedId);
    if (bc) bc.postMessage({ type: 'board-update' });
    toast(res.rank ? `SAVED — RANK #${res.rank}${res.rank === 1 ? ' · NEW TOP SCORE' : ''}` : 'SAVED TO THE BOARD');
    sfx.milestone();
    noteActivity();
  }

  function buildKeypad() {
    const pad = $('keypad');
    pad.innerHTML = '';
    for (let i = 0; i < 26; i++) {
      const ch = String.fromCharCode(65 + i);
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'key';
      b.dataset.key = ch;
      b.textContent = ch;
      b.addEventListener('click', () => typeLetter(ch));
      pad.appendChild(b);
    }
    const del = document.createElement('button');
    del.type = 'button'; del.className = 'key key-wide'; del.dataset.key = 'DEL'; del.textContent = 'DEL';
    del.addEventListener('click', backspace);
    pad.appendChild(del);
    const ok = document.createElement('button');
    ok.type = 'button'; ok.className = 'key key-ok'; ok.dataset.key = 'OK'; ok.textContent = 'OK ✓';
    ok.addEventListener('click', confirmName);
    pad.appendChild(ok);
  }

  /* -------------------------------------------------- leaderboard overlay */
  function openBoard(tab, returnTo) {
    boardTab = tab || 'today';
    boardReturn = returnTo || 'title';
    renderBoard();
    setScreen('board');
    sfx.ui();
  }

  function closeBoard() {
    setScreen(boardReturn === 'over' && lastOverSummary ? 'over' : 'title');
  }

  function renderBoard() {
    const code = runSeedCode || seedCode(seedKeyToday());
    $('board-seed').textContent = code;
    $('board-day').textContent = dayStamp();
    $('tab-today').classList.toggle('is-active', boardTab === 'today');
    $('tab-all').classList.toggle('is-active', boardTab === 'all');
    const entries = LB.loadEntries();
    const list = boardTab === 'today' ? LB.todayBoard(entries, code) : LB.allTimeBoard(entries);
    const wrap = $('board-list');
    if (!list.length) {
      wrap.innerHTML = `<div class="board-empty">${boardTab === 'today' ? 'No runs yet today. Be the first on the board.' : 'No runs recorded yet.'}</div>`;
      return;
    }
    wrap.innerHTML = `
      <div class="board-row head"><span>#</span><span>NAME</span><span>SCORE</span><span>MAX CHAIN</span><span>TIME</span></div>
      ` + list.map((e, i) => `
      <div class="board-row${i < 3 ? ' is-top' : ''}${e.id === lastSavedId ? ' is-me' : ''}">
        <span class="rk">${String(i + 1).padStart(2, '0')}</span>
        <span class="nm">${esc(e.name)}</span>
        <span class="sc">${e.score.toLocaleString('en-US')}</span>
        <span class="ch">×${e.chain}</span>
        <span class="tm">${Number(e.time || 0).toFixed(1)}s</span>
      </div>`).join('');
    if (boardTab === 'all') {
      wrap.querySelector('.board-row.head').lastElementChild.textContent = 'TIME';
    }
  }

  function openBoardWindow() {
    const url = new URL(location.href);
    url.search = '';
    url.searchParams.set('board', '1');
    if (SEED_PARAM) url.searchParams.set('seed', SEED_PARAM);
    const win = window.open(url.toString(), 'closecall-board', 'width=1280,height=800');
    if (!win) toast('Popup blocked — open this page with ?board=1 in a second window');
    else toast('Scoreboard window opened — drag it to the second monitor');
  }

  /* -------------------------------------------------- highlight card */
  function saveHighlightCard() {
    const s = lastOverSummary;
    if (!s) return;
    const c = document.createElement('canvas');
    c.width = 1200; c.height = 630;
    const x = c.getContext('2d');
    const g = x.createLinearGradient(0, 0, 1200, 630);
    g.addColorStop(0, '#070b1d'); g.addColorStop(0.6, '#04060f'); g.addColorStop(1, '#0d1230');
    x.fillStyle = g; x.fillRect(0, 0, 1200, 630);
    // grid
    x.strokeStyle = 'rgba(120,150,255,0.08)'; x.lineWidth = 1;
    for (let i = 0; i < 1200; i += 48) { x.beginPath(); x.moveTo(i, 0); x.lineTo(i, 630); x.stroke(); }
    for (let j = 0; j < 630; j += 48) { x.beginPath(); x.moveTo(0, j); x.lineTo(1200, j); x.stroke(); }
    // accent rings
    x.strokeStyle = 'rgba(54,231,255,0.35)'; x.lineWidth = 3;
    x.beginPath(); x.arc(1040, 120, 150, 0, Math.PI * 2); x.stroke();
    x.strokeStyle = 'rgba(198,255,74,0.5)'; x.setLineDash([6, 9]);
    x.beginPath(); x.arc(1040, 120, 110, 0, Math.PI * 2); x.stroke(); x.setLineDash([]);
    x.fillStyle = '#eaf2ff'; x.beginPath(); x.arc(1040, 120, 16, 0, Math.PI * 2); x.fill();
    // brand
    x.fillStyle = '#36e7ff'; x.font = '700 26px "Chakra Petch", sans-serif';
    x.fillText('C L O S E   C A L L', 64, 88);
    x.fillStyle = '#8c9bc4'; x.font = '600 18px "Chakra Petch", sans-serif';
    x.fillText('GRAZE THE EDGE. OWN THE CLUTCH.', 64, 120);
    // rank + score
    x.fillStyle = '#c6ff4a'; x.font = '700 30px "Chakra Petch", sans-serif';
    x.fillText(s.rank.name, 64, 236);
    x.fillStyle = '#ffffff'; x.font = '700 132px "JetBrains Mono", monospace';
    x.fillText(s.score.toLocaleString('en-US'), 56, 360);
    // stats
    const stats = [
      ['GRAZES', String(s.grazes)],
      ['MAX CHAIN', `×${s.maxChain}`],
      ['CLOSEST CALL', s.closest == null ? '—' : `${s.closest.toFixed(1)} px`],
      ['TIME', `${s.time.toFixed(1)}s${s.overtime ? ' +OT' : ''}`],
    ];
    stats.forEach(([k, v], i) => {
      const sx = 64 + i * 200;
      x.fillStyle = '#8c9bc4'; x.font = '600 16px "Chakra Petch", sans-serif'; x.fillText(k, sx, 470);
      x.fillStyle = '#36e7ff'; x.font = '700 34px "JetBrains Mono", monospace'; x.fillText(v, sx, 512);
    });
    // footer
    x.fillStyle = '#8c9bc4'; x.font = '500 16px "JetBrains Mono", monospace';
    x.fillText(`SEED ${s.seedCode} · ${dayStamp()} · CLOSE CALL v${VERSION}`, 64, 590);
    x.fillStyle = '#6e7ea8'; x.font = '500 14px "Chakra Petch", sans-serif';
    x.fillText("SKY'S THE LIMIT 2026 · CATEGORY 3 — EVENT MINI GAME", 760, 590);

    const finish = () => c.toBlob((blob) => {
      if (!blob) { toast('Could not create the card'); return; }
      const a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = `closecall-${s.score}-${s.seedCode}.png`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(a.href), 5000);
      toast('Highlight card saved to downloads');
    }, 'image/png');
    if (document.fonts && document.fonts.ready) document.fonts.ready.then(finish).catch(finish); else finish();
  }

  /* -------------------------------------------------- settings toggles */
  function toggleSound() {
    settings.sound = !settings.sound;
    sfx.ensure();
    sfx.setMuted(!settings.sound);
    LB.saveSettings(settings);
    refreshTitle();
    if (settings.sound) sfx.ui();
  }
  function toggleFlash() {
    settings.reduceFlash = !settings.reduceFlash;
    LB.saveSettings(settings);
    refreshTitle();
    sfx.ui();
    toast(settings.reduceFlash ? 'Reduce flashes: ON' : 'Reduce flashes: OFF');
  }

  /* -------------------------------------------------- input wiring */
  $('btn-play').addEventListener('click', () => startRun());
  $('btn-how').addEventListener('click', () => { sfx.ensure(); sfx.ui(); setScreen('how'); });
  $('btn-how-close').addEventListener('click', () => { sfx.ui(); setScreen('title'); });
  $('btn-board').addEventListener('click', () => { sfx.ensure(); openBoard('today', 'title'); });
  $('btn-board-close').addEventListener('click', () => { sfx.ui(); closeBoard(); });
  $('btn-board-window').addEventListener('click', openBoardWindow);
  $('btn-board-window2').addEventListener('click', openBoardWindow);
  $('toggle-sound').addEventListener('click', toggleSound);
  $('toggle-flash').addEventListener('click', toggleFlash);
  $('btn-resume').addEventListener('click', resume);
  $('btn-restart').addEventListener('click', () => { sfx.ui(); startRun(); });
  $('btn-quit').addEventListener('click', quitToTitle);
  $('btn-again').addEventListener('click', () => startRun());
  $('btn-over-board').addEventListener('click', () => openBoard('today', 'over'));
  $('btn-card').addEventListener('click', saveHighlightCard);
  $('btn-title').addEventListener('click', quitToTitle);
  $('tab-today').addEventListener('click', () => { boardTab = 'today'; sfx.ui(); renderBoard(); });
  $('tab-all').addEventListener('click', () => { boardTab = 'all'; sfx.ui(); renderBoard(); });
  buildKeypad();

  window.addEventListener('resize', () => {
    world = renderer.resize();
    game.setWorld(world);
  });
  window.addEventListener('orientationchange', () => setTimeout(() => {
    world = renderer.resize();
    game.setWorld(world);
  }, 120));

  // pointer input on the arena
  canvas.addEventListener('pointerdown', (e) => {
    if (screen !== 'playing' && screen !== 'count') return;
    if (e.pointerType === 'touch') {
      const p = renderer.toLogical(e.clientX, e.clientY);
      // Touch near the comet = grab it and drag relative (the finger never hides
      // the action). Touch far away = send the comet to that spot.
      const near = Math.hypot(game.player.x - p.x, game.player.y - p.y) <= 90;
      touchOffset = near ? { dx: game.player.x - p.x, dy: game.player.y - p.y } : { dx: 0, dy: 0 };
      game.setPointer(p.x + touchOffset.dx, p.y + touchOffset.dy);
    } else {
      const p = renderer.toLogical(e.clientX, e.clientY);
      game.setPointer(p.x, p.y);
    }
  });
  canvas.addEventListener('pointermove', (e) => {
    if (screen !== 'playing' && screen !== 'count') return;
    const p = renderer.toLogical(e.clientX, e.clientY);
    if (e.pointerType === 'touch') {
      if (!touchOffset) return;
      game.setPointer(p.x + touchOffset.dx, p.y + touchOffset.dy);
    } else {
      game.setPointer(p.x, p.y);
    }
  });
  canvas.addEventListener('pointerup', () => { touchOffset = null; });
  canvas.addEventListener('pointercancel', () => { touchOffset = null; });

  window.addEventListener('pointermove', noteActivity, { passive: true });
  window.addEventListener('pointerdown', noteActivity, { passive: true });

  const MOVE_KEYS = {
    ArrowLeft: 'left', a: 'left', A: 'left',
    ArrowRight: 'right', d: 'right', D: 'right',
    ArrowUp: 'up', w: 'up', W: 'up',
    ArrowDown: 'down', s: 'down', S: 'down',
  };

  window.addEventListener('keydown', (e) => {
    const k = e.key;
    if (e.metaKey || e.ctrlKey || e.altKey) return;
    if (screen === 'title') {
      if (k === 'Enter' || k === ' ') { e.preventDefault(); startRun(); }
    } else if (screen === 'count') {
      if (k === ' ' || k.startsWith('Arrow')) e.preventDefault();
    } else if (screen === 'playing') {
      if (MOVE_KEYS[k]) { game.setKey(MOVE_KEYS[k], true); e.preventDefault(); return; }
      if (k === 'Escape' || k === 'p' || k === 'P') { e.preventDefault(); pause(); }
      else if (k === 'm' || k === 'M') toggleSound();
    } else if (screen === 'pause') {
      if (k === 'Escape' || k === 'p' || k === 'P') { e.preventDefault(); resume(); }
    } else if (screen === 'how') {
      if (k === 'Escape' || k === 'Enter') { e.preventDefault(); setScreen('title'); }
    } else if (screen === 'board') {
      if (k === 'Escape') { e.preventDefault(); closeBoard(); }
    } else if (screen === 'over') {
      if (nameEntryActive) {
        if (/^[a-zA-Z]$/.test(k)) { e.preventDefault(); typeLetter(k.toUpperCase()); }
        else if (k === 'Backspace') { e.preventDefault(); backspace(); }
        else if (k === 'Enter') { e.preventDefault(); confirmName(); }
      } else if (k === 'r' || k === 'R') {
        e.preventDefault();
        startRun();
      } else if (k === 'Enter' && e.target === document.body) {
        e.preventDefault();
        startRun();
      }
    }
  });

  window.addEventListener('keyup', (e) => {
    const k = e.key;
    if (MOVE_KEYS[k]) game.setKey(MOVE_KEYS[k], false);
  });

  document.addEventListener('visibilitychange', () => {
    if (document.hidden && screen === 'playing') pause();
  });

  window.addEventListener('storage', (e) => {
    if (e.key === LEADERBOARD.key) {
      if (screen === 'board') renderBoard();
      if (screen === 'title') refreshTitle();
    }
  });

  /* -------------------------------------------------- idle / attract */
  function handleIdle(now) {
    const idle = (now - idleSince) / 1000;
    if (screen === 'over') {
      const limit = nameEntryActive ? 60 : (KIOSK ? 15 : 30);
      const remain = Math.max(0, Math.ceil(limit - idle));
      const el = $('over-auto');
      const txt = nameEntryActive
        ? `Enter your initials to make the board · auto-save in ${remain}s`
        : `Auto-reset to title in ${remain}s`;
      if (el.textContent !== txt) el.textContent = txt;
      if (remain <= 0) {
        if (nameEntryActive) confirmName();
        quitToTitle();
      }
    } else if (screen === 'title' && KIOSK) {
      if (idle > 25) openBoard('today', 'title');
    } else if (screen === 'board' && KIOSK && idle > 15) {
      closeBoard();
    }
  }

  /* -------------------------------------------------- main loop */
  let last = performance.now();
  let acc = 0;
  function frame(now) {
    const dt = Math.min(0.05, Math.max(0, (now - last) / 1000));
    last = now;
    if (screen === 'count' || screen === 'playing') {
      const scaled = fx.impact > 0 ? dt * 0.28 : dt;
      acc += scaled;
      let steps = 0;
      while (acc >= STEP && steps < 12) {
        game.step(STEP);
        acc -= STEP;
        steps++;
      }
      if (steps >= 12) acc = 0;
    } else {
      acc = 0;
    }
    fx.update(dt);
    renderer.draw(game, fx, dt, { reduceFlash: settings.reduceFlash });
    if (screen === 'playing' || screen === 'count') updateHud();
    if (overDeadline && now >= overDeadline) {
      overDeadline = 0;
      if (lastOverSummary) showOver(lastOverSummary);
    }
    handleIdle(now);
    requestAnimationFrame(frame);
  }

  // boot
  refreshTitle();
  document.body.dataset.screen = 'title';

  // QA / automation surface (read-mostly; also used by the Playwright suite)
  window.__CLOSE_CALL__ = {
    version: VERSION,
    title: GAME_TITLE,
    game,
    renderer,
    fx,
    sfx,
    LB,
    get screen() { return screen; },
    get state() { return game.snapshot(); },
    get settings() { return { ...settings }; },
    get summary() { return lastOverSummary; },
    startRun,
    pause,
    resume,
    quitToTitle,
    openBoard,
    closeBoard,
    confirmName,
    typeLetter,
    toLogical: (x, y) => renderer.toLogical(x, y),
    seedToday: () => seedCode(seedKeyToday()),
    dailySeedKey,
    dayStamp,
  };

  requestAnimationFrame(frame);

  if ('serviceWorker' in navigator && /^https?:/.test(location.protocol)) {
    window.addEventListener('load', () => {
      navigator.serviceWorker.register('./sw.js').catch(() => { /* offline cache is optional */ });
    });
  }
}
