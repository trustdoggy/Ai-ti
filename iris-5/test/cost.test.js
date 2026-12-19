import test from 'node:test';
import assert from 'node:assert/strict';
import {
  USD_PER_CREDIT,
  ratePerMinute,
  creditsFor,
  usdFor,
  estimateNoteCost,
  fmtUsd,
  fmtCredits,
  fmtSeconds,
} from '../js/cost.js';

test('list rates match the Sign-Speak pricing table (1 credit = $0.25)', () => {
  assert.equal(USD_PER_CREDIT, 0.25);
  assert.equal(ratePerMinute('slr_batch', 'iris.5.glimpse'), 0.05);
  assert.equal(ratePerMinute('slr_batch', 'iris.5.glance'), 0.125);
  assert.equal(ratePerMinute('slr_batch', 'iris.5.view'), 0.2);
  assert.equal(ratePerMinute('slr_batch', 'iris.5.gaze'), 0.3);
  assert.equal(ratePerMinute('slr_realtime', 'iris.5.glance'), 0.25);
  assert.equal(ratePerMinute('slg_batch'), 0.4);
  assert.equal(ratePerMinute('slg_realtime'), 0.6);
  assert.equal(ratePerMinute('asr'), 0.01);
  assert.equal(ratePerMinute('tts'), 0.03);
  assert.equal(ratePerMinute('sign_activity_detection'), 0.005);
  assert.throws(() => ratePerMinute('nope'));
  assert.throws(() => ratePerMinute('slr_batch', 'slr.4.md'));
});

test('credits are prorated per second', () => {
  // glance batch: 0.5 credits per minute
  assert.equal(creditsFor('slr_batch', 60, 'iris.5.glance'), 0.5);
  assert.equal(creditsFor('slr_batch', 30, 'iris.5.glance'), 0.25);
  assert.equal(creditsFor('slr_batch', 0, 'iris.5.glance'), 0);
  assert.equal(creditsFor('slg_batch', 60), 1.6);
  assert.equal(creditsFor('tts', 60), 0.12);
  assert.equal(creditsFor('asr', 60), 0.04);
});

test('usd is prorated per second and zero for empty input', () => {
  assert.equal(usdFor('slg_batch', 60), 0.4);
  assert.equal(usdFor('slg_batch', 30), 0.2);
  assert.equal(usdFor('tts', 0), 0);
  assert.equal(usdFor('slr_batch', 60, 'iris.5.gaze'), 0.3);
});

test('estimateNoteCost adds the meters used by one sign note', () => {
  const cost = estimateNoteCost({ slrSeconds: 11.4, slrModel: 'iris.5.glance', ttsSeconds: 11.4 });
  // SLR: 0.125 * 11.4 / 60 = 0.02375 ; TTS: 0.03 * 11.4 / 60 = 0.0057
  assert.ok(Math.abs(cost.parts.slr - 0.02375) < 1e-9);
  assert.ok(Math.abs(cost.parts.tts - 0.0057) < 1e-9);
  assert.ok(Math.abs(cost.usd - 0.02945) < 1e-9);
  assert.ok(Math.abs(cost.credits - 0.02945 / 0.25) < 1e-6);
  assert.equal(cost.parts.asr, 0);
  assert.equal(cost.parts.slg, 0);
});

test('estimateNoteCost adds an ASR + avatar voice note', () => {
  const cost = estimateNoteCost({ asrSeconds: 8.6, slgSeconds: 8.6 });
  // ASR: 0.01 * 8.6 / 60 = 0.0014333 ; avatar: 0.4 * 8.6 / 60 = 0.0573333
  assert.ok(Math.abs(cost.parts.asr - 0.001433) < 1e-6);
  assert.ok(Math.abs(cost.parts.slg - 0.057333) < 1e-6);
  assert.ok(Math.abs(cost.usd - 0.058766) < 1e-6); // parts are rounded to 6 decimals before summing
});

test('$100 of hackathon credit covers hundreds of notes', () => {
  const one = estimateNoteCost({ slrSeconds: 12, slrModel: 'iris.5.glance', ttsSeconds: 12 });
  const perNote = one.usd;
  assert.ok(100 / perNote > 2000, `expected > 2000 notes for $100, got ${Math.round(100 / perNote)}`);
});

test('formatters keep small amounts readable', () => {
  assert.equal(fmtUsd(0), '$0.00');
  assert.equal(fmtUsd(0.0057), '$0.0057');
  assert.equal(fmtUsd(0.02945), '$0.029');
  assert.equal(fmtUsd(0.146), '$0.146');
  assert.equal(fmtUsd(2.4), '$2.40');
  assert.equal(fmtCredits(0), '0 credits');
  assert.equal(fmtCredits(0.005), '0.005 credits');
  assert.equal(fmtCredits(0.1178), '0.12 credits');
  assert.equal(fmtSeconds(45), '45 s');
  assert.equal(fmtSeconds(90), '1.5 min');
});
