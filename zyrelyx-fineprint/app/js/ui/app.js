// Fineprint ui/app.js — dependency-free SPA controller (Desk, Trace, Brief, Findings, Timeline, Evidence, Settings).
import { SAMPLES, sampleById } from '../../data/samples.js';
import { runPipeline, createRun, approveDraftInRun, resolveAnchor } from '../core/orchestrator.js';
import { createLLMClient } from '../llm/client.js';
import { buildBundle, buildEvidencePackMarkdown, verifyChain, tamperChain } from '../agents/ledger.js';
import { flattenDeal } from '../agents/intake.js';
import { formatDateLong, formatDateKo, isValidISODate } from '../core/dates.js';
import { escapeHtml, shortHash } from '../core/text.js';
import { RULEBOOK } from '../../data/rulebook.js';
import { makeT, FIELD_LABELS } from './i18n.js';

const RUN_KEY = 'fineprint.run.v1';
const SETTINGS_KEY = 'fineprint.settings.v1';
const KEY_SESSION = 'fineprint.llm.key';

const root = document.getElementById('app');
const defaultSettings = {
  lang: 'en', mode: 'demo', baseUrl: 'https://generativelanguage.googleapis.com/v1beta/openai', model: 'gemini-2.0-flash',
  tz: 'Asia/Seoul', brandTz: 'America/New_York',
};

const state = {
  view: 'desk',
  lang: 'en',
  settings: { ...defaultSettings },
  draftText: '',
  sampleId: null,
  anchorDate: '',
  run: null,
  savedRun: null,
  running: false,
  highlightSpans: null,
  drawerOpen: false,
  verifyResult: null,
  tampered: false,
  pendingScroll: false,
  scrollTop: false,
  error: null,
};

const esc = escapeHtml;

function loadSettings() {
  try {
    const raw = localStorage.getItem(SETTINGS_KEY);
    if (raw) state.settings = { ...defaultSettings, ...JSON.parse(raw) };
  } catch { /* ignore */ }
  state.lang = state.settings.lang || 'en';
}
function loadSavedRun() {
  try {
    const raw = localStorage.getItem(RUN_KEY);
    if (raw) state.savedRun = JSON.parse(raw);
  } catch { state.savedRun = null; }
}
function persistSettings() {
  try { localStorage.setItem(SETTINGS_KEY, JSON.stringify(state.settings)); } catch { /* ignore */ }
}
const browserStore = {
  save: async (run) => {
    try { localStorage.setItem(RUN_KEY, JSON.stringify({ ...run, cache: {} })); } catch { /* quota */ }
    state.savedRun = run;
  },
};

const T = () => makeT(state.lang);
const isKo = () => state.lang === 'ko';

function showToast(msg) {
  let el = document.getElementById('toast');
  if (!el) { el = document.createElement('div'); el.id = 'toast'; document.body.appendChild(el); }
  el.textContent = msg;
  el.classList.add('show');
  clearTimeout(showToast._t);
  showToast._t = setTimeout(() => el.classList.remove('show'), 2200);
}

function fieldLabel(path) {
  return (FIELD_LABELS[state.lang] || FIELD_LABELS.en)[path] || path;
}

function money(m) {
  if (!m || typeof m !== 'object') return '';
  const cur = m.currency || 'USD';
  const sym = cur === 'USD' ? '$' : cur === 'KRW' ? '₩' : cur === 'EUR' ? '€' : cur === 'GBP' ? '£' : cur + ' ';
  return `${sym}${Number(m.amount).toLocaleString('en-US')} ${cur === 'USD' || cur === 'KRW' || cur === 'EUR' || cur === 'GBP' ? '' : cur}`.trim();
}

function fmtDate(iso) {
  return isKo() ? formatDateKo(iso) : formatDateLong(iso);
}

function formatValue(field, path) {
  if (!field) return '—';
  const v = field.value;
  if (v === null || v === undefined) return '—';
  if (path === 'compensation.fee') return money(v);
  if (path === 'payment_terms.net_days') return `net-${v}`;
  if (path === 'compensation.commission_pct') return `${v}%`;
  if (path === 'termination.kill_fee_pct') return `${v}%`;
  if (path === 'governing.late_fee_pct') return `${v}% ${isKo() ? '/ 월' : '/ month'}`;
  if (path === 'deadlines.approval_sla_days' && typeof v === 'object') return `${v.days} ${v.unit === 'business' ? (isKo() ? '영업일' : 'business days') : (isKo() ? '일' : 'days')}`;
  if (path === 'deadlines.revisions' && typeof v === 'object') {
    if (v.kind === 'unlimited') return isKo() ? '무제한' : 'Unlimited';
    return isKo() ? `${v.rounds}회` : `${v.rounds} round(s)`;
  }
  if (path === 'usage_rights.term' || path === 'exclusivity.term') {
    if (v.kind === 'perpetual') return isKo() ? '영구(perpetual)' : 'Perpetual';
    if (v.kind === 'months') return (isKo() ? `${v.months}개월` : `${v.months} months`) + (v.raw ? ` (${v.raw})` : '');
    if (v.kind === 'days') return isKo() ? `${v.days}일` : `${v.days} days`;
    if (v.kind === 'none') return isKo() ? '없음' : 'None';
    if (v.kind === 'relative') return `${isKo() ? '게시 후 ' : 'within '}${v.days} ${v.unit === 'business' ? (isKo() ? '영업일' : 'business days') : (isKo() ? '일' : 'days')} ${isKo() ? '이내' : ''}`;
  }
  if ((path === 'deadlines.posting_due' || path === 'deadlines.draft_due') && typeof v === 'string' && isValidISODate(v)) return fmtDate(v);
  if ((path === 'deadlines.posting_due' || path === 'deadlines.draft_due') && typeof v === 'object' && v.kind === 'relative') {
    return `${isKo() ? '기준일로부터 ' : 'within '}${v.days} ${v.unit === 'business' ? (isKo() ? '영업일' : 'business days') : (isKo() ? '일' : 'days')} (${v.anchor})`;
  }
  if (Array.isArray(v)) {
    if (path === 'deliverables') return v.map((d) => `${d.quantity || 1} × ${d.platform} ${d.format || 'post'}`).join(', ');
    return v.join(', ');
  }
  if (typeof v === 'boolean') {
    if (v === true) return isKo() ? '허용' : 'Permitted';
    return isKo() ? '제한' : 'Restricted';
  }
  if (typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v)) return fmtDate(v);
  return String(v);
}

