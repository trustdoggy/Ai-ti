// Fineprint core/orchestrator.js — STEWARD: deterministic agent state machine.
// Graph: normalize → intake → intake.audit → counsel → counsel.audit → sentinel → sentinel.audit
//        → ledger.seal → ledger.verify → done
// Features: idempotency cache, repair loop (≤2), retry with exponential backoff (429/5xx/timeout only),
// circuit breaker, budget cap, checkpoints, honest measured trace.

import { normalizeDocument, canonicalJSON, verifyEvidenceList } from './text.js';
import { sha256Hex, hashObject, stepKey } from './hash.js';
import { isValidISODate, addDays, todayISO } from './dates.js';
import { extractDeal } from '../agents/intake.js';
import { evaluateRulebook } from '../agents/counsel.js';
import { runSentinel, approveDraft } from '../agents/sentinel.js';
import { detectInjections, sanitizeDeal, sanitizeCounsel, auditIntake, auditCounsel, auditSentinel } from '../agents/auditor.js';
import { createChain, appendEntry, verifyChain, buildBundle } from '../agents/ledger.js';
import { buildIntakePrompt, buildCounselPrompt } from '../llm/prompts.js';
import { guardIntakeLLM, guardCounselLLM, safeParseJSON } from '../llm/guard.js';
import { LLMError, CircuitBreaker } from '../llm/client.js';
import { sleep as defaultSleep } from './text.js';

export class BudgetExceededError extends Error {
  constructor(message = 'budget exceeded') { super(message); this.name = 'BudgetExceededError'; this.code = 'budget_exceeded'; }
}

const STEP_ORDER = ['normalize', 'intake', 'counsel', 'sentinel', 'seal'];

export async function createRun({ text, anchorDate = null, timezone = 'Asia/Seoul', brandTimezone = 'America/New_York', runId, createdAt, lang = 'en' }) {
  const raw = String(text ?? '');
  if (!raw.trim()) throw new Error('Document is empty');
  const now = createdAt || new Date().toISOString();
  const id = runId || `run_${(await sha256Hex(now + raw)).slice(0, 12)}`;
  return {
    run_id: id,
    created_at: now,
    lang,
    status: 'created',
    anchor_date: isValidISODate(anchorDate) ? anchorDate : null,
    anchor_source: anchorDate ? 'user' : 'auto',
    timezone,
    brand_timezone: brandTimezone,
    doc: { original_text: raw, sha256: await sha256Hex(raw), normalized_sha256: null, normalized_text: null, map: null },
    input_hash: null,
    deal: null, findings: null, negotiation: null, timeline: null, contradictions: null, drafts: null, ics: null,
    injection_flags: [],
    chain: [],
    bundle: null,
    trace: [],
    completed: {},
    cache: {},
    audits: {},
    budget: { steps: 0, tokens: 0, max_steps: 60, max_tokens: 20000, repairs: 0 },
    llm: { enabled: false, calls: 0, failures: 0, tokens: 0 },
  };
}

/** Resolve the anchor posting date: explicit user date → extracted posting deadline → today + 14 days. */
export function resolveAnchor(run) {
  if (run.anchor_date && isValidISODate(run.anchor_date)) return { date: run.anchor_date, source: run.anchor_source || 'user' };
  const pd = run.deal?.deadlines?.posting_due;
  if (pd && pd.status === 'extracted' && typeof pd.value === 'string' && isValidISODate(pd.value)) {
    return { date: pd.value, source: 'contract' };
  }
  const created = new Date(run.created_at);
  const base = Number.isNaN(created.getTime()) ? todayISO() : todayISO(created);
  return { date: addDays(base, 14), source: 'default' };
}

function traceBase(step, agent, inHash) {
  return { step, agent, tool_calls: [], status: 'ok', attempts: 0, ms: 0, tokens: 0, in_hash: inHash, out_hash: null, cached: false };
}

