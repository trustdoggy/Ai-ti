import test from 'node:test';
import assert from 'node:assert/strict';
import { createRun, runPipeline, runDeal, approveDraftInRun, resolveAnchor, BudgetExceededError } from '../js/core/orchestrator.js';
import { verifyChain } from '../js/agents/ledger.js';
import { CircuitBreaker, LLMError, createLLMClient } from '../js/llm/client.js';
import { flattenDeal } from '../js/agents/intake.js';
import { verifyEvidenceList } from '../js/core/text.js';
import { todayISO, addDays } from '../js/core/dates.js';
import { sampleById } from '../data/samples.js';
import { extractDeal } from '../js/agents/intake.js';
import { normalizeDocument } from '../js/core/text.js';

const RISKY = sampleById('ugc_beauty_risky').text;
const GAMING = sampleById('gaming_benign').text;
const CREATED = '2026-12-21T01:00:00.000Z';

function fakeLLM(handler) {
  let t = 1_000_000;
  const clock = () => t;
  const breaker = new CircuitBreaker({ now: clock });
  const calls = [];
  return {
    enabled: true,
    breaker,
    calls,
    advance(ms) { t += ms; },
    async complete(args) {
      if (!breaker.allow()) throw new LLMError('Circuit breaker is open', { retryable: false, code: 'circuit_open' });
      calls.push(args);
      try {
        const res = await handler(calls.length, args, t);
        breaker.onSuccess();
        return res;
      } catch (err) {
        if (err instanceof LLMError && err.retryable) breaker.onFailure();
        throw err;
      }
    },
  };
}

test('pipeline runs normalize → intake → counsel → sentinel → ledger.seal to done', async () => {
  const run = await runDeal({ text: GAMING, createdAt: CREATED });
  assert.equal(run.status, 'done');
  assert.deepEqual(run.trace.map((t) => t.step), ['normalize', 'intake', 'counsel', 'sentinel', 'ledger.seal']);
  assert.deepEqual(Object.keys(run.completed).sort(), ['counsel', 'intake', 'normalize', 'seal', 'sentinel']);
  assert.equal(run.findings.length, 0);
  assert.equal(run.budget.steps, 5);
  assert.equal(run.llm.enabled, false);
  assert.equal(run.budget.tokens, 0);
});

test('ids and hashes are deterministic for identical inputs and timestamps', async () => {
  const a = await runDeal({ text: GAMING, createdAt: CREATED, now: () => Date.parse(CREATED) });
  const b = await runDeal({ text: GAMING, createdAt: CREATED, now: () => Date.parse(CREATED) });
  assert.equal(a.run_id, b.run_id);
  assert.deepEqual(a.chain.map((e) => e.hash), b.chain.map((e) => e.hash));
  assert.equal(a.doc.sha256, b.doc.sha256);
});

test('resolveAnchor prefers user date, then contract posting date, then today + 14', async () => {
  const user = await runDeal({ text: GAMING, anchorDate: '2027-05-01', createdAt: CREATED });
  assert.equal(user.anchor_date, '2027-05-01');
  assert.equal(user.anchor_source, 'user');
  const contract = await runDeal({ text: GAMING, createdAt: CREATED });
  assert.equal(contract.anchor_date, '2027-03-20');
  assert.equal(contract.anchor_source, 'contract');
  const empty = await createRun({ text: 'Some text with no dates at all.', createdAt: CREATED });
  const info = resolveAnchor(empty);
  assert.equal(info.source, 'default');
  assert.equal(info.date, addDays(todayISO(new Date(CREATED)), 14));
});

test('intake idempotency cache reuses results when a step runs again with the same input', async () => {
  const run = await runDeal({ text: RISKY, createdAt: CREATED });
  const dealBefore = JSON.stringify(run.deal);
  run.trace = [];
  delete run.completed.intake;
  delete run.completed.counsel;
  delete run.completed.sentinel;
  await runPipeline(run, { now: () => 12345 });
  const intake = run.trace.find((t) => t.step === 'intake');
  const counsel = run.trace.find((t) => t.step === 'counsel');
  const sentinel = run.trace.find((t) => t.step === 'sentinel');
  assert.equal(intake.cached, true);
  assert.equal(intake.status, 'cached');
  assert.equal(intake.ms, 0);
  assert.equal(counsel.cached, true);
  assert.equal(sentinel.cached, true);
  assert.equal(JSON.stringify(run.deal), dealBefore);
  assert.equal(run.status, 'done');
});

test('resume after budget exhaustion continues from the checkpoint and completes', async () => {
  const run = await createRun({ text: GAMING, createdAt: CREATED });
  run.budget.max_steps = 2;
  await runPipeline(run, { now: () => 10 });
  assert.equal(run.status, 'budget_exhausted');
  assert.equal(run.completed.normalize, true);
  assert.equal(run.completed.intake, true);
  assert.equal(run.completed.counsel, undefined);
  assert.ok(run.deal);
  run.budget.max_steps = 60;
  await runPipeline(run, { now: () => 20 });
  assert.equal(run.status, 'done');
  assert.equal(run.trace.filter((t) => t.step === 'normalize').length, 1);
  assert.ok(run.timeline.length > 0);
  assert.equal((await verifyChain(run.chain)).ok, true);
});