function citeChip(ev, label) {
  const q = label || ev.quote;
  const short = q.length > 70 ? q.slice(0, 67) + '…' : q;
  return `<button class="cite" data-action="show-span" data-spans="${esc(JSON.stringify([{ start: ev.start, end: ev.end }]))}" title="${esc(q)}">❝ ${esc(short)}</button>`;
}

// ---------------------------------------------------------------- views

function renderDesk() {
  const t = T();
  const resume = state.savedRun && !state.run ? `<div class="banner resume-banner" data-testid="resume-banner"><div><strong>${esc(t('desk.resumeHint'))}</strong></div><button class="btn secondary" data-action="resume" data-testid="resume-btn">↻ ${esc(t('desk.resume'))}</button></div>` : '';
  const sampleCards = SAMPLES.map((s) => `<button class="sample-card ${state.sampleId === s.id ? 'active' : ''}" data-action="sample" data-id="${s.id}" data-testid="sample-${s.id}"><span class="sample-title">${esc(isKo() ? s.title_ko : s.title_en)}</span><span class="sample-meta">${esc(s.id)}</span></button>`).join('');
  const tzs = ['Asia/Seoul', 'America/New_York', 'America/Los_Angeles', 'Europe/London', 'Asia/Tokyo', 'UTC'];
  const tzOpts = (sel) => tzs.map((z) => `<option value="${z}" ${z === sel ? 'selected' : ''}>${z}</option>`).join('');
  return `
  <section class="view desk-view" data-testid="desk-view">
    <div class="hero">
      <div class="kicker">${esc(t('desk.kicker'))}</div>
      <h1>${esc(t('desk.title'))}</h1>
      <p class="subtitle">${esc(t('desk.subtitle'))}</p>
    </div>
    <div class="grid desk-grid">
      <div class="card">
        <label class="label" for="doc-textarea">${esc(t('desk.samples'))}</label>
        <div class="samples">${sampleCards}</div>
        <label class="label" for="doc-textarea">Contract text</label>
        <textarea id="doc-textarea" data-testid="doc-textarea" data-field="draftText" placeholder="${esc(t('desk.placeholder'))}" spellcheck="false">${esc(state.draftText)}</textarea>
        <div class="row">
          <div class="field">
            <label class="label" for="anchor-input">${esc(t('desk.anchor'))}</label>
            <input id="anchor-input" data-testid="anchor-input" type="date" data-field="anchorDate" value="${esc(state.anchorDate)}" />
            <div class="hint">${esc(t('desk.anchorHint'))}</div>
          </div>
          <div class="field">
            <label class="label">${esc(t('desk.tzCreator'))}</label>
            <select data-setting="tz">${tzOpts(state.settings.tz)}</select>
          </div>
          <div class="field">
            <label class="label">${esc(t('desk.tzBrand'))}</label>
            <select data-setting="brandTz">${tzOpts(state.settings.brandTz)}</select>
          </div>
        </div>
        <div class="run-row">
          <button class="btn primary big" data-action="run" data-testid="run-btn" ${state.running ? 'disabled' : ''}>${state.running ? '⏳ ' + esc(t('desk.running')) : '▶ ' + esc(t('desk.run'))}</button>
          <span class="privacy">🔒 ${esc(t('desk.privacy'))}</span>
        </div>
        ${state.error ? `<div class="error-box">${esc(state.error)}</div>` : ''}
      </div>
      <aside class="card side">
        ${resume}
        <h3>${isKo() ? '파이프라인' : 'Pipeline'}</h3>
        <ol class="pipeline">
          <li><span class="dot" style="background:var(--agent-intake)"></span><b>INTAKE</b> — ${isKo() ? '계약 구조화 · 필드별 원문 인용' : 'Deal structuring · cited for every field'}</li>
          <li><span class="dot" style="background:var(--agent-counsel)"></span><b>COUNSEL</b> — ${isKo() ? '룰북 14개 위험 탐지 · 수정 문구' : '14-rule risk review · redlines'}</li>
          <li><span class="dot" style="background:var(--agent-sentinel)"></span><b>SENTINEL</b> — ${isKo() ? '마감·모순 점검 · .ics · 독촉 초안' : 'Deadlines · contradictions · .ics · drafts'}</li>
          <li><span class="dot" style="background:var(--agent-auditor)"></span><b>AUDITOR</b> — ${isKo() ? '인용 스팬 검증 · 인젝션 탐지 · 반송' : 'Span verification · injection detection · repairs'}</li>
          <li><span class="dot" style="background:var(--agent-ledger)"></span><b>LEDGER</b> — ${isKo() ? 'SHA-256 해시 체인 · 증빙 묶음' : 'SHA-256 hash chain · evidence bundle'}</li>
        </ol>
      </aside>
    </div>
  </section>`;
}

