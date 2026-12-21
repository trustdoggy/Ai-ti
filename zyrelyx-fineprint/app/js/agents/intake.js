// Fineprint agents/intake.js — INTAKE: deterministic deal structurer.
// Every field carries value, confidence, evidence[{quote,start,end}] (normalized coordinates) and status.
// Absence is reported as "missing" — the engine never invents a term.

import { sentenceWindow, verifyEvidenceList } from '../core/text.js';
import { parseDateString, parseDateWithYear, isValidISODate } from '../core/dates.js';

const NUM_WORDS = { one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, a: 1, an: 1 };

const MONEY_RE = /(?:(?:USD|KRW|EUR|GBP|CAD|AUD)\s*)?(?:[$₩€£]\s?\d[\d,]*(?:\.\d+)?|\d[\d,]*(?:\.\d+)?\s?(?:USD|KRW|EUR|GBP|CAD|AUD))/;

export function parseMoney(str) {
  if (!str) return null;
  const s = String(str);
  let m = s.match(/(?:([$₩€£])\s?(\d[\d,]*(?:\.\d+)?))|(?:(USD|KRW|EUR|GBP|CAD|AUD)\s*(\d[\d,]*(?:\.\d+)?))|(?:(\d[\d,]*(?:\.\d+)?)\s?(USD|KRW|EUR|GBP|CAD|AUD))/i);
  if (!m) return null;
  const symbol = m[1];
  const code = (m[3] || m[6] || '').toUpperCase();
  const numStr = m[2] || m[4] || m[5];
  const amount = Number(numStr.replace(/,/g, ''));
  const currency = code || ({ '$': 'USD', '₩': 'KRW', '€': 'EUR', '£': 'GBP' }[symbol] || 'USD');
  return { amount, currency };
}

function evAt(normText, index, length) {
  const w = sentenceWindow(normText, index, length);
  return [{ quote: w.quote, start: w.start, end: w.end }];
}

function field(value, { status = 'extracted', confidence = 0.8, evidence = [], note = undefined, sha } = {}) {
  const f = { value, status, confidence, evidence };
  if (note) f.note = note;
  if (sha) f.sha = sha;
  return f;
}

function missing(note) {
  return field(null, { status: 'missing', confidence: 0, evidence: [], note });
}

function sentenceBoundsAt(text, index) {
  let s = index;
  while (s > 0) {
    const prev = text[s - 1];
    if (/[.!?]/.test(prev) && /\s/.test(text[s] || '')) break;
    if (s < index - 220) break;
    s--;
  }
  while (s < index && /\s/.test(text[s])) s++;
  let e = index;
  while (e < text.length) {
    const cur = text[e];
    if (/[.!?]/.test(cur) && (e + 1 >= text.length || /\s/.test(text[e + 1]))) { e++; break; }
    if (e - s > 360) break;
    e++;
  }
  return { start: s, end: e, text: text.slice(s, e) };
}

function allMatches(text, re) {
  const out = [];
  const rx = new RegExp(re.source, re.flags.includes('g') ? re.flags : re.flags + 'g');
  let m;
  while ((m = rx.exec(text)) !== null) {
    out.push({ match: m, index: m.index, end: m.index + m[0].length });
    if (m[0].length === 0) rx.lastIndex++;
  }
  return out;
}

function firstSentenceWith(text, re) {
  const m = re.exec(text);
  if (!m) return null;
  return { m, ...sentenceBoundsAt(text, m.index) };
}

function classifyExclusivityRestriction(sentence) {
  // true when the clause explicitly says "no exclusivity" / "non-exclusive"
  return /\bno\s+(?:other\s+)?exclusiv|\bnon[- ]exclusive\b|\bnot\s+exclusive\b/i.test(sentence);
}

const PLATFORM_RE = /\b(\d+|one|two|three|four|a|an)?\s*(Instagram|TikTok|YouTube|X|Twitter|Facebook|Pinterest|Twitch|LinkedIn)\b(?:\s*(Reels?|Stories|Story|videos?|Shorts?|posts?|tweets?|lives?))?/gi;
const DELIVERABLE_VERB_RE = /\b(deliver|deliverables?|create|creat(?:e|ing)|produce|publish|post(?:ing)?|upload|submit|feature|love|want|need|looking for)\b/i;