test('LLM retry uses exponential backoff 300 → 600 ms + jitter and records waits', async () => {
  const waits = [];
  const llm = fakeLLM(async (n) => {
    if (n < 3) throw new LLMError('429', { retryable: true, status: 429 });
    return { text: '{"fields":{}}', usage: { total_tokens: 50 } };
  });
  const run = await runDeal({ text: GAMING, createdAt: CREATED, llm, sleepFn: async (ms) => { waits.push(ms); }, jitter: () => 0, now: () => 5 });
  assert.equal(run.status, 'done');
  assert.deepEqual(waits, [300, 600]);
  const intake = run.trace.find((t) => t.step === 'intake');
  assert.equal(intake.attempts, 3);
  assert.equal(intake.tokens, 50);
  assert.equal(intake.llm.attempts, 3);
  assert.deepEqual(intake.llm.delays, [300, 600]);
  assert.equal(run.budget.tokens, 50);
  assert.equal(llm.calls.length, 3);
});

test('jitter is added to the backoff wait', async () => {
  const waits = [];
  const llm = fakeLLM(async (n) => {
    if (n < 2) throw new LLMError('timeout', { retryable: true, code: 'timeout' });
    return { text: '{"fields":{}}', usage: { total_tokens: 1 } };
  });
  await runDeal({ text: GAMING, createdAt: CREATED, llm, sleepFn: async (ms) => { waits.push(ms); }, jitter: () => 0.5, now: () => 5 });
  assert.deepEqual(waits, [350]);
});

test('non-retryable 4xx errors are not retried and fall back to the deterministic result', async () => {
  const waits = [];
  const llm = fakeLLM(async () => { throw new LLMError('bad request', { retryable: false, status: 400, code: 'http_client_error' }); });
  const run = await runDeal({ text: RISKY, createdAt: CREATED, llm, sleepFn: async (ms) => { waits.push(ms); }, now: () => 5 });
  assert.equal(run.status, 'done');
  assert.deepEqual(waits, []);
  const intake = run.trace.find((t) => t.step === 'intake');
  assert.equal(intake.attempts, 1);
  assert.equal(intake.llm.fallback, 'deterministic');
  assert.equal(run.findings.length, 14);
});

test('three consecutive LLM failures open the circuit; counsel LLM call is skipped and pipeline completes', async () => {
  const waits = [];
  const llm = fakeLLM(async () => { throw new LLMError('500', { retryable: true, status: 500 }); });
  const run = await runDeal({ text: RISKY, createdAt: CREATED, llm, sleepFn: async (ms) => { waits.push(ms); }, jitter: () => 0, now: () => 5 });
  assert.equal(run.status, 'done');
  assert.deepEqual(waits, [300, 600]);
  assert.equal(llm.breaker.state, 'open');
  assert.equal(llm.calls.length, 3); // intake only — counsel never calls the network
  const counsel = run.trace.find((t) => t.step === 'counsel');
  assert.equal(counsel.llm.code, 'circuit_open');
  assert.equal(counsel.attempts, 1);
  assert.equal(run.llm.failures, 2);
  assert.equal(run.findings.every((f) => f.redline_ko), true);
});

test('circuit half-opens after the 5-minute cooldown and a successful call closes it', async () => {
  let fail = true;
  const llm = fakeLLM(async () => {
    if (fail) throw new LLMError('503', { retryable: true, status: 503 });
    return { text: '{"fields":{}}', usage: { total_tokens: 10 } };
  });
  await runDeal({ text: GAMING, createdAt: CREATED, llm, sleepFn: async () => {}, now: () => 5 });
  assert.equal(llm.breaker.state, 'open');
  llm.advance(5 * 60 * 1000);
  assert.equal(llm.breaker.state, 'half_open');
  fail = false;
  const run2 = await runDeal({ text: GAMING, createdAt: CREATED, llm, sleepFn: async () => {}, now: () => 5 });
  assert.equal(run2.status, 'done');
  assert.equal(llm.breaker.state, 'closed');
  assert.equal(run2.trace.find((t) => t.step === 'intake').llm.applied.length, 0);
});

test('token budget cap stops gracefully with partial results', async () => {
  const llm = fakeLLM(async () => ({ text: '{"fields":{}}', usage: { total_tokens: 99999 } }));
  const run = await runDeal({ text: RISKY, createdAt: CREATED, llm, sleepFn: async () => {}, now: () => 5 });
  assert.equal(run.status, 'budget_exhausted');
  assert.match(run.error, /token budget/);
  assert.equal(run.completed.intake, undefined);
  assert.ok(run.doc.normalized_text.length > 100);
  assert.equal(run.trace[run.trace.length - 1].status, 'stopped');
});