function renderTrace() {
  const t = T();
  const run = state.run;
  if (!run) return '';
  const totalMs = run.trace.reduce((a, x) => a + (x.ms || 0), 0);
  const steps = run.trace.length;
  const repairs = run.trace.reduce((a, x) => a + (x.repairs || 0), 0);
  const audits = Object.entries(run.audits || {});
  const statusClass = run.status === 'done' ? 'ok' : run.status === 'budget_exhausted' ? 'warn' : 'bad';
  const cards = run.trace.map((tr, i) => {
    const agentCls = `agent-${tr.agent.toLowerCase().replace(/[^a-z]/g, '')}`;
    const audit = run.audits[tr.step];
    const auditHtml = audit ? `<div class="trace-audit ${audit.ok ? 'ok' : 'bad'}"><b>${esc(t('trace.auditor'))}:</b> ${audit.ok ? '✓ ' + esc(t('trace.auditorOk')) : (tr.repairs ? '⚛ ' + esc(t('trace.auditorRepaired')) : '⚠ ' + esc(t('trace.auditorDegraded')))}${audit.issues?.length ? ` — ${audit.issues.length} ${esc(t('trace.auditIssues'))}` : ''}</div>` : '';
    return `<div class="card step-card" data-testid="step-${tr.step}">
      <div class="step-head">
        <span class="agent-pill ${agentCls}">${esc(tr.agent)}</span>
        <span class="step-name">${esc(tr.step)}</span>
        <span class="status-chip ${tr.status === 'ok' ? 'ok' : tr.status === 'cached' ? 'info' : 'warn'}">${esc(tr.status)}</span>
        <span class="spacer"></span>
        <span class="metric">${tr.ms} ms</span>
        ${tr.tokens ? `<span class="metric">${tr.tokens} tok</span>` : ''}
        <span class="metric">${tr.attempts || 0} ${esc(t('trace.attempts'))}</span>
        ${tr.repairs ? `<span class="metric warn">${tr.repairs} repair</span>` : ''}
        ${tr.cached ? `<span class="metric info">${esc(t('trace.cached'))}</span>` : ''}
      </div>
      <div class="chips">${(tr.tool_calls || []).map((c) => `<span class="chip mono">${esc(c)}</span>`).join('')}</div>
      ${auditHtml}
      ${tr.llm ? `<div class="llm-note"><b>LLM:</b> attempts ${tr.llm.attempts ?? '—'}${tr.llm.delays?.length ? ` · backoff ${tr.llm.delays.join('+')}ms` : ''}${tr.llm.applied ? ` · verified ${tr.llm.applied.length}` : ''}${tr.llm.rejected?.length ? ` · rejected ${tr.llm.rejected.length}` : ''}${tr.llm.error ? ` · fallback: ${esc(tr.llm.error)}` : ''}</div>` : ''}
      <div class="hashline mono"><span>${esc(t('trace.inHash'))} ${shortHash(tr.in_hash, 12) || '—'}</span><span>${esc(t('trace.outHash'))} ${shortHash(tr.out_hash, 12) || '—'}</span></div>
      <details><summary>${esc(t('trace.more'))}</summary><pre class="json">${esc(JSON.stringify(tr, null, 2))}</pre></details>
    </div>`;
  }).join('');
  const runJson = `<details class="card"><summary>Run state JSON (${run.run_id})</summary><pre class="json">${esc(JSON.stringify({ run_id: run.run_id, status: run.status, anchor_date: run.anchor_date, anchor_source: run.anchor_source, budget: run.budget, llm: run.llm, audits: run.audits, counsel_meta: run.counsel_meta }, null, 2))}</pre></details>`;
  return `<section class="view" data-testid="trace-view">
    <div class="view-head"><h2>${esc(t('trace.title'))}</h2><p>${esc(t('trace.subtitle'))}</p></div>
    <div class="stat-row">
      <div class="stat"><span>${esc(t('trace.status'))}</span><b class="${statusClass}" data-testid="run-status">${esc(run.status)}</b></div>
      <div class="stat"><span>${esc(t('trace.totalMs'))}</span><b>${totalMs} ms</b></div>
      <div class="stat"><span>${esc(t('trace.steps'))}</span><b>${steps}</b></div>
      <div class="stat"><span>${esc(t('trace.tokens'))}</span><b>${run.budget.tokens}</b></div>
      <div class="stat"><span>${esc(t('trace.repairs'))}</span><b>${repairs}</b></div>
      <div class="stat"><span>${esc(t('trace.injection'))}</span><b class="${run.injection_flags.length ? 'warn' : ''}">${run.injection_flags.length}</b></div>
      <div class="stat"><span>${esc(t('trace.chain'))}</span><b>${run.chain.length}</b></div>
    </div>
    ${run.error ? `<div class="error-box">${esc(run.error)}</div>` : ''}
    <div class="steps">${cards}</div>
    ${runJson}
  </section>`;
}

