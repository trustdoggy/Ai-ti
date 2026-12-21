// Fineprint llm/guard.js — validate and merge LLM output only when it survives deterministic checks.
// Anything the guard cannot verify (quote not in document, overclaim, wrong type) is discarded.

import { findQuoteSpan, normalizeQuote } from '../core/text.js';
import { parseDateWithYear, isValidISODate } from '../core/dates.js';
import { OVERCLAIM_RE } from '../agents/auditor.js';
import { parseMoney } from '../agents/intake.js';

export function safeParseJSON(text) {
  if (typeof text !== 'string') throw new Error('LLM output is not text');
  let s = text.trim();
  const fence = s.match(/```(?:json)?\s*([\s\S]*?)```/i);
  if (fence) s = fence[1].trim();
  try {
    return JSON.parse(s);
  } catch {
    const first = s.indexOf('{');
    const last = s.lastIndexOf('}');
    if (first >= 0 && last > first) return JSON.parse(s.slice(first, last + 1));
    throw new Error('LLM output was not valid JSON');
  }
}

const ALLOWED_INTAKE_PATHS = new Set([
  'parties.brand', 'parties.creator', 'compensation.fee', 'compensation.commission_pct', 'compensation.affiliate_code',
  'payment_terms.net_days', 'payment_terms.trigger', 'deadlines.posting_due', 'deadlines.draft_due', 'deadlines.approval_sla_days',
  'deadlines.revisions', 'usage_rights.term', 'usage_rights.channels', 'exclusivity.term', 'exclusivity.category', 'disclosure',
  'termination.kill_fee_pct', 'renewal', 'governing.late_fee_pct', 'governing.governing_law',
]);

function setPath(obj, path, value) {
  const parts = path.split('.');
  let cur = obj;
  for (let i = 0; i < parts.length - 1; i++) {
    if (!cur[parts[i]] || typeof cur[parts[i]] !== 'object') return false;
    cur = cur[parts[i]];
  }
  if (!cur || !(parts[parts.length - 1] in cur)) return false;
  cur[parts[parts.length - 1]] = value;
  return true;
}

function coerceValue(path, value) {
  if (value == null) return { ok: false };
  if (path === 'compensation.fee') {
    if (typeof value === 'object' && typeof value.amount === 'number') return { ok: true, value: { amount: value.amount, currency: value.currency || 'USD' } };
    if (typeof value === 'string') { const m = parseMoney(value); if (m) return { ok: true, value: m }; }
    return { ok: false };
  }
  if (path === 'payment_terms.net_days' || path === 'compensation.commission_pct' || path === 'termination.kill_fee_pct' || path === 'governing.late_fee_pct') {
    const n = typeof value === 'number' ? value : Number(value);
    if (!Number.isFinite(n) || n < 0 || n > 1000) return { ok: false };
    return { ok: true, value: n };
  }
  if (path === 'deadlines.posting_due' || path === 'deadlines.draft_due') {
    const iso = typeof value === 'string' && isValidISODate(value) ? value : parseDateWithYear(String(value), 2027);
    return iso ? { ok: true, value: iso } : { ok: false };
  }
  if (path === 'usage_rights.term' || path === 'exclusivity.term') {
    if (value && typeof value === 'object' && ['perpetual', 'months', 'days', 'years', 'none'].includes(value.kind)) return { ok: true, value };
    return { ok: false };
  }
  if (path === 'deadlines.approval_sla_days') {
    if (value && typeof value === 'object' && typeof value.days === 'number') return { ok: true, value: { days: value.days, unit: value.unit === 'business' ? 'business' : 'calendar' } };
    if (typeof value === 'number') return { ok: true, value: { days: value, unit: 'business' } };
    return { ok: false };
  }
  if (path === 'deadlines.revisions') {
    if (value && typeof value === 'object' && (value.kind === 'unlimited' || (value.kind === 'limited' && typeof value.rounds === 'number'))) return { ok: true, value };
    return { ok: false };
  }
  if (['parties.brand', 'parties.creator', 'payment_terms.trigger', 'usage_rights.channels', 'exclusivity.category', 'disclosure', 'renewal', 'governing.governing_law', 'compensation.affiliate_code'].includes(path)) {
    if (typeof value !== 'string' || !value.trim() || value.length > 300) return { ok: false };
    return { ok: true, value: value.trim() };
  }
  return { ok: false };
}

