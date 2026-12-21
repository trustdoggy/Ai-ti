import test from 'node:test';
import assert from 'node:assert/strict';
import {
  isValidISODate, addDays, daysBetween, dayOfWeek, isWeekend, isHoliday, isBusinessDay,
  addBusinessDays, nextBusinessDay, addRelative, parseDateString, parseDateWithYear,
  formatDateLong, formatDateKo, tzOffsetMs, zonedTimeToUtcMs, formatInZone, icsDate, icsDateTimeUtc,
} from '../js/core/dates.js';

test('isValidISODate accepts real dates and rejects impossible ones', () => {
  assert.equal(isValidISODate('2027-03-15'), true);
  assert.equal(isValidISODate('2027-02-30'), false);
  assert.equal(isValidISODate('3/15/2027'), false);
  assert.equal(isValidISODate(null), false);
});

test('addDays crosses month, year and leap boundaries', () => {
  assert.equal(addDays('2027-03-31', 1), '2027-04-01');
  assert.equal(addDays('2026-12-31', 1), '2027-01-01');
  assert.equal(addDays('2028-02-28', 1), '2028-02-29');
  assert.equal(addDays('2027-01-01', -1), '2026-12-31');
});

test('daysBetween counts calendar days in both directions', () => {
  assert.equal(daysBetween('2027-03-01', '2027-03-15'), 14);
  assert.equal(daysBetween('2027-03-15', '2027-03-01'), -14);
});

test('dayOfWeek / isWeekend identify Saturday and Sunday', () => {
  assert.equal(dayOfWeek('2027-03-20'), 6);
  assert.equal(isWeekend('2027-03-20'), true);
  assert.equal(isWeekend('2027-03-21'), true);
  assert.equal(isWeekend('2027-03-22'), false);
});

test('isHoliday covers fixed KR/US holidays', () => {
  assert.equal(isHoliday('2027-01-01'), true);
  assert.equal(isHoliday('2027-03-01'), true);
  assert.equal(isHoliday('2027-03-02'), false);
});

test('addBusinessDays skips weekends', () => {
  // Fri 2027-03-19 + 1 business day = Mon 2027-03-22
  assert.equal(addBusinessDays('2027-03-19', 1), '2027-03-22');
  assert.equal(addBusinessDays('2027-03-15', 5), '2027-03-22');
});

test('addBusinessDays skips holidays too', () => {
  // Fri 2027-02-05 + 1 bd: Sat 6, Sun 7, holiday Mon 8 -> Tue 9
  assert.equal(addBusinessDays('2027-02-05', 1), '2027-02-09');
});

test('addBusinessDays with zero returns the same date', () => {
  assert.equal(addBusinessDays('2027-03-20', 0), '2027-03-20');
});

test('addBusinessDays supports negative steps', () => {
  assert.equal(addBusinessDays('2027-03-22', -1), '2027-03-19');
});

test('nextBusinessDay moves weekends forward or back on request', () => {
  assert.equal(nextBusinessDay('2027-03-20'), '2027-03-22');
  assert.equal(nextBusinessDay('2027-03-20', { shiftBackIfBefore: true }), '2027-03-19');
});

test('isBusinessDay combines weekend and holiday rules', () => {
  assert.equal(isBusinessDay('2027-03-22'), true);
  assert.equal(isBusinessDay('2027-03-20'), false);
  assert.equal(isBusinessDay('2027-01-01'), false);
});

test('addRelative handles calendar and business units', () => {
  assert.equal(addRelative('2027-03-15', { days: 7, unit: 'calendar' }), '2027-03-22');
  assert.equal(addRelative('2027-03-15', { days: 5, unit: 'business' }), '2027-03-22');
  assert.throws(() => addRelative('nope', { days: 1 }));
});

test('parseDateString parses ISO, month-name, day-month and US slash forms', () => {
  assert.equal(parseDateString('2027-03-15'), '2027-03-15');
  assert.equal(parseDateString('March 15, 2027'), '2027-03-15');
  assert.equal(parseDateString('Mar 15, 2027'), '2027-03-15');
  assert.equal(parseDateString('15 March 2027'), '2027-03-15');
  assert.equal(parseDateString('03/15/2027'), '2027-03-15');
  assert.equal(parseDateString('tomorrow'), null);
});

test('parseDateWithYear fills in the year for month-day only', () => {
  assert.equal(parseDateWithYear('April 2', 2027), '2027-04-02');
  assert.equal(parseDateWithYear('April 2, 2028', 2027), '2028-04-02');
  assert.equal(parseDateWithYear('soon', 2027), null);
});

test('formatDateLong is deterministic English', () => {
  assert.equal(formatDateLong('2027-03-15'), 'Mon, Mar 15, 2027');
  assert.equal(formatDateKo('2027-03-15'), '2027년 3월 15일 (월)');
});

test('tzOffsetMs knows KST and US Eastern DST', () => {
  const jan = Date.UTC(2027, 0, 15, 12, 0, 0);
  const jul = Date.UTC(2027, 6, 15, 12, 0, 0);
  assert.equal(tzOffsetMs(jan, 'Asia/Seoul'), 9 * 3600 * 1000);
  assert.equal(tzOffsetMs(jan, 'America/New_York'), -5 * 3600 * 1000);
  assert.equal(tzOffsetMs(jul, 'America/New_York'), -4 * 3600 * 1000);
});

test('zonedTimeToUtcMs ↔ formatInZone round-trips across DST', () => {
  const utc = zonedTimeToUtcMs('2027-03-15', '21:13', 'Asia/Seoul');
  assert.deepEqual(formatInZone(utc, 'Asia/Seoul'), { date: '2027-03-15', time: '21:13', offset: '+09:00' });
  const nyJuly = zonedTimeToUtcMs('2027-07-04', '09:00', 'America/New_York');
  assert.deepEqual(formatInZone(nyJuly, 'America/New_York'), { date: '2027-07-04', time: '09:00', offset: '-04:00' });
});

test('ICS date helpers produce compact calendar values', () => {
  assert.equal(icsDate('2027-03-15'), '20270315');
  assert.equal(icsDateTimeUtc(Date.UTC(2027, 2, 15, 0, 5, 9)), '20270315T000509Z');
});
