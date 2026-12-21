// Fineprint agents/sentinel.js — SENTINEL: obligation planner, contradiction checker, follow-up drafts, .ics.
// All outbound drafts are created with status "draft". Nothing is ever sent from this app.

import { addDays, addBusinessDays, addRelative, isWeekend, isValidISODate, nextBusinessDay, formatDateLong, formatDateKo, icsDate, todayISO, daysBetween } from '../core/dates.js';

function moneyText(m) {
  if (!m) return '';
  const cur = m.currency || 'USD';
  const sym = cur === 'USD' ? '$' : cur === 'KRW' ? '₩' : cur + ' ';
  return `${sym}${Number(m.amount).toLocaleString('en-US')}`;
}

function fmtDeliverables(d) {
  if (!Array.isArray(d) || !d.length) return 'the agreed content';
  return d.map((x) => `${x.quantity || 1} ${x.platform} ${x.format || 'post'}${x.quantity > 1 ? 's' : ''}`).join(', ');
}

function fmtDeliverablesKo(d) {
  if (!Array.isArray(d) || !d.length) return '합의된 콘텐츠';
  return d.map((x) => `${x.platform} ${x.format || '게시물'} ${x.quantity || 1}건`).join(', ');
}

/** Plan obligations & timelines from a DealRecord + anchor posting date. Pure function. */
export function planObligations({ deal, anchorDate, timezone = 'Asia/Seoul', brandTimezone = 'America/New_York', runId = 'run', now = null }) {
  const anchor = isValidISODate(anchorDate) ? anchorDate : (now ? todayISO(now) : todayISO());
  const items = [];
  const contradictions = [];
  const add = (it) => items.push(it);

  const postingField = deal.deadlines.posting_due;
  const posting = anchor;
  if (postingField && postingField.status === 'missing') {
    contradictions.push({
      code: 'missing_posting_deadline', severity: 'medium',
      detail_en: `The document states no posting deadline; the plan uses the anchor date ${formatDateLong(posting)}. Agree a firm date in writing.`,
      detail_ko: `문서에 게시 기한이 없어 기준일 ${formatDateKo(posting)}을 사용했습니다. 확정 게시일을 서면으로 합의하세요.`,
    });
  }
  const postingIsWeekend = isWeekend(posting);
  if (postingIsWeekend) {
    contradictions.push({
      code: 'posting_on_weekend', severity: 'medium',
      detail_en: `Posting day ${formatDateLong(posting)} falls on a weekend; weekday posting usually gets better reach and support.`,
      detail_ko: `게시일 ${formatDateKo(posting)}이 주말입니다. 평일 게시가 도달·지원 측면에서 유리합니다.`,
      suggestion_date: nextBusinessDay(posting),
    });
  }

  // ---- product & draft ----
  let receipt;
  const receiptAssumed = true;
  const draftField = deal.deadlines.draft_due;
  let draftDue;
  let draftAssumed = false;
  if (draftField && draftField.status === 'extracted' && typeof draftField.value === 'string' && isValidISODate(draftField.value)) {
    draftDue = draftField.value;
    receipt = addDays(draftDue, -3);
  } else if (draftField && draftField.value && typeof draftField.value === 'object' && draftField.value.kind === 'relative') {
    const rel = draftField.value;
    if (rel.anchor === 'product_receipt' || rel.anchor === 'delivery') {
      // Receipt date is not stated: place it far enough before posting that the relative draft deadline lands before posting.
      receipt = addDays(posting, -(rel.days + 5));
      draftDue = addRelative(receipt, { days: rel.days, unit: rel.unit });
      let guard = 0;
      while (draftDue >= posting && guard++ < 60) {
        receipt = addDays(receipt, -1);
        draftDue = addRelative(receipt, { days: rel.days, unit: rel.unit });
      }
    } else if (rel.anchor === 'signing') {
      draftDue = addRelative(addDays(posting, -14), { days: rel.days, unit: rel.unit });
      receipt = addDays(draftDue, -3);
    } else {
      draftDue = addRelative(posting, { days: rel.days, unit: rel.unit });
      receipt = addDays(draftDue, -3);
    }
  } else {
    draftDue = addDays(posting, -5);
    receipt = addDays(draftDue, -3);
    draftAssumed = true;
  }
  if (draftDue > posting) {
    contradictions.push({
      code: 'draft_after_posting', severity: 'critical',
      detail_en: `The draft deadline (${formatDateLong(draftDue)}) is after the planned posting date (${formatDateLong(posting)}). Impossible schedule — renegotiate dates.`,
      detail_ko: `초안 마감(${formatDateKo(draftDue)})이 게시 예정일(${formatDateKo(posting)})보다 늦습니다. 일정이 성립하지 않으므로 기한을 다시 협의해야 합니다.`,
      suggestion_date: addDays(draftDue, 3),
    });
  }
  if (receipt >= draftDue) {
    contradictions.push({
      code: 'receipt_after_draft', severity: 'critical',
      detail_en: `Product receipt (${formatDateLong(receipt)}) is after the draft deadline (${formatDateLong(draftDue)}). Confirm the product delivery date.`,
      detail_ko: `제품 수령 예정일(${formatDateKo(receipt)})이 초안 마감(${formatDateKo(draftDue)})보다 늦습니다. 제품 수령일을 확인해야 합니다.`,
      suggestion_date: addDays(receipt, 2),
    });
  }

  add({ id: 'product_receipt', date: receipt, category: 'logistics', label_en: 'Product / samples received', label_ko: '제품·샘플 수령', detail_en: receiptAssumed ? 'Assumed planning date — confirm the actual delivery date with the brand.' : 'Latest date product should arrive to hit the draft deadline.', detail_ko: receiptAssumed ? '가정한 계획일입니다. 실제 배송일을 브랜드와 확인하세요.' : '초안 기한을 맞추기 위한 최종 제품 도착일입니다.' });
  add({ id: 'draft_due', date: draftDue, category: 'draft', label_en: 'First draft due to Brand', label_ko: '초안 제출', detail_en: draftAssumed ? 'No draft deadline in the document — assumed D-5 before posting.' : 'Send the draft with the disclosure line already in place.', detail_ko: draftAssumed ? '문서에 초안 기한이 없어 게시 D-5로 가정했습니다.' : '대가관계 표시 문구를 넣은 상태로 초안을 발송하세요.' });

  // ---- approval & revisions ----
  const slaField = deal.deadlines.approval_sla_days;
  let sla = { days: 3, unit: 'business' };
  let slaAssumed = false;
  if (slaField && slaField.status === 'extracted' && slaField.value && typeof slaField.value === 'object') {
    sla = { days: slaField.value.days, unit: slaField.value.unit || 'business' };
  } else {
    slaAssumed = true;
    contradictions.push({
      code: 'no_approval_sla', severity: 'medium',
      detail_en: 'No approval turnaround is stated; the plan assumes 3 business days. Ask for an approval SLA so a slow review does not blow your posting date.',
      detail_ko: '브랜드 승인 기한이 없어 3영업일로 가정했습니다. 승인 지연이 게시일에 영향을 주지 않도록 승인 기한 조항을 요구하세요.',
    });
  }
  const approvalDue = addRelative(draftDue, { days: sla.days, unit: sla.unit });
  add({ id: 'approval_due', date: approvalDue, category: 'approval', label_en: 'Brand approval / feedback due', label_ko: '브랜드 승인·피드백 기한', detail_en: slaAssumed ? `Assumed ${sla.days} business days after the draft — the contract states no SLA.` : `Contract allows ${sla.days} ${sla.unit} day(s) for Brand review.`, detail_ko: slaAssumed ? `계약서에 기한이 없어 초안 후 ${sla.days}영업일로 가정했습니다.` : `계약상 브랜드 검토 기한은 ${sla.days}${sla.unit === 'business' ? '영업일' : '일'}입니다.` });
  if (approvalDue >= posting) {
    contradictions.push({
      code: 'approval_collides_with_posting', severity: 'high',
      detail_en: `Approval window (ends ${formatDateLong(approvalDue)}) collides with the posting date (${formatDateLong(posting)}). Posting should be at least 2 business days after approval.`,
      detail_ko: `승인 기한(${formatDateKo(approvalDue)})이 게시일(${formatDateKo(posting)})과 겹칩니다. 승인 후 최소 2영업일 뒤에 게시해야 합니다.`,
      suggestion_date: addBusinessDays(approvalDue, 2),
    });
  }

  const rev = deal.deadlines.revisions;
  let revisionDue = null;
  if (rev && rev.status === 'extracted' && rev.value && rev.value.kind === 'limited' && rev.value.rounds > 0) {
    revisionDue = addBusinessDays(approvalDue, 2);
    add({ id: 'revision_due', date: revisionDue, category: 'draft', label_en: `Revised cut (round 1 of ${rev.value.rounds})`, label_ko: `수정본 제출(최대 ${rev.value.rounds}회 중 1차)`, detail_en: `Contract caps revisions at ${rev.value.rounds} round(s).`, detail_ko: `계약상 수정은 ${rev.value.rounds}회까지입니다.` });
  } else {
    contradictions.push({
      code: rev && rev.value && rev.value.kind === 'unlimited' ? 'unlimited_revisions' : 'missing_revisions',
      severity: 'medium',
      detail_en: rev && rev.value && rev.value.kind === 'unlimited' ? 'Revisions are unlimited in the document. Cap them in writing (e.g. 2 rounds) before starting.' : 'No revision cap is stated; agree on a number of rounds in writing.',
      detail_ko: rev && rev.value && rev.value.kind === 'unlimited' ? '문서상 수정이 무제한입니다. 작업 전에 수정 횟수(예: 2회)를 서면으로 제한하세요.' : '수정 횟수 상한이 없습니다. 몇 회인지 서면으로 합의하세요.',
    });
    if (rev && rev.value && rev.value.kind === 'unlimited') revisionDue = addBusinessDays(approvalDue, 2);
  }

  // ---- posting & disclosure ----
  add({ id: 'posting', date: posting, category: 'posting', label_en: 'Post / publish content', label_ko: '콘텐츠 게시', detail_en: `Deliverables: ${fmtDeliverables(deal.deliverables.status === 'extracted' ? deal.deliverables.value : null)}.`, detail_ko: `산출물: ${fmtDeliverablesKo(deal.deliverables.status === 'extracted' ? deal.deliverables.value : null)}` });
  add({ id: 'disclosure_check', date: posting, category: 'posting', label_en: 'Disclosure visible before publishing', label_ko: '게시 전 대가관계 표시 확인', detail_en: 'Check that the paid-partnership label / #ad is visible without tapping “more”, then keep a screenshot.', detail_ko: '"더보기"를 누르지 않아도 보이는 위치에 대가관계 표시/#ad가 있는지 확인하고 스크린샷을 보관하세요.' });

  // ---- invoice & payment ----
  const netField = deal.payment_terms.net_days;
  let net = 30;
  let netAssumed = false;
  if (netField && netField.status === 'extracted' && typeof netField.value === 'number') {
    net = netField.value;
  } else if (netField && netField.status === 'needs_human' && Array.isArray(netField.conflict_values)) {
    net = Math.max(...netField.conflict_values.filter((n) => typeof n === 'number'));
    netAssumed = true;
  } else {
    netAssumed = true;
  }
  const invoiceDate = addBusinessDays(posting, 1);
  const paymentDue = addDays(invoiceDate, net);
  add({ id: 'invoice', date: invoiceDate, category: 'payment', label_en: 'Send invoice', label_ko: '인보이스 발행', detail_en: `Invoice ${moneyText(deal.compensation.fee.value)} per the agreed terms; keep the sent copy.`, detail_ko: `합의 조건대로 ${moneyText(deal.compensation.fee.value)} 인보이스를 발행하고 사본을 보관하세요.` });
  add({ id: 'payment_due', date: paymentDue, category: 'payment', label_en: 'Payment due', label_ko: '대금 지급 기한', detail_en: netAssumed ? `Assumed net-${net} from the invoice date — confirm in writing.` : `Net-${net} from invoice date ${formatDateLong(invoiceDate)}.`, detail_ko: netAssumed ? `인보이스일로부터 net-${net}으로 가정했습니다. 서면으로 확인하세요.` : `인보이스일(${formatDateKo(invoiceDate)})로부터 net-${net}입니다.` });

  if (netField && netField.status === 'needs_human' && Array.isArray(netField.conflict_values)) {
    contradictions.push({
      code: 'conflicting_payment_terms', severity: 'high',
      detail_en: `The document states conflicting payment deadlines (${netField.conflict_values.join(' vs ')} days). Get one written net term before you post.`,
      detail_ko: `문서에 상충하는 지급 기한(${netField.conflict_values.join(' vs ')}일)이 있습니다. 게시 전에 하나의 net 조건을 서면으로 확정하세요.`,
    });
  } else if (netAssumed) {
    contradictions.push({
      code: 'payment_trigger_unclear', severity: 'high',
      detail_en: 'No firm payment deadline is stated in the document. Payment should be net-30 from invoice; confirm before starting.',
      detail_ko: '문서에 명확한 지급 기한이 없습니다. 인보이스일로부터 net-30을 요구하고 시작 전에 확정하세요.',
    });
  } else if (net >= 60) {
    contradictions.push({
      code: 'net_over_60', severity: 'high',
      detail_en: `Payment window is net-${net} — more than double the usual net-30. Ask for net-30 or a deposit.`,
      detail_ko: `지급 기한이 net-${net}으로 통상 net-30의 두 배가 넘습니다. net-30 또는 선금을 요구하세요.`,
    });
  }

  // ---- follow-ups & escalation ----
  const f1 = paymentDue;
  const f2 = addDays(paymentDue, 7);
  const f3 = addDays(paymentDue, 14);
  const esc = addDays(paymentDue, 21);
  add({ id: 'followup_1', date: f1, category: 'followup', label_en: 'Payment reminder #1', label_ko: '지급 독촉 1차', detail_en: 'Friendly reminder on the due date.', detail_ko: '지급 기한 당일 부드러운 리마인드.' });
  add({ id: 'followup_2', date: f2, category: 'followup', label_en: 'Payment reminder #2 (+7 days)', label_ko: '지급 독촉 2차(+7일)', detail_en: 'Firm reminder; reference the late-fee clause if one exists.', detail_ko: '단호한 2차 독촉. 연체료 조항이 있으면 근거로 인용.' });
  add({ id: 'followup_3', date: f3, category: 'followup', label_en: 'Payment reminder #3 (+14 days)', label_ko: '지급 독촉 3차(+14일)', detail_en: 'Notice of intent to pause work and escalation.', detail_ko: '작업 중단 예고 및 에스컬레이션 통보.' });
  add({ id: 'escalation', date: esc, category: 'escalation', label_en: 'Final notice / escalation (+21 days)', label_ko: '최종 통지·에스컬레이션(+21일)', detail_en: 'Final demand before formal dispute steps.', detail_ko: '정식 분쟁 절차 전 최종 요구.' });

  // ---- drafts ----
  const brand = (deal.parties.brand && deal.parties.brand.value) || 'Brand';
  const creator = (deal.parties.creator && deal.parties.creator.value) || 'Creator';
  const fee = moneyText(deal.compensation.fee.value);
  const delivText = fmtDeliverables(deal.deliverables.status === 'extracted' ? deal.deliverables.value : null);
  const lateFee = deal.governing.late_fee_pct && deal.governing.late_fee_pct.status === 'extracted' ? deal.governing.late_fee_pct.value : null;
  const drafts = [];
  return { items, contradictions, draftMeta: { brand, creator, fee, delivText, lateFee, net, invoiceDate, paymentDue, f2, f3, esc, posting, netAssumed, netField } };
}

