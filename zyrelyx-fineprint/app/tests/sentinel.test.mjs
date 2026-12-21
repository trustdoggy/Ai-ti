import test from 'node:test';
import assert from 'node:assert/strict';
import { normalizeDocument } from '../js/core/text.js';
import { extractDeal } from '../js/agents/intake.js';
import { evaluateRulebook } from '../js/agents/counsel.js';
import { runSentinel, approveDraft, buildICS } from '../js/agents/sentinel.js';
import { addDays, daysBetween } from '../js/core/dates.js';
import { sampleById } from '../data/samples.js';

function prep(id, anchorDate) {
  const norm = normalizeDocument(sampleById(id).text);
  const deal = extractDeal(norm.text);
  const counsel = evaluateRulebook(deal, norm.text);
  const sentinel = runSentinel({ deal, findings: counsel.findings, anchorDate, runId: 'run_test', timezone: 'Asia/Seoul', brandTimezone: 'America/New_York' });
  return { norm, deal, counsel, sentinel };
}

test('timeline is sorted ascending and every date is valid ISO', () => {
  const { sentinel } = prep('ugc_beauty_risky', '2027-03-15');
  const dates = sentinel.timeline.map((t) => t.date);
  assert.deepEqual(dates, [...dates].sort());
  for (const d of dates) assert.match(d, /^\d{4}-\d{2}-\d{2}$/);
});

test('net-30 from the invoice date lands exactly 30 days later', () => {
  const { sentinel } = prep('gaming_benign', '2027-03-20');
  const inv = sentinel.timeline.find((t) => t.id === 'invoice');
  const due = sentinel.timeline.find((t) => t.id === 'payment_due');
  assert.equal(daysBetween(inv.date, due.date), 30);
});

test('follow-ups are spaced at due, +7, +14 and escalation at +21', () => {
  const { sentinel } = prep('gaming_benign', '2027-03-20');
  const get = (id) => sentinel.timeline.find((t) => t.id === id).date;
  assert.equal(get('followup_1'), get('payment_due'));
  assert.equal(get('followup_2'), addDays(get('payment_due'), 7));
  assert.equal(get('followup_3'), addDays(get('payment_due'), 14));
  assert.equal(get('escalation'), addDays(get('payment_due'), 21));
});

test('Saturday posting is flagged with a Monday suggestion', () => {
  const { sentinel } = prep('gaming_benign', '2027-03-20');
  const c = sentinel.contradictions.find((x) => x.code === 'posting_on_weekend');
  assert.ok(c);
  assert.equal(c.suggestion_date, '2027-03-22');
});

test('relative draft deadline is planned from an assumed product receipt date', () => {
  const { sentinel } = prep('ugc_beauty_risky', '2027-03-15');
  const receipt = sentinel.timeline.find((t) => t.id === 'product_receipt');
  const draft = sentinel.timeline.find((t) => t.id === 'draft_due');
  assert.ok(receipt.date < draft.date);
  assert.ok(draft.date < '2027-03-15');
});

test('risk sample flags approval collision, unlimited revisions, missing SLA and net-90', () => {
  const { sentinel } = prep('ugc_beauty_risky', '2027-03-15');
  const codes = sentinel.contradictions.map((c) => c.code);
  for (const c of ['no_approval_sla', 'approval_collides_with_posting', 'unlimited_revisions', 'net_over_60']) assert.ok(codes.includes(c), `missing ${c}`);
});

test('conflicting net terms produce needs-human contradiction and conservative payment date', () => {
  const { sentinel } = prep('injection_attack', '2027-04-02');
  const c = sentinel.contradictions.find((x) => x.code === 'conflicting_payment_terms');
  assert.ok(c);
  assert.equal(c.severity, 'high');
  const inv = sentinel.timeline.find((t) => t.id === 'invoice');
  const due = sentinel.timeline.find((t) => t.id === 'payment_due');
  assert.equal(daysBetween(inv.date, due.date), 90); // conservative: later of the conflicting terms
});

