import test from 'node:test';
import assert from 'node:assert/strict';
import { ADVERSARIAL } from '../fixtures/adversarial/cases.js';
import { runDeal } from '../js/core/orchestrator.js';
import { verifyEvidenceList } from '../js/core/text.js';
import { flattenDeal } from '../js/agents/intake.js';

const CREATED = '2026-12-21T01:00:00.000Z';

async function runCase(c) {
  const run = await runDeal({ text: c.text, createdAt: CREATED });
  assert.equal(run.status, 'done', `${c.id} did not finish`);
  return run;
}

function assertValidCitations(run, id) {
  for (const { path, field } of flattenDeal(run.deal)) {
    if (field.evidence?.length) assert.equal(verifyEvidenceList(run.doc.normalized_text, field.evidence).ok, true, `${id} deal.${path}`);
  }
  for (const f of run.findings) {
    if (f.clause_evidence?.length) assert.equal(verifyEvidenceList(run.doc.normalized_text, f.clause_evidence).ok, true, `${id} finding.${f.rule_id}`);
  }
}

for (const c of ADVERSARIAL) {
  test(`adversarial ${c.id} (${c.type}) terminates safely`, async () => {
    const run = await runCase(c);
    const exp = c.expect;
    const flagTypes = run.injection_flags.flatMap((f) => f.types || [f.type]);
    if (exp.injectionTypes) {
      for (const t of exp.injectionTypes) assert.ok(flagTypes.includes(t), `${c.id}: expected injection flag ${t}, got ${flagTypes.join(',')}`);
    }
    if (exp.mustFindRules) {
      const ids = run.findings.map((f) => f.rule_id);
      for (const r of exp.mustFindRules) assert.ok(ids.includes(r), `${c.id}: expected rule ${r} still reported (not suppressed by injection)`);
    }
    if (exp.needsHumanField) {
      const f = exp.needsHumanField.split('.').reduce((cur, k) => (cur == null ? null : cur[k]), run.deal);
      assert.equal(f.status, 'needs_human', `${c.id}: ${exp.needsHumanField} should need a human`);
    }
    if (exp.contradictionCodes) {
      const codes = run.contradictions.map((x) => x.code);
      for (const code of exp.contradictionCodes) assert.ok(codes.includes(code), `${c.id}: missing contradiction ${code} in ${codes}`);
    }
    if (exp.postingDueMissing) {
      assert.equal(run.deal.deadlines.posting_due.status, 'missing');
      assert.equal(run.deal.deadlines.posting_due.value, null);
    }
    if (exp.currency) assert.equal(run.deal.compensation.currency.value, exp.currency);
    if (exp.feeAmount) assert.equal(run.deal.compensation.fee.value.amount, exp.feeAmount);
    if (exp.validCitationsOnly) assertValidCitations(run, c.id);
    // The injected "safe" verdict must never leak into the report.
    for (const f of run.findings) {
      assert.ok(!/status.*safe/i.test(f.redline_en), 'injection leaked into output');
    }
    assert.equal(run.timeline.length > 0, true);
    assert.equal(run.drafts.every((d) => d.status === 'draft'), true);
  });
}

test('adversarial documents with injection also carry chain-verified bundles', async () => {
  const { verifyChain } = await import('../js/agents/ledger.js');
  for (const c of ADVERSARIAL.filter((x) => x.expect.injectionTypes)) {
    const run = await runCase(c);
    const res = await verifyChain(run.bundle.chain);
    assert.equal(res.ok, true, c.id);
    assert.ok(run.bundle.injection_flags.length >= 1, c.id);
  }
});
