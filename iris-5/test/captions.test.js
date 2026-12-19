import test from 'node:test';
import assert from 'node:assert/strict';
import {
  formatClock,
  formatDuration,
  srtTime,
  vttTime,
  normalizeSegments,
  segmentsToText,
  toSrt,
  toVtt,
  estimateSegments,
  segmentsDuration,
  wordCount,
  formatNoteTime,
} from '../js/captions.js';

const SEGMENTS = [
  { id: 'seg_1', start: 0, end: 3.1, text: 'Thank you for the package, Grandma.' },
  { id: 'seg_2', start: 3.1, end: 6.4, text: 'I got it yesterday and I love it.' },
  { id: 'seg_3', start: 6.4, end: 9.4, text: 'I will call you tonight.' },
];

test('formatClock gives m:ss and rolls over to h:mm:ss', () => {
  assert.equal(formatClock(0), '0:00');
  assert.equal(formatClock(3.9), '0:03');
  assert.equal(formatClock(59.99), '0:59');
  assert.equal(formatClock(60), '1:00');
  assert.equal(formatClock(3661), '1:01:01');
  assert.equal(formatClock(-5), '0:00');
  assert.equal(formatClock(undefined), '0:00');
});

test('formatDuration keeps tenths', () => {
  assert.equal(formatDuration(9.4), '0:09.4');
  assert.equal(formatDuration(11.44), '0:11.4');
  assert.equal(formatDuration(9.4, false), '0:09');
});

test('srt and vtt timestamps are zero padded', () => {
  assert.equal(srtTime(3.1), '00:00:03,100');
  assert.equal(srtTime(61.5), '00:01:01,500');
  assert.equal(srtTime(3661.001), '01:01:01,001');
  assert.equal(vttTime(3.1), '00:00:03.100');
});

test('toSrt writes a numbered SubRip file', () => {
  const srt = toSrt(SEGMENTS);
  assert.equal(
    srt,
    '1\n00:00:00,000 --> 00:00:03,100\nThank you for the package, Grandma.\n\n' +
      '2\n00:00:03,100 --> 00:00:06,400\nI got it yesterday and I love it.\n\n' +
      '3\n00:00:06,400 --> 00:00:09,400\nI will call you tonight.\n',
  );
  assert.equal(toSrt([]), '');
});

test('toVtt writes a WEBVTT file that can back a <track>', () => {
  const vtt = toVtt(SEGMENTS);
  assert.ok(vtt.startsWith('WEBVTT\n\n'));
  assert.ok(vtt.includes('00:00:00.000 --> 00:00:03.100'));
  assert.ok(vtt.includes('I will call you tonight.'));
});

test('normalizeSegments sorts, drops empty text and clamps bad timings', () => {
  const out = normalizeSegments([
    { id: 'b', start: '5', end: 4, text: ' second ' },
    { id: 'a', start: 1, end: 3, text: 'first' },
    { id: 'c', start: 7, end: 9, text: '   ' },
    null,
  ]);
  assert.deepEqual(
    out.map((s) => [s.id, s.start, s.end, s.text]),
    [
      ['a', 1, 3, 'first'],
      ['b', 5, 5, 'second'],
    ],
  );
  assert.deepEqual(normalizeSegments(undefined), []);
});

test('segmentsToText and wordCount', () => {
  assert.equal(segmentsToText(SEGMENTS), 'Thank you for the package, Grandma. I got it yesterday and I love it. I will call you tonight.');
  assert.equal(wordCount('  one two   three '), 3);
  assert.equal(wordCount(''), 0);
  assert.equal(segmentsDuration(SEGMENTS), 9.4);
});

test('estimateSegments splits sentences and budgets about 0.42 s per word', () => {
  const segs = estimateSegments('Hello there. How are you today?');
  assert.equal(segs.length, 2);
  assert.equal(segs[0].start, 0);
  assert.equal(segs[0].text, 'Hello there.');
  assert.equal(segs[0].end, 1.4); // 2 words × 0.42 s = 0.84 s → raised to the 1.4 s minimum
  assert.equal(segs[1].start, 1.4);
  assert.ok(Math.abs(segs[1].end - (1.4 + 4 * 0.42)) < 0.01);
  assert.deepEqual(estimateSegments('   '), []);
  const single = estimateSegments('Thanks');
  assert.equal(single.length, 1);
  assert.equal(single[0].end, 1.4);
});

test('formatNoteTime labels today, yesterday and older dates', () => {
  const now = Date.UTC(2026, 11, 19, 12, 0, 0);
  const today = Date.UTC(2026, 11, 19, 9, 41, 0);
  const yesterday = Date.UTC(2026, 11, 18, 18, 12, 0);
  const older = Date.UTC(2026, 11, 15, 18, 12, 0);
  assert.equal(formatNoteTime(today, now, 'UTC'), 'Today 9:41 AM');
  assert.equal(formatNoteTime(yesterday, now, 'UTC'), 'Yesterday 6:12 PM');
  assert.equal(formatNoteTime(older, now, 'UTC'), 'Dec 15, 6:12 PM');
});
