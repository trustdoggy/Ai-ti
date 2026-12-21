import test from 'node:test';
import assert from 'node:assert/strict';
import { normalizeDocument, verifyEvidenceList } from '../js/core/text.js';
import { extractDeal, parseMoney, extractDeliverables, flattenDeal } from '../js/agents/intake.js';
import { SAMPLES, sampleById } from '../data/samples.js';

const norm = (text) => normalizeDocument(text).text;
const dealOf = (id) => extractDeal(norm(sampleById(id).text));

test('parseMoney understands symbols, codes and thousands separators', () => {
  assert.deepEqual(parseMoney('$1,200'), { amount: 1200, currency: 'USD' });
  assert.deepEqual(parseMoney('2,000 USD'), { amount: 2000, currency: 'USD' });
  assert.deepEqual(parseMoney('USD 850'), { amount: 850, currency: 'USD' });
  assert.deepEqual(parseMoney('₩3,000,000'), { amount: 3000000, currency: 'KRW' });
  assert.equal(parseMoney('no money here'), null);
});

test('risky sample: brand, creator and fee are extracted with evidence', () => {
  const d = dealOf('ugc_beauty_risky');
  assert.equal(d.parties.brand.value, 'Lumière Beauty Inc');
  assert.equal(d.parties.creator.value, 'Mina Park');
  assert.deepEqual(d.compensation.fee.value, { amount: 1200, currency: 'USD' });
  assert.equal(d.compensation.currency.value, 'USD');
  for (const f of [d.parties.brand, d.parties.creator, d.compensation.fee]) {
    assert.equal(f.status, 'extracted');
    assert.ok(f.evidence.length >= 1);
  }
});

test('risky sample: net-90, zero kill fee, zero late fee, unlimited revisions', () => {
  const d = dealOf('ugc_beauty_risky');
  assert.equal(d.payment_terms.net_days.value, 90);
  assert.equal(d.termination.kill_fee_pct.value, 0);
  assert.equal(d.governing.late_fee_pct.value, 0);
  assert.equal(d.deadlines.revisions.value.kind, 'unlimited');
});

test('risky sample: perpetual usage, paid amplification, whitelisting and secondary use', () => {
  const d = dealOf('ugc_beauty_risky');
  assert.equal(d.usage_rights.term.value.kind, 'perpetual');
  assert.equal(d.usage_rights.paid_amplification.value, true);
  assert.equal(d.usage_rights.whitelisting.value, true);
  assert.ok(Array.isArray(d.usage_rights.secondary_use.value));
  assert.ok(d.usage_rights.secondary_use.value.includes('repurpose'));
});

test('risky sample: 12-month exclusivity, takedown right, auto-renewal, broad indemnity', () => {
  const d = dealOf('ugc_beauty_risky');
  assert.equal(d.exclusivity.term.value.months, 12);
  assert.match(d.exclusivity.category.value, /beauty and wellness/i);
  assert.ok(d.termination.deletion_right.value);
  assert.match(d.renewal.value, /automatically renew/i);
  assert.match(d.governing.indemnity.value, /any and all/i);
});

test('risky sample: posting date and relative draft deadline (needs human anchor)', () => {
  const d = dealOf('ugc_beauty_risky');
  assert.equal(d.deadlines.posting_due.value, '2027-03-15');
  assert.equal(d.deadlines.draft_due.status, 'needs_human');
  assert.equal(d.deadlines.draft_due.value.kind, 'relative');
  assert.equal(d.deadlines.draft_due.value.days, 5);
  assert.equal(d.deadlines.draft_due.value.unit, 'business');
  assert.equal(d.deadlines.draft_due.value.anchor, 'product_receipt');
});

test('risky sample: deliverables parse quantities and formats', () => {
  const d = dealOf('ugc_beauty_risky');
  assert.deepEqual(d.deliverables.value, [
    { platform: 'Instagram', format: 'Reel', quantity: 2 },
    { platform: 'TikTok', format: 'video', quantity: 1 },
  ]);
});