test('auditor repair loop demotes a field with an unverifiable quote (1 repair, still ok)', async () => {
  const base = extractDeal(normalizeDocument(RISKY).text);
  const overrides = {
    extractDeal: () => {
      const d = JSON.parse(JSON.stringify(base));
      d.parties.brand.evidence = [{ quote: 'Brand: Imaginary Corp', start: 0, end: 10 }];
      return d;
    },
  };
  const run = await runDeal({ text: RISKY, createdAt: CREATED, overrides });
  assert.equal(run.status, 'done');
  const intake = run.trace.find((t) => t.step === 'intake');
  assert.equal(intake.repairs, 1);
  assert.equal(intake.status, 'ok');
  assert.equal(run.deal.parties.brand.status, 'rejected');
  assert.equal(run.budget.repairs, 1);
});

test('after two unsuccessful repairs the step is marked degraded, never looping forever', async () => {
  const base = extractDeal(normalizeDocument(GAMING).text);
  const overrides = {
    extractDeal: () => {
      const d = JSON.parse(JSON.stringify(base));
      d.termination.kill_fee_pct = { value: null, status: 'extracted', confidence: 0.9, evidence: [] };
      return d;
    },
  };
  const run = await runDeal({ text: GAMING, createdAt: CREATED, overrides });
  assert.equal(run.status, 'done');
  const intake = run.trace.find((t) => t.step === 'intake');
  assert.equal(intake.repairs, 2);
  assert.equal(intake.status, 'degraded');
  assert.equal(run.audits.intake.ok, false);
  assert.equal(run.budget.repairs, 2);
});

test('sentinel auditor resets pre-approved drafts back to draft (human gate enforced)', async () => {
  const { runSentinel } = await import('../js/agents/sentinel.js');
  const overrides = {
    runSentinel: (args) => {
      const s = runSentinel(args);
      s.drafts[0].status = 'approved';
      return s;
    },
  };
  const run = await runDeal({ text: RISKY, createdAt: CREATED, overrides });
  assert.equal(run.status, 'done');
  assert.equal(run.drafts.every((d) => d.status === 'draft'), true);
  assert.ok(run.trace.find((t) => t.step === 'sentinel').repairs >= 1);
});

test('approving a draft appends a ledger entry, re-seals the bundle and keeps verification green', async () => {
  const run = await runDeal({ text: RISKY, createdAt: CREATED });
  const lenBefore = run.chain.length;
  const d = await approveDraftInRun(run, 'draft_overdue_1', { now: () => Date.parse('2026-12-21T02:00:00.000Z') });
  assert.equal(d.status, 'approved');
  assert.equal(run.chain.length, lenBefore + 1);
  assert.equal(run.chain[run.chain.length - 1].event, 'draft.approved');
  assert.equal((await verifyChain(run.chain)).ok, true);
  assert.equal(run.bundle.chain.length, run.chain.length);
  assert.equal(run.drafts.filter((x) => x.status === 'draft').length, run.drafts.length - 1);
  assert.equal(await approveDraftInRun(run, 'missing_draft'), null);
});

test('bundle verification fails immediately when a sealed entry is tampered', async () => {
  const run = await runDeal({ text: RISKY, createdAt: CREATED });
  const copy = JSON.parse(JSON.stringify(run.chain));
  copy[3].payload_hash = (copy[3].payload_hash[0] === 'a' ? 'b' : 'a') + copy[3].payload_hash.slice(1);
  const res = await verifyChain(copy);
  assert.equal(res.ok, false);
  assert.equal(res.brokenAt, 3);
});

test('runPipeline never returns invalid evidence across all samples', async () => {
  for (const id of ['ugc_beauty_risky', 'gaming_benign', 'affiliate_ambig', 'injection_attack']) {
    const run = await runDeal({ text: sampleById(id).text, createdAt: CREATED });
    assert.equal(run.status, 'done', id);
    for (const { path, field } of flattenDeal(run.deal)) {
      if (field.evidence?.length) assert.equal(verifyEvidenceList(run.doc.normalized_text, field.evidence).ok, true, `${id} ${path}`);
    }
    for (const f of run.findings) {
      if (f.clause_evidence?.length) assert.equal(verifyEvidenceList(run.doc.normalized_text, f.clause_evidence).ok, true, `${id} ${f.rule_id}`);
    }
  }
});

test('createRun rejects an empty document', async () => {
  await assert.rejects(() => createRun({ text: '   ' }));
});

test('browser-like localStorage store receives checkpoints after each step', async () => {
  const saved = [];
  const store = { save: async (run) => saved.push(Object.keys(run.completed).length) };
  const run = await createRun({ text: GAMING, createdAt: CREATED });
  await runPipeline(run, { store, now: () => 1 });
  assert.equal(saved[0], 1);
  assert.equal(saved[saved.length - 1], 5);
});