function renderBrief() {
  const t = T();
  const run = state.run;
  if (!run || !run.deal) return '';
  const rows = flattenDeal(run.deal);
  const body = rows.map(({ path, field }) => {
    const cls = `badge st-${field.status}`;
    const st = t(`status.${field.status}`) || field.status;
    const conf = Math.round((field.confidence || 0) * 100);
    const cites = (field.evidence || []).map((e) => citeChip(e)).join(' ');
    return `<tr data-testid="row-${path}">
      <td class="term">${esc(fieldLabel(path))}<div class="path mono">${esc(path)}</div></td>
      <td class="val">${esc(formatValue(field, path))}${field.note ? `<div class="note">${esc(field.note)}</div>` : ''}</td>
      <td><span class="${cls}">${esc(st)}</span></td>
      <td><div class="confbar"><span style="width:${conf}%"></span></div><small>${conf}%</small></td>
      <td class="cites">${cites || '<span class="muted">—</span>'}</td>
    </tr>`;
  }).join('');
  return `<section class="view" data-testid="brief-view">
    <div class="view-head"><h2>${esc(t('brief.title'))}</h2><p>${esc(t('brief.subtitle'))}</p></div>
    <div class="card table-card"><table class="brief-table">
      <thead><tr><th>${esc(t('brief.field'))}</th><th>${esc(t('brief.value'))}</th><th>${esc(t('brief.status'))}</th><th>${esc(t('brief.confidence'))}</th><th>${esc(t('brief.source'))}</th></tr></thead>
      <tbody>${body}</tbody>
    </table></div>
  </section>`;
}

function renderFindings() {
  const t = T();
  const run = state.run;
  if (!run) return '';
  const counts = {};
  for (const f of run.findings) counts[f.severity] = (counts[f.severity] || 0) + 1;
  const summary = ['critical', 'high', 'medium', 'low', 'info'].filter((s) => counts[s]).map((s) => `<span class="sev-badge sev-${s}">${counts[s]} ${esc(t(`sev.${s}`))}</span>`).join('');
  const neg = run.negotiation || {};
  const negHtml = `<div class="card neg-card"><h3>${esc(t('findings.negotiation'))}</h3><div class="neg-grid">
    <div class="neg must"><div class="neg-label">${esc(t('findings.must'))}</div><p>${esc(isKo() ? neg.must_have_ko : neg.must_have)}</p></div>
    <div class="neg trade"><div class="neg-label">${esc(t('findings.trade'))}</div><p>${esc(isKo() ? neg.tradeable_ko : neg.tradeable)}</p></div>
    <div class="neg walk"><div class="neg-label">${esc(t('findings.walk'))}</div><p>${esc(isKo() ? neg.walk_away_ko : neg.walk_away)}</p></div>
  </div></div>`;

  const inj = run.injection_flags.length ? `<div class="card injection-banner" data-testid="injection-banner"><h3>🛡 ${esc(t('findings.injectionTitle'))} (${run.injection_flags.length})</h3><p>${esc(t('findings.injectionBody'))}</p>
    <ul class="inj-list">${run.injection_flags.map((f) => `<li><span class="sev-badge sev-${f.severity}">${esc((f.types || [f.type]).join(' + '))}</span> ${f.start != null ? `<button class="cite" data-action="show-span" data-spans="${esc(JSON.stringify([{ start: f.start, end: f.end }]))}">❝ ${esc((f.quote || '').slice(0, 90))}…</button>` : ''} <small>${esc(isKo() ? (f.details_ko || [f.detail_ko]).join(' ') : (f.details_en || [f.detail_en]).join(' '))}</small></li>`).join('')}</ul></div>` : '';

  const cards = run.findings.length ? run.findings.map((f) => {
    const ev = (f.clause_evidence || []).map((e) => citeChip(e)).join(' ');
    return `<article class="card finding-card sev-border-${f.severity}" data-testid="finding-${f.rule_id}">
      <div class="finding-head">
        <span class="sev-badge sev-${f.severity}">${esc(t(`sev.${f.severity}`))}</span>
        <span class="rule-id mono">${esc(f.rule_id)}</span>
        <h3>${esc(isKo() ? f.title_ko : f.title_en)}</h3>
      </div>
      <p class="why">${esc(isKo() ? f.why_ko : f.why_en)}</p>
      <div class="meta-grid">
        <div><div class="meta-label">${esc(t('findings.benchmark'))}</div><div>${esc(f.benchmark || '—')}</div></div>
        <div><div class="meta-label">${esc(t('findings.evidence'))}</div><div class="cites">${ev || `<span class="muted">${esc(t('findings.absence'))}</span>`}</div></div>
      </div>
      <div class="redline-box">
        <div class="meta-label">${esc(t('findings.redline'))}</div>
        <div class="redline en"><span class="lang-tag">EN</span><p id="rl-en-${f.rule_id}">${esc(f.redline_en)}</p><button class="btn tiny" data-action="copy" data-target="rl-en-${f.rule_id}">${esc(t('findings.copy'))}</button></div>
        <div class="redline ko"><span class="lang-tag">KO</span><p id="rl-ko-${f.rule_id}">${esc(f.redline_ko)}</p><button class="btn tiny" data-action="copy" data-target="rl-ko-${f.rule_id}">${esc(t('findings.copy'))}</button></div>
      </div>
      ${f.source_url ? `<div class="source"><a href="${esc(f.source_url)}" target="_blank" rel="noopener">${esc(t('findings.source'))}: ${esc(f.source || 'reference')}</a></div>` : ''}
    </article>`;
  }).join('') : `<div class="card empty-card"><h3>✓ ${esc(t('findings.none'))}</h3></div>`;

  return `<section class="view" data-testid="findings-view">
    <div class="view-head"><h2>${esc(t('findings.title'))}</h2><p>${esc(t('findings.subtitle'))}</p></div>
    <div class="sev-summary">${summary || `<span class="sev-badge sev-low">0 ${esc(t('findings.title'))}</span>`}</div>
    ${inj}
    ${negHtml}
    <div class="findings">${cards}</div>
  </section>`;
}

