// brain.js — ScriptedBrain: a deterministic, offline intake + follow-up agent.
// It uses the same tools and case model as the LLM brains, so the demo works
// with zero API keys (tests, browser simulator, and the phone line fallback).

import { resolveCompany } from './companies.js';
import { missingFields, readback } from './cases.js';
import { CLAIM_TYPES } from './rules.js';
import { ttsNormalize } from './protocol.js';

const MONTHS =
  '(?:january|february|march|april|may|june|july|august|september|october|november|december|jan\.?|feb\.?|mar\.?|apr\.?|jun\.?|jul\.?|aug\.?|sep\.?|sept\.?|oct\.?|nov\.?|dec\.?)';

export function extractEmail(text) {
  const m = String(text || '').match(/[\w.+-]+@[\w-]+(?:\.[\w-]+)+/);
  return m ? m[0].toLowerCase().replace(/\.$/, '') : null;
}

export function extractAmount(text) {
  const t = String(text || '');
  const patterns = [
    [/\$\s*(\d{1,3}(?:,\d{3})+|\d+)(?:\.(\d{1,2}))?/i, 'USD'],
    [/(\d{1,3}(?:,\d{3})+|\d+)(?:\.(\d{1,2}))?\s*(?:dollars?|bucks|usd)\b/i, 'USD'],
    [/(\d{1,3}(?:,\d{3})+|\d+)\s*(?:원|won\b)/i, 'KRW'],
    [/(\d{1,3}(?:,\d{3})+|\d+)(?:\.(\d{1,2}))?\s*(?:euros?|eur)\b/i, 'EUR'],
    [/(\d{1,3}(?:,\d{3})+|\d+)(?:\.(\d{1,2}))?\s*(?:pounds?|gbp|quid)\b/i, 'GBP'],
    [/€\s*(\d{1,3}(?:,\d{3})+|\d+)(?:\.(\d{1,2}))?/i, 'EUR'],
    [/£\s*(\d{1,3}(?:,\d{3})+|\d+)(?:\.(\d{1,2}))?/i, 'GBP'],
  ];
  for (const [re, cur] of patterns) {
    const m = t.match(re);
    if (m) {
      const whole = m[1].replace(/,/g, '');
      const frac = m[2] ? `.${m[2]}` : '';
      const n = Number(whole + frac);
      if (!Number.isNaN(n) && n > 0) return { amount: n, currency: cur };
    }
  }
  return null;
}

export function extractWhen(text) {
  const t = String(text || '');
  const patterns = [
    new RegExp(`(?:since|in|on|during|from|back in)\\s+(?:early\\s+|late\\s+|mid\\s+)?${MONTHS}(?:\\s+\\d{1,2}(?:st|nd|rd|th)?)?(?:,?\\s*\\d{4})?`, 'i'),
    new RegExp(`${MONTHS}\\s+\\d{1,2}(?:st|nd|rd|th)?(?:,?\\s*\\d{4})?`, 'i'),
    /\b(yesterday|today|last (?:night|week|month|year|monday|tuesday|wednesday|thursday|friday|saturday|sunday)|this (?:week|month|morning)|a (?:few|couple) (?:days|weeks|months) ago|\d+ (?:days|weeks|months|years) ago|for (?:about )?(?:two|three|four|five|six|seven|eight|nine|ten|\d+) (?:days|weeks|months|years)|since last \w+)\b/i,
    /\b(?:on )?(?:the )?\d{1,2}(?:st|nd|rd|th)?(?: of)? (?:january|february|march|april|may|june|july|august|september|october|november|december)\b/i,
    /\b\d{4}-\d{2}-\d{2}\b|\b\d{1,2}\/\d{1,2}(?:\/\d{2,4})?\b/,
  ];
  for (const re of patterns) {
    const m = t.match(re);
    if (m) return m[0].trim();
  }
  return null;
}

