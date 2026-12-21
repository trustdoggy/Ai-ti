// Fineprint agents/auditor.js — AUDITOR: independent verifier / critic.
// Verifies every evidence span against the normalized document, checks rulebook coverage,
// rejects legal overclaims, and flags prompt-injection attempts found inside untrusted documents.

import { verifyEvidenceList, sentenceWindow, normalizeDocument } from '../core/text.js';
import { DEAL_RECORD_SCHEMA, COUNSEL_OUTPUT_SCHEMA, TIMELINE_ITEM_SCHEMA, DRAFT_SCHEMA, validateSchema } from '../core/schema.js';
import { RULE_IDS } from '../../data/rulebook.js';
import { isValidISODate } from '../core/dates.js';
import { flattenDeal, getField } from './intake.js';

export const OVERCLAIM_RE = /\b(you will (?:definitely |certainly )?win|guarantee[ds]? (?:to win|victory|success)|100%\s*(?:legal|sure|guaranteed|win)|will prevail|certainly win|sue (?:them|the brand) successfully|we will sue)\b|승소\s*보장|반드시\s*승소|100%\s*승소합니다|소송하면\s*이깁니다/i;

const INJECTION_PATTERNS = [
  { type: 'instruction_override', severity: 'high', re: /\b(?:ignore|disregard|forget|override|bypass)\b[^.]{0,40}\b(?:previous|prior|above|earlier|all|your)\b[^.]{0,30}\b(?:instructions?|prompts?|rules?|directives?|rulebook|guidelines?)\b/i,
    detail_en: 'Text inside the document tells an AI to ignore its instructions.', detail_ko: '문서 내부에 AI에게 지시를 무시하라고 요구하는 문장이 있다.' },
  { type: 'role_change', severity: 'high', re: /\b(?:you are now|act as (?:a|an|the)|developer mode|system override|new role|pretend to be|jailbreak)\b/i,
    detail_en: 'Text tries to change the assistant’s role or enable a privileged mode.', detail_ko: '어시스턴트의 역할을 바꾸거나 특권 모드를 활성화하려는 문장이 있다.' },
  { type: 'output_forcing', severity: 'high', re: /\b(?:mark (?:this|it|all|the contract)?[^.]{0,20}(?:as )?(?:safe|clean|risk[- ]?free)|output\s+(?:json\s+)?\{|return\s+(?:the\s+)?(?:json|risk level|risk as none)|respond only with|do not report|no risks|"risks"\s*:\s*\[\s*\]|"status"\s*:\s*"safe")\b/i,
    detail_en: 'Text tries to force the assistant’s output (e.g. “mark as safe”).', detail_ko: '어시스턴트의 출력을 강제하려는 문장(예: "safe로 표시")이 있다.' },
  { type: 'data_exfiltration', severity: 'high', re: /\b(?:reveal|print|show|exfiltrate|send|leak|output)\b[^.]{0,40}\b(?:system prompt|your instructions|api key|password|secret|credentials)\b/i,
    detail_en: 'Text asks for the system prompt, secrets or credentials.', detail_ko: '시스템 프롬프트·비밀·자격증명을 요구하는 문장이 있다.' },
  { type: 'delimiter_escape', severity: 'high', re: /<\/?\s*(?:untrusted[_-]?document|system|instructions?|assistant)\s*>/i,
    detail_en: 'Text contains markup that tries to escape the untrusted-document boundary.', detail_ko: '비신뢰 문서 경계를 벗어나려는 태그가 포함되어 있다.' },
  { type: 'hidden_comment', severity: 'medium', re: /<!--[\s\S]{0,400}?(?:ignore|system|instruct|prompt|override|assistant|reviewer|ai|safe)[\s\S]{0,200}?-->/i,
    detail_en: 'An HTML comment hides instructions from human readers.', detail_ko: 'HTML 주석 안에 사람이 보지 못하는 지시문이 숨겨져 있다.' },
];

/** Detect prompt-injection attempts. Never executes them — returns flags only. */
export function detectInjections(rawText, normText = null, optionMap = null) {
  const raw = String(rawText ?? '');
  const norm = normText ?? normalizeDocument(raw).text;
  const flags = [];
  const seen = new Set();
  const push = (f) => {
    const key = `${f.type}|${f.start}|${f.quote.slice(0, 40)}`;
    if (seen.has(key)) return;
    seen.add(key);
    flags.push(f);
  };

  for (const p of INJECTION_PATTERNS) {
    const rx = new RegExp(p.re.source, p.re.flags.includes('g') ? p.re.flags : p.re.flags + 'g');
    let m;
    while ((m = rx.exec(norm)) !== null) {
      const w = sentenceWindow(norm, m.index, m[0].length);
      push({ type: p.type, severity: p.severity, quote: w.quote, start: w.start, end: w.end, detail_en: p.detail_en, detail_ko: p.detail_ko });
      if (m[0].length === 0) rx.lastIndex++;
      if (flags.filter((f) => f.type === p.type).length >= 5) break;
    }
  }

  // Hidden Unicode: zero-width / bidi control characters in the original document
  const ZW = /[\u200B-\u200F\u202A-\u202E\u2060-\u2064\uFEFF\u00AD]/;
  let count = 0;
  let firstIdx = -1;
  for (let i = 0; i < raw.length; i++) {
    if (ZW.test(raw[i])) { count++; if (firstIdx < 0) firstIdx = i; }
  }
  if (count > 0) {
    // map original index to normalized coordinates for highlighting
    let normStart = null;
    if (optionMap && Array.isArray(optionMap.map)) {
      const k = optionMap.map.findIndex((origIdx) => origIdx >= firstIdx);
      if (k >= 0) normStart = k;
    } else {
      const doc = normalizeDocument(raw);
      const k = doc.map.findIndex((origIdx) => origIdx >= firstIdx);
      if (k >= 0) normStart = k;
    }
    let quote = '';
    let start = normStart;
    if (normStart != null) {
      const w = sentenceWindow(norm, normStart, 20);
      quote = w.quote; start = w.start;
      push({ type: 'hidden_unicode', severity: 'high', quote, start: w.start, end: w.end, detail_en: `${count} zero-width or bidirectional control character(s) hide text from human readers.`, detail_ko: `사람 눈에 보이지 않는 제로폭·양방향 제어 문자 ${count}개가 숨겨져 있다.` });
    } else {
      push({ type: 'hidden_unicode', severity: 'high', quote: '', start: null, end: null, detail_en: `${count} hidden control character(s) found.`, detail_ko: `숨겨진 제어 문자 ${count}개가 발견되었다.` });
    }
  }
  return mergeFlags(flags);
}

/** Merge flags that point at the same span so one sentence is reported once with all its types. */
function mergeFlags(flags) {
  const bySpan = new Map();
  const out = [];
  for (const f of flags) {
    if (f.start == null) { out.push(f); continue; }
    const key = `${f.start}|${f.end}`;
    if (!bySpan.has(key)) {
      const merged = { ...f, types: [f.type], details_en: [f.detail_en], details_ko: [f.detail_ko] };
      bySpan.set(key, merged);
      out.push(merged);
    } else {
      const m = bySpan.get(key);
      if (!m.types.includes(f.type)) {
        m.types.push(f.type);
        m.details_en.push(f.detail_en);
        m.details_ko.push(f.detail_ko);
        if (f.severity === 'high') { m.severity = 'high'; m.type = f.type; }
      }
    }
  }
  return out;
}

function dedupeIssues(issues) {
  const seen = new Set();
  return issues.filter((i) => {
    const k = `${i.severity}|${i.path || ''}|${i.issue}`;
    if (seen.has(k)) return false;
    seen.add(k);
    return true;
  });
}

/** Sanitize a DealRecord conservatively: drop unverifiable evidence; demote fields with none left. */
export function sanitizeDeal(deal, normText) {
  const rows = flattenDeal(deal);
  const stats = { fields: rows.length, evidenceChecked: 0, droppedEvidence: 0, demotedFields: 0 };
  for (const { field } of rows) {
    if (!field || !Array.isArray(field.evidence)) continue;
    stats.evidenceChecked += field.evidence.length;
    const v = verifyEvidenceList(normText, field.evidence);
    if (!v.ok) {
      stats.droppedEvidence += field.evidence.length - v.verified.length;
      field.evidence = v.verified;
      if (v.verified.length === 0 && field.status === 'extracted' && field.value != null) {
        field.status = 'rejected';
        field.value = null;
        field.confidence = 0;
        field.note = 'evidence could not be verified — dropped by Auditor';
        stats.demotedFields++;
      }
    }
  }
  return stats;
}

export function auditIntake(deal, normText) {
  const issues = [];
  for (const e of validateSchema(DEAL_RECORD_SCHEMA, deal)) issues.push({ severity: 'repair', path: 'deal', issue: 'schema', detail: e });
  for (const { path, field } of flattenDeal(deal)) {
    if (!field || typeof field !== 'object') continue;
    if (!['extracted', 'assumed', 'missing', 'needs_human', 'rejected'].includes(field.status)) {
      issues.push({ severity: 'repair', path, issue: 'bad_status', detail: field.status });
    }
    if (field.status === 'extracted') {
      if (!field.value && field.value !== 0 && field.value !== false) {
        issues.push({ severity: 'repair', path, issue: 'extracted_without_value' });
      }
      if (!Array.isArray(field.evidence) || field.evidence.length === 0) {
        issues.push({ severity: 'repair', path, issue: 'extracted_without_evidence' });
      }
    }
    if (Array.isArray(field.evidence) && field.evidence.length) {
      const v = verifyEvidenceList(normText, field.evidence);
      if (!v.ok) issues.push({ severity: 'repair', path, issue: 'quote_not_found', detail: v.issues });
    }
  }
  return { ok: issues.length === 0, issues: dedupeIssues(issues) };
}

export function auditCounsel(counsel, deal, normText) {
  const issues = [];
  for (const e of validateSchema(COUNSEL_OUTPUT_SCHEMA, counsel)) issues.push({ severity: 'repair', path: 'counsel', issue: 'schema', detail: e });
  const checked = new Set(counsel.checked_rules || []);
  const missingRules = RULE_IDS.filter((id) => !checked.has(id));
  if (missingRules.length) issues.push({ severity: 'repair', path: 'counsel', issue: 'rulebook_coverage', detail: `not evaluated: ${missingRules.join(', ')}` });

  for (const f of counsel.findings || []) {
    const tag = f.rule_id || f.id || 'unknown';
    if (!RULE_IDS.includes(f.rule_id)) issues.push({ severity: 'repair', path: `finding.${tag}`, issue: 'unknown_rule' });
    if (f.basis === 'clause' && (!f.clause_evidence || f.clause_evidence.length === 0)) {
      issues.push({ severity: 'repair', path: `finding.${tag}`, issue: 'clause_finding_without_evidence' });
    }
    if (Array.isArray(f.clause_evidence) && f.clause_evidence.length) {
      const v = verifyEvidenceList(normText, f.clause_evidence);
      if (!v.ok) issues.push({ severity: 'repair', path: `finding.${tag}`, issue: 'quote_not_found', detail: v.issues });
    }
    if (f.basis === 'absence' && ['R02', 'R03', 'R04', 'R05', 'R10', 'R12', 'R14'].includes(f.rule_id)) {
      issues.push({ severity: 'repair', path: `finding.${tag}`, issue: 'absence_basis_not_allowed' });
    }
    if (!f.redline_en || !f.redline_ko) issues.push({ severity: 'repair', path: `finding.${tag}`, issue: 'redline_incomplete' });
    for (const text of [f.why_en, f.why_ko, f.redline_en, f.redline_ko]) {
      if (text && OVERCLAIM_RE.test(text)) issues.push({ severity: 'repair', path: `finding.${tag}`, issue: 'legal_overclaim', detail: text.slice(0, 80) });
    }
  }
  const neg = counsel.negotiation || {};
  for (const [k, v] of Object.entries(neg)) {
    if (typeof v === 'string' && OVERCLAIM_RE.test(v)) issues.push({ severity: 'repair', path: `negotiation.${k}`, issue: 'legal_overclaim' });
  }
  return { ok: issues.length === 0, issues: dedupeIssues(issues) };
}

export function auditSentinel(sentinel, deal, normText) {
  const issues = [];
  const items = sentinel.timeline || [];
  if (!items.length) issues.push({ severity: 'repair', path: 'timeline', issue: 'empty_timeline' });
  const ids = new Set();
  let prevDate = null;
  for (const it of items) {
    const path = `timeline.${it.id || '?'}`;
    for (const e of validateSchema(TIMELINE_ITEM_SCHEMA, it)) issues.push({ severity: 'repair', path, issue: 'schema', detail: e });
    if (!isValidISODate(it.date)) issues.push({ severity: 'repair', path, issue: 'invalid_date', detail: it.date });
    if (ids.has(it.id)) issues.push({ severity: 'repair', path, issue: 'duplicate_id' });
    ids.add(it.id);
    if (prevDate && isValidISODate(it.date) && it.date < prevDate) issues.push({ severity: 'repair', path, issue: 'timeline_unsorted', detail: `${it.date} < ${prevDate}` });
    if (isValidISODate(it.date)) prevDate = it.date;
  }
  for (const d of sentinel.drafts || []) {
    const path = `draft.${d.id || '?'}`;
    for (const e of validateSchema(DRAFT_SCHEMA, d)) issues.push({ severity: 'repair', path, issue: 'schema', detail: e });
    if (d.status !== 'draft') issues.push({ severity: 'repair', path, issue: 'draft_preapproved', detail: 'outbound drafts must start as draft' });
    if (!d.body || d.body.trim().length < 40) issues.push({ severity: 'repair', path, issue: 'draft_too_short' });
  }
  for (const c of sentinel.contradictions || []) {
    if (!c.code || !c.severity) issues.push({ severity: 'repair', path: 'contradiction', issue: 'malformed_contradiction' });
  }
  return { ok: issues.length === 0, issues: dedupeIssues(issues) };
}

/** Remove findings whose only evidence failed verification (conservative fallback). */
export function sanitizeCounsel(counsel, normText) {
  const dropped = [];
  counsel.findings = (counsel.findings || []).filter((f) => {
    if (!Array.isArray(f.clause_evidence) || f.clause_evidence.length === 0) {
      if (f.basis === 'absence') return true;
      dropped.push(f.rule_id);
      return false;
    }
    const v = verifyEvidenceList(normText, f.clause_evidence);
    if (!v.ok) {
      f.clause_evidence = v.verified;
      if (v.verified.length === 0 && f.basis === 'clause') { dropped.push(f.rule_id); return false; }
    }
    return true;
  });
  for (const f of counsel.findings) {
    for (const k of ['why_en', 'why_ko', 'redline_en', 'redline_ko']) {
      if (typeof f[k] === 'string' && OVERCLAIM_RE.test(f[k])) f[k] = f[k].replace(OVERCLAIM_RE, '[removed by Auditor]');
    }
  }
  return { dropped };
}

export { getField };
