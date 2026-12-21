// Fineprint agents/counsel.js — COUNSEL: deterministic rulebook matcher & redline generator.
// The numbers, durations and rights in redlines come from code; an optional LLM may only rephrase
// wording and must pass the Auditor's overclaim check before it is committed.

import { RULEBOOK, RULE_IDS, SEVERITY_ORDER, ruleById } from '../../data/rulebook.js';
import { sentenceWindow } from '../core/text.js';

function evOf(field) {
  if (!field || !Array.isArray(field.evidence)) return [];
  return field.evidence.map((e) => ({ quote: e.quote, start: e.start, end: e.end }));
}

function firstEvidence(deal, paths) {
  for (const p of paths) {
    const f = getPath(deal, p);
    if (f && f.evidence && f.evidence.length) return evOf(f);
  }
  return [];
}

function getPath(obj, path) {
  return path.split('.').reduce((cur, k) => (cur == null ? null : cur[k]), obj);
}

function fval(deal, path) {
  const f = getPath(deal, path);
  return f && 'value' in f ? f.value : undefined;
}

function fstatus(deal, path) {
  const f = getPath(deal, path);
  return f ? f.status : 'missing';
}

function absenceEvidence(normText, re) {
  if (!normText) return [];
  const m = re.exec(normText);
  if (!m) return [];
  const w = sentenceWindow(normText, m.index, m[0].length);
  return [{ quote: w.quote, start: w.start, end: w.end }];
}

function finding(meta, { why_en, why_ko, evidence, basis, severity, redline_en, redline_ko }) {
  return {
    rule_id: meta.id,
    severity: severity || meta.severity,
    title_en: meta.title_en,
    title_ko: meta.title_ko,
    why_en,
    why_ko,
    benchmark: meta.benchmark_en,
    clause_evidence: evidence || [],
    basis: basis || ((evidence && evidence.length) ? 'clause' : 'absence'),
    redline_en: redline_en || meta.redline_en,
    redline_ko: redline_ko || meta.redline_ko,
    source: meta.source,
    source_url: meta.source_url,
  };
}

/**
 * Evaluate all 14 rules against a DealRecord + normalized document text.
 * Returns { findings, checked_rules, negotiation, coverage } — deterministic for identical inputs.
 */