function renderTimeline() {
  const t = T();
  const run = state.run;
  if (!run || !run.timeline) return '';
  const anchorInfo = { date: run.anchor_date, source: run.anchor_source || (run.anchor_date ? 'user' : 'auto') };
  const contra = (run.contradictions || []).map((c) => `<div class="contra sev-border-${c.severity}"><span class="sev-badge sev-${c.severity}">${esc(t(`sev.${c.severity}`))}</span> <span>${esc(isKo() ? c.detail_ko : c.detail_en)}</span>${c.suggestion_date ? `<div class="suggest">${esc(t('timeline.suggested'))}: <b>${esc(fmtDate(c.suggestion_date))}</b></div>` : ''}</div>`).join('') || `<div class="muted">${esc(t('timeline.none'))}</div>`;
  const items = run.timeline.map((it) => `<div class="tl-item cat-${it.category}">
    <div class="tl-date"><b>${esc(fmtDate(it.date))}</b><span class="mono">${esc(it.date)}</span></div>
    <div class="tl-body"><span class="cat-pill cat-${it.category}">${esc(t(`cat.${it.category}`))}</span> <strong>${esc(isKo() ? it.label_ko : it.label_en)}</strong><div class="tl-detail">${esc(isKo() ? it.detail_ko : it.detail_en)}</div></div>
  </div>`).join('');
  const drafts = run.drafts.map((d) => {
    const approved = d.status === 'approved';
    const subject = isKo() && d.subject_ko ? d.subject_ko : d.subject;
    const body = isKo() && d.body_ko ? d.body_ko : d.body;
    return `<article class="card draft-card ${approved ? 'approved' : ''}" data-testid="draft-${d.id}">
      <div class="draft-head"><span class="badge ${approved ? 'st-extracted' : 'st-assumed'}">${approved ? '✓ ' + esc(t('timeline.approved')) : 'DRAFT · ' + esc(d.kind)}</span><span class="spacer"></span>
        ${approved ? '' : `<button class="btn primary tiny" data-action="approve-draft" data-id="${d.id}" data-testid="approve-${d.id}">${esc(t('timeline.approve'))}</button>`}
      </div>
      <div class="draft-subject"><span class="meta-label">${esc(t('timeline.to'))}</span> ${esc(subject)}</div>
      <pre class="draft-body" id="draft-body-${d.id}">${esc(body)}</pre>
      <div class="draft-foot"><span class="muted mono">cites: ${esc((d.citations || []).join(', '))}</span><button class="btn tiny" data-action="copy" data-target="draft-body-${d.id}">${esc(t('common.copy'))}</button></div>
    </article>`;
  }).join('');
  return `<section class="view" data-testid="timeline-view">
    <div class="view-head"><h2>${esc(t('timeline.title'))}</h2><p>${esc(t('timeline.subtitle'))}</p></div>
    <div class="tl-toolbar card">
      <div><span class="meta-label">${esc(t('timeline.anchor'))}</span> <b>${esc(fmtDate(anchorInfo.date))}</b> <span class="muted">(${esc(anchorInfo.source)})</span> · <span class="muted">${esc(run.timezone)} → ${esc(run.brand_timezone)}</span></div>
      <button class="btn secondary" data-action="download-ics" data-testid="download-ics">📅 ${esc(t('timeline.ics'))}</button>
    </div>
    <div class="card contra-card"><h3>${esc(t('timeline.contradictions'))}</h3>${contra}</div>
    <div class="timeline">${items}</div>
    <div class="view-head sub"><h2>${esc(t('timeline.drafts'))}</h2><p>${esc(t('timeline.draftNote'))}</p></div>
    <div class="drafts">${drafts}</div>
  </section>`;
}