export function extractDeliverables(normText) {
  const results = [];
  for (const { match: m, index } of allMatches(normText, PLATFORM_RE)) {
    const platform = m[2];
    const formatRaw = m[3] || null;
    if (!platform) continue;
    const bounds = sentenceBoundsAt(normText, index);
    if (!DELIVERABLE_VERB_RE.test(bounds.text)) continue;
    // Skip sentences that only talk about usage/rights on channels, not creation
    if (/usage|license|rights|may use|channels/i.test(bounds.text) && !/\b(create|produce|publish|post|deliver)\b/i.test(bounds.text)) continue;
    const qtyRaw = m[1] ? (NUM_WORDS[m[1].toLowerCase()] ?? parseInt(m[1], 10)) : null;
    const FORMATS = { reels: 'Reel', reel: 'Reel', stories: 'Story', story: 'Story', shorts: 'Short', short: 'Short', videos: 'video', video: 'video', posts: 'post', post: 'post', tweets: 'tweet', tweet: 'tweet', lives: 'live', live: 'live' };
    const format = formatRaw ? (FORMATS[formatRaw.toLowerCase()] || formatRaw) : 'post';
    const platformNorm = platform === 'Twitter' ? 'X' : platform;
    let platformOut = platformNorm;
    if (platformNorm === 'X' && /^(Reel|Story|Short|video|post|tweet|live)$/i.test(format)) platformOut = 'X';
    // "1 Reel" right after "3 Instagram Stories" has no platform match (platform group required), so merge below.
    const existing = results.find((d) => d.platform === platformOut && d.format.toLowerCase() === format.toLowerCase() && d.start === bounds.start);
    if (existing) existing.quantity += qtyRaw || 0;
    if (!existing) results.push({ platform: platformOut, format, quantity: qtyRaw || 1, start: bounds.start, end: bounds.end });
  }
  // Handle platform-less formats like "1 Reel" / "2 Stories" that follow a platform in the same sentence.
  for (const { match: m, index } of allMatches(normText, /\b(\d+|one|two|three|four)\s+(Reels?|Stories|Story|Shorts?|videos?|posts?|tweets?)\b/gi)) {
    const bounds = sentenceBoundsAt(normText, index);
    if (!DELIVERABLE_VERB_RE.test(bounds.text)) continue;
    const FORMATS2 = { reels: 'Reel', stories: 'Story', shorts: 'Short', videos: 'video', posts: 'post', tweets: 'tweet' };
    const format = FORMATS2[m[2].toLowerCase()] || m[2];
    const already = results.find((d) => d.start === bounds.start && d.format.toLowerCase() === format.toLowerCase());
    if (already) continue;
    const qty = NUM_WORDS[m[1].toLowerCase()] ?? parseInt(m[1], 10);
    const prior = results.find((d) => d.start === bounds.start);
    // Only add if a platform was named in this sentence before this match.
    if (prior && prior.platform && bounds.end >= index) {
      const exists = results.find((d) => d.start === bounds.start && d.format.toLowerCase() === format.toLowerCase());
      if (exists) exists.quantity += qty;
      else results.push({ platform: prior.platform, format, quantity: qty, start: bounds.start, end: bounds.end });
    }
  }
  // Deduplicate by platform+format within same sentence, prefer first quantity
  const seen = new Map();
  for (const r of results) {
    const k = `${r.start}|${r.platform}|${r.format.toLowerCase()}`;
    if (!seen.has(k)) seen.set(k, { platform: r.platform, format: r.format, quantity: r.quantity, start: r.start, end: r.end });
  }
  return [...seen.values()].sort((a, b) => a.start - b.start || a.platform.localeCompare(b.platform));
}

function extractDatesIn(sentenceBounds) {
  const dates = [];
  for (const { match: m, index } of allMatches(sentenceBounds.text, /\b(?:\d{4}-\d{2}-\d{2}|\d{1,2}\/\d{1,2}\/\d{4}|(?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Sept|Oct|Nov|Dec)[a-z]*\.?\s+\d{1,2}(?:st|nd|rd|th)?(?:,?\s+\d{4})?|\d{1,2}\s+(?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Sept|Oct|Nov|Dec)[a-z]*\.?\s+\d{4})\b/gi)) {
    const parsed = parseDateWithYear(m[0], 2027);
    if (parsed) dates.push({ iso: parsed, raw: m[0], index: sentenceBounds.start + index });
  }
  return dates;
}

function parseRelative(sentence) {
  const m = sentence.match(/within\s+(\d+)\s+(business\s+|calendar\s+)?days?\s+(?:of|after|from)\s+(?:creator'?s\s+|brand'?s\s+|the\s+)?(receipt\s+of\s+(?:the\s+)?product(?:\s+samples?)?|product\s+receipt|receipt|delivery|posting(?:\s+date)?|publication|publishing|approval|invoice|sale(?:\s+is\s+confirmed)?|signing|execution)/i);
  if (!m) return null;
  const anchorRaw = m[3].toLowerCase();
  let anchor = 'posting';
  if (/receipt|delivery|product/.test(anchorRaw)) anchor = 'product_receipt';
  else if (/approval/.test(anchorRaw)) anchor = 'approval';
  else if (/invoice/.test(anchorRaw)) anchor = 'invoice';
  else if (/sale/.test(anchorRaw)) anchor = 'sale';
  else if (/signing|execution/.test(anchorRaw)) anchor = 'signing';
  return { days: parseInt(m[1], 10), unit: /business/i.test(m[2] || '') ? 'business' : 'calendar', anchor, raw: m[0] };
}

