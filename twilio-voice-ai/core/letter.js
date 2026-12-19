// letter.js — turns a case record into a formal written complaint, an
// escalation letter, an SMS receipt and a plain-language summary.

import { CLAIM_TYPES, rulesFor, escalationPlan } from './rules.js';
import { findCompanyByName } from './companies.js';

export function money(amount, currency = 'USD') {
  if (amount == null || Number.isNaN(Number(amount))) return 'the amount charged';
  const n = Number(amount);
  const cur = (currency || 'USD').toUpperCase();
  if (cur === 'USD') return `$${n.toLocaleString('en-US', { minimumFractionDigits: n % 1 ? 2 : 0, maximumFractionDigits: 2 })}`;
  if (cur === 'KRW') return `${Math.round(n).toLocaleString('ko-KR')}원`;
  if (cur === 'EUR') return `€${n.toFixed(2).replace(/\.00$/, '')}`;
  if (cur === 'GBP') return `£${n.toFixed(2).replace(/\.00$/, '')}`;
  return `${cur} ${n.toLocaleString('en-US')}`;
}

export function formatDate(iso) {
  const d = iso ? new Date(iso) : new Date();
  return d.toLocaleDateString('en-US', { year: 'numeric', month: 'long', day: 'numeric' });
}

function addDays(date, days) {
  const d = new Date(date.getTime());
  d.setDate(d.getDate() + days);
  return d;
}

export function responseDeadline(sentAt, days = 14) {
  return addDays(sentAt, days);
}

/** The formal complaint sent to the company. */
export function buildComplaintLetter(ruleCase) {
  const c = ruleCase;
  const company = c.company || findCompanyByName(c.companyName);
  const type = CLAIM_TYPES[c.claimType] || CLAIM_TYPES.other;
  const rules = rulesFor(c.claimType, c.region || 'US', c.paymentMethod || 'card');
  const deadline = c.responseDeadline || responseDeadline(c.sentAt ? new Date(c.sentAt) : new Date(), c.followUpDays || 14).toISOString();
  const amountText = money(c.amount, c.currency);
  const remedy = c.desiredOutcome && c.desiredOutcome.trim() ? c.desiredOutcome.trim() : `a full refund of ${amountText}`;

  const subject = `Written complaint — ${type.label} — account holder ${c.claimantName || 'on file'} — request for ${remedy}`;

  const facts = [];
  if (c.narrative) facts.push(c.narrative.trim());
  if (c.when) facts.push(`Timeline: ${c.when}.`);
  if (c.paymentMethod) facts.push(`Payment method: ${paymentLabel(c.paymentMethod)}.`);
  if (c.evidence) facts.push(`Supporting records: ${c.evidence}.`);

  const lines = [
    `To: ${company.name} — Customer Relations / Legal Notice`,
    `Delivered to: ${company.complaintEmail}${company.legalNoticeEmail ? ` · cc ${company.legalNoticeEmail}` : ''}`,
    `From: ${c.claimantName || 'Consumer'}${c.email ? ` <${c.email}>` : ''}${c.phone ? ` · ${c.phone}` : ''}`,
    `Date: ${formatDate(c.sentAt || new Date().toISOString())}`,
    `Re: ${subject}`,
    '',
    'To whom it may concern,',
    '',
    `I am writing to formally dispute a ${type.label.toLowerCase()} and to request ${remedy}. I am a customer of ${company.name} and I want this resolved in writing.`,
    '',
    'FACTS',
    ...facts.map((f) => `- ${f}`),
    `- Sum in dispute: ${amountText}.`,
    '',
    'WHAT I AM ASKING FOR',
    `1. ${capitalize(remedy)} within ${c.followUpDays || 14} days of the date of this letter.`,
    '2. A written reply to this email confirming your decision and the date any payment will be issued.',
    '3. No further charges to my account or card for this matter while it is disputed.',
    '',
    'WHY THIS IS A VALID CLAIM',
    ...rules.map((r, i) => `${i + 1}. ${r.name}. ${r.plain}`),
    '',
    'IF I DO NOT HEAR BACK',
    `If I do not receive a substantive reply by ${formatDate(deadline)}, I will forward this complaint file to ${escalationSummary(c)}. This letter and your reply will be part of that record.`,
    '',
    'Please reply in writing to this email address. I am keeping a copy of this letter and its delivery receipt.',
    '',
    'Sincerely,',
    c.claimantName || 'Consumer',
    c.email || '',
    '',
    `Reference: ${c.id || 'pending'} (In Writing case file)`,
  ];

  return {
    subject,
    to: company.complaintEmail,
    cc: company.legalNoticeEmail || undefined,
    body: lines.join('\n'),
    html: textToHtml(lines.join('\n')),
  };
}

