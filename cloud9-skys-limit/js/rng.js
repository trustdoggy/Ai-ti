// Deterministic seeded randomness: the same seed always produces the same
// hazard schedule, which makes the daily booth leaderboard fair.

export function hashString(str) {
  let h = 2166136261 >>> 0;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

export function mulberry32(seed) {
  let a = seed >>> 0;
  return function next() {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function pad2(n) {
  return String(n).padStart(2, '0');
}

export function dayStamp(date = new Date()) {
  return `${date.getFullYear()}-${pad2(date.getMonth() + 1)}-${pad2(date.getDate())}`;
}

export function dailySeedKey(date = new Date()) {
  return `${date.getFullYear()}${pad2(date.getMonth() + 1)}${pad2(date.getDate())}`;
}

/** 4-character code shown on screen (base36 of the hashed key). */
export function seedCode(seedKey) {
  const code = hashString(String(seedKey)).toString(36).toUpperCase();
  return code.padStart(4, '0').slice(-4);
}

export function rangeOf(rng, lo, hi) {
  return lo + (hi - lo) * rng();
}

export function pick(rng, arr) {
  return arr[Math.floor(rng() * arr.length) % arr.length];
}