/** Full SENTINEL output: timeline + contradictions + drafts + ics. */
export function runSentinel({ deal, findings = [], anchorDate, timezone = 'Asia/Seoul', brandTimezone = 'America/New_York', runId = 'run', now = null }) {
  const plan = planObligations({ deal, anchorDate, timezone, brandTimezone, runId, now });
  const timeline = plan.items.sort((a, b) => a.date.localeCompare(b.date) || a.id.localeCompare(b.id));
  const m = plan.draftMeta;
  const violations = plan.contradictions;

  const drafts = [];
  if (findings.length) {
    const order = ['R01', 'R02', 'R05', 'R04', 'R11', 'R14', 'R07', 'R08', 'R10', 'R12', 'R06', 'R09', 'R03', 'R13'];
    const top = [...findings].sort((a, b) => order.indexOf(a.rule_id) - order.indexOf(b.rule_id)).slice(0, 5);
    const bullets = top.map((f, i) => `${i + 1}. ${f.title_en}\n   Proposed wording: ${f.redline_en}`).join('\n');
    const bulletsKo = top.map((f, i) => `${i + 1}. ${f.title_ko}\n   제안 문구: ${f.redline_ko}`).join('\n');
    drafts.push({
      id: 'draft_redline_request', kind: 'redline_request', status: 'draft',
      subject: `${m.brand} x ${m.creator} — requested changes before signing`,
      subject_ko: `${m.brand} x ${m.creator} — 서명 전 수정 요청`,
      body: `Hi ${m.brand} team,\n\nThanks for the collaboration agreement for ${m.delivText}. I'm excited to work together. Before I sign and start, I'd like to align on a few points so we're both protected and the campaign runs smoothly:\n\n${bullets}\n\nIf these work for you, please send a revised agreement and I'll start right away. If any point is a hard constraint on your side, let me know and we can look at an alternative (for example a shorter license term or a separate fee).\n\nBest,\n${m.creator}`,
      body_ko: `${m.brand} 팀께,\n\n${m.delivText} 협업 계약서 보내주셔서 감사합니다. 함께하게 되어 기쁩니다. 서명·착수 전에 양측이 안전하고 캠페인이 원활히 진행될 수 있도록 몇 가지를 맞추고 싶습니다:\n\n${bulletsKo}\n\n괜찮으시다면 수정된 계약서를 보내주시면 바로 시작하겠습니다. 브랜드 측에서 조정이 어려운 항목이 있으면 알려주세요. 더 짧은 라이선스 기간이나 별도 사용료 등 대안을 함께 검토하겠습니다.\n\n감사합니다,\n${m.creator}`,
      citations: top.map((f) => f.rule_id),
    });
  }

  const feeLabel = m.fee || 'the agreed fee';
  drafts.push({
    id: 'draft_overdue_1', kind: 'overdue_nudge_1', status: 'draft',
    subject: `Quick reminder: invoice for ${m.delivText} (${feeLabel})`,
    subject_ko: `[리마인드] ${m.delivText} 인보이스(${feeLabel}) 지급 안내`,
    body: `Hi ${m.brand} team,\n\nI hope you're well. This is a friendly reminder that my invoice for ${m.delivText} (${feeLabel}) was due on ${formatDateLong(m.paymentDue)}${m.netAssumed ? '' : ` (net-${m.net} from invoice date ${formatDateLong(m.invoiceDate)})`}. I've attached the invoice again. Could you let me know the payment date?\n\nThank you,\n${m.creator}`,
    body_ko: `${m.brand} 팀께,\n\n안녕하세요. ${m.delivText} 인보이스(${feeLabel})의 지급 기한(${formatDateKo(m.paymentDue)})이 지났음을 정중히 알려드립니다. 인보이스를 다시 첨부드립니다. 지급 예정일을 알려주시면 감사하겠습니다.\n\n감사합니다,\n${m.creator}`,
    citations: ['payment_terms'],
  });
  drafts.push({
    id: 'draft_overdue_2', kind: 'overdue_nudge_2', status: 'draft',
    subject: `Second reminder: invoice ${feeLabel} now 7 days overdue`,
    subject_ko: `[2차] ${feeLabel} 인보이스 지급 7일 경과`,
    body: `Hi ${m.brand} team,\n\nOur agreement covers ${m.delivText} and the invoice for ${feeLabel} has now been due for 7 days (due ${formatDateLong(m.paymentDue)}). ${m.lateFee && m.lateFee > 0 ? `Under our agreement, unpaid amounts accrue ${m.lateFee}% interest per month from the due date.` : 'There is currently no late-fee clause; I would like to add one to the next version so payment dates stay firm.'} Please confirm the payment date today or share the remittance notice.\n\nBest,\n${m.creator}`,
    body_ko: `${m.brand} 팀께,\n\n${m.delivText} 관련 ${feeLabel} 인보이스의 지급 기한(${formatDateKo(m.paymentDue)})이 7일 지났습니다. ${m.lateFee && m.lateFee > 0 ? `계약상 미지급 금액에는 기한 다음 날부터 월 ${m.lateFee}%의 지연이자가 가산됩니다.` : '현재는 연체료 조항이 없지만, 지급 기한이 지켜질 수 있도록 다음 버전에 연체료 조항을 추가하고 싶습니다.'} 오늘 중 지급 예정일을 확인해주시거나 송금 내역을 공유해주세요.\n\n감사합니다,\n${m.creator}`,
    citations: ['payment_terms', 'late_fee'],
  });
  drafts.push({
    id: 'draft_overdue_3', kind: 'overdue_escalation', status: 'draft',
    subject: `Final notice before escalation: invoice ${feeLabel} 14 days overdue`,
    subject_ko: `[최종 통지] ${feeLabel} 인보이스 지급 14일 경과`,
    body: `Hi ${m.brand} team,\n\nThis is my final reminder regarding the overdue invoice of ${feeLabel} for ${m.delivText}, which was due on ${formatDateLong(m.paymentDue)} and is now 14 days late.${m.lateFee && m.lateFee > 0 ? ` Interest of ${m.lateFee}% per month applies under our agreement.` : ''} If payment is not received by ${formatDateLong(m.f3)}, I will have to pause any further work with ${m.brand} and refer the matter to ${deal.governing.governing_law && deal.governing.governing_law.value ? `a dispute process under the laws of ${deal.governing.governing_law.value}` : 'a formal dispute process'}.\n\nI'd prefer to resolve this quickly — please let me know the status.\n\n${m.creator}`,
    body_ko: `${m.brand} 팀께,\n\n${m.delivText} 관련 ${feeLabel} 인보이스(지급 기한 ${formatDateKo(m.paymentDue)})가 14일 연체된 건에 대한 최종 통지입니다.${m.lateFee && m.lateFee > 0 ? ` 계약상 월 ${m.lateFee}%의 지연이자가 적용됩니다.` : ''} ${formatDateKo(m.f3)}까지 지급이 확인되지 않으면 추가 작업을 중단하고 정식 분쟁 절차를 진행해야 합니다.\n\n빠르게 해결하고 싶습니다. 현재 진행 상황을 알려주세요.\n\n${m.creator}`,
    citations: ['payment_terms', 'late_fee', 'governing_law'],
  });

  const ics = buildICS({ runId, timeline, timezone, brandTimezone, brand: m.brand, creator: m.creator });

  return { anchor_date: anchorDate, timezone, brand_timezone: brandTimezone, timeline, contradictions: violations, drafts, ics };
}

