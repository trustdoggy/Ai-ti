import test from 'node:test';
import assert from 'node:assert/strict';
import { GOLDEN_CASES } from '../fixtures/golden/cases.js';
import { normalizeDocument, verifyEvidenceList } from '../js/core/text.js';
import { extractDeal, flattenDeal } from '../js/agents/intake.js';
import { evaluateRulebook } from '../js/agents/counsel.js';

function observedFields(deal) {
  const g = (p) => p.split('.').reduce((cur, k) => (cur == null ? null : cur[k]), deal);
  const fee = g('compensation.fee'); const net = g('payment_terms.net_days'); const term = g('usage_rights.term');
  const ex = g('exclusivity.term'); const rev = g('deadlines.revisions'); const kill = g('termination.kill_fee_pct');
  const disc = g('disclosure'); const late = g('governing.late_fee_pct');
  let usage = null;
  if (term && term.status !== 'missing' && term.value) usage = term.value.kind === 'perpetual' ? 'perpetual' : term.value.kind === 'months' ? `months:${term.value.months}` : null;
  let revisions = null;
  if (rev && rev.status === 'extracted' && rev.value) revisions = rev.value.kind === 'unlimited' ? 'unlimited' : `limited:${rev.value.rounds}`;
  let disclosure = 'missing';
  if (disc && disc.status !== 'missing' && disc.value) disclosure = disc.note && /weak/i.test(disc.note) ? 'weak' : 'ok';
  return {
    fee_amount: fee && fee.value ? fee.value.amount : null,
    net_days: net && net.status === 'needs_human' ? 'conflict' : net && net.status === 'extracted' ? net.value : null,
    usage_kind: usage,
    exclusivity_months: ex && ex.value ? Math.round(ex.value.months ?? (ex.value.days ? ex.value.days / 30 : 0)) : 0,
    revisions,
    kill_fee_pct: kill && kill.status === 'extracted' ? kill.value : null,
    disclosure,
    late_fee_pct: late && late.status === 'extracted' ? late.value : null,
  };
}

test('golden set: field extraction accuracy ≥ 95% across 12 labelled contracts', () => {
  let total = 0; let correct = 0; const misses = [];
  for (const c of GOLDEN_CASES) {
    const norm = normalizeDocument(c.text).text;
    const deal = extractDeal(norm);
    const obs = observedFields(deal);
    for (const [k, exp] of Object.entries(c.labels.fields)) {
      total++;
      if (JSON.stringify(exp) === JSON.stringify(obs[k])) correct++; else misses.push(`${c.id}.${k}: expected ${JSON.stringify(exp)} got ${JSON.stringify(obs[k])}`);
    }
  }
  assert.ok(correct / total >= 0.95, `field accuracy ${correct}/${total}: ${misses.join('; ')}`);
});

test('golden set: rulebook precision, recall and F1 are each ≥ 0.9', () => {
  let tp = 0; let fp = 0; let fn = 0; const diffs = [];
  for (const c of GOLDEN_CASES) {
    const norm = normalizeDocument(c.text).text;
    const deal = extractDeal(norm);
    const got = evaluateRulebook(deal, norm).findings.map((f) => f.rule_id);
    const exp = [...new Set(c.labels.rules)];
    const ctp = got.filter((r) => exp.includes(r)).length;
    const cfp = got.filter((r) => !exp.includes(r));
    const cfn = exp.filter((r) => !got.includes(r));
    tp += ctp; fp += cfp.length; fn += cfn.length;
    if (cfp.length || cfn.length) diffs.push(`${c.id}: +${cfp.join(',')} -${cfn.join(',')}`);
  }
  const precision = tp / (tp + fp || 1);
  const recall = tp / (tp + fn || 1);
  const f1 = (2 * tp) / (2 * tp + fp + fn || 1);
  assert.ok(precision >= 0.9, `precision ${precision} ${diffs.join(' | ')}`);
  assert.ok(recall >= 0.9, `recall ${recall} ${diffs.join(' | ')}`);
  assert.ok(f1 >= 0.9, `f1 ${f1} ${diffs.join(' | ')}`);
});

test('golden set: every quote produced for all 12 contracts exists verbatim in the document', () => {
  for (const c of GOLDEN_CASES) {
    const norm = normalizeDocument(c.text).text;
    const deal = extractDeal(norm);
    for (const { path, field } of flattenDeal(deal)) {
      if (field.evidence?.length) assert.equal(verifyEvidenceList(norm, field.evidence).ok, true, `${c.id} ${path}`);
    }
    for (const f of evaluateRulebook(deal, norm).findings) {
      if (f.clause_evidence?.length) assert.equal(verifyEvidenceList(norm, f.clause_evidence).ok, true, `${c.id} ${f.rule_id}`);
    }
  }
});

test('golden set covers risky, balanced, ambiguous and adversarial profiles', () => {
  const types = new Set(GOLDEN_CASES.map((c) => c.type));
  assert.equal(GOLDEN_CASES.length, 12);
  assert.ok(types.has('ugc_beauty_risky') && types.has('gaming_benign') && types.has('crypto_injection_conflict'));
  const totalLabels = GOLDEN_CASES.reduce((a, c) => a + c.labels.rules.length, 0);
  assert.ok(totalLabels >= 35);
});
