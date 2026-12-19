// Sign-Speak price model — list rates from client.sign-speak.com/portal/pricing
// (read 2026-12-19). 1 credit = $0.25 on the Individual Developer plan.
// Every figure here is an estimate for the cost display; Sign-Speak's own
// usage report (GET /usage) is the billing record.

export const USD_PER_CREDIT = 0.25;

export const RATES_USD_PER_MIN = {
  slr_batch: {
    'iris.5.glimpse': 0.05,
    'iris.5.glance': 0.125,
    'iris.5.view': 0.2,
    'iris.5.gaze': 0.3,
  },
  slr_realtime: {
    'iris.5.glimpse': 0.075,
    'iris.5.glance': 0.25,
    'iris.5.view': 0.4,
    'iris.5.gaze': 0.6,
  },
  slg_batch: 0.4,
  slg_realtime: 0.6,
  asr: 0.01,
  tts: 0.03,
  sign_activity_detection: 0.005, // $0.005/min (0.02 credits) add-on
};

/** USD per minute for one meter. `model` picks the IRIS 5 row for slr_* meters. */
export function ratePerMinute(kind, model) {
  const rate = RATES_USD_PER_MIN[kind];
  if (rate === undefined) throw new Error(`Unknown meter: ${kind}`);
  if (typeof rate === 'number') return rate;
  const value = rate[model];
  if (value === undefined) throw new Error(`Unknown model for ${kind}: ${model}`);
  return value;
}

/** Credits for `seconds` of input on a meter. Partial seconds are prorated. */
export function creditsFor(kind, seconds, model) {
  const s = Number(seconds) || 0;
  if (s <= 0) return 0;
  return (ratePerMinute(kind, model) / USD_PER_CREDIT) * (s / 60);
}

/** USD for `seconds` of input on a meter (rounded to 6 decimals). */
export function usdFor(kind, seconds, model) {
  const s = Number(seconds) || 0;
  if (s <= 0) return 0;
  return round(ratePerMinute(kind, model) * (s / 60), 6);
}

function round(n, digits) {
  const f = 10 ** digits;
  return Math.round(n * f) / f;
}

/**
 * Estimated cost of one Handnote message.
 * All inputs are seconds of media (0 or undefined means that meter was not used).
 */
export function estimateNoteCost({ slrSeconds = 0, slrModel = 'iris.5.glance', ttsSeconds = 0, asrSeconds = 0, slgSeconds = 0 } = {}) {
  const slr = usdFor('slr_batch', slrSeconds, slrModel);
  const tts = usdFor('tts', ttsSeconds);
  const asr = usdFor('asr', asrSeconds);
  const slg = usdFor('slg_batch', slgSeconds);
  const usd = round(slr + tts + asr + slg, 6);
  return {
    usd,
    credits: round(usd / USD_PER_CREDIT, 4),
    parts: { slr, tts, asr, slg },
  };
}

/** "$0.024" / "$0.153" / "$2.40" — keeps small amounts readable. */
export function fmtUsd(value) {
  const v = Number(value) || 0;
  if (v === 0) return '$0.00';
  if (v < 0.01) return `$${v.toFixed(4)}`;
  if (v < 1) return `$${v.toFixed(3)}`;
  return `$${v.toFixed(2)}`;
}

/** "0.48 credits" */
export function fmtCredits(value) {
  const v = Number(value) || 0;
  if (v === 0) return '0 credits';
  if (v < 0.01) return `${v.toFixed(3)} credits`;
  return `${v.toFixed(2)} credits`;
}

/** "0.18 min" from seconds, or "45 s" under a minute. */
export function fmtSeconds(sec) {
  const s = Number(sec) || 0;
  if (s < 60) return `${round(s, 1)} s`;
  return `${(s / 60).toFixed(1)} min`;
}
