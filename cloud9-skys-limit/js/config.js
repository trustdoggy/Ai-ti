// CLOSE CALL — shared configuration and tuning constants.
// Every gameplay value that affects feel lives here so the QA bot and the
// balance notes in docs/METHODOLOGY.md can refer to one source of truth.

export const GAME_TITLE = 'CLOSE CALL';
export const VERSION = '1.0.0';

export const COLORS = {
  bg0: '#04060f',
  bg1: '#0a1024',
  ink: '#eaf2ff',
  dim: '#8c9bc4',
  cyan: '#36e7ff',
  cyanSoft: 'rgba(54,231,255,0.35)',
  magenta: '#ff3d9a',
  amber: '#ffb13d',
  lime: '#c6ff4a',
  violet: '#8e6bff',
  red: '#ff4d5e',
  white: '#ffffff',
};

// Player
export const PLAYER = {
  radius: 11,          // lethal hit box (logical px)
  grazeBand: 30,       // extra distance beyond the hit box that scores a graze
  followRate: 24,      // pointer follow smoothing (higher = snappier)
  keySpeed: 760,       // WASD / arrow fallback speed (logical px / s)
  hp: 3,
  invuln: 1.35,        // seconds of grace after taking a hit
  trailLength: 18,
};

// Scoring
export const SCORE = {
  perSecond: 6,
  grazeBase: 25,
  grazeStep: 0.5,      // each chain step adds +50% of the base
  grazeChainCap: 30,   // points = grazeBase * (1 + step * (min(chain, cap) - 1))
  chainWindow: 2.4,    // seconds without a graze before the chain resets
  overtimeBonus: 1200, // awarded once for surviving the 60s regulation
  overtimeMult: 2,
  regulation: 60,      // seconds until OVERTIME
};

export const RANKS = [
  { min: 0,    name: 'SPECTATOR', note: 'Everyone starts somewhere. Watch the edge.' },
  { min: 500,  name: 'ROOKIE',    note: 'You survived long enough to feel it.' },
  { min: 1500, name: 'STARTER',   note: 'Clean movement. Now get closer.' },
  { min: 3000, name: 'CLUTCH',    note: 'You dance on the edge and mean it.' },
  { min: 5000, name: 'ALL-STAR',  note: 'The booth line is watching you.' },
  { min: 8000, name: 'LEGEND',    note: 'That run belongs on the arena screen.' },
];

export function rankFor(score) {
  let r = RANKS[0];
  for (const cand of RANKS) if (score >= cand.min) r = cand;
  return r;
}

// Director phases (elapsed seconds -> spawn cadence and hazard pool)
export const PHASES = [
  { at: 0,  name: 'WARM UP',  gap: [1.75, 2.25], tele: 1.18, multi: 0,    pool: ['beam', 'blast'] },
  { at: 11, name: 'PRESSURE', gap: [1.40, 1.85], tele: 1.08, multi: 0.05, pool: ['beam', 'blast', 'snipe'] },
  { at: 24, name: 'CLUTCH',   gap: [1.08, 1.45], tele: 1.00, multi: 0.20, pool: ['beam', 'blast', 'snipe', 'sweep', 'spark'] },
  { at: 42, name: 'SKYFALL',  gap: [0.92, 1.28], tele: 0.94, multi: 0.38, pool: ['beam', 'blast', 'snipe', 'sweep', 'spark'] },
  { at: 60, name: 'OVERTIME', gap: [0.64, 0.94], tele: 0.88, multi: 0.58, pool: ['beam', 'blast', 'snipe', 'sweep', 'spark'] },
];

export function phaseFor(elapsed) {
  let p = PHASES[0];
  for (const cand of PHASES) if (elapsed >= cand.at) p = cand;
  return p;
}

// Hazard tuning (telegraph -> lethal -> fade, in seconds; logical px)
export const HAZARD = {
  beam:  { tele: 0.86, act: 0.20, fade: 0.30, halfWidth: 8,  length: 2800 },
  blast: { tele: 0.98, act: 0.16, fade: 0.36, rMin: 105, rMax: 165 },
  snipe: { tele: 1.12, lock: 0.78, act: 0.11, fade: 0.30, halfWidth: 7 },
  sweep: { tele: 0.80, act: 1.45, fade: 0.30, halfWidth: 7, inner: 64, reach: 420, spinMin: 1.55, spinMax: 2.15 },
  spark: { tele: 0.40, life: 5.2, fade: 0.30, radius: 18, speedMin: 100, speedMax: 150, turn: 0.35 },
};

export const LEADERBOARD = {
  key: 'closecall.leaderboard.v1',
  settingsKey: 'closecall.settings.v1',
  maxEntries: 60,
  boardSize: 10,
  nameLength: 3,
};

export const DEFAULT_SETTINGS = { sound: true, reduceFlash: false };