function renderEvidence() {
  const t = T();
  const run = state.run;
  if (!run) return '';
  const chain = state.tampered && state.tamperedChain ? state.tamperedChain : run.chain;
  const vr = state.verifyResult;
  const blocks = chain.map((e) => {
    const broken = vr && !vr.ok && vr.brokenAt === e.index;
    return `<div class="chain-block ${broken ? 'broken' : ''} ${state.tampered && e.index === 2 ? 'tampered' : ''}">
      <div class="cb-index">#${e.index}</div>
      <div class="cb-main"><div class="cb-event">${esc(e.event)}</div><div class="mono cb-hash">${esc(e.hash)}</div><div class="mono muted">prev ${esc(e.prev_hash)}</div></div>
      <div class="cb-time mono muted">${esc(e.timestamp.replace('T', ' ').slice(0, 19))}</div>
    </div>`;
  }).join('');
  const vrHtml = vr ? `<div class="verify-result ${vr.ok ? 'ok' : 'bad'}" data-testid="verify-result">${vr.ok ? '✓ ' + esc(t('evidence.verifyOk')) + ` (${vr.checked} ${esc(t('evidence.entries'))})` : '✗ ' + esc(t('evidence.verifyFail')) + ` — block #${vr.brokenAt} (${esc(vr.reason)})`}</div>` : '';
  return `<section class="view" data-testid="evidence-view">
    <div class="view-head"><h2>${esc(t('evidence.title'))}</h2><p>${esc(t('evidence.subtitle'))}</p></div>
    <div class="card ev-summary">
      <div class="hash-box"><div class="meta-label">${esc(t('evidence.docHash'))}</div><div class="mono" data-testid="doc-sha">${esc(run.doc.sha256)}</div></div>
      <div class="hash-box"><div class="meta-label">${esc(t('evidence.normHash'))}</div><div class="mono">${esc(run.doc.normalized_sha256)}</div></div>
      <div class="hash-box"><div class="meta-label">${esc(t('evidence.head'))}</div><div class="mono">${esc(run.chain[run.chain.length - 1]?.hash)}</div></div>
    </div>
    <div class="ev-actions">
      <button class="btn primary" data-action="verify" data-testid="verify-btn">🔎 ${esc(t('evidence.verify'))}</button>
      ${state.tampered ? `<button class="btn secondary" data-action="tamper-reset" data-testid="tamper-reset">↺ ${esc(t('evidence.tamperReset'))}</button>` : `<button class="btn secondary" data-action="tamper" data-testid="tamper-btn">🧪 ${esc(t('evidence.tamper'))}</button>`}
      <button class="btn secondary" data-action="download-bundle" data-testid="download-bundle">⬇ ${esc(t('evidence.download'))}</button>
      <button class="btn secondary" data-action="download-pack" data-testid="download-pack">⬇ ${esc(t('evidence.pack'))}</button>
    </div>
    ${vrHtml}
    <p class="hint">${esc(t('evidence.tamperNote'))}</p>
    <div class="chain">${blocks}</div>
  </section>`;
}

function renderSettings() {
  const t = T();
  const s = state.settings;
  return `<section class="view" data-testid="settings-view">
    <div class="view-head"><h2>${esc(t('settings.title'))}</h2></div>
    <div class="card settings-card">
      <div class="form-row"><label>${esc(t('settings.mode'))}</label>
        <select data-setting="mode" data-testid="setting-mode">
          <option value="demo" ${s.mode === 'demo' ? 'selected' : ''}>${esc(t('settings.modeDemo'))}</option>
          <option value="live" ${s.mode === 'live' ? 'selected' : ''}>${esc(t('settings.modeLive'))}</option>
        </select></div>
      <div class="form-row"><label>${esc(t('settings.baseUrl'))}</label><input data-setting="baseUrl" data-testid="setting-baseurl" value="${esc(s.baseUrl)}" /></div>
      <div class="form-row"><label>${esc(t('settings.model'))}</label><input data-setting="model" data-testid="setting-model" value="${esc(s.model)}" /></div>
      <div class="form-row"><label>${esc(t('settings.key'))}</label><input data-setting="apiKey" data-testid="setting-key" type="password" autocomplete="off" placeholder="sk-… / AIza… (session only)" value="" /><div class="hint">${esc(t('settings.keyHint'))}</div></div>
      <div class="form-row"><label>${esc(t('settings.lang'))}</label>
        <select data-setting="lang"><option value="en" ${s.lang === 'en' ? 'selected' : ''}>English</option><option value="ko" ${s.lang === 'ko' ? 'selected' : ''}>한국어</option></select></div>
      <div class="run-row"><button class="btn primary" data-action="save-settings" data-testid="save-settings">${esc(t('settings.save'))}</button></div>
    </div>
    <div class="card settings-card">
      <h3>${esc(t('settings.about'))}</h3><p>${esc(t('settings.aboutText'))}</p>
      <h3>${esc(t('settings.danger'))}</h3><p>${esc(t('settings.dangerNote'))}</p>
      <button class="btn danger" data-action="delete-data" data-testid="delete-data">🗑 ${esc(t('settings.danger'))}</button>
    </div>
  </section>`;
}