async function withLLMRetry(run, { fn, maxAttempts = 3, baseDelayMs = 300, sleepFn = defaultSleep, jitter = () => Math.random(), clock = () => Date.now() }) {
  const delays = [];
  let lastErr = null;
  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    try {
      const out = await fn(attempt);
      return { out, attempts: attempt, delays };
    } catch (err) {
      lastErr = err;
      if (err && typeof err === 'object') { err.attempts = attempt; err.delays = [...delays]; }
      if (err instanceof BudgetExceededError) throw err;
      const retryable = err instanceof LLMError ? err.retryable : false;
      if (!retryable || attempt >= maxAttempts) break;
      const wait = baseDelayMs * 2 ** (attempt - 1) + Math.floor(jitter() * 100);
      delays.push(wait);
      await sleepFn(wait);
    }
  }
  throw lastErr;
}

/**
 * Run the pipeline on a run object. Resumable: steps in run.completed are skipped.
 * options: {llm, store, now, sleepFn, jitter, overrides, fetchImpl}
 */
export async function runPipeline(run, options = {}) {
  const {
    llm = null, store = null, now = () => Date.now(), sleepFn = defaultSleep,
    jitter = () => 0.5, maxRepairs = 2, overrides = {},
  } = options;
  const clock = now;
  const save = async () => { if (store) await store.save(run); };

  run.llm.enabled = Boolean(llm && llm.enabled !== false);
  if (run.llm.enabled && !llm.breaker) llm.breaker = new CircuitBreaker({ now: clock });

  const useLlm = run.llm.enabled;
  const pushTrace = (t) => { run.trace.push(t); return t; };

  const budgetTick = () => {
    run.budget.steps++;
    if (run.budget.steps > run.budget.max_steps) throw new BudgetExceededError('step budget exceeded');
  };

  try {
    // ---------- 1. normalize ----------
    if (!run.completed.normalize) {
      const t0 = clock();
      budgetTick();
      const tr = traceBase('normalize', 'STEWARD', await sha256Hex(run.doc.original_text));
      tr.tool_calls = ['normalize_document', 'sha256:document', 'detect_injection_flags'];
      const norm = normalizeDocument(run.doc.original_text);
      run.doc.normalized_text = norm.text;
      run.doc.map = norm.map;
      run.doc.normalized_sha256 = await sha256Hex(norm.text);
      run.injection_flags = detectInjections(run.doc.original_text, norm.text, norm);
      const key = await stepKey(run.run_id, 'normalize', run.doc.sha256);
      run.cache[key] = { normalized_sha256: run.doc.normalized_sha256, injection_flags: run.injection_flags.length };
      run.chain = await createChain({ runId: run.run_id, createdAt: run.created_at });
      await appendEntry(run.chain, { event: 'document.normalized', payload: { sha256: run.doc.sha256, normalized_sha256: run.doc.normalized_sha256, injection_flags: run.injection_flags.length }, timestamp: run.created_at });
      tr.ms = clock() - t0;
      tr.out_hash = run.doc.normalized_sha256;
      tr.detail = { injected_flags: run.injection_flags.length, chars: run.doc.original_text.length };
      pushTrace(tr);
      run.completed.normalize = true;
      await save();
    }

    const normText = run.doc.normalized_text ?? normalizeDocument(run.doc.original_text).text;
    run.doc.normalized_text = normText;

    // ---------- 2. intake ----------
    if (!run.completed.intake) {
      const t0 = clock();
      budgetTick();
      const tr = traceBase('intake', 'INTAKE', await sha256Hex(normText));
      tr.tool_calls = ['normalize_document', 'extract_rules(pattern 30+)', 'parse_money', 'parse_dates'];
      const stepCacheKey = await stepKey(run.run_id, 'intake', run.doc.normalized_sha256);
      let deal;
      if (run.cache[stepCacheKey]?.deal) {
        deal = JSON.parse(JSON.stringify(run.cache[stepCacheKey].deal));
        tr.cached = true;
        tr.status = 'cached';
      } else {
        const produceDeal = () => (overrides.extractDeal || extractDeal)(normText);
        deal = produceDeal();
        tr.attempts = 1;

        // optional LLM enrichment (BYOK) — wrapped in retries; failures fall back to deterministic result
        if (useLlm) {
          let llmNote = null;
          try {
            const prompt = buildIntakePrompt({ deal, document: run.doc.original_text });
            const { out, attempts, delays } = await withLLMRetry(run, {
              fn: async () => {
                run.llm.calls++;
                const res = await llm.complete({ system: prompt.system, user: prompt.user, maxTokens: 1400 });
                const tokens = res.usage?.total_tokens || 0;
                run.llm.tokens += tokens;
                run.budget.tokens += tokens;
                if (run.budget.tokens > run.budget.max_tokens) throw new BudgetExceededError('token budget exceeded');
                return res;
              },
              sleepFn, jitter, clock,
            });
            tr.tokens += out.usage?.total_tokens || 0;
            const parsed = safeParseJSON(out.text);
            const report = guardIntakeLLM(parsed, deal, normText);
            tr.tool_calls.push('llm_extract', `guard_verified:${report.applied.length}/${report.applied.length + report.rejected.length}`);
            llmNote = { attempts, delays, applied: report.applied, rejected: report.rejected, tokens: out.usage?.total_tokens || 0 };
            tr.attempts = attempts;
          } catch (err) {
            run.llm.failures++;
            tr.tool_calls.push('llm_extract:fallback');
            tr.attempts = err?.attempts || 1;
            llmNote = { error: err?.message || String(err), code: err?.code || 'llm_error', attempts: tr.attempts, delays: err?.delays || [], fallback: 'deterministic' };
            if (err instanceof BudgetExceededError) throw err;
          }
          tr.llm = llmNote;
        } else {
          tr.tool_calls.push('llm_extract:skipped(demo mode)');
        }

        // audit → repair loop (≤ maxRepairs)
        let auditResult = auditIntake(deal, normText);
        let repairs = 0;
        while (!auditResult.ok && repairs < maxRepairs) {
          repairs++;
          run.budget.repairs++;
          sanitizeDeal(deal, normText);
          auditResult = auditIntake(deal, normText);
        }
        run.audits.intake = auditResult;
        tr.tool_calls.push('auditor.verify_spans');
        if (!auditResult.ok) { tr.status = 'degraded'; }
        if (repairs > 0) tr.repairs = repairs;
        deal.__audit = { ok: auditResult.ok, issues: auditResult.issues.length };
        run.cache[stepCacheKey] = { deal };
      }
      run.deal = deal;
      await appendEntry(run.chain, { event: 'intake.committed', payload: deal, timestamp: new Date(clock()).toISOString() });
      tr.ms = clock() - t0;
      tr.out_hash = await hashObject(deal);
      pushTrace(tr);
      run.completed.intake = true;
      await save();
    }

    // ---------- 3. counsel ----------
    if (!run.completed.counsel) {
      const t0 = clock();
      budgetTick();
      const tr = traceBase('counsel', 'COUNSEL', await hashObject(run.deal));
      tr.tool_calls = ['rulebook_match(14 rules)', 'benchmark_lookup', 'build_redlines'];
      const stepCacheKey = await stepKey(run.run_id, 'counsel', await hashObject(run.deal));
      let counsel;
      if (run.cache[stepCacheKey]?.counsel) {
        counsel = JSON.parse(JSON.stringify(run.cache[stepCacheKey].counsel));
        tr.cached = true;
        tr.status = 'cached';
      } else {
        counsel = (overrides.evaluateRulebook || evaluateRulebook)(run.deal, normText);
        tr.attempts = 1;

        if (useLlm && counsel.findings.length) {
          let llmNote = null;
          try {
            const prompt = buildCounselPrompt({ findings: counsel.findings, negotiation: counsel.negotiation, document: run.doc.original_text });
            const { out, attempts, delays } = await withLLMRetry(run, {
              fn: async () => {
                run.llm.calls++;
                const res = await llm.complete({ system: prompt.system, user: prompt.user, maxTokens: 1400 });
                const tokens = res.usage?.total_tokens || 0;
                run.llm.tokens += tokens;
                run.budget.tokens += tokens;
                if (run.budget.tokens > run.budget.max_tokens) throw new BudgetExceededError('token budget exceeded');
                return res;
              },
              sleepFn, jitter, clock,
            });
            tr.tokens += out.usage?.total_tokens || 0;
            const parsed = safeParseJSON(out.text);
            const report = guardCounselLLM(parsed, counsel);
            tr.tool_calls.push('llm_redline_polish', `guard_verified:${report.applied.length}/${report.applied.length + report.rejected.length}`);
            llmNote = { attempts, delays, applied: report.applied, rejected: report.rejected, tokens: out.usage?.total_tokens || 0 };
            tr.attempts = attempts;
          } catch (err) {
            run.llm.failures++;
            tr.tool_calls.push('llm_redline_polish:fallback');
            tr.attempts = err?.attempts || 1;
            llmNote = { error: err?.message || String(err), code: err?.code || 'llm_error', attempts: tr.attempts, delays: err?.delays || [], fallback: 'deterministic' };
            if (err instanceof BudgetExceededError) throw err;
          }
          tr.llm = llmNote;
        } else if (!useLlm) {
          tr.tool_calls.push('llm_redline_polish:skipped(demo mode)');
        }

        let auditResult = auditCounsel(counsel, run.deal, normText);
        let repairs = 0;
        while (!auditResult.ok && repairs < maxRepairs) {
          repairs++;
          run.budget.repairs++;
          sanitizeCounsel(counsel, normText);
          auditResult = auditCounsel(counsel, run.deal, normText);
          if (!auditResult.ok && repairs >= maxRepairs) {
            // conservative fallback: keep only findings whose evidence verified and are overclaim-free
            counsel.findings = counsel.findings.filter((f) => f.redline_en && f.redline_ko && !/\[removed by Auditor\]/.test(f.why_en + f.why_ko + f.redline_en + f.redline_ko));
          }
        }
        run.audits.counsel = auditResult;
        tr.tool_calls.push('auditor.verify_spans', 'auditor.overclaim_check', 'auditor.coverage_check');
        if (!auditResult.ok) tr.status = 'degraded';
        if (repairs > 0) tr.repairs = repairs;
        run.cache[stepCacheKey] = { counsel };
      }
      run.findings = counsel.findings;
      run.negotiation = counsel.negotiation;
      run.counsel_meta = { checked_rules: counsel.checked_rules, coverage: counsel.coverage };
      await appendEntry(run.chain, { event: 'counsel.committed', payload: { rule_ids: (counsel.findings || []).map((f) => f.rule_id), negotiation: counsel.negotiation, checked_rules: counsel.checked_rules }, timestamp: new Date(clock()).toISOString() });
      tr.ms = clock() - t0;
      tr.out_hash = await hashObject(counsel);
      pushTrace(tr);
      run.completed.counsel = true;
      await save();
    }

    // ---------- 4. sentinel ----------
    if (!run.completed.sentinel) {
      const t0 = clock();
      budgetTick();
      const anchorInfo = resolveAnchor(run);
      if (!run.anchor_date) { run.anchor_date = anchorInfo.date; run.anchor_source = anchorInfo.source; }
      const tr = traceBase('sentinel', 'SENTINEL', await hashObject({ deal: run.deal, anchor: run.anchor_date }));
      tr.tool_calls = ['plan_obligations', 'check_contradictions', 'draft_followups', 'build_ics'];
      const stepCacheKey = await stepKey(run.run_id, 'sentinel', await hashObject({ deal: run.deal, findings: run.findings, anchor: run.anchor_date, tz: run.timezone }));
      let sentinel;
      if (run.cache[stepCacheKey]?.sentinel) {
        sentinel = JSON.parse(JSON.stringify(run.cache[stepCacheKey].sentinel));
        tr.cached = true;
        tr.status = 'cached';
      } else {
        sentinel = (overrides.runSentinel || runSentinel)({
          deal: run.deal, findings: run.findings, anchorDate: run.anchor_date,
          timezone: run.timezone, brandTimezone: run.brand_timezone, runId: run.run_id, now: new Date(run.created_at),
        });
        tr.attempts = 1;
        let auditResult = auditSentinel(sentinel, run.deal, normText);
        let repairs = 0;
        while (!auditResult.ok && repairs < maxRepairs) {
          repairs++;
          run.budget.repairs++;
          // conservative repair: drop malformed items, force drafts back to "draft"
          const seen = new Set();
          sentinel.timeline = (sentinel.timeline || []).filter((it) => isValidISODate(it.date) && !seen.has(it.id) && seen.add(it.id));
          sentinel.drafts = (sentinel.drafts || []).map((d) => ({ ...d, status: 'draft' }));
          auditResult = auditSentinel(sentinel, run.deal, normText);
        }
        run.audits.sentinel = auditResult;
        tr.tool_calls.push('auditor.schedule_check', 'auditor.draft_gate_check');
        if (!auditResult.ok) tr.status = 'degraded';
        if (repairs > 0) tr.repairs = repairs;
        run.cache[stepCacheKey] = { sentinel };
      }
      run.timeline = sentinel.timeline;
      run.contradictions = sentinel.contradictions;
      run.drafts = sentinel.drafts;
      run.ics = sentinel.ics;
      await appendEntry(run.chain, { event: 'sentinel.committed', payload: { timeline: sentinel.timeline.map((t) => [t.id, t.date]), contradictions: sentinel.contradictions.map((c) => c.code), drafts: sentinel.drafts.map((d) => [d.id, d.status]) }, timestamp: new Date(clock()).toISOString() });
      tr.ms = clock() - t0;
      tr.out_hash = await hashObject(sentinel);
      pushTrace(tr);
      run.completed.sentinel = true;
      await save();
    }

    // ---------- 5. ledger.seal ----------
    if (!run.completed.seal) {
      const t0 = clock();
      budgetTick();
      const tr = traceBase('ledger.seal', 'LEDGER', await hashObject({ deal: run.deal, findings: run.findings, timeline: run.timeline, drafts: run.drafts }));
      tr.tool_calls = ['sha256_chain', 'build_bundle', 'verify_chain'];
      await appendEntry(run.chain, { event: 'bundle.sealed', payload: { findings: run.findings.length, timeline: run.timeline.length, drafts: run.drafts.map((d) => [d.id, d.status]), injection_flags: run.injection_flags.length }, timestamp: new Date(clock()).toISOString() });
      const verification = await verifyChain(run.chain);
      tr.tool_calls.push(`verify_chain:${verification.ok ? 'ok' : 'FAILED'}`);
      run.bundle = await buildBundle(run);
      run.bundle.chain = run.chain;
      run.audits.seal = { ok: verification.ok, issues: verification.ok ? [] : [{ step: 'seal', issue: verification.reason, path: `chain[${verification.brokenAt}]` }] };
      if (!verification.ok) tr.status = 'degraded';
      tr.attempts = 1;
      tr.ms = clock() - t0;
      tr.out_hash = run.chain[run.chain.length - 1]?.hash || null;
      tr.detail = { entries: run.chain.length };
      pushTrace(tr);
      run.completed.seal = true;
      await save();
    }

    run.status = 'done';
    if (store) await store.save(run);
    return run;
  } catch (err) {
    if (err instanceof BudgetExceededError) {
      run.status = 'budget_exhausted';
      run.error = err.message;
      pushTrace({ ...traceBase('budget', 'STEWARD', null), status: 'stopped', error: err.message, ms: 0, attempts: 1 });
      if (store) await store.save(run);
      return run;
    }
    run.status = 'failed';
    run.error = err?.message || String(err);
    pushTrace({ ...traceBase('error', 'STEWARD', null), status: 'failed', error: run.error, ms: 0, attempts: 1 });
    if (store) await store.save(run);
    return run;
  }
}

