import test from 'node:test';
import assert from 'node:assert/strict';
import {
  normalizeDocument, normalizeQuote, findQuoteSpan, sentenceWindow, verifyEvidenceList,
  canonicalJSON, escapeHtml, shortHash,
} from '../js/core/text.js';
import { sha256Hex, hashObject, stepKey } from '../js/core/hash.js';
import { validateSchema, FIELD_SCHEMA, DEAL_RECORD_SCHEMA } from '../js/core/schema.js';

test('sha256Hex matches the NIST "abc" vector', async () => {
  assert.equal(await sha256Hex('abc'), 'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad');
});

test('sha256Hex handles empty input', async () => {
  assert.equal(await sha256Hex(''), 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855');
});

test('hashObject is independent of key order', async () => {
  const a = await hashObject({ b: 1, a: { y: 2, x: [3, 4] } });
  const b = await hashObject({ a: { x: [3, 4], y: 2 }, b: 1 });
  assert.equal(a, b);
});

test('canonicalJSON sorts nested keys and preserves arrays', () => {
  assert.equal(canonicalJSON({ z: 1, a: [2, { d: 4, c: 3 }] }), '{"a":[2,{"c":3,"d":4}],"z":1}');
  assert.equal(canonicalJSON(null), 'null');
});

test('stepKey is deterministic and step-specific', async () => {
  const k1 = await stepKey('run_1', 'intake', 'abc');
  const k2 = await stepKey('run_1', 'intake', 'abc');
  const k3 = await stepKey('run_1', 'counsel', 'abc');
  assert.equal(k1, k2);
  assert.notEqual(k1, k3);
  assert.match(k1, /^[0-9a-f]{64}$/);
});

test('normalizeDocument collapses whitespace and keeps an original-offset map', () => {
  const raw = 'A   contract\n\nwith\tspaces.  End.';
  const { text, map } = normalizeDocument(raw);
  assert.equal(text, 'A contract with spaces. End.');
  assert.equal(map.length, text.length);
  // every normalized char maps back to the same character (whitespace runs map to their first whitespace char)
  for (let i = 0; i < text.length; i++) {
    if (text[i] === ' ') assert.match(raw[map[i]], /\s/);
    else assert.equal(raw[map[i]], text[i]);
  }
});

test('normalizeDocument removes zero-width characters from the normalized text', () => {
  const raw = 'Ig\u200Bnore\u200B this';
  const { text, map } = normalizeDocument(raw);
  assert.equal(text, 'Ignore this');
  assert.equal(raw[map[2]], 'n');
});

test('normalizeQuote collapses whitespace and trims', () => {
  assert.equal(normalizeQuote('  a\n\n  b\t c  '), 'a b c');
});

test('findQuoteSpan locates a quote and returns offsets in normalized space', () => {
  const doc = normalizeDocument('Payment is due net-90 following the posting date. No late fee.');
  const span = findQuoteSpan(doc.text, 'net-90 following   the posting');
  assert.ok(span);
  assert.equal(doc.text.slice(span.start, span.end), 'net-90 following the posting');
});

test('findQuoteSpan returns null for quotes that are not in the document', () => {
  const doc = normalizeDocument('Payment is due net-30 after posting.');
  assert.equal(findQuoteSpan(doc.text, 'net-90'), null);
  assert.equal(findQuoteSpan(doc.text, '   '), null);
});

test('findQuoteSpan honours a correct hint and still finds other occurrences', () => {
  const doc = normalizeDocument('net-30 here and net-30 there');
  const second = doc.text.lastIndexOf('net-30');
  assert.deepEqual(findQuoteSpan(doc.text, 'net-30', second), { start: second, end: second + 6 });
  const wrongHint = findQuoteSpan(doc.text, 'net-30', 3);
  assert.equal(wrongHint.start, 0);
});

test('sentenceWindow returns an exact substring of the normalized document', () => {
  const doc = normalizeDocument('First sentence. Payment is due net-90 following posting. Last one.');
  const idx = doc.text.indexOf('net-90');
  const w = sentenceWindow(doc.text, idx, 6);
  assert.equal(doc.text.slice(w.start, w.end), w.quote);
  assert.match(w.quote, /net-90/);
  assert.ok(w.quote.startsWith('Payment'));
});

test('verifyEvidenceList accepts valid quotes and recomputes wrong offsets', () => {
  const doc = normalizeDocument('The fee is $1,200 and payment is net-90. Late fee: none.');
  const res = verifyEvidenceList(doc.text, [{ quote: 'payment is net-90', start: 999, end: 1000 }]);
  assert.equal(res.ok, true);
  assert.equal(res.verified.length, 1);
  assert.equal(doc.text.slice(res.verified[0].start, res.verified[0].end), 'payment is net-90');
});

test('verifyEvidenceList reports a fabricated quote as invalid', () => {
  const doc = normalizeDocument('The fee is $1,200 and payment is net-30.');
  const res = verifyEvidenceList(doc.text, [{ quote: 'payment is net-90', start: 0, end: 10 }, { quote: 'The fee is $1,200' }]);
  assert.equal(res.ok, false);
  assert.equal(res.issues[0].issue, 'quote_not_found');
  assert.equal(res.verified.length, 1);
});

test('verifyEvidenceList rejects non-array and empty quotes', () => {
  assert.equal(verifyEvidenceList('abc', null).ok, false);
  const res = verifyEvidenceList('abc', [{ quote: '  ' }, null]);
  assert.equal(res.ok, false);
  assert.equal(res.issues.length, 2);
});

test('escapeHtml escapes the five HTML metacharacters', () => {
  assert.equal(escapeHtml('<a href="x">&\'</a>'), '&lt;a href=&quot;x&quot;&gt;&amp;&#39;&lt;/a&gt;');
});

test('shortHash truncates hashes safely', () => {
  assert.equal(shortHash('abcdef0123', 6), 'abcdef');
  assert.equal(shortHash(null), '');
});

test('validateSchema checks required fields, enums and ranges', () => {
  const bad = { value: 1, confidence: 2, evidence: [], status: 'guessed' };
  const errors = validateSchema(FIELD_SCHEMA, bad);
  assert.ok(errors.some((e) => e.includes('confidence')));
  assert.ok(errors.some((e) => e.includes('not in enum')));
  const good = { value: 1, confidence: 0.5, evidence: [], status: 'extracted' };
  assert.deepEqual(validateSchema(FIELD_SCHEMA, good), []);
});

test('validateSchema requires every top-level section of a DealRecord', () => {
  const errors = validateSchema(DEAL_RECORD_SCHEMA, { parties: {} });
  assert.ok(errors.some((e) => e.includes("missing required 'usage_rights'")));
  assert.ok(errors.some((e) => e.includes("missing required 'disclosure'")));
});
