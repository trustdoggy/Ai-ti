// tools.js — the actions the agent can take. Shared by the scripted brain and
// the LLM brains (OpenAI / Anthropic / Gemini function calling) through one
// JSON-Schema tool table and one dispatcher.

import { CLAIM_TYPES, rulesFor, escalationPlan } from './rules.js';
import { findCompanyByName, resolveCompany } from './companies.js';
import { applySlots, missingFields, finalizeCase, escalateCase, resolveCase, touch, STATUS } from './cases.js';
import { buildLanguageSwitch } from './protocol.js';
import { money, formatDate } from './letter.js';

const claimEnum = Object.keys(CLAIM_TYPES);

export const TOOLS = [
  {
    name: 'update_case',
    description:
      'Save facts the caller gave you into the case file. Call this as soon as you learn any field, especially after a correction. Only include fields you actually heard.',
    parameters: {
      type: 'object',
      properties: {
        claimType: { type: 'string', enum: claimEnum, description: 'Best-fitting claim type.' },
        companyName: { type: 'string', description: 'Company the complaint is against.' },
        amount: { type: 'number', description: 'Amount in dispute, in the case currency, digits only.' },
        currency: { type: 'string', description: 'ISO currency code: USD, EUR, GBP, KRW.' },
        when: { type: 'string', description: 'When it happened, in the caller’s words.' },
        paymentMethod: { type: 'string', enum: ['card', 'bank', 'cash', 'other'] },
        narrative: { type: 'string', description: 'One or two sentence plain summary of what happened.' },
        evidence: { type: 'string', description: 'Records the caller has (receipts, emails, screenshots).' },
        desiredOutcome: { type: 'string', description: 'What the caller wants, e.g. "a full refund of $89".' },
        claimantName: { type: 'string' },
        email: { type: 'string' },
        region: { type: 'string', enum: ['US', 'EU', 'UK', 'KR'] },
      },
    },
  },
  {
    name: 'lookup_company',
    description: 'Look up where a written complaint should be sent for a company, and its regulator.',
    parameters: {
      type: 'object',
      properties: { name: { type: 'string', description: 'Company name as the caller said it.' } },
      required: ['name'],
    },
  },
  {
    name: 'get_rules',
    description:
      'Get the consumer-protection rules and the escalation ladder that apply to this claim. ONLY cite rules returned by this tool; never invent a law or a deadline.',
    parameters: {
      type: 'object',
      properties: {
        claimType: { type: 'string', enum: claimEnum },
        region: { type: 'string', enum: ['US', 'EU', 'UK', 'KR'] },
        paymentMethod: { type: 'string', enum: ['card', 'bank', 'cash', 'other'] },
      },
      required: ['claimType'],
    },
  },
  {
    name: 'file_complaint',
    description:
      'Final step of intake: drafts the formal written complaint, emails it to the company, texts the caller a receipt with the case number, and schedules the follow-up call. Only call after the caller confirmed the readback. Fails if required fields are missing.',
    parameters: {
      type: 'object',
      properties: {
        followUpDays: { type: 'integer', description: 'Days the company gets to reply before escalation (default 14).', minimum: 3, maximum: 60 },
        confirm: { type: 'boolean', description: 'True only if the caller explicitly confirmed.' },
      },
      required: ['confirm'],
    },
  },
  {
    name: 'escalate_case',
    description:
      'After the deadline passed without a reply (or the company refused), send the escalation letter to the next step: card issuer, bank, regulator or small claims.',
    parameters: {
      type: 'object',
      properties: {
        stepId: { type: 'string', enum: ['card_issuer', 'bank', 'regulator', 'small_claims'] },
      },
    },
  },
  {
    name: 'resolve_case',
    description: 'Mark the case resolved after the company paid, cancelled or fixed the problem.',
    parameters: {
      type: 'object',
      properties: { note: { type: 'string' } },
    },
  },
  {
    name: 'get_case_status',
    description: 'Read the case file: missing fields, status, deadlines, whether the company replied.',
    parameters: { type: 'object', properties: {} },
  },
  {
    name: 'send_sms',
    description: 'Send the caller a short SMS (e.g. a copy of a detail they asked for).',
    parameters: {
      type: 'object',
      properties: { body: { type: 'string' } },
      required: ['body'],
    },
  },
  {
    name: 'set_language',
    description: 'Switch the call voice and transcription to another language when the caller asks to continue in it.',
    parameters: {
      type: 'object',
      properties: { language: { type: 'string', enum: ['en-US', 'es-ES', 'ko-KR'] } },
      required: ['language'],
    },
  },
  {
    name: 'end_call',
    description: 'Hang up after your final sentence has been spoken. Use when the caller is done or says goodbye.',
    parameters: {
      type: 'object',
      properties: { reason: { type: 'string' } },
    },
  },
];