export function evaluateRulebook(deal, normText = '') {
  const findings = [];
  const t = normText || '';
  const add = (ruleId, payload) => {
    const meta = ruleById(ruleId);
    const f = finding(meta, payload);
    f.id = `F-${ruleId}`;
    findings.push(f);
  };

  const usageTerm = getPath(deal, 'usage_rights.term');
  const usageTermV = fval(deal, 'usage_rights.term');
  const usageTermMissing = usageTerm && usageTerm.status === 'missing';

  // R01 — perpetual / missing usage term
  if (usageTerm && (usageTermMissing || (usageTermV && usageTermV.kind === 'perpetual') || (usageTermV && usageTermV.kind === 'months' && usageTermV.months > 24))) {
    const ev = evOf(usageTerm);
    const isPerp = usageTermV && usageTermV.kind === 'perpetual';
    add('R01', {
      basis: ev.length ? 'clause' : 'absence',
      evidence: ev,
      why_en: isPerp
        ? 'The license to use your content has no end date ("perpetual"), so the brand can keep using it after the campaign — and after you stop working with them — for no extra fee.'
        : usageTermMissing
          ? 'The document mentions usage rights but states no license term, which defaults to unrestricted use in practice.'
          : `The usage license lasts ${usageTermV.months} months, well beyond the typical 3–12 month campaign license.`,
      why_ko: isPerp
        ? '사용권 기간이 없는 영구 라이선스입니다. 캠페인이 끝나고 협업이 종료된 뒤에도 브랜드가 추가 비용 없이 계속 사용할 수 있습니다.'
        : usageTermMissing
          ? '사용권 조항은 있으나 기간이 명시되지 않아 사실상 무제한 사용으로 해석될 수 있습니다.'
          : `사용권 기간이 ${usageTermV.months}개월로, 통상적인 3~12개월 캠페인 라이선스를 크게 초과합니다.`,
      redline_en: usageTermV && usageTermV.kind === 'months' && usageTermV.months > 24
        ? `Limit Brand’s license to 12 months from first posting on the listed channels; renewal only by written agreement and a separate fee (current term: ${usageTermV.months} months).`
        : undefined,
      redline_ko: usageTermV && usageTermV.kind === 'months' && usageTermV.months > 24
        ? `사용권을 최초 게시일로부터 12개월, 명시된 채널로 제한하고 갱신은 서면 합의와 별도 사용료로만 허용(현재 ${usageTermV.months}개월).`
        : undefined,
    });
  }

  // R02 — paid amplification / whitelisting without separate fee
  const paidAmp = fval(deal, 'usage_rights.paid_amplification');
  const whitelist = fval(deal, 'usage_rights.whitelisting');
  if (paidAmp === true || whitelist === true) {
    const ev = [...firstEvidence(deal, ['usage_rights.paid_amplification', 'usage_rights.whitelisting'])];
    add('R02', {
      evidence: ev,
      why_en: 'The brand may run your post as paid advertising, whitelist it from their account or boost it with Spark Ads without paying a separate media license. Paid usage is priced separately because it keeps earning for the brand after your organic post ends.',
      why_ko: '브랜드가 별도 유료 사용료 없이 내 게시물을 유료 광고로 집행하거나 화이트리스트·Spark Ads로 증폭할 수 있습니다. 유료 광고 사용은 유기 게시물 종료 후에도 효익이 남기 때문에 별도 대가를 받는 것이 통례입니다.',
    });
  }

  // R03 — unlimited secondary use
  const secondary = fval(deal, 'usage_rights.secondary_use');
  if (Array.isArray(secondary) && secondary.length > 0) {
    const scopeText = secondary.join(', ');
    const broad = /forever|however|internal training|third-party|repurpose|edit/i.test(scopeText);
    if (broad) {
      add('R03', {
        evidence: firstEvidence(deal, ['usage_rights.secondary_use']),
        why_en: `The brand may edit, repurpose or reuse your content without limits (found: ${scopeText}). That turns one post into an open-ended content library for the brand.`,
        why_ko: `브랜드가 내 콘텐츠를 범위·기간 제한 없이 편집·재활용·재사용할 수 있습니다(발견: ${scopeText}). 게시물 한 건이 브랜드의 무기한 콘텐츠 라이브러리가 됩니다.`,
      });
    }
  }

  // R04 — overbroad / overlong exclusivity
  const exTerm = fval(deal, 'exclusivity.term');
  const exCat = fval(deal, 'exclusivity.category');
  const exEvidence = firstEvidence(deal, ['exclusivity.term', 'exclusivity.category']);
  const exMonths = exTerm && typeof exTerm === 'object' ? (exTerm.months || 0) : 0;
  const catOverbroad = typeof exCat === 'string' && /\b(entire|all\s+categor|any\s+other|beauty\s+and\s+wellness|worldwide|personal\s+care|every)\b/i.test(exCat);
  if (exTerm && ((exMonths > 3) || (exMonths > 0 && catOverbroad))) {
    add('R04', {
      evidence: exEvidence,
      why_en: `Exclusivity blocks you for ${exTerm.raw || exMonths + ' months'}${exCat ? ` across “${exCat}”` : ''}. Long or broad exclusivity should be priced as a separate fee and capped to named competitors.`,
      why_ko: `독점 조항이 ${exTerm.raw || exMonths + '개월'} 동안${exCat ? ` “${exCat}” 범위 전체에 대해` : ''} 다른 협업을 막습니다. 독점이 길거나 넓다면 별도 대가를 받아야 하고 특정 경쟁사로 한정해야 합니다.`,
    });
  }

  // R05 — slow or unclear payment
  const netF = getPath(deal, 'payment_terms.net_days');
  const net = netF ? netF.value : null;
  const netStatus = fstatus(deal, 'payment_terms.net_days');
  const triggerV = fval(deal, 'payment_terms.trigger') || '';
  const triggerVague = /internal verification|\bsole discretion\b|\bcampaign metrics\b|\binternal metrics\b|\bwhen (?:we|brand) (?:are|is) (?:ready|satisfied)\b|after (?:our|brand) internal (?:review|verification)/i.test(triggerV + ' ' + t);
  if (netStatus !== 'extracted' ? (netF && (net == null || netStatus === 'needs_human')) : (net >= 60) || triggerVague) {
    const ev = [...firstEvidence(deal, ['payment_terms.net_days', 'payment_terms.trigger'])];
    const conflictNote = netStatus === 'needs_human' && netF.conflict_values ? ` The document states conflicting terms (${netF.conflict_values.join(' vs ')} days).` : '';
    const conflictKo = netStatus === 'needs_human' && netF.conflict_values ? ` 문서에 상충하는 조건(${netF.conflict_values.join(' vs ')}일)이 있습니다.` : '';
    add('R05', {
      evidence: ev,
      why_en: `Payment is ${net == null ? 'not tied to a firm deadline' : `net-${net}`}${triggerVague ? ' and the trigger depends on vague internal verification' : ''}.${conflictNote} You may wait months for money you already earned.`,
      why_ko: `지급 조건이 ${net == null ? '명확한 기한 없이' : `net-${net}으로`}${triggerVague ? ' 브랜드 내부 검증 등 모호한 조건에 연동되어 있습니다.' : ' 정해져 있습니다.'}${conflictKo} 이미 번 돈을 몇 달간 기다릴 수 있습니다.`,
    });
  }

  // R06 — no late fee
  const late = fval(deal, 'governing.late_fee_pct');
  if (late == null || late === 0) {
    const ev = firstEvidence(deal, ['governing.late_fee_pct', 'payment_terms.net_days']) || absenceEvidence(t, /\blate\s+(?:fee|interest|payment)/i);
    add('R06', {
      evidence: ev,
      basis: ev.length ? 'clause' : 'absence',
      why_en: late === 0 ? 'The contract explicitly says there is no late fee, so the brand has no cost for paying late.' : 'There is no late-fee or interest clause, so the brand has no cost for paying late.',
      why_ko: late === 0 ? '계약서에 연체료가 없다고 명시되어 있어 브랜드가 늦게 지급해도 부담이 없습니다.' : '연체료·지연이자 조항이 없어 브랜드가 지급을 미뤄도 부담이 없습니다.',
    });
  }

  // R07 — no / low kill fee
  const kill = fval(deal, 'termination.kill_fee_pct');
  if (kill == null || kill < 25) {
    const ev = firstEvidence(deal, ['termination.kill_fee_pct', 'deadlines.posting_due']);
    add('R07', {
      evidence: ev,
      basis: ev.length ? 'clause' : 'absence',
      why_en: kill === 0 ? 'The brand can walk away at any time without paying a kill fee, even after you have produced drafts.' : 'No cancellation fee is stated, so you could work for weeks and be cancelled with no payment.',
      why_ko: kill === 0 ? '브랜드가 초안을 받은 뒤에도 킬피 없이 언제든 해지할 수 있습니다.' : '해지 위약금 조항이 없어 몇 주간 작업한 뒤에도 보상 없이 취소될 수 있습니다.',
    });
  }

  // R08 — unlimited / unspecified revisions
  const rev = fval(deal, 'deadlines.revisions');
  if (!rev || rev.kind === 'unlimited') {
    const ev = firstEvidence(deal, ['deadlines.revisions', 'deliverables']);
    add('R08', {
      evidence: ev,
      basis: ev.length ? 'clause' : 'absence',
      why_en: rev && rev.kind === 'unlimited' ? 'Revisions are unlimited: the brand can keep asking for changes until it is satisfied, with no extra pay and no end date.' : 'No revision limit is stated, leaving room for unlimited change requests.',
      why_ko: rev && rev.kind === 'unlimited' ? '수정이 무제한입니다. 브랜드가 만족할 때까지 추가 비용 없이 끝없이 수정을 요구할 수 있습니다.' : '수정 횟수 제한이 없어 무한 수정 요구의 여지가 있습니다.',
    });
  }

  // R09 — no approval SLA
  const sla = fval(deal, 'deadlines.approval_sla_days');
  if (sla == null) {
    const ev = firstEvidence(deal, ['deadlines.approval_sla_days', 'deadlines.draft_due']) || absenceEvidence(t, /\bapprov(?:e|al)\b/i);
    add('R09', {
      evidence: ev,
      basis: ev.length ? 'clause' : 'absence',
      why_en: 'The brand has no deadline to approve drafts or send feedback, yet you are bound to a fixed posting date.',
      why_ko: '브랜드의 초안 승인·피드백 기한은 없는데 크리에이터만 고정된 게시 기한에 묶여 있습니다.',
    });
  }

  // R10 — auto-renewal
  const renewal = fval(deal, 'renewal');
  if (renewal) {
    add('R10', {
      evidence: firstEvidence(deal, ['renewal']),
      why_en: 'The contract renews automatically unless you remember to opt out — an evergreen lock-in for the same fee.',
      why_ko: '자동으로 갱신되는 구조라 해지 통지를 놓치면 같은 조건으로 계약이 계속 연장됩니다.',
    });
  }

  // R11 — disclosure missing or weak
  const disc = getPath(deal, 'disclosure');
  const discV = disc ? disc.value : null;
  const discWeak = disc && disc.note && /weak/i.test(disc.note);
  if (!discV || disc.status === 'missing' || discWeak) {
    const ev = disc && disc.evidence && disc.evidence.length ? evOf(disc) : absenceEvidence(t, /\bdisclos|\b#ad\b|\bsponsor/i);
    add('R11', {
      evidence: ev,
      basis: ev.length ? 'clause' : 'absence',
      why_en: !discV || disc.status === 'missing'
        ? 'The document has no advertising-disclosure clause. FTC 16 CFR Part 255 and Korea’s FTC endorsement guidelines require a clear, conspicuous disclosure, and the brand shares that responsibility.'
        : 'Disclosure is buried in the caption or hashtags only. Regulators expect a clear disclosure that viewers see before engaging (platform label, on-screen text, or the first line); hiding it weakens compliance for both sides.',
      why_ko: !discV || disc.status === 'missing'
        ? '대가관계 표시 조항이 없습니다. 미국 FTC 16 CFR Part 255와 공정거래위원회 「추천·보증 등에 관한 표시·광고 심사지침」은 명확한 표시를 요구하며 브랜드도 책임을 분담합니다.'
        : '표시가 캡션·해시태그에만 묻혀 있습니다. 규제 당국은 소비자가 쉽게 볼 수 있는 위치(플랫폼 라벨, 화면 자막, 첫 줄)의 명확한 표시를 기대하며, 숨김 표기는 양측의 컴플라이언스를 약화합니다.',
    });
  }

  // R12 — unilateral takedown
  if (fval(deal, 'termination.deletion_right')) {
    add('R12', {
      evidence: firstEvidence(deal, ['termination.deletion_right']),
      why_en: 'The brand can demand you delete or remove already-published content at any time for any reason — even after you have been paid.',
      why_ko: '브랜드가 대가 지급 후에도 언제든 임의 사유로 이미 게시된 콘텐츠의 삭제를 요구할 수 있습니다.',
    });
  }

  // R13 — no deadline relief for brand-caused delays
  const relief = /\b(?:extend(?:ed|s|ing)?|extension|postpone(?:d)?)\b[^.]{0,100}\b(?:brand|product|samples?|approval|assets?|late)\b|\b(?:brand|product|samples?)\b[^.]{0,80}\b(?:late|delay(?:ed|s)?)\b[^.]{0,80}\b(?:extend|extension|postpone)/i.test(t);
  if (!relief) {
    const ev = absenceEvidence(t, /\b(?:deadline|post(?:ed|ing)?|publish(?:ed)?|draft)\b/i);
    add('R13', {
      evidence: ev,
      basis: 'absence',
      severity: 'low',
      why_en: 'Deadlines are fixed even if the brand ships the product, assets or approvals late.',
      why_ko: '브랜드가 제품·자료·승인을 늦게 줘도 기한이 그대로 고정되어 있습니다.',
    });
  }

  // R14 — overbroad indemnity / confidentiality
  const indemnity = fval(deal, 'governing.indemnity');
  const confPerp = /confidential[^.]{0,60}(?:in\s+perpetuity|forever|indefinitely)/i.test(t);
  const indemnityBroad = typeof indemnity === 'string' && /any\s+and\s+all|all\s+claims/i.test(indemnity) && !/mutual|each party/i.test(indemnity);
  if (indemnityBroad || confPerp) {
    const ev = firstEvidence(deal, ['governing.indemnity']);
    add('R14', {
      evidence: ev,
      why_en: `${indemnityBroad ? 'You indemnify the brand for “any and all” claims with no cap' : ''}${indemnityBroad && confPerp ? ', and ' : ''}${confPerp ? 'confidentiality lasts forever and only binds you' : ''}. One bad claim could exceed the entire fee.`,
      why_ko: `${indemnityBroad ? '상한 없이 “모든” 청구에 대해 크리에이터가 브랜드를 면책해야 하고' : ''}${indemnityBroad && confPerp ? ', ' : ''}${confPerp ? '비밀유지가 영구적이며 크리에이터에게만 일방적으로 적용됩니다' : ''}. 작은 분쟁 하나가 수수료 전체를 넘을 수 있습니다.`,
    });
  }

  findings.sort((a, b) => (SEVERITY_ORDER[a.severity] ?? 9) - (SEVERITY_ORDER[b.severity] ?? 9) || a.rule_id.localeCompare(b.rule_id));

  const negotiation = buildNegotiation(findings);
  const checked_rules = [...RULE_IDS];

  return { findings, checked_rules, negotiation, coverage: checked_rules.length / RULE_IDS.length };
}

const PRIORITY = ['R01', 'R02', 'R05', 'R04', 'R11', 'R14', 'R07', 'R08', 'R10', 'R12', 'R06', 'R09', 'R03', 'R13'];

function shortAsk(f, lang) {
  const text = lang === 'ko' ? f.title_ko : f.title_en;
  return text;
}

function buildNegotiation(findings) {
  if (!findings.length) {
    return {
      must_have: 'No blocking issues found. Confirm the posting date, invoice details and disclosure wording in writing before you post.',
      must_have_ko: '치명적 위험 조항이 발견되지 않았습니다. 게시 전 게시일·인보이스 정보·대가관계 표시 문구를 서면으로 확인하세요.',
      tradeable: 'If the brand pushes back, you can flex on secondary usage channels in exchange for a firm posting date and net-30 payment.',
      tradeable_ko: '브랜드가 반대한다면 확정 게시일과 net-30 지급을 조건으로 2차 사용 채널 범위를 양보할 수 있습니다.',
      walk_away: 'Walk away if the brand asks you to post without a written disclosure or delays payment beyond net-30.',
      walk_away_ko: '서면 표시광고 문구 없이 게시를 요구하거나 net-30을 넘겨 지급을 미루면 진행하지 마세요.',
    };
  }
  const rank = (f) => PRIORITY.indexOf(f.rule_id);
  const sorted = [...findings].sort((a, b) => rank(a) - rank(b));
  const top = sorted[0];
  const topHigh = sorted.find((f) => f.severity === 'high' || f.severity === 'critical') || top;
  const trade = sorted.find((f) => f.id !== top.id && (f.severity === 'medium' || f.severity === 'low')) || sorted[1] || top;
  return {
    must_have: `Fix first — ${top.title_en}. Ask for: ${top.redline_en}`,
    must_have_ko: `최우선 수정 — ${top.title_ko}. 요구 문구: ${top.redline_ko}`,
    tradeable: `If the brand resists — ${trade.title_en}. You can trade this last in exchange for fixing the must-have terms.`,
    tradeable_ko: `양보 가능 — ${trade.title_ko}. 최우선 조항이 해결되는 조건으로 마지막에 양보할 수 있습니다.`,
    walk_away: `Walk away if the brand refuses to fix: ${topHigh.title_en} — the content would be worth more to the brand than the fee you are paid.`,
    walk_away_ko: `브랜드가 다음 조항을 끝까지 거부하면 진행하지 마세요: ${topHigh.title_ko} — 콘텐츠 가치가 받는 수수료보다 커집니다.`,
    priority_rule_ids: sorted.slice(0, 3).map((f) => f.rule_id),
  };
}

export { RULEBOOK };