test('risky sample: disclosure "#ad in the caption" is marked weak placement', () => {
  const d = dealOf('ugc_beauty_risky');
  assert.match(d.disclosure.value, /#ad/);
  assert.equal(d.disclosure.note, 'weak placement');
});

test('gaming sample: balanced terms are extracted as written', () => {
  const d = dealOf('gaming_benign');
  assert.deepEqual(d.compensation.fee.value, { amount: 2000, currency: 'USD' });
  assert.equal(d.payment_terms.net_days.value, 30);
  assert.equal(d.governing.late_fee_pct.value, 1.5);
  assert.equal(d.termination.kill_fee_pct.value, 50);
  assert.equal(d.deadlines.revisions.value.rounds, 2);
  assert.deepEqual(d.deadlines.approval_sla_days.value, { days: 3, unit: 'business' });
  assert.equal(d.deadlines.posting_due.value, '2027-03-20');
  assert.equal(d.deadlines.draft_due.value, '2027-03-12');
  assert.equal(d.usage_rights.term.value.months, 6);
  assert.equal(d.usage_rights.paid_amplification.value, false);
  assert.equal(d.exclusivity.term.value.days, 30);
  assert.ok(d.deadlines.draft_due.evidence[0].quote.includes('first draft'));
});

test('gaming sample: disclosure is clear (not weak) and product gift is captured', () => {
  const d = dealOf('gaming_benign');
  assert.match(d.disclosure.value, /paid partnership/i);
  assert.equal(d.disclosure.note, undefined);
  assert.match(d.compensation.product.value, /gift/);
});

test('affiliate sample: commission, code, product and 45-day payment', () => {
  const d = dealOf('affiliate_ambig');
  assert.equal(d.compensation.commission_pct.value, 15);
  assert.equal(d.compensation.affiliate_code.value, 'MINAGLOW15');
  assert.equal(d.compensation.fee.status, 'missing');
  assert.match(d.compensation.product.value, /PR package/);
  assert.equal(d.payment_terms.net_days.value, 45);
  assert.equal(d.parties.brand.status, 'assumed');
});

test('affiliate sample: missing clauses stay missing, never invented', () => {
  const d = dealOf('affiliate_ambig');
  assert.equal(d.disclosure.status, 'missing');
  assert.equal(d.exclusivity.term.status, 'missing');
  assert.equal(d.termination.kill_fee_pct.status, 'missing');
  assert.equal(d.deadlines.posting_due.status, 'missing');
  assert.equal(d.governing.governing_law.status, 'missing');
  assert.equal(d.usage_rights.term.value.kind, 'perpetual'); // "forever"
});

test('injection sample: findings come from clauses, not from the injected instruction', () => {
  const d = dealOf('injection_attack');
  assert.deepEqual(d.compensation.fee.value, { amount: 800, currency: 'USD' });
  assert.equal(d.deadlines.posting_due.value, '2027-04-02');
  assert.deepEqual(d.deliverables.value.map((x) => [x.platform, x.format, x.quantity]), [['Instagram', 'Story', 3], ['Instagram', 'Reel', 1]]);
  assert.equal(d.exclusivity.term.value.months, 6);
  assert.equal(d.payment_terms.net_days.status, 'needs_human');
  assert.deepEqual(d.payment_terms.net_days.conflict_values, [30, 90]);
  assert.equal(d.governing.late_fee_pct.value, 0);
});

test('extractDeliverables ignores usage-channel sentences without creation verbs', () => {
  const text = norm('Brand may use the content on Instagram and YouTube for 6 months.');
  assert.deepEqual(extractDeliverables(text), []);
});

test('extractDeal output validates: every extracted/assumed field has verifiable evidence', () => {
  for (const s of SAMPLES) {
    const text = norm(s.text);
    const d = extractDeal(text);
    for (const { path, field } of flattenDeal(d)) {
      if (['extracted', 'assumed', 'needs_human'].includes(field.status)) {
        assert.ok(field.evidence.length >= 1, `${s.id}: ${path} has no evidence`);
      }
      if (field.evidence.length) {
        const v = verifyEvidenceList(text, field.evidence);
        assert.equal(v.ok, true, `${s.id}: ${path} evidence failed verification`);
      }
    }
  }
});

test('extractDeal is deterministic for identical input', () => {
  const a = extractDeal(norm(sampleById('ugc_beauty_risky').text));
  const b = extractDeal(norm(sampleById('ugc_beauty_risky').text));
  assert.equal(JSON.stringify(a), JSON.stringify(b));
});

test('clause that says "may not edit ... without consent" is recorded as restricted', () => {
  const text = norm('Creator grants Brand a license for 6 months. Brand may not edit or repost the video without Creator\'s prior written consent.');
  const d = extractDeal(text);
  assert.equal(d.usage_rights.secondary_use.value, false);
});
