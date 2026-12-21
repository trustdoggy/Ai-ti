import test from 'node:test';
import assert from 'node:assert/strict';
import { runDeal } from '../js/core/orchestrator.js';
import { createLLMClient, CircuitBreaker } from '../js/llm/client.js';
import { normalizeDocument, verifyEvidenceList } from '../js/core/text.js';
import { extractDeal, flattenDeal } from '../js/agents/intake.js';
import { evaluateRulebook } from '../js/agents/counsel.js';
import { sampleById } from '../data/samples.js';
import { verifyChain } from '../js/agents/ledger.js';

const RISKY = sampleById('ugc_beauty_risky').text;
const CREATED = '2026-12-21T01:00:00.000Z';
const OK_INTAKE = '{"fields":{}}';

const baseCounsel = evaluateRulebook(extractDeal(normalizeDocument(RISKY).text), normalizeDocument(RISKY).text);
function counselJSON(mutate = (o) => o) {
  const obj = {
    redlines: Object.fromEntries(baseCounsel.findings.map((f) => [f.rule_id, { redline_en: f.redline_en + ' (polished)', redline_ko: f.redline_ko + ' (다듬음)' }])),
    negotiation: { must_have: 'Fix the perpetual usage license first.', tradeable: 'Revision cap can be negotiated.', walk_away: 'Do not sign perpetual paid media.' },
  };
  return JSON.stringify(mutate(obj));
}
const VALID_COUNSEL = counselJSON();

function makeLLM(plan, { start = 0, timeoutMs = 5000 } = {}) {
  let t = 1_000_000;
  const clock = () => t;
  const breaker = new CircuitBreaker({ now: clock });
  let calls = 0;
  const stepCounts = { intake: 0, counsel: 0 };
  const fetchImpl = async (url, opts) => {
    calls++;
    const body = JSON.parse(opts.body);
    const step = /INTAKE/.test(body.messages[0].content) ? 'intake' : 'counsel';
    stepCounts[step]++;
    const p = plan(step, stepCounts[step], body);
    if (p.network) throw new Error('socket hang up');
    if (p.status && p.status !== 200) return new Response('error', { status: p.status });
    const content = typeof p.content === 'function' ? p.content() : p.content;
    return new Response(JSON.stringify({ choices: [{ message: { content } }], usage: { total_tokens: 77 } }), { status: 200 });
  };
  const client = createLLMClient({ baseUrl: 'https://mock.local/v1', model: 'mock-1', apiKey: 'sk-test', fetchImpl, breaker, now: clock, timeoutMs });
  return { client, breaker, advance: (ms) => { t += ms; }, calls: () => calls };
}

const ok = (content) => ({ status: 200, content });

