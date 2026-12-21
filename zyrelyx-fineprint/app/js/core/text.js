// Fineprint core/text.js — document normalization, offset mapping, span verification.
// Zero dependencies. Runs in browsers (ES modules) and Node 20+ (node --test).

const ZERO_WIDTH_RE = /[\u200B-\u200D\u2060\uFEFF\u00AD]/;

/** Collapse whitespace runs to a single space and drop zero-width characters while
 *  keeping a map from every normalized character back to its original index.
 *  Evidence spans are expressed in normalized coordinates and mapped back for UI highlight. */
export function normalizeDocument(raw) {
  const text = String(raw ?? '');
  const chars = [];
  const map = [];
  let prevSpace = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (ZERO_WIDTH_RE.test(ch)) continue;
    if (/\s/.test(ch)) {
      if (chars.length === 0 || prevSpace) continue;
      chars.push(' ');
      map.push(i);
      prevSpace = true;
    } else {
      chars.push(ch);
      map.push(i);
      prevSpace = false;
    }
  }
  while (chars.length && chars[chars.length - 1] === ' ') {
    chars.pop();
    map.pop();
  }
  return { text: chars.join(''), map };
}

/** Normalize an arbitrary quote the same way as a document (for matching). */
export function normalizeQuote(q) {
  return normalizeDocument(q).text.trim();
}

/** Find a quote inside normalized text. Returns {start,end} or null. */
export function findQuoteSpan(normText, quote, hintStart = null) {
  const q = normalizeQuote(quote);
  if (!q) return null;
  if (hintStart != null && hintStart >= 0 && normText.slice(hintStart, hintStart + q.length) === q) {
    return { start: hintStart, end: hintStart + q.length };
  }
  const idx = normText.indexOf(q);
  if (idx < 0) return null;
  return { start: idx, end: idx + q.length };
}

/** Extract a bounded sentence window around [index, index+len) from normalized text.
 *  The returned {quote,start,end} is always an exact substring of normText. */
export function sentenceWindow(normText, index, len = 0, maxLen = 260) {
  let s = index;
  while (s > 0) {
    const prev = normText[s - 1];
    if (/[.!?]/.test(prev) && /\s/.test(normText[s] || '')) break;
    if (s < index - 160) break;
    s--;
  }
  while (s < index && /\s/.test(normText[s])) s++;
  let e = index + len;
  const hardEnd = Math.min(normText.length, e + 160);
  while (e < hardEnd) {
    e++;
    const prev = normText[e - 2];
    const cur = normText[e - 1];
    const next = normText[e];
    if (/[.!?]/.test(cur) && (next === undefined || /\s/.test(next))) break;
  }
  if (e - s > maxLen) {
    s = Math.max(s, index - 80);
    e = Math.min(e, s + maxLen);
  }
  return { quote: normText.slice(s, e), start: s, end: e };
}

/** Verify an evidence array against normalized text. Recomputes offsets; reports invalid items. */
export function verifyEvidenceList(normText, evidence) {
  const issues = [];
  const verified = [];
  if (!Array.isArray(evidence)) {
    return { ok: false, verified: [], issues: [{ issue: 'evidence_not_array' }] };
  }
  for (const ev of evidence) {
    if (!ev || typeof ev.quote !== 'string' || !ev.quote.trim()) {
      issues.push({ issue: 'empty_quote', evidence: ev });
      continue;
    }
    const span = findQuoteSpan(normText, ev.quote, typeof ev.start === 'number' ? ev.start : null);
    if (!span) {
      issues.push({ issue: 'quote_not_found', quote: ev.quote });
      continue;
    }
    verified.push({ quote: normText.slice(span.start, span.end), start: span.start, end: span.end });
  }
  return { ok: issues.length === 0, verified, issues };
}

/** Escape text for HTML interpolation. */
export function escapeHtml(s) {
  return String(s ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

/** Deterministic canonical JSON (sorted object keys) used for hashing. */
export function canonicalJSON(value) {
  if (value === null || typeof value !== 'object') return JSON.stringify(value ?? null);
  if (Array.isArray(value)) return '[' + value.map(canonicalJSON).join(',') + ']';
  const keys = Object.keys(value).sort();
  return '{' + keys.map((k) => JSON.stringify(k) + ':' + canonicalJSON(value[k])).join(',') + '}';
}

export function shortHash(h, n = 8) {
  return typeof h === 'string' ? h.slice(0, n) : '';
}

export function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/** Simple stable id generator (not cryptographic). */
export function makeRunId(now = Date.now()) {
  const rnd = Math.floor(Math.random() * 0xfffffff)
    .toString(16)
    .padStart(7, '0');
  return `run_${now.toString(36)}_${rnd}`;
}
