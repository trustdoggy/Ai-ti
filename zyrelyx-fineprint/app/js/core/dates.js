// Fineprint core/dates.js — calendar-date & timezone helpers (dependency-free).
// Timeline dates are date-only (YYYY-MM-DD) in the creator's timezone; utilities below
// convert to/from UTC and format with Intl so DST transitions never shift a calendar day.

const MS_DAY = 86400000;

const MONTHS = {
  jan: 1, january: 1, feb: 2, february: 2, mar: 3, march: 3, apr: 4, april: 4,
  may: 5, jun: 6, june: 6, jul: 7, july: 7, aug: 8, august: 8, sep: 9, sept: 9,
  september: 9, oct: 10, october: 10, nov: 11, november: 11, dec: 12, december: 12,
};

// Fixed-date public holidays observed in Korea + US federal holidays for 2026-2027.
// Business-day math excludes weekends and these dates (conservative; regional holidays vary).
export const HOLIDAYS = new Set([
  '2026-12-25', '2027-01-01', '2027-01-18', '2027-02-15', '2027-02-06', '2027-02-07', '2027-02-08',
  '2027-03-01', '2027-05-01', '2027-05-05', '2027-05-31', '2027-06-06', '2027-07-05', '2027-08-15',
  '2027-09-06', '2027-10-11', '2027-11-11', '2027-11-25', '2027-12-24',
]);

const pad = (n) => String(n).padStart(2, '0');

export function isValidISODate(s) {
  if (typeof s !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(s)) return false;
  const [y, m, d] = s.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d;
}

export function dateToUtcMs(iso) {
  if (!isValidISODate(iso)) throw new Error(`invalid ISO date: ${iso}`);
  const [y, m, d] = iso.split('-').map(Number);
  return Date.UTC(y, m - 1, d);
}

export function utcMsToDate(ms) {
  const dt = new Date(ms);
  return `${dt.getUTCFullYear()}-${pad(dt.getUTCMonth() + 1)}-${pad(dt.getUTCDate())}`;
}

export function addDays(iso, n) {
  return utcMsToDate(dateToUtcMs(iso) + n * MS_DAY);
}

export function daysBetween(a, b) {
  return Math.round((dateToUtcMs(b) - dateToUtcMs(a)) / MS_DAY);
}

/** 0 = Sunday ... 6 = Saturday */
export function dayOfWeek(iso) {
  return new Date(dateToUtcMs(iso)).getUTCDay();
}

export function isWeekend(iso) {
  const dow = dayOfWeek(iso);
  return dow === 0 || dow === 6;
}

export function isHoliday(iso) {
  return HOLIDAYS.has(iso);
}

export function isBusinessDay(iso) {
  return !isWeekend(iso) && !isHoliday(iso);
}

export function addBusinessDays(iso, n) {
  let cur = iso;
  let left = Math.trunc(n);
  const dir = left < 0 ? -1 : 1;
  left = Math.abs(left);
  while (left > 0) {
    cur = addDays(cur, dir);
    if (isBusinessDay(cur)) left--;
  }
  return cur;
}

export function nextBusinessDay(iso, { shiftBackIfBefore = false } = {}) {
  let cur = iso;
  while (!isBusinessDay(cur)) {
    cur = shiftBackIfBefore ? addDays(cur, -1) : addDays(cur, 1);
  }
  return cur;
}

/** Add a relative deadline: {days, unit: 'calendar'|'business'} from an anchor ISO date. */
export function addRelative(anchorIso, { days, unit = 'calendar' }) {
  if (!isValidISODate(anchorIso)) throw new Error(`invalid anchor: ${anchorIso}`);
  return unit === 'business' ? addBusinessDays(anchorIso, days) : addDays(anchorIso, days);
}

/** Parse common absolute date spellings into YYYY-MM-DD (returns null if none). */
export function parseDateString(input) {
  if (!input) return null;
  const s = String(input).trim();
  if (isValidISODate(s)) return s;

  // 2027-03-15 or 2027/3/15
  let m = s.match(/\b(\d{4})[\/.-](\d{1,2})[\/.-](\d{1,2})\b/);
  if (m) {
    const iso = `${m[1]}-${pad(+m[2])}-${pad(+m[3])}`;
    return isValidISODate(iso) ? iso : null;
  }
  // March 15, 2027 / Mar 15 2027
  m = s.match(/\b([A-Za-z]{3,9})\.?\s+(\d{1,2})(?:st|nd|rd|th)?(?:\s*,)?\s+(\d{4})\b/);
  if (m && MONTHS[m[1].toLowerCase()]) {
    const iso = `${m[3]}-${pad(MONTHS[m[1].toLowerCase()])}-${pad(+m[2])}`;
    return isValidISODate(iso) ? iso : null;
  }
  // 15 March 2027
  m = s.match(/\b(\d{1,2})(?:st|nd|rd|th)?\s+([A-Za-z]{3,9})\.?,?\s+(\d{4})\b/);
  if (m && MONTHS[m[2].toLowerCase()]) {
    const iso = `${m[3]}-${pad(MONTHS[m[2].toLowerCase()])}-${pad(+m[1])}`;
    return isValidISODate(iso) ? iso : null;
  }
  // 03/15/2027 (US month/day/year)
  m = s.match(/\b(\d{1,2})\/(\d{1,2})\/(\d{4})\b/);
  if (m) {
    const iso = `${m[3]}-${pad(+m[1])}-${pad(+m[2])}`;
    return isValidISODate(iso) ? iso : null;
  }
  // March 15 (no year) — caller must supply a year via options
  return null;
}