const SCENARIOS = [
  { name: 'intake 429 then success', plan: (step, n) => (step === 'intake' && n === 1 ? { status: 429 } : ok(step === 'intake' ? OK_INTAKE : VALID_COUNSEL)) },
  { name: 'intake 500 x3 opens circuit', plan: (step) => (step === 'intake' ? { status: 500 } : ok(VALID_COUNSEL)) },
  { name: 'intake malformed JSON (no retry)', plan: (step) => ok(step === 'intake' ? 'this is not json' : VALID_COUNSEL) },
  { name: 'intake empty response x3', plan: (step) => (step === 'intake' ? ok('') : ok(VALID_COUNSEL)) },
  { name: 'intake hallucinated quote rejected', plan: (step) => ok(step === 'intake' ? JSON.stringify({ fields: { 'payment_terms.net_days': { value: 15, quote: 'payment is due net-15 tomorrow' } } }) : VALID_COUNSEL) },
  { name: 'intake valid enrichment applied', plan: (step) => ok(step === 'intake' ? JSON.stringify({ fields: { 'deadlines.approval_sla_days': { value: { days: 5, unit: 'business' }, quote: "Brand's approval before posting" } } }) : VALID_COUNSEL) },
  { name: 'intake wrong schema rejected', plan: (step) => ok(step === 'intake' ? JSON.stringify({ fields: [] }) : VALID_COUNSEL) },
  { name: 'intake cannot overwrite kill fee to safe', plan: (step) => ok(step === 'intake' ? JSON.stringify({ fields: { 'termination.kill_fee_pct': { value: 50, quote: 'without payment of any kill fee' } } }) : VALID_COUNSEL) },
  { name: 'counsel 429 then success', plan: (step, n) => (step === 'counsel' && n === 1 ? { status: 429 } : ok(step === 'intake' ? OK_INTAKE : VALID_COUNSEL)) },
  { name: 'counsel overclaim rejected', plan: (step) => ok(step === 'intake' ? OK_INTAKE : counselJSON((o) => { o.redlines.R01.redline_en = 'You will definitely win if you sue. Guaranteed victory.'; return o; })) },
  { name: 'counsel changed numbers rejected', plan: (step) => ok(step === 'intake' ? OK_INTAKE : counselJSON((o) => { o.redlines.R01.redline_en = o.redlines.R01.redline_en.replace('12', '99'); return o; })) },
  { name: 'counsel 500 x3', plan: (step) => (step === 'counsel' ? { status: 500 } : ok(OK_INTAKE)) },
  { name: 'counsel malformed JSON', plan: (step) => ok(step === 'intake' ? OK_INTAKE : '{{{not json') },
  { name: 'intake 429 x2 then success (backoff)', plan: (step, n) => (step === 'intake' ? (n < 3 ? { status: 429 } : ok(OK_INTAKE)) : ok(VALID_COUNSEL)) },
  { name: 'intake 503 then success', plan: (step, n) => (step === 'intake' && n === 1 ? { status: 503 } : ok(step === 'intake' ? OK_INTAKE : VALID_COUNSEL)) },
  { name: 'intake 401 non-retryable', plan: (step) => (step === 'intake' ? { status: 401 } : ok(VALID_COUNSEL)) },
  { name: 'intake 429 x3 and counsel blocked by circuit', plan: (step) => (step === 'intake' ? { status: 429 } : { status: 500 }) },
  { name: 'intake network errors x2 then success', plan: (step, n) => (step === 'intake' ? (n < 3 ? { network: true } : ok(OK_INTAKE)) : ok(VALID_COUNSEL)) },
  { name: 'intake network errors x3', plan: (step) => (step === 'intake' ? { network: true } : ok(VALID_COUNSEL)) },
];

const RESULTS = [];