/** Merge LLM-proposed fields only when the quote exists verbatim in the normalized document. */
export function guardIntakeLLM(parsed, deal, normText) {
  const report = { applied: [], rejected: [] };
  if (!parsed || typeof parsed !== 'object' || !parsed.fields || typeof parsed.fields !== 'object' || Array.isArray(parsed.fields)) {
    report.rejected.push({ reason: 'no_fields_object' });
    return report;
  }
  for (const [path, item] of Object.entries(parsed.fields)) {
    if (!ALLOWED_INTAKE_PATHS.has(path) || !item || typeof item !== 'object') { report.rejected.push({ path, reason: 'path_not_allowed' }); continue; }
    if (typeof item.quote !== 'string' || !item.quote.trim()) { report.rejected.push({ path, reason: 'no_quote' }); continue; }
    const span = findQuoteSpan(normText, item.quote);
    if (!span) { report.rejected.push({ path, reason: 'quote_not_found' }); continue; }
    const coerced = coerceValue(path, item.value);
    if (!coerced.ok) { report.rejected.push({ path, reason: 'bad_value' }); continue; }
    const existing = path.split('.').reduce((cur, k) => (cur == null ? null : cur[k]), deal);
    if (!existing) { report.rejected.push({ path, reason: 'field_missing' }); continue; }
    // Never overwrite a field that is already extracted with high confidence.
    if (existing.status === 'extracted' && existing.confidence >= 0.8) { report.rejected.push({ path, reason: 'already_high_confidence' }); continue; }
    const quote = normText.slice(span.start, span.end);
    const updated = { value: coerced.value, status: 'extracted', confidence: 0.72, evidence: [{ quote, start: span.start, end: span.end }], source: 'llm' };
    setPath(deal, path, updated);
    report.applied.push(path);
  }
  return report;
}

/** Merge LLM redline wording only when it keeps numbers and makes no legal overclaim. */
export function guardCounselLLM(parsed, counsel) {
  const report = { applied: [], rejected: [] };
  if (!parsed || typeof parsed !== 'object') { report.rejected.push({ reason: 'not_object' }); return report; }
  const numbersOf = (s) => (String(s).match(/\d+(?:\.\d+)?/g) || []).sort().join(',');
  const redlines = parsed.redlines && typeof parsed.redlines === 'object' ? parsed.redlines : {};
  for (const f of counsel.findings || []) {
    const cand = redlines[f.rule_id];
    if (!cand) continue;
    const en = typeof cand.redline_en === 'string' ? cand.redline_en.trim() : '';
    const ko = typeof cand.redline_ko === 'string' ? cand.redline_ko.trim() : '';
    if (!en || !ko || en.length > 500 || ko.length > 500) { report.rejected.push({ rule_id: f.rule_id, reason: 'length' }); continue; }
    if (OVERCLAIM_RE.test(en) || OVERCLAIM_RE.test(ko)) { report.rejected.push({ rule_id: f.rule_id, reason: 'overclaim' }); continue; }
    if (numbersOf(en) !== numbersOf(f.redline_en) || numbersOf(ko) !== numbersOf(f.redline_ko)) { report.rejected.push({ rule_id: f.rule_id, reason: 'numbers_changed' }); continue; }
    f.redline_en = en;
    f.redline_ko = ko;
    f.source = (f.source ? f.source + ' ' : '') + '(wording polished by LLM; numbers fixed by code)';
    report.applied.push(f.rule_id);
  }
  if (parsed.negotiation && typeof parsed.negotiation === 'object') {
    for (const k of ['must_have', 'tradeable', 'walk_away', 'must_have_ko', 'tradeable_ko', 'walk_away_ko']) {
      const v = parsed.negotiation[k];
      if (typeof v !== 'string' || !v.trim() || v.length > 400) continue;
      if (OVERCLAIM_RE.test(v)) { report.rejected.push({ key: `negotiation.${k}`, reason: 'overclaim' }); continue; }
      counsel.negotiation[k] = v.trim();
      report.applied.push(`negotiation.${k}`);
    }
  }
  return report;
}

export { normalizeQuote };