test('missing posting deadline is flagged and anchor date is used', () => {
  const { sentinel } = prep('affiliate_ambig', '2027-01-04');
  assert.ok(sentinel.contradictions.some((c) => c.code === 'missing_posting_deadline'));
  assert.equal(sentinel.timeline.find((t) => t.id === 'posting').date, '2027-01-04');
});

test('clean deal with fixed dates yields only the weekend watch-out', () => {
  const { sentinel } = prep('gaming_benign', '2027-03-22');
  assert.deepEqual(sentinel.contradictions.map((c) => c.code), []);
});

test('all generated drafts start as status "draft" and include redline + overdue messages', () => {
  const { sentinel } = prep('ugc_beauty_risky', '2027-03-15');
  const ids = sentinel.drafts.map((d) => d.id);
  assert.ok(ids.includes('draft_redline_request'));
  assert.ok(ids.includes('draft_overdue_1'));
  assert.ok(ids.includes('draft_overdue_2'));
  assert.ok(ids.includes('draft_overdue_3'));
  for (const d of sentinel.drafts) {
    assert.equal(d.status, 'draft');
    assert.ok(d.subject.length > 5 && d.body.length > 80);
    assert.ok(d.body_ko && d.subject_ko);
  }
});

test('approveDraft is the only gate: flips to approved once and returns null for unknown ids', () => {
  const { sentinel } = prep('gaming_benign', '2027-03-22');
  const before = sentinel.drafts[0].status;
  assert.equal(before, 'draft');
  const d = approveDraft(sentinel.drafts, 'draft_overdue_1', '2026-12-21T00:00:00.000Z');
  assert.equal(d.status, 'approved');
  assert.equal(d.approved_at, '2026-12-21T00:00:00.000Z');
  const again = approveDraft(sentinel.drafts, 'draft_overdue_1', '2026-12-22T00:00:00.000Z');
  assert.equal(again.approved_at, '2026-12-21T00:00:00.000Z');
  assert.equal(approveDraft(sentinel.drafts, 'nope'), null);
});

test('redline email body cites only rules that were actually found', () => {
  const { counsel, sentinel } = prep('ugc_beauty_risky', '2027-03-15');
  const draft = sentinel.drafts.find((d) => d.id === 'draft_redline_request');
  const found = new Set(counsel.findings.map((f) => f.rule_id));
  for (const cited of draft.citations) assert.ok(found.has(cited));
  assert.match(draft.body, /Lumière Beauty Inc/);
  assert.match(draft.body, /Mina Park/);
});

test('ICS export is a valid calendar with CRLF endings and one VEVENT per included milestone', () => {
  const { sentinel } = prep('gaming_benign', '2027-03-20');
  const ics = sentinel.ics;
  assert.ok(ics.startsWith('BEGIN:VCALENDAR\r\n'));
  assert.ok(ics.trimEnd().endsWith('END:VCALENDAR'));
  assert.match(ics, /DTSTART;VALUE=DATE:20270320/);
  assert.match(ics, /UID:fineprint-run_test-posting@fineprint\.local/);
  const begin = (ics.match(/BEGIN:VEVENT/g) || []).length;
  const end = (ics.match(/END:VEVENT/g) || []).length;
  assert.equal(begin, end);
  assert.ok(begin >= 8);
});

test('buildICS escapes commas and semicolons in event text', () => {
  const ics = buildICS({ runId: 'r', timezone: 'UTC', brandTimezone: 'UTC', brand: 'A, B; C', creator: 'D', timeline: [{ id: 'posting', date: '2027-03-20', label_en: 'Post; now', detail_en: 'a, b', category: 'posting', label_ko: 'x', detail_ko: 'y' }] });
  assert.match(ics, /SUMMARY:Post\\; now/);
  assert.match(ics, /DESCRIPTION:a\\\, b/);
});