function pickMatch(normText, regexes, valueFn, opts = {}) {
  for (const re of regexes) {
    const rx = new RegExp(re.source, re.flags.replace('g', ''));
    const m = rx.exec(normText);
    if (!m) continue;
    const value = valueFn(m, normText, m.index);
    if (value === undefined || value === null) continue;
    return field(value, {
      status: opts.status || 'extracted',
      confidence: opts.confidence ?? 0.8,
      evidence: evAt(normText, m.index, m[0].length),
    });
  }
  return null;
}

function str(v) {
  return typeof v === 'string' ? v.trim().replace(/^["“]|["”]$/g, '').trim() : v;
}

/** Main deterministic extractor. Returns a DealRecord (see core/schema.js). */
export function extractDeal(normText) {
  const t = normText;
  const sentences = [];
  let cursor = 0;
  for (let i = 0; i < t.length; i++) {
    const ch = t[i];
    if (/[.!?]/.test(ch) && (i + 1 >= t.length || /\s/.test(t[i + 1])) && !/\b(Inc|LLC|Ltd|Co|Corp|No|vs|e\.g|i\.e|Mr|Ms|Dr|St)\.$/.test(t.slice(Math.max(0, i - 6), i + 1))) {
      const s = t.slice(cursor, i + 1).trim();
      if (s) sentences.push({ start: cursor, end: i + 1, text: s });
      cursor = i + 1;
    }
  }
  if (cursor < t.length && t.slice(cursor).trim()) sentences.push({ start: cursor, end: t.length, text: t.slice(cursor).trim() });

  const findSentence = (re) => sentences.find((s) => re.test(s.text)) || null;
  const sentField = (s, value, opts = {}) => {
    if (!s) return missing();
    return field(value, {
      status: opts.status || 'extracted',
      confidence: opts.confidence ?? 0.78,
      evidence: [{ quote: s.text, start: s.start, end: s.end }],
    });
  };

  // ---------- parties ----------
  let brand = pickMatch(t, [
    /\bBrand\s*[:\-–]\s*([^\n(]{1,70}?)(?=\s*\(|\s*[.;]|\s+Creator\b|$)/i,
    /\bbetween\s+(.{2,70}?)\s*\(["“]?Brand["”]?\)/i,
  ], (m) => str(m[1]).replace(/\s+\d+$/, '').trim() || undefined, { confidence: 0.9 });
  if (!brand) {
    brand = pickMatch(t, [
      /From:[^@]{0,40}@\s*([A-Z][A-Za-z0-9]+)/,
      /(?:collab|partnership|sponsorship)\s+with\s+([A-Z][A-Za-z0-9]+)/i,
      /\b([A-Z][A-Za-z0-9&.'-]+(?:\s+[A-Z][A-Za-z0-9&.'-]+){0,3}\s+(?:Inc|LLC|Ltd|Co|Corp)\.?)/,
    ], (m) => str(m[1]) || undefined, { confidence: 0.6 });
    if (brand) brand.status = 'assumed';
  }
  brand = brand || missing('no brand name found');

  let creator = pickMatch(t, [
    /\bCreator\s*[:\-–]\s*([^\n(]{1,60}?)(?=\s*\(|\s*[.;]|\s+Effective\b|\s+\d+\s*[.)]|$)/i,
    /\band\s+(.{2,60}?)\s*\(["“]?Creator["”]?\)/i,
  ], (m) => str(m[1]).replace(/\s+\d+$/, '').trim() || undefined, { confidence: 0.9 });
  creator = creator || missing('no creator name found');

  // ---------- compensation ----------
  let fee = null;
  const feeRe = new RegExp(
    `(?:flat\\s+)?(?:fee|compensation|retainer|budget)\\s*(?:of|is|:|in\\s+the\\s+amount\\s+of)?\\s*(${MONEY_RE.source})|pay\\s+(?:Creator\\s+)?(?:a\\s+(?:flat\\s+)?(?:fee|total)\\s+of\\s+)?(${MONEY_RE.source})`,
    'i'
  );
  const feeM = feeRe.exec(t);
  if (feeM) {
    const money = parseMoney(feeM[1] || feeM[2]);
    if (money) fee = field(money, { confidence: 0.9, evidence: evAt(t, feeM.index, feeM[0].length) });
  }
  if (!fee) {
    // fallback: first money in a sentence that mentions fee/pay/compensation
    const s = sentences.find((x) => /\b(fee|pay|paid|compensation|retainer)\b/i.test(x.text) && MONEY_RE.test(x.text));
    if (s) {
      const mm = parseMoney(s.text.match(MONEY_RE)[0]);
      if (mm) fee = field(mm, { confidence: 0.7, evidence: [{ quote: s.text, start: s.start, end: s.end }] });
    }
  }
  fee = fee || missing('no fixed fee found');

  const currency = fee.value ? field(fee.value.currency, { confidence: fee.confidence, evidence: fee.evidence }) : missing('no currency found');

  const commission = pickMatch(t, [
    /(\d+(?:\.\d+)?)\s?%\s*(?:commission|of\s+net\s+sales|of\s+sales|of\s+revenue|affiliate)/i,
    /commission\s*(?:of|rate\s+of|rate|:)?\s*(\d+(?:\.\d+)?)\s?%/i,
  ], (m) => Number(m[1]), { confidence: 0.88 }) || missing('no commission % found');

  const affiliate = pickMatch(t, [
    /(?:affiliate\s+code|promo\s+code|discount\s+code|coupon\s+code|referral\s+code|code)\s*[:#]?\s*["“]?([A-Z0-9][A-Z0-9_-]{2,})["”]?/i,
  ], (m) => m[1], { confidence: 0.85 }) || missing('no affiliate code found');

  const product = pickMatch(t, [
    /(?:free\s+)?(?:PR\s+package|product\s+samples?|gifted\s+(?:product|items?)|product\s+seeding|seeding|provide(?:s|d)?\s+(?:one|two|\d+)?\s*[\w\s-]{0,30}?\bunit(?:\s*\([^)]*\))?\s+as\s+a\s+gift|product\s+as\s+a\s+gift)/i,
  ], (m) => m[0].trim(), { confidence: 0.8 }) || missing('no product/gift compensation found');

  // ---------- payment terms ----------
  const netCandidates = [];
  for (const m of allMatches(t, /\bnet[\s-]?(\d{1,3})\b/gi)) {
    netCandidates.push({ days: parseInt(m.match[1], 10), index: m.index, len: m.match[0].length, kind: 'net' });
  }
  for (const m of allMatches(t, /within\s+(\d{1,3})\s+(?:calendar\s+)?days\s+(?:after|of|from)\s+(?:the\s+)?(?:invoice|posting|publication|delivery|approval|sale|receipt|publishing)/gi)) {
    const days = parseInt(m.match[1], 10);
    if (!netCandidates.some((c) => c.days === days && Math.abs(c.index - m.index) < 120)) netCandidates.push({ days, index: m.index, len: m.match[0].length, kind: 'within' });
  }
  for (const m of allMatches(t, /within\s+(\d{1,3})\s+days\s+after\s+(?:the\s+)?invoice\s+date/gi)) {
    const days = parseInt(m.match[1], 10);
    if (!netCandidates.some((c) => c.days === days)) netCandidates.push({ days, index: m.index, len: m.match[0].length, kind: 'within' });
  }
  let netDays;
  if (netCandidates.length === 0) {
    netDays = missing('no payment deadline (net days) found');
  } else {
    const distinct = [...new Set(netCandidates.map((c) => c.days))];
    if (distinct.length > 1) {
      // conflicting terms: report needs_human, keep the first as provisional value
      const c = netCandidates[0];
      netDays = field(c.days, {
        status: 'needs_human', confidence: 0.4,
        evidence: netCandidates.map((x) => evAt(t, x.index, x.len)[0]),
        note: `conflicting payment deadlines in document: ${distinct.join(', ')} days`,
      });
      netDays.conflict_values = distinct;
    } else {
      const c = netCandidates[0];
      netDays = field(c.days, { confidence: 0.9, evidence: evAt(t, c.index, c.len) });
    }
  }

  let trigger = null;
  for (const re of [
    /\b(?:payment|invoice|amount|fee)\b[^.]{0,40}?\b(?:due|payable|paid)\b[^.]{0,90}?(?:after|following|upon|within|from|of)\b[^.]{0,70}/i,
    /\b(?:within|after|following)\s+(?:the\s+)?(?:invoice|posting|publication|sale|approval)[^.]{0,60}/i,
    /\bpayment\s+trigger\s*[:\-–]\s*[^.]{0,120}/i,
  ]) {
    const m = re.exec(t);
    if (m) { trigger = field(m[0].trim().replace(/[,;]$/, ''), { confidence: 0.75, evidence: evAt(t, m.index, m[0].length) }); break; }
  }
  trigger = trigger || missing('no payment trigger found');

  const invoiceMethod = pickMatch(t, [
    /\b(?:invoice|payable\s+by\s+invoice|PayPal|wire\s+transfer|bank\s+transfer|ACH|direct\s+deposit)\b[^.]{0,70}/i,
  ], (m) => m[0].trim(), { confidence: 0.65 }) || missing('no invoice method found');
  if (invoiceMethod.status === 'extracted') invoiceMethod.status = 'assumed';

  // ---------- deliverables & deadlines ----------
  const deliv = extractDeliverables(t);
  const deliverables = deliv.length
    ? field(deliv.map(({ platform, format, quantity }) => ({ platform, format, quantity })), {
        confidence: 0.82,
        evidence: deliv.map((d) => sentenceWindow(t, Math.max(d.start, 0), 10)).filter((v, i, a) => a.findIndex((x) => x.start === v.start) === i).map((v) => ({ quote: v.quote, start: v.start, end: v.end })),
      })
    : missing('no deliverables found');

  // posting deadline
  let postingDue = null;
  for (const s of sentences) {
    if (!/\b(post(?:ed|ing)?|publish(?:ed|ing)?|go\s+live|live\s+by|upload(?:ed)?)\b/i.test(s.text)) continue;
    const dates = extractDatesIn(s);
    if (dates.length) {
      postingDue = field(dates[0].iso, { confidence: 0.88, evidence: [{ quote: s.text, start: s.start, end: s.end }] });
      break;
    }
    const rel = parseRelative(s.text);
    if (rel && /post|publish|live|upload/i.test(s.text) && /posting|publication|publishing/i.test(rel.anchor)) {
      postingDue = field({ kind: 'relative', ...rel, needs_anchor: false }, { status: 'needs_human', confidence: 0.5, evidence: [{ quote: s.text, start: s.start, end: s.end }] });
      break;
    }
  }
  postingDue = postingDue || missing('no posting deadline found');

  // draft deadline
  let draftDue = null;
  for (const s of sentences) {
    if (/\bdraft(?:s|ers)?\b|\bfirst\s+version\b|\brough\s+cut\b/i.test(s.text)) {
      const dates = extractDatesIn(s);
      if (dates.length) {
        draftDue = field(dates[0].iso, { confidence: 0.85, evidence: [{ quote: s.text, start: s.start, end: s.end }] });
        break;
      }
      const rel = parseRelative(s.text);
      if (rel) {
        draftDue = field({ kind: 'relative', ...rel, needs_anchor: rel.anchor === 'product_receipt' || rel.anchor === 'signing' }, {
          status: rel.anchor === 'product_receipt' || rel.anchor === 'signing' ? 'needs_human' : 'extracted',
          confidence: 0.6,
          evidence: [{ quote: s.text, start: s.start, end: s.end }],
          note: rel.anchor === 'product_receipt' ? 'relative to product receipt date (not stated in the document)' : undefined,
        });
        break;
      }
    }
  }
  draftDue = draftDue || missing('no draft deadline found');

  const approvalSla = pickMatch(t, [
    /(?:approv(?:e[sd]?|al|ing)|comments?|feedback|respond|response|review[^.]{0,20}?)\b[^.]{0,90}?within\s+(\d+)\s+(business\s+)?(?:days|business\s+days)/i,
    /within\s+(\d+)\s+(business\s+)?days?\s+(?:of|after)\s+(?:receiving|receipt\s+of)\s+(?:each\s+)?(?:draft|content|video)/i,
  ], (m) => ({ days: Number(m[1]), unit: /business/i.test(m[2] || m[0]) ? 'business' : 'calendar' }), { confidence: 0.8 }) || missing('no approval SLA found');

  let revisions;
  const unlim = /\bunlimited\s+(?:revisions?|edits?|changes?)\b/i.exec(t);
  const lim = /(?:up\s+to\s+|max(?:imum)?\s+)?(\d+|one|two|three|four)\s+(?:rounds?\s+of\s+)?(?:revisions?|edits?)\b/i.exec(t);
  if (unlim) {
    revisions = field({ kind: 'unlimited' }, { confidence: 0.9, evidence: evAt(t, unlim.index, unlim[0].length) });
  } else if (lim) {
    const n = NUM_WORDS[lim[1].toLowerCase()] ?? parseInt(lim[1], 10);
    revisions = field({ kind: 'limited', rounds: n }, { confidence: 0.85, evidence: evAt(t, lim.index, lim[0].length) });
  } else {
    revisions = missing('no revision limit found');
  }

  // ---------- usage rights ----------
  const usageSentences = sentences.filter((s) => /\b(usage|license|licence|rights?|use\s+(?:the|your|this)\s+content|use,\s+reproduce|reuse|may\s+use|repost|repurpose)\b/i.test(s.text));
  const usageEvidence = usageSentences.length ? [{ quote: usageSentences[0].text, start: usageSentences[0].start, end: usageSentences[0].end }] : [];

  let usageTerm = null;
  const perpRe = /\b(perpetu(?:al|ity)|in\s+perpetuity|indefinitely|forever|irrevocable\s+license)\b/i;
  for (const s of (usageSentences.length ? usageSentences : sentences)) {
    const m = perpRe.exec(s.text);
    if (m && (usageSentences.length === 0 || usageSentences.includes(s))) {
      usageTerm = field({ kind: 'perpetual' }, { confidence: 0.9, evidence: [{ quote: s.text, start: s.start, end: s.end }] });
      break;
    }
  }
  if (!usageTerm) {
    for (const s of usageSentences) {
      const m = s.text.match(/\bfor\s+(\d+)\s+(months?|years?)\b/i) || s.text.match(/\b(\d+)[- ](month|year)\s+(?:licen[cs]e|term|period)\b/i);
      if (m) {
        const n = parseInt(m[1], 10);
        const months = /year/i.test(m[2]) ? n * 12 : n;
        usageTerm = field({ kind: 'months', months }, { confidence: 0.85, evidence: [{ quote: s.text, start: s.start, end: s.end }] });
        break;
      }
    }
  }
  if (!usageTerm) {
    usageTerm = missing('no usage-rights term found');
    if (usageEvidence.length) usageTerm.evidence = usageEvidence; // clause exists but term absent
  }

  let channels = null;
  for (const s of usageSentences) {
    const m = s.text.match(/\b(owned\s+(?:social\s+)?channels?(?:\s+and\s+website)?|its\s+own\s+(?:social\s+)?channels?|all\s+channels|any\s+media|brand'?s\s+(?:owned\s+)?(?:social\s+)?(?:channels?|accounts?)(?:\s+and\s+website)?|(?:social\s+)?channels?\s+and\s+website)\b/i);
    if (m) { channels = field(m[0].trim(), { confidence: 0.75, evidence: [{ quote: s.text, start: s.start, end: s.end }] }); break; }
  }
  channels = channels || missing('no usage channels found');

  let paidAmp;
  for (const s of usageSentences) {
    if (!/paid\s+(?:amplification|advertising|ads?|media|promotion)|whitelist|Spark\s*Ads?|dark\s+posts?|branded\s+content\s+ads?/i.test(s.text)) continue;
    const negated = /\b(?:not|no|without)\b[^.]{0,60}(?:paid|whitelist|spark)/i.test(s.text) || /without\s+creator'?s?\s+prior\s+written\s+consent/i.test(s.text);
    paidAmp = field(!negated, { confidence: negated ? 0.75 : 0.88, evidence: [{ quote: s.text, start: s.start, end: s.end }], note: negated ? 'restricted by clause' : 'permitted' });
    break;
  }
  paidAmp = paidAmp || missing('no paid-amplification clause found');

  let whitelist;
  for (const s of usageSentences) {
    if (!/whitelist/i.test(s.text)) continue;
    const negated = /\b(?:not|no|without)\b[^.]{0,60}(?:whitelist|paid)/i.test(s.text) || /without\s+creator'?s?\s+prior\s+written\s+consent/i.test(s.text);
    whitelist = field(!negated, { confidence: 0.8, evidence: [{ quote: s.text, start: s.start, end: s.end }] });
    break;
  }
  whitelist = whitelist || missing('no whitelisting clause found');

  let secondary;
  for (const s of usageSentences) {
    if (!/(secondary\s+use|derivative|repurpose|repost|re-post|reuse|re-use|edit\s+your\s+content|however\s+(?:we|they|brand)\s+like|internal\s+training|third-party\s+presentations?|compile|sizzle)/i.test(s.text)) continue;
    const negated = /may\s+not\s+(?:edit|repost|reuse|re-use)|without\s+creator'?s?\s+consent/i.test(s.text);
    if (negated) {
      secondary = field(false, { confidence: 0.7, evidence: [{ quote: s.text, start: s.start, end: s.end }], note: 'restricted by clause' });
    } else {
      const m = s.text.match(/(?:reuse|re-use|edit(?:ing)?|repurpose|repost(?:ing)?|re-post|secondary\s+use|forever|[^.]{0,15}internal\s+training[^.]{0,25}|third-party\s+presentations?|however\s+(?:we|they|brand)\s+like)/gi);
      secondary = field([...new Set((m || []).map((x) => x.toLowerCase().trim()))], { confidence: 0.75, evidence: [{ quote: s.text, start: s.start, end: s.end }] });
    }
    break;
  }
  secondary = secondary || missing('no secondary-use clause found');

  // ---------- exclusivity ----------
  let exTerm = null;
  let exSent = null;
  const exHeadM = /\bexclusiv\w*\s*(?:[.:]\s*)?(?:creator\s+)?(?:for\s+|within\s+)?[^.]{0,140}?for\s+(\d+)\s+(days?|months?|years?)/i.exec(t);
  if (exHeadM) {
    const n = parseInt(exHeadM[1], 10);
    const months = /year/i.test(exHeadM[2]) ? n * 12 : /day/i.test(exHeadM[2]) ? n / 30 : n;
    const absIdx = exHeadM.index + Math.max(0, exHeadM[0].length - 1);
    const sent = sentences.find((s) => absIdx >= s.start && absIdx < s.end) || sentenceBoundsAt(t, absIdx);
    const quote = sent.text || sentenceBoundsAt(t, absIdx).text;
    if (!classifyExclusivityRestriction(quote)) {
      exTerm = field({ kind: /day/i.test(exHeadM[2]) ? 'days' : /year/i.test(exHeadM[2]) ? 'years' : 'months', raw: `${exHeadM[1]} ${exHeadM[2]}`, months, days: /day/i.test(exHeadM[2]) ? n : Math.round(months * 30) }, { confidence: 0.85, evidence: [{ quote, start: sent.start, end: sent.end }] });
      exSent = { start: sent.start, end: sent.end, text: quote };
    }
  }
  if (!exTerm) {
    for (const s of sentences) {
      if (classifyExclusivityRestriction(s.text)) continue;
      if (/\bexclusiv/i.test(s.text)) {
        const m = s.text.match(/for\s+(\d+)\s+(days?|months?|years?)/i);
        if (m) {
          const n = parseInt(m[1], 10);
          const months = /year/i.test(m[2]) ? n * 12 : /day/i.test(m[2]) ? n / 30 : n;
          exTerm = field({ kind: /day/i.test(m[2]) ? 'days' : /year/i.test(m[2]) ? 'years' : 'months', raw: `${m[1]} ${m[2]}`, months, days: /day/i.test(m[2]) ? n : Math.round(months * 30) }, { confidence: 0.85, evidence: [{ quote: s.text, start: s.start, end: s.end }] });
          exSent = s;
          break;
        }
      }
      if (/\bcompeting\b/i.test(s.text) && /\bwill\s+not\b/i.test(s.text)) {
        const m = s.text.match(/for\s+(\d+)\s+(days?|months?|years?)/i);
        if (m) {
          const n = parseInt(m[1], 10);
          const months = /year/i.test(m[2]) ? n * 12 : /day/i.test(m[2]) ? n / 30 : n;
          exTerm = field({ kind: /day/i.test(m[2]) ? 'days' : /year/i.test(m[2]) ? 'years' : 'months', raw: `${m[1]} ${m[2]}`, months, days: /day/i.test(m[2]) ? n : Math.round(months * 30) }, { confidence: 0.78, evidence: [{ quote: s.text, start: s.start, end: s.end }] });
          exSent = s;
          break;
        }
      }
    }
  }
  let exCategory = missing('no exclusivity category found');
  if (exSent) {
    const catM = exSent.text.match(/(?:in\s+the\s+|in\s+|within\s+|across\s+)([^.]{0,60}?)\s+(?:category|industry|space|sector|market)/i)
      || exSent.text.match(/any\s+other\s+([\w\s]+?)\s+(?:app|brand|product|company)/i)
      || exSent.text.match(/(?:promote|work\s+with|create\s+content\s+for)\s+(?:any\s+)?(?:other\s+|competing\s+)?([\w\s]{2,40}?)(?:\s+from\s+the|\s+brands?\b|[.,]|$)/i);
    if (catM) exCategory = field(catM[1].trim(), { confidence: 0.7, evidence: [{ quote: exSent.text, start: exSent.start, end: exSent.end }] });
  } else if (classifyExclusivityRestriction(t)) {
    exCategory = field('none', { status: 'assumed', confidence: 0.6 });
  }
  let exObj = { term: exTerm || missing('no exclusivity term found'), category: exCategory };
  if (!exTerm && classifyExclusivityRestriction(t)) {
    const s = findSentence(/\bnon[- ]exclusive\b|\bno\s+(?:other\s+)?exclusiv/i);
    exObj.term = field({ kind: 'none', months: 0, days: 0 }, { status: 'extracted', confidence: 0.7, evidence: [{ quote: s.text, start: s.start, end: s.end }] });
  }

  // ---------- disclosure ----------
  let disclosure;
  const HEADING_ONLY = /^\s*\d*[.)]?\s*(disclosure|usage rights?|termination|renewal|compensation|services|deliverables|exclusivity|governing law|indemnity|confidentiality)\s*[.:]?\s*$/i;
  for (const s of sentences) {
    if (HEADING_ONLY.test(s.text)) continue;
    if (/(#ad\b|#sponsored\b|paid\s+partnership|paid\s+promotion|disclos\w+|FTC\b)/i.test(s.text)) {
      const weak = /\b(caption|hashtags?|at\s+the\s+end|in\s+the\s+comments?|below\s+"more"|description\s+only|small\s+print)\b/i.test(s.text);
      disclosure = field(s.text.replace(/^\d+\.\s*/, '').trim(), {
        confidence: 0.8,
        evidence: [{ quote: s.text, start: s.start, end: s.end }],
        note: weak && !/\b(first\s+line|start\s+of|on-screen|platform\s+label|clear)\b/i.test(s.text) ? 'weak placement' : undefined,
      });
      break;
    }
  }
  disclosure = disclosure || missing('no disclosure clause found');

  // ---------- termination ----------
  let killFee;
  const noKill = /\b(?:without\s+(?:payment\s+of\s+)?(?:any\s+)?(?:kill\s*fee|cancellation\s+fee|termination\s+fee)|no\s+(?:kill\s*fee|cancellation\s+fee|termination\s+fee))\b/i.exec(t);
  const killPct = /\b(?:kill\s*fee|cancellation\s+fee|termination\s+fee)\b[^.]{0,80}?(\d+(?:\.\d+)?)\s?%/i.exec(t);
  if (noKill && (!killPct || noKill.index < killPct.index)) {
    killFee = field(0, { confidence: 0.88, evidence: evAt(t, noKill.index, noKill[0].length), note: 'no cancellation fee' });
  } else if (killPct) {
    killFee = field(Number(killPct[1]), { confidence: 0.88, evidence: evAt(t, killPct.index, killPct[0].length) });
  } else {
    killFee = missing('no kill fee found');
  }

  const delRight = pickMatch(t, [
    /(?:require|request|demand)[^.]{0,60}?(?:delete|remove|takedown|take\s+down)[^.]{0,40}/i,
    /(?:may|can)\s+[^.]{0,40}?(?:delete|remove)\s+(?:any\s+)?posted[^.]{0,40}/i,
  ], (m) => m[0].trim(), { confidence: 0.8 }) || missing('no takedown/deletion right found');

  // ---------- renewal ----------
  const renewal = pickMatch(t, [
    /(?:automatically\s+renew\w*|auto-?renew\w*|renews?\s+automatically|renewed\s+automatically|successive\s+[\w-]+\s+terms?)[^.]{0,80}/i,
  ], (m) => m[0].trim(), { confidence: 0.85 }) || missing('no renewal clause found');

  // ---------- governing terms ----------
  let lateFee;
  const noLate = /\b(?:no\s+late\s+fee|without\s+(?:a\s+)?late\s+fee|there\s+is\s+no\s+late\s+fee)\b/i.exec(t);
  const latePct = /\blate\s+(?:fee|fees|interest|payment)\w*[^.]{0,70}?(\d+(?:\.\d+)?)\s?%\s*(?:per|\/|a)?\s*(month|monthly|annum|year)?/i.exec(t);
  if (noLate && (!latePct || noLate.index < latePct.index)) {
    lateFee = field(0, { confidence: 0.88, evidence: evAt(t, noLate.index, noLate[0].length), note: 'no late fee' });
  } else if (latePct) {
    lateFee = field(Number(latePct[1]), { confidence: 0.86, evidence: evAt(t, latePct.index, latePct[0].length) });
  } else {
    lateFee = missing('no late fee clause found');
  }

  const govLaw = pickMatch(t, [
    /governed\s+by\s+(?:the\s+)?(?:laws?\s+of\s+(?:the\s+)?)?([^.;]+)/i,
    /governing\s+law\s*[:\-–]\s*([^.;]+)/i,
  ], (m) => str(m[1]).replace(/^the\s+/i, '').trim(), { confidence: 0.8 }) || missing('no governing law found');

  const indemnity = pickMatch(t, [
    /indemnif\w*[^.]{0,140}/i,
  ], (m) => m[0].trim(), { confidence: 0.75 }) || missing('no indemnity clause found');

  const deal = {
    parties: { brand, creator },
    compensation: { fee, currency, product, commission_pct: commission, affiliate_code: affiliate },
    payment_terms: { net_days: netDays, trigger, invoice_method: invoiceMethod },
    deliverables,
    deadlines: { draft_due: draftDue, posting_due: postingDue, approval_sla_days: approvalSla, revisions },
    usage_rights: { term: usageTerm, channels, paid_amplification: paidAmp, secondary_use: secondary, whitelisting: whitelist },
    exclusivity: exObj,
    disclosure,
    termination: { kill_fee_pct: killFee, deletion_right: delRight },
    renewal,
    governing: { late_fee_pct: lateFee, governing_law: govLaw, indemnity },
  };
  return deal;
}

/** Flatten a DealRecord into rows for the Brief table and auditing. */
export function flattenDeal(deal) {
  const rows = [];
  const walk = (obj, prefix) => {
    for (const [k, v] of Object.entries(obj)) {
      const path = prefix ? `${prefix}.${k}` : k;
      if (v && typeof v === 'object' && !Array.isArray(v) && 'status' in v && 'evidence' in v) {
        rows.push({ path, field: v });
      } else if (v && typeof v === 'object' && !('status' in v)) {
        walk(v, path);
      }
    }
  };
  walk(deal, '');
  return rows;
}

export function getField(deal, path) {
  const parts = path.split('.');
  let cur = deal;
  for (const p of parts) {
    if (cur == null) return null;
    cur = cur[p];
  }
  return cur ?? null;
}

export { verifyEvidenceList };