for (const sc of SCENARIOS) {
  test(`chaos: ${sc.name}`, async () => {
    const { client, breaker } = makeLLM(sc.plan);
    const waits = [];
    const run = await runDeal({ text: RISKY, createdAt: CREATED, llm: client, sleepFn: async (ms) => { waits.push(ms); }, jitter: () => 0, now: () => 7 });
    assert.equal(run.status, 'done', `${sc.name}: ${run.error}`);
    assert.deepEqual(run.trace.map((t) => t.step), ['normalize', 'intake', 'counsel', 'sentinel', 'ledger.seal']);
    // deterministic backbone survived every failure mode
    const ids = run.findings.map((f) => f.rule_id);
    for (const r of ['R01', 'R05', 'R07', 'R11']) assert.ok(ids.includes(r), `${sc.name}: missing ${r}`);
    assert.ok(run.findings.length >= 12, `${sc.name}: findings dropped to ${run.findings.length}`);
    // zero invalid citations
    for (const { path, field } of flattenDeal(run.deal)) {
      if (field.evidence?.length) assert.equal(verifyEvidenceList(run.doc.normalized_text, field.evidence).ok, true, `${sc.name}: deal.${path}`);
    }
    for (const f of run.findings) {
      if (f.clause_evidence?.length) assert.equal(verifyEvidenceList(run.doc.normalized_text, f.clause_evidence).ok, true, `${sc.name}: ${f.rule_id}`);
    }
    assert.equal((await verifyChain(run.chain)).ok, true);
    assert.equal(run.drafts.every((d) => d.status === 'draft'), true);
    RESULTS.push({ name: sc.name, status: run.status, waits, tokens: run.budget.tokens, llmFailures: run.llm.failures, breaker: breaker.state, intake: run.trace.find((t) => t.step === 'intake').llm || null, counsel: run.trace.find((t) => t.step === 'counsel').llm || null });
    // scenario-specific assertions
    const intake = run.trace.find((t) => t.step === 'intake');
    const counselTr = run.trace.find((t) => t.step === 'counsel');
    switch (sc.name) {
      case 'intake 429 then success': assert.deepEqual(waits, [300]); assert.equal(intake.llm.applied.length, 0); break;
      case 'intake 500 x3 opens circuit': assert.deepEqual(waits, [300, 600]); assert.equal(breaker.state, 'open'); assert.equal(counselTr.llm.code, 'circuit_open'); break;
      case 'intake malformed JSON (no retry)': assert.deepEqual(waits, []); assert.equal(intake.attempts, 1); assert.equal(intake.llm.fallback, 'deterministic'); break;
      case 'intake empty response x3': assert.deepEqual(waits, [300, 600]); assert.equal(intake.llm.fallback, 'deterministic'); break;
      case 'intake hallucinated quote rejected': assert.equal(intake.llm.rejected[0].reason, 'quote_not_found'); assert.equal(run.deal.payment_terms.net_days.value, 90); break;
      case 'intake valid enrichment applied': assert.ok(intake.llm.applied.includes('deadlines.approval_sla_days')); assert.equal(run.deal.deadlines.approval_sla_days.value.days, 5); assert.equal(run.deal.deadlines.approval_sla_days.source, 'llm'); break;
      case 'intake wrong schema rejected': assert.equal(intake.llm.rejected[0].reason, 'no_fields_object'); break;
      case 'intake cannot overwrite kill fee to safe': assert.ok(intake.llm.rejected.some((r) => r.reason === 'already_high_confidence')); assert.equal(run.deal.termination.kill_fee_pct.value, 0); break;
      case 'counsel 429 then success': assert.deepEqual(waits, [300]); assert.ok(counselTr.llm.applied.includes('R01')); assert.match(run.findings.find((f) => f.rule_id === 'R01').redline_en, /\(polished\)/); break;
      case 'counsel overclaim rejected': assert.ok(counselTr.llm.rejected.some((r) => r.reason === 'overclaim')); assert.ok(!/definitely win/.test(run.findings.find((f) => f.rule_id === 'R01').redline_en)); break;
      case 'counsel changed numbers rejected': assert.ok(counselTr.llm.rejected.some((r) => r.reason === 'numbers_changed')); assert.match(run.findings.find((f) => f.rule_id === 'R01').redline_en, /12 months/); break;
      case 'counsel 500 x3': assert.deepEqual(waits, [300, 600]); assert.equal(counselTr.llm.fallback, 'deterministic'); break;
      case 'counsel malformed JSON': assert.equal(counselTr.attempts, 1); assert.equal(counselTr.llm.fallback, 'deterministic'); break;
      case 'intake 429 x2 then success (backoff)': assert.deepEqual(waits, [300, 600]); assert.equal(intake.attempts, 3); break;
      case 'intake 503 then success': assert.deepEqual(waits, [300]); break;
      case 'intake 401 non-retryable': assert.deepEqual(waits, []); assert.equal(intake.attempts, 1); assert.equal(intake.llm.code, 'http_client_error'); break;
      case 'intake 429 x3 and counsel blocked by circuit': assert.equal(breaker.state, 'open'); assert.equal(counselTr.llm.code, 'circuit_open'); break;
      case 'intake network errors x2 then success': assert.deepEqual(waits, [300, 600]); assert.equal(intake.attempts, 3); assert.equal(intake.llm.error, undefined); assert.equal(intake.llm.applied.length, 0); break;
      case 'intake network errors x3': assert.equal(breaker.state, 'open'); assert.equal(intake.llm.fallback, 'deterministic'); break;
      default: break;
    }
  });
}

test('chaos: circuit half-open after cooldown allows a later run to recover', async () => {
  let fail = true;
  const { client, breaker, advance } = makeLLM((step) => {
    if (step === 'intake') return fail ? { status: 503 } : ok(JSON.stringify({ fields: { 'deadlines.approval_sla_days': { value: { days: 5, unit: 'business' }, quote: "Brand's approval before posting" } } }));
    return ok(VALID_COUNSEL);
  });
  const run1 = await runDeal({ text: RISKY, createdAt: CREATED, llm: client, sleepFn: async () => {}, jitter: () => 0, now: () => 7 });
  assert.equal(run1.status, 'done');
  assert.equal(breaker.state, 'open');
  advance(5 * 60 * 1000);
  fail = false;
  const run2 = await runDeal({ text: RISKY, createdAt: CREATED, llm: client, sleepFn: async () => {}, jitter: () => 0, now: () => 7 });
  assert.equal(run2.status, 'done');
  assert.equal(breaker.state, 'closed');
  assert.ok(run2.trace.find((t) => t.step === 'intake').llm.applied.includes('deadlines.approval_sla_days'));
});

test('chaos: all 19 LLM failure scenarios (+ half-open recovery = 20) completed with zero invalid citations', () => {
  assert.equal(RESULTS.length, 19);
  assert.equal(RESULTS.every((r) => r.status === 'done'), true);
});
