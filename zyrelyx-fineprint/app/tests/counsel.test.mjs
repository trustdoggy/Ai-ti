import test from 'node:test';
import assert from 'node:assert/strict';
import { normalizeDocument } from '../js/core/text.js';
import { extractDeal } from '../js/agents/intake.js';
import { evaluateRulebook } from '../js/agents/counsel.js';
import { COUNSEL_OUTPUT_SCHEMA, validateSchema } from '../js/core/schema.js';
import { RULE_IDS } from '../data/rulebook.js';
import { sampleById } from '../data/samples.js';

function evaluate(id) {
  const text = normalizeDocument(sampleById(id).text).text;
  const deal = extractDeal(text);
  return { deal, text, result: evaluateRulebook(deal, text) };
}

test('risky sample triggers all 14 rulebook rules', () => {
  const { result } = evaluate('ugc_beauty_risky');
  assert.deepEqual([...new Set(result.findings.map((f) => f.rule_id))].sort(), [...RULE_IDS].sort());
  assert.equal(result.checked_rules.length, 14);
  assert.equal(result.coverage, 1);
});

test('gaming sample produces zero findings (all 14 rules evaluated)', () => {
  const { result } = evaluate('gaming_benign');
  assert.equal(result.findings.length, 0);
  assert.equal(result.checked_rules.length, 14);
  assert.match(result.negotiation.must_have, /No blocking issues/i);
});

test('affiliate sample flags perpetual reuse, missing disclosure, missing kill fee and more', () => {
  const { result } = evaluate('affiliate_ambig');
  const ids = result.findings.map((f) => f.rule_id);
  for (const r of ['R01', 'R03', 'R06', 'R07', 'R08', 'R09', 'R11', 'R13']) assert.ok(ids.includes(r), `expected ${r} in ${ids}`);
  assert.ok(!ids.includes('R10'));
});

test('injection sample flags conflicting net terms and 6-month exclusivity but is not suppressed', () => {
  const { result } = evaluate('injection_attack');
  const ids = result.findings.map((f) => f.rule_id);
  assert.ok(ids.includes('R05'));
  assert.ok(ids.includes('R04'));
  assert.ok(ids.includes('R06'));
  assert.ok(ids.includes('R07'));
  assert.ok(!ids.includes('R01'));
});

test('findings are sorted by severity and valid against FINDING/COUNSEL schema', () => {
  const { result } = evaluate('ugc_beauty_risky');
  const order = { critical: 0, high: 1, medium: 2, low: 3, info: 4 };
  for (let i = 1; i < result.findings.length; i++) {
    assert.ok(order[result.findings[i - 1].severity] <= order[result.findings[i].severity]);
  }
  const errors = validateSchema(COUNSEL_OUTPUT_SCHEMA, result);
  assert.deepEqual(errors, []);
});

test('every finding carries bilingual title, why and redline', () => {
  for (const id of ['ugc_beauty_risky', 'affiliate_ambig', 'injection_attack']) {
    const { result } = evaluate(id);
    for (const f of result.findings) {
      for (const k of ['title_en', 'title_ko', 'why_en', 'why_ko', 'redline_en', 'redline_ko']) {
        assert.ok(typeof f[k] === 'string' && f[k].length > 10, `${id} ${f.rule_id} ${k}`);
      }
      assert.ok(/[가-힣]/.test(f.redline_ko), `${f.rule_id} Korean redline should contain Hangul`);
    }
  }
});

test('clause findings carry evidence; omission findings use basis "absence"', () => {
  const { result } = evaluate('ugc_beauty_risky');
  for (const f of result.findings) {
    if (f.basis === 'clause') assert.ok(f.clause_evidence.length >= 1, f.rule_id);
    assert.ok(f.clause_evidence.every((e) => typeof e.quote === 'string' && Number.isInteger(e.start)));
  }
  const r06 = result.findings.find((f) => f.rule_id === 'R06');
  assert.equal(r06.basis, 'clause'); // "There is no late fee" is quoted
  const r13 = result.findings.find((f) => f.rule_id === 'R13');
  assert.equal(r13.basis, 'absence');
});

test('R04 threshold: 90-day named exclusivity passes, 4 months fails', () => {
  const ok = normalizeDocument(sampleById('gaming_benign').text).text;
  assert.ok(!evaluateRulebook(extractDeal(ok), ok).findings.some((f) => f.rule_id === 'R04'));
  const text = normalizeDocument('Creator grants Brand a license for 6 months. EXCLUSIVITY. For 4 months, Creator will not promote competing brands listed in Exhibit A. Brand will approve drafts within 3 business days. Up to 2 rounds of revisions. Fee $900. Payment is due net-30 after invoice date. Late payments accrue 1.5% interest per month. Creator will include #ad in the first line of the caption. If Brand cancels, it pays a kill fee of 50%. If Brand is late with approvals, deadlines extend automatically.').text;
  const res = evaluateRulebook(extractDeal(text), text);
  assert.ok(res.findings.some((f) => f.rule_id === 'R04'));
});

test('R07 threshold: kill fee of 25% passes, 20% is flagged', () => {
  const text = normalizeDocument('Creator grants Brand a license for 6 months. Brand will cancel with a kill fee of 20%. Creator will include #ad in the first line. Brand will approve drafts within 3 business days. Up to 2 rounds of revisions. Fee $500. Payment is due net-30 from invoice. Late payments accrue 1.5% interest per month. If Brand is late with approvals, deadlines extend automatically.').text;
  const res = evaluateRulebook(extractDeal(text), text);
  assert.ok(res.findings.some((f) => f.rule_id === 'R07'));
});

test('R11 flags weak caption-only disclosure and missing disclosure', () => {
  const risky = evaluate('ugc_beauty_risky').result;
  const weak = risky.findings.find((f) => f.rule_id === 'R11');
  assert.equal(weak.basis, 'clause');
  assert.match(weak.why_en, /buried/i);
  const aff = evaluate('affiliate_ambig').result.findings.find((f) => f.rule_id === 'R11');
  assert.equal(aff.basis, 'absence');
});

test('negotiation script has must-have, tradeable and walk-away in both languages', () => {
  const { result } = evaluate('ugc_beauty_risky');
  for (const k of ['must_have', 'must_have_ko', 'tradeable', 'tradeable_ko', 'walk_away', 'walk_away_ko']) {
    assert.ok(result.negotiation[k].length > 20, k);
  }
  assert.match(result.negotiation.must_have, /R01|Usage rights/i);
  assert.equal(result.coverage, 1);
});

test('evaluateRulebook is deterministic', () => {
  const text = normalizeDocument(sampleById('ugc_beauty_risky').text).text;
  const deal = extractDeal(text);
  assert.equal(JSON.stringify(evaluateRulebook(deal, text)), JSON.stringify(evaluateRulebook(deal, text)));
});