/** Approve a draft (human gate). Appends a ledger entry and re-seals the bundle. Never sends anything. */
export async function approveDraftInRun(run, draftId, { now = () => Date.now(), store = null } = {}) {
  const d = approveDraft(run.drafts, draftId, new Date(now()).toISOString());
  if (!d) return null;
  await appendEntry(run.chain, { event: 'draft.approved', payload: { draft_id: draftId, subject: d.subject }, timestamp: new Date(now()).toISOString() });
  for (const t of run.trace) {
    if (t.step === 'ledger.seal' && Array.isArray(t.tool_calls)) {
      // trace reflects what actually ran; approval is recorded in the chain, not by rewriting seal history
    }
  }
  run.bundle = await buildBundle(run);
  run.bundle.chain = run.chain;
  if (store) await store.save(run);
  return d;
}

/** Convenience: create + run in one call (used by tests, CLI, E2E harness). */
export async function runDeal({ text, anchorDate = null, timezone = 'Asia/Seoul', brandTimezone = 'America/New_York', runId, createdAt, llm = null, store = null, now, sleepFn, jitter, overrides }) {
  const run = await createRun({ text, anchorDate, timezone, brandTimezone, runId, createdAt });
  return runPipeline(run, { llm, store, now, sleepFn, jitter, overrides });
}

export { STEP_ORDER, verifyEvidenceList, canonicalJSON };