/** Parse a date with a fallback year for "March 15" spellings. */
export function parseDateWithYear(input, fallbackYear = 2027) {
  const direct = parseDateString(input);
  if (direct) return direct;
  const m = String(input || '').match(/\b([A-Za-z]{3,9})\.?\s+(\d{1,2})(?:st|nd|rd|th)?\b/);
  if (m && MONTHS[m[1].toLowerCase()]) {
    const iso = `${fallbackYear}-${pad(MONTHS[m[1].toLowerCase()])}-${pad(+m[2])}`;
    return isValidISODate(iso) ? iso : null;
  }
  return null;
}

const WEEKDAY_EN = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const MONTH_EN = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** "Mon, Mar 15, 2027" in English regardless of host locale (deterministic for tests). */
export function formatDateLong(iso) {
  if (!isValidISODate(iso)) return String(iso || '');
  const [y, m, d] = iso.split('-').map(Number);
  const dow = dayOfWeek(iso);
  return `${WEEKDAY_EN[dow]}, ${MONTH_EN[m - 1]} ${d}, ${y}`;
}

export function formatDateKo(iso) {
  if (!isValidISODate(iso)) return String(iso || '');
  const [y, m, d] = iso.split('-').map(Number);
  return `${y}년 ${m}월 ${d}일 (${['일', '월', '화', '수', '목', '금', '토'][dayOfWeek(iso)]})`;
}

/** UTC offset of an IANA timezone at a given UTC instant, in ms (east positive). */
export function tzOffsetMs(utcMs, timeZone) {
  const dtf = new Intl.DateTimeFormat('en-US', {
    timeZone, hour12: false, year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', second: '2-digit',
  });
  const parts = Object.fromEntries(dtf.formatToParts(new Date(utcMs)).map((p) => [p.type, p.value]));
  const asUtc = Date.UTC(+parts.year, +parts.month - 1, +parts.day, +parts.hour % 24, +parts.minute, +parts.second);
  return asUtc - utcMs;
}

/** Convert a wall-clock time in an IANA zone to a UTC timestamp (ms). Iterates twice for DST edges. */
export function zonedTimeToUtcMs(isoDate, hhmm, timeZone) {
  const [y, m, d] = isoDate.split('-').map(Number);
  const [hh, mm] = hhmm.split(':').map(Number);
  const guess = Date.UTC(y, m - 1, d, hh, mm, 0);
  let utc = guess - tzOffsetMs(guess, timeZone);
  utc = guess - tzOffsetMs(utc, timeZone);
  return utc;
}

/** Format a UTC instant in a zone as {date, time, offset}. */
export function formatInZone(utcMs, timeZone) {
  const dtf = new Intl.DateTimeFormat('en-CA', {
    timeZone, hour12: false, year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit',
  });
  const parts = Object.fromEntries(dtf.formatToParts(new Date(utcMs)).map((p) => [p.type, p.value]));
  const offMin = Math.round(tzOffsetMs(utcMs, timeZone) / 60000);
  const sign = offMin >= 0 ? '+' : '-';
  const abs = Math.abs(offMin);
  return {
    date: `${parts.year}-${parts.month}-${parts.day}`,
    time: `${String(parts.hour % 24).padStart(2, '0')}:${parts.minute}`,
    offset: `${sign}${pad(Math.floor(abs / 60))}:${pad(abs % 60)}`,
  };
}

/** Compact ICS DATE value. */
export function icsDate(iso) {
  return iso.replace(/-/g, '');
}

/** Compact ICS UTC DATE-TIME value. */
export function icsDateTimeUtc(utcMs) {
  const dt = new Date(utcMs);
  return `${dt.getUTCFullYear()}${pad(dt.getUTCMonth() + 1)}${pad(dt.getUTCDate())}T${pad(dt.getUTCHours())}${pad(dt.getUTCMinutes())}${pad(dt.getUTCSeconds())}Z`;
}

export function todayISO(now = new Date()) {
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
}