function renderDrawer() {
  if (!state.drawerOpen || !state.run) return '';
  const t = T();
  const run = state.run;
  const raw = run.doc.original_text;
  const map = run.doc.map;
  let html = esc(raw);
  if (map && Array.isArray(map) && state.highlightSpans?.length) {
    const ranges = state.highlightSpans.map((s) => {
      const os = map[s.start] ?? s.start;
      const oe = Math.min((map[Math.max(s.start, s.end - 1)] ?? s.end - 1) + 1, raw.length);
      return [os, Math.max(oe, os + 1)];
    }).filter(([a, b]) => b > a).sort((a, b) => a[0] - b[0]);
    let out = ''; let cur = 0;
    for (const [a0, b] of ranges) {
      const a = Math.max(a0, cur);
      if (b <= a) continue;
      out += esc(raw.slice(cur, a)) + '<mark class="hl">' + esc(raw.slice(a, b)) + '</mark>';
      cur = b;
    }
    out += esc(raw.slice(cur));
    html = out;
  }
  return `<div class="drawer-overlay" data-action="close-drawer">
    <div class="drawer" data-testid="doc-drawer">
      <div class="drawer-head"><h3>${esc(t('drawer.title'))}</h3><button class="btn tiny" data-action="close-drawer" data-testid="close-drawer">✕ ${esc(t('common.close'))}</button></div>
      <p class="hint">${esc(t('drawer.hint'))}</p>
      <pre class="doc">${html}</pre>
    </div>
  </div>`;
}

function render() {
  const t = T();
  const hasRun = Boolean(state.run);
  const tabs = [
    ['desk', t('nav.desk'), false], ['trace', t('nav.trace'), !hasRun], ['brief', t('nav.brief'), !hasRun],
    ['findings', t('nav.findings'), !hasRun], ['timeline', t('nav.timeline'), !hasRun], ['evidence', t('nav.evidence'), !hasRun], ['settings', t('nav.settings'), false],
  ];
  let viewHtml = '';
  switch (state.view) {
    case 'desk': viewHtml = renderDesk(); break;
    case 'trace': viewHtml = renderTrace(); break;
    case 'brief': viewHtml = renderBrief(); break;
    case 'findings': viewHtml = renderFindings(); break;
    case 'timeline': viewHtml = renderTimeline(); break;
    case 'evidence': viewHtml = renderEvidence(); break;
    case 'settings': viewHtml = renderSettings(); break;
    default: viewHtml = renderDesk();
  }
  const live = state.settings.mode === 'live' && state.settings.baseUrl && state.settings.model;
  root.innerHTML = `
    <header class="topbar">
      <div class="brand"><span class="logo">§</span><div><div class="brand-name">Fineprint</div><div class="tagline">${esc(t('tagline'))}</div></div></div>
      <div class="top-actions">
        <span class="mode-pill ${live ? 'live' : ''}" data-testid="mode-pill">${esc(live ? t('mode.live') : t('mode.demo'))}</span>
        <button class="btn tiny ghost" data-action="toggle-lang" data-testid="lang-toggle">${isKo() ? 'EN' : '한국어'}</button>
        <button class="btn tiny ghost" data-action="nav" data-view="settings">⚙</button>
      </div>
    </header>
    <nav class="tabs">${tabs.map(([v, label, disabled]) => `<button class="tab ${state.view === v ? 'active' : ''}" data-action="nav" data-view="${v}" data-testid="tab-${v}" ${disabled ? 'disabled' : ''}>${esc(label)}</button>`).join('')}</nav>
    <main id="main">${viewHtml}</main>
    ${renderDrawer()}
    <footer class="footer">${esc(t('footer.note'))}</footer>`;
  if (state.pendingScroll) {
    state.pendingScroll = false;
    const mark = root.querySelector('mark.hl');
    if (mark) requestAnimationFrame(() => mark.scrollIntoView({ block: 'center', behavior: 'smooth' }));
  }
  if (state.scrollTop) {
    state.scrollTop = false;
    window.scrollTo(0, 0);
  }
}

// ---------------------------------------------------------------- actions

function currentLLM() {
  const s = state.settings;
  if (s.mode !== 'live' || !s.baseUrl || !s.model) return null;
  const key = sessionStorage.getItem(KEY_SESSION) || '';
  return createLLMClient({ baseUrl: s.baseUrl, apiKey: key, model: s.model });
}

async function startRun() {
  if (state.running) return;
  const text = (state.draftText || '').trim();
  if (!text) { state.error = T()('desk.emptyError'); render(); return; }
  state.error = null;
  state.running = true;
  state.verifyResult = null; state.tampered = false;
  const settings = state.settings;
  try {
    persistSettings();
    state.running = true;
    render();
    const run = await createRun({
      text, anchorDate: state.anchorDate || null, timezone: settings.tz, brandTimezone: settings.brandTz,
      lang: state.lang,
    });
    state.run = run;
    const llm = currentLLM();
    await runPipeline(run, { llm, store: browserStore, now: () => Date.now() });
    state.running = false;
    state.view = 'trace';
    state.scrollTop = true;
    await browserStore.save(run);
  } catch (err) {
    state.running = false;
    state.error = err?.message || String(err);
  }
  render();
}

async function resumeRun() {
  if (!state.savedRun || state.running) return;
  state.run = state.savedRun;
  state.savedRun = null;
  if (state.run.status === 'done') { state.view = 'trace'; render(); return; }
  state.running = true; render();
  try {
    const llm = currentLLM();
    await runPipeline(state.run, { llm, store: browserStore, now: () => Date.now() });
  } catch (err) { state.error = err?.message || String(err); }
  state.running = false;
  state.view = 'trace';
  state.scrollTop = true;
  render();
}