export function toolSchemaFor(provider) {
  if (provider === 'gemini') {
    return TOOLS.map((t) => ({
      name: t.name,
      description: t.description,
      parameters: sanitizeForGemini(t.parameters),
    }));
  }
  if (provider === 'anthropic') {
    return TOOLS.map((t) => ({ name: t.name, description: t.description, input_schema: t.parameters }));
  }
  // openai
  return TOOLS.map((t) => ({ type: 'function', function: { name: t.name, description: t.description, parameters: t.parameters } }));
}

function sanitizeForGemini(schema) {
  if (Array.isArray(schema)) return schema.map(sanitizeForGemini);
  if (!schema || typeof schema !== 'object') return schema;
  const out = {};
  for (const [k, v] of Object.entries(schema)) {
    if (k === 'minimum' || k === 'maximum') continue;
    out[k] = sanitizeForGemini(v);
  }
  return out;
}

/**
 * Execute a tool.
 * ctx: { c: caseRecord, world, emit(msg), endAfterSpeech(reason), flags }
 * Returns a JSON-serializable result.
 */
export async function executeTool(name, args = {}, ctx) {
  const { c, world } = ctx;
  switch (name) {
    case 'update_case': {
      const { region, currency, ...rest } = args || {};
      const changed = applySlots(c, rest);
      if (region && ['US', 'EU', 'UK', 'KR'].includes(region) && c.region !== region) {
        c.region = region;
        changed.push('region');
      }
      if (currency && !c.sentAt) {
        const cur = String(currency).toUpperCase();
        if (/^[A-Z]{3}$/.test(cur) && c.currency !== cur) {
          c.currency = cur;
          changed.push('currency');
        }
      }
      touch(c, 'fields_updated', changed.length ? `Updated: ${changed.join(', ')}` : 'No change');
      await world.saveCase(c);
      return { ok: true, changed, missing: missingFields(c), case: snapshot(c) };
    }
    case 'lookup_company': {
      const known = resolveCompany(args.name || c.companyName || '');
      const co = known || findCompanyByName(args.name || c.companyName || '');
      if (!c.company || c.company.name !== co.name) {
        c.company = co;
        await world.saveCase(c);
      }
      return {
        ok: true,
        known: !!known,
        name: co.name,
        complaintEmail: co.complaintEmail,
        legalNoticeEmail: co.legalNoticeEmail,
        regulator: co.regulator,
        note: known ? 'Registry match.' : 'Not in registry: address is a placeholder — tell the caller a copy goes to them to forward.',
      };
    }
    case 'get_rules': {
      const claimType = args.claimType || c.claimType;
      const region = args.region || c.region || 'US';
      const pm = args.paymentMethod || c.paymentMethod || 'card';
      const rules = rulesFor(claimType, region, pm);
      const plan = escalationPlan(claimType, region, pm);
      if (!c.escalationSteps?.length) c.escalationSteps = plan;
      await world.saveCase(c);
      return {
        ok: true,
        claimType,
        region,
        rules: rules.map((r) => ({ id: r.id, name: r.name, plain: r.plain, clock: r.clock })),
        escalation: plan,
      };
    }
    case 'file_complaint': {
      if (!args.confirm) return { ok: false, error: 'not_confirmed', message: 'Caller must confirm the readback before filing.' };
      const missing = missingFields(c);
      if (missing.length) return { ok: false, error: 'missing_fields', missing };
      if (c.status !== STATUS.INTAKE) {
        return { ok: true, alreadyFiled: true, caseId: c.id, sentTo: c.company?.complaintEmail, deadline: c.responseDeadline, followUpAt: c.followUpAt };
      }
      if (args.followUpDays) c.followUpDays = Math.max(3, Math.min(60, Number(args.followUpDays) || c.followUpDays));
      if (!c.company) c.company = findCompanyByName(c.companyName);
      c.escalationSteps = escalationPlan(c.claimType, c.region, c.paymentMethod);
      finalizeCase(c, world.now());
      const mail = await world.sendEmail({
        caseId: c.id,
        kind: 'complaint',
        to: c.company.complaintEmail,
        cc: c.company.legalNoticeEmail,
        subject: c.letter.subject,
        text: c.letter.body,
        html: c.letter.html,
        replyTo: c.email,
      });
      c.outbox.push({ ...mail, kind: 'complaint', to: c.company.complaintEmail, subject: c.letter.subject, at: c.sentAt });
      let sms = null;
      if (c.phone) {
        sms = await world.sendSms({ caseId: c.id, to: c.phone, body: c.smsReceipt });
        c.outbox.push({ ...sms, kind: 'sms_receipt', to: c.phone, subject: 'SMS receipt', at: new Date(world.now()).toISOString() });
      }
      await world.scheduleCall({ caseId: c.id, phone: c.phone, at: c.followUpAt, reason: 'followup' });
      touch(c, 'sms_receipt_sent', `Receipt texted to ${c.phone}`);
      await world.saveCase(c);
      return {
        ok: true,
        caseId: c.id,
        sentTo: c.company.complaintEmail,
        cc: c.company.legalNoticeEmail,
        deliveryMode: mail.mode,
        deadline: c.responseDeadline,
        deadlineText: formatDate(c.responseDeadline),
        followUpAt: c.followUpAt,
        followUpText: formatDate(c.followUpAt),
        amountText: money(c.amount, c.currency),
        sms: sms ? { mode: sms.mode } : null,
        escalation: c.escalationSteps.map((s) => ({ id: s.id, title: s.title })),
      };
    }
    case 'escalate_case': {
      if (!c.sentAt) return { ok: false, error: 'no_complaint_filed' };
      if (!c.escalationSteps?.length) c.escalationSteps = escalationPlan(c.claimType, c.region, c.paymentMethod);
      const step = c.escalationSteps.find((s) => s.id === args.stepId) || c.escalationSteps[0];
      escalateCase(c, step.id, world.now());
      const mail = await world.sendEmail({
        caseId: c.id,
        kind: 'escalation',
        to: c.email || 'caller',
        cc: undefined,
        subject: c.escalation.letter.subject,
        text: c.escalation.letter.body,
        html: c.escalation.letter.html,
        replyTo: c.email,
        target: step.title,
      });
      c.outbox.push({ ...mail, kind: 'escalation', to: step.title, subject: c.escalation.letter.subject, at: c.escalatedAt });
      if (c.phone) {
        const sms = await world.sendSms({
          caseId: c.id,
          to: c.phone,
          body: `In Writing: case ${c.id} escalated. ${step.title} letter is ready and a copy was emailed to you. We will follow up again in 14 days.`,
        });
        c.outbox.push({ ...sms, kind: 'sms_update', to: c.phone, subject: 'SMS update', at: new Date(world.now()).toISOString() });
      }
      await world.saveCase(c);
      return { ok: true, caseId: c.id, escalatedTo: step.title, stepId: step.id, deliveryMode: mail.mode };
    }
    case 'resolve_case': {
      resolveCase(c, args.note || '', world.now());
      await world.saveCase(c);
      return { ok: true, caseId: c.id, status: c.status };
    }
    case 'get_case_status': {
      return {
        ok: true,
        caseId: c.id,
        status: c.status,
        missing: missingFields(c),
        hasComplaint: !!c.sentAt,
        sentAt: c.sentAt,
        responseDeadline: c.responseDeadline,
        followUpAt: c.followUpAt,
        companyResponded: c.companyResponded,
        escalatedAt: c.escalatedAt,
        ...snapshot(c),
      };
    }
    case 'send_sms': {
      if (!c.phone) return { ok: false, error: 'no_phone' };
      const sms = await world.sendSms({ caseId: c.id, to: c.phone, body: args.body });
      c.outbox.push({ ...sms, kind: 'sms', to: c.phone, subject: 'SMS', at: new Date(world.now()).toISOString() });
      await world.saveCase(c);
      return { ok: true, mode: sms.mode };
    }
    case 'set_language': {
      const lang = args.language;
      const map = { 'en-US': 'en-US', 'es-ES': 'es-ES', 'ko-KR': 'ko-KR' };
      if (!map[lang]) return { ok: false, error: 'unsupported_language' };
      c.language = lang;
      await world.saveCase(c);
      ctx.emit?.(buildLanguageSwitch({ ttsLanguage: lang, transcriptionLanguage: lang }));
      return { ok: true, language: lang };
    }
    case 'end_call': {
      ctx.endAfterSpeech?.(args.reason || 'done');
      return { ok: true, ending: true };
    }
    default:
      return { ok: false, error: 'unknown_tool', name };
  }
}

export function snapshot(c) {
  return {
    id: c.id,
    status: c.status,
    claimType: c.claimType,
    companyName: c.companyName,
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
  };
}