function icsEscape(s) {
  return String(s ?? '').replace(/\\/g, '\\\\').replace(/\n/g, '\\n').replace(/;/g, '\\;').replace(/,/g, '\\,');
}

const ICS_INCLUDE = new Set(['product_receipt', 'draft_due', 'approval_due', 'revision_due', 'posting', 'invoice', 'payment_due', 'followup_1', 'followup_2', 'escalation']);

export function buildICS({ runId, timeline, timezone, brandTimezone, brand, creator }) {
  const lines = [
    'BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Fineprint//Deal Desk//EN', 'CALSCALE:GREGORIAN',
    `X-WR-CALNAME:${icsEscape(`Fineprint — ${brand || 'Brand'} x ${creator || 'Creator'}`)}`,
    `X-WR-TIMEZONE:${timezone}`,
  ];
  let n = 0;
  for (const it of timeline) {
    if (!ICS_INCLUDE.has(it.id)) continue;
    n++;
    const start = icsDate(it.date);
    const end = icsDate(addDays(it.date, 1));
    lines.push('BEGIN:VEVENT');
    lines.push(`UID:fineprint-${runId}-${it.id}@fineprint.local`);
    lines.push(`DTSTAMP:${icsDate(it.date)}T000000Z`);
    lines.push(`DTSTART;VALUE=DATE:${start}`);
    lines.push(`DTEND;VALUE=DATE:${end}`);
    lines.push(`SUMMARY:${icsEscape(it.label_en)}`);
    lines.push(`DESCRIPTION:${icsEscape(`${it.detail_en}\nTimezones: creator ${timezone}, brand ${brandTimezone}`)}`);
    lines.push('BEGIN:VALARM', 'TRIGGER:-PT9H', 'ACTION:DISPLAY', `DESCRIPTION:${icsEscape(it.label_en)}`, 'END:VALARM');
    lines.push('END:VEVENT');
  }
  lines.push('END:VCALENDAR');
  return lines.join('\r\n') + '\r\n';
}

/** Human approval gate: only this function flips a draft from "draft" to "approved". Never sends. */
export function approveDraft(drafts, draftId, timestamp = new Date().toISOString()) {
  const d = (drafts || []).find((x) => x.id === draftId);
  if (!d) return null;
  if (d.status === 'approved') return d;
  d.status = 'approved';
  d.approved_at = timestamp;
  return d;
}

export { daysBetween };