function download(filename, content, type) {
  const blob = new Blob([content], { type });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url; a.download = filename; document.body.appendChild(a); a.click();
  setTimeout(() => { URL.revokeObjectURL(url); a.remove(); }, 500);
}

async function handleClick(e) {
  const el = e.target.closest('[data-action]');
  if (!el) return;
  const action = el.dataset.action;
  const t = T();
  if (action === 'nav') {
    const v = el.dataset.view;
    if (v) { state.view = v; state.scrollTop = true; render(); }
  } else if (action === 'toggle-lang') {
    state.lang = state.lang === 'en' ? 'ko' : 'en';
    state.settings.lang = state.lang;
    persistSettings();
    render();
  } else if (action === 'sample') {
    const s = sampleById(el.dataset.id);
    if (s) {
      state.draftText = s.text; state.sampleId = s.id;
      if (state.run) { state.run = null; state.view = 'desk'; }
      render();
    }
  } else if (action === 'run') {
    await startRun();
  } else if (action === 'resume') {
    await resumeRun();
  } else if (action === 'show-span') {
    try { state.highlightSpans = JSON.parse(el.dataset.spans); } catch { state.highlightSpans = null; }
    state.drawerOpen = true; state.pendingScroll = true; render();
  } else if (action === 'close-drawer') {
    if (el.classList.contains('drawer-overlay') && e.target.closest('.drawer')) return;
    state.drawerOpen = false; render();
  } else if (action === 'copy') {
    const target = document.getElementById(el.dataset.target);
    if (target) {
      try { await navigator.clipboard.writeText(target.textContent); showToast(t('common.copied')); }
      catch { showToast('Copy blocked by browser'); }
    }
  } else if (action === 'download-ics') {
    download(`fineprint-${state.run.run_id}.ics`, state.run.ics, 'text/calendar');
  } else if (action === 'download-bundle') {
    const bundle = await buildBundle(state.run);
    bundle.chain = state.run.chain;
    download(`fineprint-bundle-${state.run.run_id}.json`, JSON.stringify(bundle, null, 2), 'application/json');
  } else if (action === 'download-pack') {
    download(`fineprint-evidence-pack-${state.run.run_id}.md`, buildEvidencePackMarkdown(state.run), 'text/markdown');
  } else if (action === 'approve-draft') {
    const d = await approveDraftInRun(state.run, el.dataset.id, { store: browserStore });
    if (d) { showToast(isKo() ? '승인되었습니다. 원장에 기록되었습니다. 전송되지 않았습니다.' : 'Approved and recorded in the ledger. Nothing was sent.'); render(); }
  } else if (action === 'verify') {
    state.verifyResult = await verifyChain(state.tampered && state.tamperedChain ? state.tamperedChain : state.run.chain);
    render();
  } else if (action === 'tamper') {
    state.tampered = true;
    state.tamperedChain = tamperChain(state.run.chain, 2, 'payload_hash');
    state.verifyResult = await verifyChain(state.tamperedChain);
    render();
  } else if (action === 'tamper-reset') {
    state.tampered = false; state.tamperedChain = null; state.verifyResult = null; render();
  } else if (action === 'save-settings') {
    const mode = root.querySelector('[data-setting="mode"]')?.value || 'demo';
    const baseUrl = root.querySelector('[data-setting="baseUrl"]')?.value?.trim() || '';
    const model = root.querySelector('[data-setting="model"]')?.value?.trim() || '';
    const key = root.querySelector('[data-setting="apiKey"]')?.value || '';
    const lang = root.querySelector('[data-setting="lang"]')?.value || 'en';
    state.settings = { ...state.settings, mode, baseUrl, model, lang };
    state.lang = lang;
    if (key) { try { sessionStorage.setItem(KEY_SESSION, key); } catch { /* ignore */ } }
    persistSettings();
    showToast(t('settings.saved'));
    render();
  } else if (action === 'delete-data') {
    try { localStorage.removeItem(RUN_KEY); localStorage.removeItem(SETTINGS_KEY); sessionStorage.removeItem(KEY_SESSION); } catch { /* ignore */ }
    state.run = null; state.savedRun = null; state.draftText = ''; state.sampleId = null; state.verifyResult = null; state.tampered = false;
    state.settings = { ...defaultSettings }; state.lang = 'en'; state.view = 'desk';
    render();
  }
}

root.addEventListener('click', handleClick);
root.addEventListener('input', (e) => {
  const f = e.target?.dataset?.field;
  if (f === 'draftText') state.draftText = e.target.value;
  if (f === 'anchorDate') state.anchorDate = e.target.value;
});
root.addEventListener('change', (e) => {
  const s = e.target?.dataset?.setting;
  if (s === 'tz' || s === 'brandTz') { state.settings[s] = e.target.value; persistSettings(); }
});

loadSettings();
loadSavedRun();
state.savedRun = state.savedRun && state.savedRun.status !== 'failed' ? state.savedRun : null;
// If a run was restored in "done" state, open the trace immediately only when asked; desk shows resume banner.
render();
window.__fineprint = { state, startRun, resumeRun, render };