/** Escalation letter: sent to card issuer / regulator after the deadline. */
export function buildEscalationLetter(c, step) {
  const company = c.company || findCompanyByName(c.companyName);
  const rules = rulesFor(c.claimType, c.region || 'US', c.paymentMethod || 'card');
  const amountText = money(c.amount, c.currency);
  const rule = rules[0];
  const lines = [
    `To: ${step.title}`,
    `From: ${c.claimantName || 'Consumer'}${c.email ? ` <${c.email}>` : ''}${c.phone ? ` · ${c.phone}` : ''}`,
    `Date: ${formatDate(new Date().toISOString())}`,
    `Re: Escalation of unresolved complaint against ${company.name} — ${ruleCaseLabel(c)} — ${amountText}`,
    '',
    'To whom it may concern,',
    '',
    `On ${formatDate(c.sentAt)} I sent a written complaint to ${company.name} at ${company.complaintEmail} asking for ${c.desiredOutcome || `a full refund of ${amountText}`}. Their response deadline was ${formatDate(c.responseDeadline)}.`,
    '',
    c.companyResponded
      ? `Response received from the company: ${c.companyResponseSummary || 'the company refused or did not resolve the dispute'}.`
      : 'The company has not sent a substantive written reply to the complaint.',
    '',
    `I am now escalating this dispute. Basis: ${rule.name}. ${rule.plain}`,
    '',
    'ATTACHED RECORD',
    `- Complaint letter sent ${formatDate(c.sentAt)} to ${company.complaintEmail}`,
    `- Company: ${company.name}`,
    c.narrative ? `- Summary: ${c.narrative}` : '',
    c.evidence ? `- Supporting records: ${c.evidence}` : '',
    `- Amount in dispute: ${amountText}`,
    `- Requested remedy: ${c.desiredOutcome || `full refund of ${amountText}`}`,
    '',
    'Please let me know what you need from me to open this dispute. I am happy to provide receipts, emails and this complaint file.',
    '',
    'Sincerely,',
    c.claimantName || 'Consumer',
    c.email || '',
    '',
    `Reference: ${c.id}`,
  ].filter((l) => l !== undefined && l !== null);
  return {
    subject: lines[3].replace(/^Re: /, ''),
    to: step.url || '',
    body: lines.join('\n'),
    html: textToHtml(lines.join('\n')),
  };
}

function ruleCaseLabel(c) {
  return (CLAIM_TYPES[c.claimType] || CLAIM_TYPES.other).label;
}

function escalationSummary(c) {
  const steps = escalationPlan(c.claimType, c.region || 'US', c.paymentMethod || 'card');
  const names = steps.slice(0, 2).map((s) => s.title);
  return names.join(' and ');
}

export function paymentLabel(p) {
  const map = { card: 'credit or debit card', bank: 'bank transfer / ACH', cash: 'cash', other: 'other' };
  return map[p] || p || 'not stated';
}

export function capitalize(s) {
  if (!s) return s;
  return s.charAt(0).toUpperCase() + s.slice(1);
}

export function escapeHtml(s) {
  return String(s)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

export function textToHtml(text) {
  const paras = String(text)
    .split('\n')
    .map((line) => (line.trim() === '' ? '<br>' : `<p>${escapeHtml(line)}</p>`))
    .join('\n');
  return `<!doctype html><html><body style="font-family:Georgia,serif;max-width:680px;margin:32px auto;line-height:1.55;color:#12212f">${paras}</body></html>`;
}

/** Short SMS receipt sent to the caller right after the call. */
export function buildSmsReceipt(c) {
  const company = c.company || findCompanyByName(c.companyName);
  const short = c.narrative ? ` ${truncate(c.narrative, 60)}` : '';
  return `In Writing: case ${c.id} opened against ${company.name} for ${money(c.amount, c.currency)}. Complaint sent to ${company.complaintEmail}.${short} Reply due ${formatDate(c.responseDeadline)}. We'll call you ${formatDate(c.followUpAt)} if they don't answer.`;
}

/** Plain-language one-liner used by voice and the case file. */
export function buildCaseSummary(c) {
  const company = c.company || findCompanyByName(c.companyName);
  return `${CLAIM_TYPES[c.claimType]?.label || 'Consumer dispute'} against ${company.name} for ${money(c.amount, c.currency)}`;
}

export function truncate(s, n) {
  const t = String(s || '');
  return t.length <= n ? t : `${t.slice(0, Math.max(0, n - 1))}…`;
}