export function extractPaymentMethod(text) {
  const t = String(text || '').toLowerCase();
  if (/\b(credit|debit|visa|mastercard|amex|card)\b/.test(t)) return 'card';
  if (/\b(bank|ach|checking|transfer|wire|direct debit)\b/.test(t)) return 'bank';
  if (/\bcash\b/.test(t)) return 'cash';
  return null;
}

export function extractClaimType(text) {
  const t = String(text || '').toLowerCase();
  if (!t.trim()) return null;
  const has = (re) => re.test(t);
  if (has(/unauthori[sz]ed|didn'?t (?:charge|authori[sz]e|sign up|approve)|never (?:agreed|authori[sz]ed|signed up|approved)|without my (?:permission|consent|approval)|fraud|someone used my/)) return 'unauthorized_charge';
  if (has(/kept (?:charging|billing)|(?:kept|keeps) (?:charging|billing)|(?:kept|came back|charged) (?:me )?(?:again|every month|recurring|monthly)|recurring|subscription|auto[ -]?renew|renewed|after (?:i |we )?cancel(?:l)?ed|cancel(?:l)?ed.{0,40}(?:still|charged|billing|charge)|still (?:charging|billing)|won'?t cancel|can'?t cancel|membership.{0,30}(?:charged|billing)/)) return 'recurring_charge';
  if (has(/refund.{0,40}(?:never|not|didn'?t|haven'?t|still|promised)|promised.{0,20}refund|never got (?:my |the )?(?:refund|money back)|owe.{0,20}refund/)) return 'refund_not_received';
  if (has(/double charge|charged twice|charged me twice|wrong amount|overcharg|incorrect (?:charge|bill)|billing error|wrong bill/)) return 'billing_error';
  if (has(/broken|defect|damaged|faulty|cracked|doesn'?t work|does not work|not as described|wrong (?:size|item|color|colour|order)|misleading|different from (?:the )?(?:ad|photo|description)|used instead of new/)) return 'defective_product';
  if (has(/never (?:arrived|came|showed up|delivered)|hasn'?t arrived|has not arrived|missing (?:package|order|delivery)|lost (?:my )?(?:package|order|parcel)|(?:late|delayed) (?:delivery|shipment|order)|still waiting for (?:my )?(?:order|package)/)) return 'late_delivery';
  if (has(/(?:service|job|repair|cleaning|plumber|electrician|contractor|tutor|lesson|course).{0,40}(?:never|didn'?t|not) (?:show|come|done|deliver|provide)|paid for.{0,30}(?:never|not) (?:got|received|provided)/)) return 'service_not_delivered';
  return null;
}

export function extractDesiredOutcome(text, c) {
  const t = String(text || '').trim();
  if (!t || t.includes('@')) return null;
  const low = t.toLowerCase();
  const amt = c.amount != null ? ` of ${c.currency === 'USD' ? `$${c.amount}` : `${c.amount} ${c.currency}`}` : '';
  if (/money back|full refund|refund|reimburse|give.{0,10}back|pay me back/.test(low)) {
    if (/cancel/.test(low)) return `cancellation of the subscription and a refund${amt}`;
    return `a full refund${amt}`;
  }
  if (/^refund|just (?:a )?refund|want (?:a )?refund/.test(low) || (/refund/.test(low) && low.split(/\s+/).length <= 4)) return `a full refund${amt}`;
  if (/replace|replacement|exchange/.test(low)) return 'a replacement or a full refund';
  if (/repair|fix/.test(low)) return 'a repair, or a replacement if it cannot be fixed';
  if (/cancel/.test(low)) return 'cancellation of the account and a stop to all further charges';
  if (/written|confirm|in writing|apolog/.test(low)) return 'a written confirmation and a refund';
  // Otherwise take the caller's own words, trimmed.
  const cleaned = t.replace(/^(?:i (?:just )?(?:want|would like|need|'?d like)|please)\s+/i, '').replace(/[.!?]+$/, '');
  return cleaned || null;
}

export function extractName(text, pendingField) {
  const t = String(text || '').trim();
  const m = t.match(/(?:my name is|my name's|i am|i'm|this is|it's|put it under|name is)\s+([A-Za-z][A-Za-z' -]{1,40})/i);
  if (m && pendingField === 'claimantName') return titleCase(m[1].trim());
  if (pendingField === 'claimantName') {
    const cleaned = t.replace(/[.,!?]+$/g, '').replace(/^(?:it's|it is|under|name is)\s+/i, '').trim();
    if (cleaned.split(/\s+/).length <= 5 && /[A-Za-z가-힣]/.test(cleaned)) return titleCase(cleaned);
  }
  if (m) {
    const candidate = m[1].trim();
    if (candidate.split(/\s+/).length <= 5 && !/^(?:not|going|sorry|just|here|looking|trying)/i.test(candidate)) return titleCase(candidate);
  }
  return null;
}

function titleCase(s) {
  return String(s)
    .split(/\s+/)
    .map((w) => (w ? w[0].toUpperCase() + w.slice(1) : w))
    .join(' ');
}

export function extractCompanyName(text, pendingField) {
  const t = String(text || '').trim();
  const reg = resolveCompany(t);
  if (reg) return { name: reg.name, known: true };
  if (pendingField === 'companyName') {
    let cand = t
      .replace(/^(?:it'?s|it is|from|against|the company is|company is|with|about|uh+|um+)\s+/i, '')
      .replace(/[.?!]+$/g, '')
      .replace(/\b(won'?t|refund|charged|charge|keep|keeps|billing|billed)\b.*$/i, '')
      .trim();
    cand = cand.replace(/^(?:the\s+)?/i, '').trim();
    if (cand && cand.split(/\s+/).length <= 5) return { name: titleCase(cand), known: false };
  }
  const m = t.match(/\b(?:from|against|with|by)\s+([A-Z][A-Za-z0-9&.'-]*(?:\s+[A-Z][A-Za-z0-9&.'-]*){0,3})/);
  if (m) return { name: m[1].replace(/[.'-]+$/, '').trim(), known: false };
  return null;
}

export function isConfirm(text) {
  const t = String(text || '').trim().toLowerCase();
  if (/^(no|nope|nah|not|wrong|wait|hold on|actually|hang on|change|fix|incorrect)/.test(t)) return false;
  return /^(yes|yeah|yep|yup|yup|correct|right|that'?s right|sure|ok|okay|confirm|confirmed|sounds good|go ahead|do it|yes please|absolutely|exactly|please do|file it|send it)\b/.test(t);
}

export function isNegative(text) {
  return /^(no|nope|nah|not|wrong|wait|hold on|actually|hang on|change|fix|incorrect)\b/.test(String(text || '').trim().toLowerCase());
}

export function isGoodbye(text) {
  return /\b(bye|goodbye|that'?s all|that'?s it|nothing else|no thanks|hang up|i'?m done|done)\b/i.test(String(text || ''));
}

const QUESTIONS = {
  companyName: 'Which company is this about?',
  narrative: 'Tell me briefly what happened.',
  claimType:
    'What kind of problem is it? A charge you never approved, a subscription that kept billing after you cancelled, a refund that never arrived, a broken or wrong item, or something else?',
  amount: 'How much money is involved?',
  when: 'When did this happen, roughly?',
  paymentMethod: 'How did you pay? Card, or bank transfer?',
  desiredOutcome: 'What would you like them to do? A refund, a cancellation, a replacement?',
  claimantName: 'Whose name should go on the complaint?',
  email: 'And what email should the complaint copy and receipt go to?',
};

export class ScriptedBrain {
  constructor() {
    this.name = 'scripted';
  }

  /**
   * @param {object} c case record (mutated through tools)
   * @param {string} userText
   * @param {object} ctx { run(tool,args), mode, opening, firstTurn }
   * @returns {Promise<string>} agent reply text (plain, spoken)
   */
  async respond(c, userText, ctx) {
    if (!c.asked) c.asked = [];
    const text = String(userText || '').trim();
    if (ctx.mode === 'followup') return this.followup(c, text, ctx);
    if (c.status === 'sent' || c.status === 'escalated' || c.status === 'resolved') {
      return this.afterFiled(c, text, ctx);
    }
    return this.intake(c, text, ctx);
  }

  async intake(c, text, ctx) {
    if (!c.asked) c.asked = [];
    const wasReadback = c._phase === 'readback';
    const pending = this.pendingField(c);
    const slots = this.parseSlots(text, c, pending);
    let changed = [];
    if (Object.keys(slots).length) {
      const res = await ctx.run('update_case', slots);
      changed = res.changed || [];
    }

    if (wasReadback) {
      if (isConfirm(text)) {
        return this.file(c, ctx);
      }
      // Caller is correcting or adding something (already parsed and applied above).
      if (changed.length) {
        if (missingFields(c).length) {
          c._phase = 'collect';
          return `Got it, I updated the case. ${this.question(missingFields(c)[0], c)}`;
        }
        c._phase = 'readback';
        return `Updated. ${ttsNormalize(readback(c))}`;
      }
      if (isNegative(text)) {
        c._phase = 'collect';
        return 'No problem. What should I fix?';
      }
      c._phase = 'readback';
      return `Sorry, I did not catch what to change. ${ttsNormalize(readback(c))}`;
    }

    const missing = this.nextField(c);
    if (!missing) {
      c._phase = 'readback';
      return ttsNormalize(readback(c));
    }
    // We still need something. If the caller's message was substantive, acknowledge lightly.
    const q = this.question(missing, c);
    if (!c.asked.includes(missing)) c.asked.push(missing);
    if (changed.length && c.narrative && missing !== 'narrative' && missing !== 'companyName' && text.split(/\s+/).length > 4) {
      return `${this.ack(c)} ${q}`;
    }
    return this.ack(c, missing) ? `${this.ack(c, missing)} ${q}` : q;
  }

  /** The field the caller is currently answering (the last question asked, if still missing). */
  pendingField(c) {
    const asked = c.asked || [];
    for (let i = asked.length - 1; i >= 0; i--) {
      if (missingFields(c).includes(asked[i])) return asked[i];
    }
    return null;
  }

  ack(c, missing) {
    if (!missing && !c.narrative) return '';
    const map = {
      amount: '',
      companyName: '',
      email: '',
      claimantName: '',
      when: '',
      paymentMethod: '',
      narrative: '',
    };
    return map[missing] ?? '';
  }

  parseSlots(text, c, pendingField) {
    const slots = {};
    if (!text) return slots;
    const low = text.toLowerCase();

    // Narrative: the first substantive description of the problem.
    const storyWords = /\b(charg(?:e|ed|ing)|refund(?:ed)?|broke|broken|cancel(?:l)?ed|never|arrived|owe|paid|bill(?:ed|ing)|deliver(?:ed|y)?|sent|wrong|defect(?:ive)?|fraud|double|promis(?:e|ed)|denied|refused|kept|keeps|stopped|damaged|unauthori[sz]ed|subscri(?:bed|ption)|renew(?:ed)?|took|stole|charged)\b/i;
    if (!c.narrative && text.split(/\s+/).length >= 4 && storyWords.test(text) && !/^(?:hi|hello|hey|yes|no)\b/i.test(text.trim())) {
      const answersAnotherField = pendingField && pendingField !== 'narrative';
      if (!answersAnotherField) slots.narrative = text.trim();
    }

    const ct = extractClaimType(text);
    if (ct) slots.claimType = ct;

    const amt = extractAmount(text);
    if (amt) {
      slots.amount = amt.amount;
      if (!c.sentAt) slots.currency = amt.currency;
      if (amt.currency === 'KRW') slots.region = 'KR';
      else if (amt.currency === 'EUR') slots.region = 'EU';
      else if (amt.currency === 'GBP') slots.region = 'UK';
    }

    const email = extractEmail(text);
    if (email) slots.email = email;

    const when = extractWhen(text);
    if (when) slots.when = when;

    const pay = extractPaymentMethod(text);
    if (pay) slots.paymentMethod = pay;

    const company = extractCompanyName(text, pendingField);
    if (company && (!c.companyName || pendingField === 'companyName' || resolveCompany(text))) {
      slots.companyName = company.name;
    }

    const name = extractName(text, pendingField);
    if (name) slots.claimantName = name;

    // Desired outcome: only when asked or when phrased explicitly.
    if (
      pendingField === 'desiredOutcome' ||
      /\b(i want|i'?d like|i would like|please|i need|just want|want|asking for|i am asking for|give me)\b.{0,40}\b(refund|money back|replace|replacement|repair|cancel|written)\b/i.test(text) ||
      /\b(owes? me (?:a |the |my )?refund|never got (?:my |the )?refund|refund (?:never|not|hasn'?t))\b/i.test(text) ||
      /^(a )?(full )?refund|money back|replacement|repair|cancel(lation)?\b/i.test(text.trim())
    ) {
      const amtKnown = amt ? amt.amount : c.amount;
      const desired = extractDesiredOutcome(text, { amount: amtKnown, currency: amt?.currency || c.currency });
      if (desired) slots.desiredOutcome = desired;
    }

    // "Something else" answer to the classification question.
    if (pendingField === 'claimType' && !ct && /something else|other|not sure|different/.test(low)) slots.claimType = 'other';
    return slots;
  }

  nextField(c) {
    if (!c.companyName) return 'companyName';
    if (!c.narrative) return 'narrative';
    if (!c.claimType) return 'claimType';
    if (c.amount == null) return 'amount';
    if (!c.when && !c.asked.includes('when')) return 'when';
    if (!c.paymentMethod && !c.asked.includes('paymentMethod')) return 'paymentMethod';
    if (!c.desiredOutcome) return 'desiredOutcome';
    if (!c.claimantName) return 'claimantName';
    if (!c.email) return 'email';
    return null;
  }

  question(field, c) {
    if (field === 'companyName' && c.companyName) return 'Sorry — which company is the complaint against?';
    return QUESTIONS[field] || QUESTIONS.narrative;
  }

  async file(c, ctx) {
    const res = await ctx.run('file_complaint', { confirm: true });
    if (!res.ok) {
      c._phase = 'collect';
      if (res.missing?.length) return `I still need one thing. ${this.question(res.missing[0], c)}`;
      return 'Something went wrong filing the complaint. Let me try again in a moment.';
    }
    c._phase = 'filed';
    const steps = res.escalation || [];
    const next = steps.length ? `If they don't pay by then, the next step is ${steps[0].title.toLowerCase()}${steps[1] ? `, then ${steps[1].title.toLowerCase()}` : ''}.` : '';
    await ctx.run('end_call', { reason: 'filed' });
    return ttsNormalize(
      `Done. Case ${res.caseId} is open. I emailed your written complaint to ${res.sentTo}, and sent a copy to their legal notice address. The company's reply deadline is ${res.deadlineText}. I texted you the case number, and I will call you on ${res.followUpText} if they haven't responded. ${next} Thanks for calling In Writing. Goodbye.`,
    );
  }

  async afterFiled(c, text, ctx) {
    // A returning caller asking about a case that was already filed.
    if (/escalat|they (?:didn'?t|haven'?t|never)|no reply|not replied|refund(?:ed)?|paid|resolved|got (?:my )?money/i.test(text)) {
      if (/refund(?:ed)?|paid|resolved|got (?:my )?money|they replied/i.test(text)) {
        await ctx.run('resolve_case', { note: 'Caller reported the company resolved the dispute.' });
        return ttsNormalize(`Great news. I have marked case ${c.id} as resolved. I'll stop the follow-up calls. Thanks for telling me. Goodbye.`);
      }
      return this.escalateNow(c, ctx);
    }
    await ctx.run('end_call', { reason: 'returning_caller_status' });
    return ttsNormalize(
      `Case ${c.id} against ${c.companyName} is ${c.status === 'escalated' ? 'escalated' : 'open'}. The company's reply deadline was ${new Date(c.responseDeadline).toLocaleDateString('en-US', { month: 'long', day: 'numeric', year: 'numeric' })}. ${
        c.escalatedAt ? `It was escalated on ${new Date(c.escalatedAt).toLocaleDateString('en-US', { month: 'long', day: 'numeric' })}.` : 'If you have not heard back, say escalate and I will send the escalation letter now.'
      } Goodbye.`,
    );
  }

  async escalateNow(c, ctx) {
    c.escalationSteps = c.escalationSteps?.length ? c.escalationSteps : [];
    const res = await ctx.run('escalate_case', {});
    await ctx.run('end_call', { reason: 'escalated' });
    if (!res.ok) return 'I could not escalate this case right now. Please call back and we will fix it.';
    return ttsNormalize(
      `Done. I escalated case ${c.id} and prepared the letter for ${res.escalatedTo}. A copy is in your email and I texted you the update. Keep an eye out for a reply within fourteen days. Goodbye.`,
    );
  }

  async followup(c, text, ctx) {
    if (c._followupDone) {
      await ctx.run('end_call', { reason: 'followup_done' });
      return 'Thanks for letting me know. Goodbye.';
    }
    // Already resolved or escalated in an earlier turn of this call.
    if (c.status === 'resolved') return 'That case is already resolved. Goodbye.';

    const resolved = /(?:they (?:did|have) )?(?:paid|refunded|gave me|sent (?:me )?(?:the )?money|fixed|replaced|resolved|sorted|refund(?:ed)? (?:came|arrived)|i got (?:it|my money|the refund))/i.test(text);
    const refuted = /(?:haven'?t|haven'?t|didn'?t|no reply|no answer|nothing|not yet|no|ignored|refused|denied|rejected)/i.test(text);
    const wantsEscalate = /(?:escalat|go ahead|yes|please|do it|file|report|chargeback|dispute)/i.test(text);

    if (resolved && !/not|haven't|didn't/i.test(text)) {
      await ctx.run('resolve_case', { note: 'Company paid or fixed the issue.' });
      c._followupDone = true;
      await ctx.run('end_call', { reason: 'resolved' });
      return ttsNormalize(`Great. I have closed case ${c.id} as resolved and cancelled any further follow-ups. Congratulations, and thanks for letting me know. Goodbye.`);
    }
    if (wantsEscalate || refuted) {
      c._followupDone = true;
      return this.escalateNow(c, ctx);
    }
    return `It's In Writing calling about case ${c.id} against ${c.companyName}. Their reply deadline was ${new Date(c.responseDeadline).toLocaleDateString('en-US', { month: 'long', day: 'numeric' })}. Have they replied to you?`;
  }
}

export function followupOpening(c) {
  return ttsNormalize(
    `Hi, this is In Writing calling about your case ${c.id} against ${c.companyName}. Your complaint was sent on ${new Date(c.sentAt).toLocaleDateString('en-US', { month: 'long', day: 'numeric' })} and their reply deadline was ${new Date(c.responseDeadline).toLocaleDateString('en-US', { month: 'long', day: 'numeric' })}. Have they replied, or paid? If not, I can escalate it today.`,
  );
}

export const SCRIPTED_PROMPT_TEXT = `You are the intake agent for In Writing, a consumer complaint hotline.`;
export const claimTypeLabel = (k) => CLAIM_TYPES[k]?.label || 'Consumer dispute';
