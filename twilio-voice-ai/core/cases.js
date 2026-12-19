// cases.js — the case record: what the agent must learn, what is still missing,
// and the status timeline shown in the case file and read back to the caller.

import { CLAIM_TYPES } from './rules.js';
import { findCompanyByName } from './companies.js';
import { buildComplaintLetter, buildEscalationLetter, buildSmsReceipt, buildCaseSummary, responseDeadline, formatDate, money, paymentLabel } from './letter.js';

export const STATUS = {
  INTAKE: 'intake',
  SENT: 'sent',
  FOLLOWUP_DUE: 'followup_due',
  ESCALATED: 'escalated',
  RESOLVED: 'resolved',
  CLOSED: 'closed',
};

export const REQUIRED = ['claimType', 'companyName', 'amount', 'narrative', 'desiredOutcome', 'claimantName', 'email'];

export function newCase({ id, phone = '', sessionId = '', region = 'US', now = new Date() } = {}) {
  const t = now.toISOString();
  return {
    id,
    createdAt: t,
    updatedAt: t,
    status: STATUS.INTAKE,
    phone,
    sessionId,
    region,
    language: 'en-US',
    claimType: null,
    companyName: null,
    company: null,
    amount: null,
    currency: region === 'KR' ? 'KRW' : region === 'EU' ? 'EUR' : region === 'UK' ? 'GBP' : 'USD',
    when: null,
    paymentMethod: null,
    narrative: null,
    evidence: null,
    desiredOutcome: null,
    claimantName: null,
    email: null,
    followUpDays: 14,
    sentAt: null,
    responseDeadline: null,
    followUpAt: null,
    companyResponded: false,
    companyResponseSummary: null,
    escalatedAt: null,
    escalationSteps: [],
    outbox: [],
    timeline: [{ at: t, event: 'case_opened', detail: 'Call answered by In Writing' }],
    turns: 0,
    asked: [],
    _phase: 'collect',
  };
}

export function missingFields(c) {
  const missing = [];
  if (!c.claimType) missing.push('claimType');
  if (!c.companyName) missing.push('companyName');
  if (c.claimType && !['other'].includes(c.claimType) && c.amount == null) missing.push('amount');
  if (!c.narrative) missing.push('narrative');
  if (!c.desiredOutcome) missing.push('desiredOutcome');
  if (!c.claimantName) missing.push('claimantName');
  if (!c.email) missing.push('email');
  return missing;
}

/** Next question keyed to what is still missing. */
export function nextQuestionKey(c) {
  const m = missingFields(c);
  return m[0] || null;
}

export function applySlots(c, slots) {
  const changed = [];
  for (const [k, v] of Object.entries(slots || {})) {
    if (v === undefined || v === null || v === '') continue;
    if (!(k in c)) continue;
    let val = v;
    if (k === 'amount') {
      val = Number(String(v).replace(/[^0-9.]/g, ''));
      if (Number.isNaN(val)) continue;
    }
    if (k === 'claimType' && !CLAIM_TYPES[v]) continue;
    if (c[k] !== val) {
      c[k] = val;
      changed.push(k);
    }
  }
  if (changed.includes('companyName')) {
    c.company = findCompanyByName(c.companyName);
  }
  c.updatedAt = new Date().toISOString();
  return changed;
}

export function touch(c, event, detail = '') {
  c.updatedAt = new Date().toISOString();
  c.timeline.push({ at: c.updatedAt, event, detail });
  return c;
}

/**
 * Finalize: build the letter, record it in the outbox and set the clocks.
 * Actual delivery (email/SMS) is done by the tool layer, which calls this.
 */
export function finalizeCase(c, now = new Date()) {
  if (!c.company) c.company = findCompanyByName(c.companyName);
  c.sentAt = now.toISOString();
  c.responseDeadline = responseDeadline(now, c.followUpDays || 14).toISOString();
  c.followUpAt = new Date(new Date(c.responseDeadline).getTime() + 24 * 3600 * 1000).toISOString();
  c.status = STATUS.SENT;
  c.letter = buildComplaintLetter(c);
  c.summary = buildCaseSummary(c);
  c.smsReceipt = buildSmsReceipt(c);
  touch(c, 'complaint_sent', `Written complaint sent to ${c.company.complaintEmail}; reply due ${formatDate(c.responseDeadline)}`);
  touch(c, 'followup_scheduled', `Callback and escalation decision set for ${formatDate(c.followUpAt)}`);
  return c;
}

export function escalateCase(c, stepId = null, now = new Date()) {
  const step = c.escalationSteps.find((s) => s.id === stepId) || c.escalationSteps[0] || { id: 'regulator', title: 'Consumer authority', url: '' };
  c.escalatedAt = now.toISOString();
  c.status = STATUS.ESCALATED;
  c.escalation = { step, letter: buildEscalationLetter(c, step) };
  touch(c, 'escalated', `Escalated to ${step.title}`);
  return c;
}

export function resolveCase(c, note = '', now = new Date()) {
  c.status = STATUS.RESOLVED;
  c.resolvedAt = now.toISOString();
  c.resolutionNote = note;
  touch(c, 'resolved', note || 'Company resolved the dispute');
  return c;
}

/** Voice-friendly readback of the case before the caller confirms it. */
export function readback(c) {
  const type = CLAIM_TYPES[c.claimType]?.label || 'a consumer dispute';
  const when = c.when ? ` That was ${c.when}.` : '';
  const pay = c.paymentMethod ? ` Paid by ${paymentLabel(c.paymentMethod)}.` : '';
  return `Here is the case as I have it. Claim type: ${type}. Company: ${c.companyName}. Amount: ${money(c.amount, c.currency)}.${when}${pay} What happened: ${c.narrative}. What you want: ${c.desiredOutcome}. Your name: ${c.claimantName}. Email: ${c.email}. You are in the ${c.region} region. Did I get that right?`;
}

/** Public view of a case (no secrets) for the API and the case file UI. */
export function publicCase(c) {
  if (!c) return null;
  return {
    id: c.id,
    status: c.status,
    createdAt: c.createdAt,
    updatedAt: c.updatedAt,
    phone: c.phone,
    claimType: c.claimType,
    claimLabel: c.claimType ? CLAIM_TYPES[c.claimType]?.label : null,
    companyName: c.companyName,
    company: c.company,
    amount: c.amount,
    currency: c.currency,
    when: c.when,
    paymentMethod: c.paymentMethod,
    narrative: c.narrative,
    evidence: c.evidence,
    desiredOutcome: c.desiredOutcome,
    claimantName: c.claimantName,
    email: c.email,
    region: c.region,
    sentAt: c.sentAt,
    responseDeadline: c.responseDeadline,
    followUpAt: c.followUpAt,
    escalatedAt: c.escalatedAt,
    companyResponded: c.companyResponded,
    companyResponseSummary: c.companyResponseSummary,
    escalationSteps: c.escalationSteps,
    letter: c.letter || null,
    summary: c.summary || null,
    smsReceipt: c.smsReceipt || null,
    outbox: c.outbox || [],
    timeline: c.timeline || [],
    missing: missingFields(c),
  };
}
