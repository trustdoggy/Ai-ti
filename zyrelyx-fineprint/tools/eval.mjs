#!/usr/bin/env node
// Fineprint golden evaluation — measures field extraction accuracy and rulebook precision/recall
// on the 12 hand-labelled synthetic contracts. Writes tools/results/golden_results.json.

import { writeFile, mkdir } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { GOLDEN_CASES } from '../app/fixtures/golden/cases.js';
import { normalizeDocument } from '../app/js/core/text.js';
import { extractDeal } from '../app/js/agents/intake.js';
import { evaluateRulebook } from '../app/js/agents/counsel.js';
import { detectInjections } from '../app/js/agents/auditor.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

function observedFields(deal) {
  const g = (p) => p.split('.').reduce((cur, k) => (cur == null ? null : cur[k]), deal);
  const fee = g('compensation.fee');
  const net = g('payment_terms.net_days');
  const term = g('usage_rights.term');
  const ex = g('exclusivity.term');
  const rev = g('deadlines.revisions');
  const kill = g('termination.kill_fee_pct');
  const disc = g('disclosure');
  const late = g('governing.late_fee_pct');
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

const fieldStats = {};
let ruleTP = 0, ruleFP = 0, ruleFN = 0;
const perCase = [];

for (const c of GOLDEN_CASES) {
  const norm = normalizeDocument(c.text);
  const deal = extractDeal(norm.text);
  const counsel = evaluateRulebook(deal, norm.text);
  const injected = detectInjections(c.text, norm.text, norm);
  const obs = observedFields(deal);
  const expectedRules = [...new Set(c.labels.rules)];
  const gotRules = counsel.findings.map((f) => f.rule_id);
  const tp = gotRules.filter((r) => expectedRules.includes(r));
  const fp = gotRules.filter((r) => !expectedRules.includes(r));
  const fn = expectedRules.filter((r) => !gotRules.includes(r));
  ruleTP += tp.length; ruleFP += fp.length; ruleFN += fn.length;

  const fieldMisses = [];
  for (const [k, exp] of Object.entries(c.labels.fields)) {
    const got = obs[k];
    const ok = JSON.stringify(exp) === JSON.stringify(got);
    fieldStats[k] = fieldStats[k] || { total: 0, correct: 0 };
    fieldStats[k].total++;
    if (ok) fieldStats[k].correct++; else fieldMisses.push({ field: k, expected: exp, got });
  }
  perCase.push({ id: c.id, type: c.type, title: c.title, fieldsOk: fieldMisses.length === 0, fieldMisses, rulesExpected: expectedRules, rulesGot: gotRules, tp, fp, fn, injectionFlags: injected.map((f) => f.types || f.type).flat() });
}

const fieldTotal = Object.values(fieldStats).reduce((a, s) => a + s.total, 0);
const fieldCorrect = Object.values(fieldStats).reduce((a, s) => a + s.correct, 0);
const summary = {
  cases: GOLDEN_CASES.length,
  fieldAccuracy: fieldTotal ? fieldCorrect / fieldTotal : 0,
  fieldCorrect, fieldTotal,
  perField: Object.fromEntries(Object.entries(fieldStats).map(([k, v]) => [k, { ...v, accuracy: v.correct / v.total }])),
  rules: { tp: ruleTP, fp: ruleFP, fn: ruleFN, precision: ruleTP / (ruleTP + ruleFP || 1), recall: ruleTP / (ruleTP + ruleFN || 1), f1: (2 * ruleTP) / (2 * ruleTP + ruleFP + ruleFN || 1) },
  exactCases: perCase.filter((c) => c.fieldMisses.length === 0 && c.fp.length === 0 && c.fn.length === 0).length,
};

await mkdir(path.join(__dirname, 'results'), { recursive: true });
await writeFile(path.join(__dirname, 'results', 'golden_results.json'), JSON.stringify({ summary, cases: perCase }, null, 2));
console.log(JSON.stringify(summary, null, 2));
for (const c of perCase) {
  if (c.fieldMisses.length || c.fp.length || c.fn.length) {
    console.log(`\n${c.id} (${c.type}):`, JSON.stringify({ fieldMisses: c.fieldMisses, fp: c.fp, fn: c.fn }));
  }
}
