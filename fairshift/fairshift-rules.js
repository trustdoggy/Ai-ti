// FairShift rules — Korea's minimum wage, weekly holiday pay (주휴수당) and the
// overtime, night and holiday premiums under the Labour Standards Act (근로기준법).
//
// A zero-dependency ES module with no DOM: the page, the site actions, the partner
// bridge and the tests all call these same functions, so there is one rulebook.
//
// It is an estimate for one full week that the worker attended as scheduled. It is not
// legal advice. Sources are in RULEBOOK.sources and on the page.
//
// Every amount is in Korean won (whole won). Hours are kept to two decimals.

export const DAYS = ["mon", "tue", "wed", "thu", "fri", "sat", "sun"];

export const DAY_NAMES = {
  mon: "Monday",
  tue: "Tuesday",
  wed: "Wednesday",
  thu: "Thursday",
  fri: "Friday",
  sat: "Saturday",
  sun: "Sunday",
};

export const DAY_KO = {
  mon: "월",
  tue: "화",
  wed: "수",
  thu: "목",
  fri: "금",
  sat: "토",
  sun: "일",
};

export const KINDS = ["off", "work", "holiday"];

export const WORKPLACE_SIZES = ["fiveOrMore", "underFive"];

/**
 * The rulebook. Version, rates and sources, in one place.
 *
 * 2027 rate: 고용노동부 고시 제2026-60호 (5 Aug 2026): 10,700 won an hour,
 * monthly 2,236,300 won at 209 hours. 2026: 10,320 won, 2,156,880 won.
 */
export const RULEBOOK = {
  id: "fairshift-kr-wage",
  version: "2026.12.1",
  updated: "2026-12-19",
  country: "KR",
  currency: "KRW",
  years: {
    2026: {
      minimumHourlyWon: 10320,
      monthly209hWon: 2156880,
      rise: "2.9% (₩290)",
      notice: "고용노동부 고시 (2025-08-05)",
    },
    2027: {
      minimumHourlyWon: 10700,
      monthly209hWon: 2236300,
      rise: "3.7% (₩380)",
      notice: "고용노동부 고시 제2026-60호 (2026-08-05)",
    },
  },
  // Weekly holiday pay applies when the 4-week average weekly scheduled hours are 15
  // or more and the worker attended every scheduled day (근로기준법 제55조 제1항,
  // 제18조 제3항, 시행령 제30조 제1항). It applies even with fewer than 5 staff.
  weeklyHoliday: {
    minimumWeeklyHours: 15,
    capHours: 8,
    fullWeekHours: 40,
  },
  // Premiums under 근로기준법 제56조 apply only at workplaces with 5 or more staff.
  premiums: {
    overtimeRate: 0.5,
    nightRate: 0.5,
    holidayRateUpTo8h: 0.5,
    holidayRateOver8h: 1.0,
    dailyStandardHours: 8,
    weeklyStandardHours: 40,
    nightStartMinute: 22 * 60,
    nightEndMinute: 6 * 60,
  },
  delayLimitText: "Wages must be paid by the due date (근로기준법 제43조); claims lapse 3 years after the due date (제49조).",
  helplines: [
    { name: "고용노동부 상담센터 · Ministry of Employment and Labor (wage arrears, complaints)", phone: "1350" },
    { name: "대한법률구조공단 · Korea Legal Aid Corporation", phone: "132" },
  ],
  sources: [
    {
      id: "minwage",
      label: "최저임금위원회 · Minimum Wage Council (2027 rate: ₩10,700)",
      url: "https://www.minimumwage.go.kr/minWage/policy/decisionMain.do",
    },
    {
      id: "notice",
      label: "2027년 적용 최저임금 고시 (고용노동부 고시 제2026-60호)",
      url: "https://www.minimumwage.go.kr/customer/notice/view.do?bultnId=4774",
    },
    {
      id: "law",
      label: "근로기준법 (Labour Standards Act) on law.go.kr",
      url: "https://www.law.go.kr/법령/근로기준법",
    },
    {
      id: "moel",
      label: "고용노동부 · Ministry of Employment and Labor (complaints: 1350, moel.go.kr)",
      url: "https://www.moel.go.kr/",
    },
  ],
  // What the calculator leaves out. Shown on the page, returned to the agent, and
  // listed in the assistant's grounding rules so it says so plainly.
  notCovered: [
    "Severance pay (퇴직금) and annual leave pay (연차수당)",
    "Insurance, tax or other deductions from pay",
    "Allowances that count toward the minimum wage (최저임금 산입범위), such as meals or transport",
    "Rules for workers under 18, or workplaces' own agreements that are better than the law",
    "Rosters that change week to week: it checks one full week you attended as scheduled, not a 4-week average",
    "Whether your workplace really has 5 or more staff, or what your contract says",
    "Weeks you did not work your scheduled days, or unpaid leave",
    "Laws outside Korea",
  ],
  assumptions: [
    "One full week: you worked every scheduled day and were paid for that week.",
    "Weekly holiday pay is (weekly scheduled hours ÷ 40) × 8 h, capped at 8 h, and assumes the 4-week average is the same as this week.",
    "A day's scheduled hours are capped at 8 hours when working out weekly holiday pay.",
    "Unpaid breaks are removed from daytime hours (06:00–22:00) first, then from night hours.",
    "Premiums and weekly holiday pay are calculated at the higher of your hourly wage and the minimum wage.",
    "Fewer than 5 staff: no statutory overtime, night or holiday premium; weekly holiday pay still applies.",
  ],
};

/** The Korean labels of the four premium and holiday lines. */
export const LINE_LABELS = {
  base: { en: "Hours worked (base pay)", ko: "근로시간 기본급" },
  weeklyHoliday: { en: "Weekly holiday pay (주휴수당)", ko: "주휴수당" },
  overtime: { en: "Overtime premium (+50%)", ko: "연장근로 가산" },
  night: { en: "Night premium (+50%)", ko: "야간근로 가산" },
  holiday: { en: "Holiday work premium (+50% / +100%)", ko: "휴일근로 가산" },
};

/**
 * A fresh copy of the example week the page starts with. Clearly a made-up example.
 *
 * 37.5 h a week (Mon–Fri 10:00–18:00, 30-minute unpaid break), ₩10,700 an hour at a
 * workplace with 5 or more staff, paid ₩430,000 for the week → ₩51,500 short.
 */
export function exampleState() {
  const days = {};
  for (const day of DAYS) {
    const isWeekday = ["mon", "tue", "wed", "thu", "fri"].includes(day);
    days[day] = isWeekday
      ? { kind: "work", start: "10:00", end: "18:00", breakMinutes: 30 }
      : { kind: "off", start: "10:00", end: "16:00", breakMinutes: 0 };
  }
  return {
    year: "2027",
    hourlyWage: 10700,
    workplaceSize: "fiveOrMore",
    paidWon: 430000,
    days: days,
  };
}

/** A blank week: no wage, every day off, no pay entered. */
export function blankState() {
  const days = {};
  for (const day of DAYS) {
    days[day] = { kind: "off", start: "09:00", end: "18:00", breakMinutes: 0 };
  }
  return { year: "2027", hourlyWage: null, workplaceSize: "fiveOrMore", paidWon: null, days: days };
}

/** Deep copy of plain JSON data. */
export function clone(value) {
  return JSON.parse(JSON.stringify(value));
}

/**
 * Parse "HH:MM" (24-hour) to minutes after midnight.
 *
 * :param text: The clock text.
 * :return: Minutes 0–1439, or null when the text is not a valid time.
 */
export function parseClock(text) {
  if (typeof text !== "string") {
    return null;
  }
  const match = /^([01]\d|2[0-3]):([0-5]\d)$/.exec(text.trim());
  if (!match) {
    return null;
  }
  return Number(match[1]) * 60 + Number(match[2]);
}

/**
 * Round a number of hours to two decimals.
 */
export function roundHours(hours) {
  return Math.round(hours * 100) / 100;
}

/**
 * Check and normalise one day of the week.
 *
 * :param input: {kind, start, end, breakMinutes}.
 * :return: {ok: true, day: normalised} or {ok: false, reason, field}.
 */
export function validateDay(input) {
  if (!input || typeof input !== "object") {
    return { ok: false, reason: "A day needs a kind: off, work or holiday.", field: "kind" };
  }
  const kind = input.kind;
  if (!KINDS.includes(kind)) {
    return { ok: false, reason: "Choose off, work or holiday.", field: "kind" };
  }
  const start = typeof input.start === "string" ? input.start.trim() : "09:00";
  const end = typeof input.end === "string" ? input.end.trim() : "18:00";
  const breakMinutes = input.breakMinutes === undefined || input.breakMinutes === null ? 0 : input.breakMinutes;
  if (!Number.isInteger(breakMinutes) || breakMinutes < 0 || breakMinutes > 240) {
    return { ok: false, reason: "Unpaid break must be a whole number of minutes from 0 to 240.", field: "breakMinutes" };
  }
  if (kind === "off") {
    // Keep the hours so the visitor can switch the day back on, but validate loosely.
    return { ok: true, day: { kind: kind, start: parseClock(start) === null ? "09:00" : start, end: parseClock(end) === null ? "18:00" : end, breakMinutes: breakMinutes } };
  }
  if (parseClock(start) === null) {
    return { ok: false, reason: "Start time must be HH:MM on a 24-hour clock, such as 18:00.", field: "start" };
  }
  if (parseClock(end) === null) {
    return { ok: false, reason: "End time must be HH:MM on a 24-hour clock, such as 22:00.", field: "end" };
  }
  const span = shiftSpanMinutes(start, end);
  if (span <= 0) {
    return { ok: false, reason: "The shift has no working time.", field: "end" };
  }
  if (breakMinutes >= span) {
    return { ok: false, reason: "The unpaid break is as long as the whole shift. Check the times or the break.", field: "breakMinutes" };
  }
  if (span - breakMinutes > 16 * 60) {
    return { ok: false, reason: "That is more than 16 hours in one day. Check the start and end times.", field: "end" };
  }
  return { ok: true, day: { kind: kind, start: start, end: end, breakMinutes: breakMinutes } };
}

/**
 * Length of a shift in minutes. An end time at or before the start time is the next
 * day (an overnight shift, such as 22:00 to 06:00).
 */
export function shiftSpanMinutes(start, end) {
  const s = parseClock(start);
  const e = parseClock(end);
  if (s === null || e === null) {
    return 0;
  }
  return e <= s ? e + 1440 - s : e - s;
}

/**
 * Minutes of a night window (22:00–06:00) inside the shift.
 *
 * :param start: "HH:MM".
 * :param end: "HH:MM"; at or before start it is the next day.
 * :return: {dayMinutes, nightMinutes} of the raw span, before the unpaid break.
 */
export function splitDayNightMinutes(start, end) {
  const s = parseClock(start);
  const span = shiftSpanMinutes(start, end);
  let e = s + span;
  let night = 0;
  // The night windows around this shift's day: 00:00–06:00 and 22:00–30:00.
  for (const [from, to] of [[-360, 360], [1320, 1800]]) {
    night += Math.max(0, Math.min(e, to) - Math.max(s, from));
  }
  night = Math.min(night, span);
  return { dayMinutes: span - night, nightMinutes: night };
}

/**
 * Worked time for one scheduled day: total hours, night hours, and the date-free split.
 *
 * :param day: A validated day {kind, start, end, breakMinutes}.
 * :return: {hours, nightHours}.
 */
export function workedTime(day) {
  const span = shiftSpanMinutes(day.start, day.end);
  if (span <= 0) {
    return { hours: 0, nightHours: 0 };
  }
  const split = splitDayNightMinutes(day.start, day.end);
  // Remove the unpaid break from daytime first, then from night time.
  const dayAfterBreak = Math.max(0, split.dayMinutes - day.breakMinutes);
  const breakLeft = day.breakMinutes - (split.dayMinutes - dayAfterBreak);
  const nightAfterBreak = Math.max(0, split.nightMinutes - breakLeft);
  return {
    hours: roundHours((dayAfterBreak + nightAfterBreak) / 60),
    nightHours: roundHours(nightAfterBreak / 60),
  };
}

/** Format whole won as "₩481,500". */
export function formatWon(won) {
  const value = Math.round(Number(won) || 0);
  const sign = value < 0 ? "-" : "";
  const digits = String(Math.abs(value)).replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  return `${sign}₩${digits}`;
}

/** Format hours as "7.5 h", dropping trailing zeros. */
export function formatHours(hours) {
  const value = roundHours(Number(hours) || 0);
  return `${value.toLocaleString("en-US", { maximumFractionDigits: 2 })} h`;
}

/**
 * The legal minimum for one full week, and whether the pay entered falls short.
 *
 * :param input: {year, hourlyWage, workplaceSize, days, paidWon}.
 * :return: The result as plain JSON. ok is false when the wage is missing.
 */
export function evaluateWeek(input) {
  const state = input || {};
  const year = String(state.year === undefined ? "2027" : state.year);
  const rates = RULEBOOK.years[year];
  if (!rates) {
    return { ok: false, status: "no-year", reason: "Choose 2026 or 2027 for the minimum wage year." };
  }
  const workplaceSize = WORKPLACE_SIZES.includes(state.workplaceSize) ? state.workplaceSize : "fiveOrMore";
  const wageNumber = state.hourlyWage === null || state.hourlyWage === undefined || state.hourlyWage === "" ? null : Number(state.hourlyWage);
  if (wageNumber === null || !Number.isFinite(wageNumber) || wageNumber <= 0) {
    return {
      ok: false,
      status: "no-wage",
      reason: "Enter your hourly wage first.",
      year: year,
      minimumHourlyWon: rates.minimumHourlyWon,
      monthly209hWon: rates.monthly209hWon,
    };
  }
  const hourlyWage = Math.round(wageNumber);
  const minimumHourlyWon = rates.minimumHourlyWon;
  const belowMinimumWage = hourlyWage < minimumHourlyWon;
  const effectiveHourlyWon = Math.max(hourlyWage, minimumHourlyWon);
  const fiveOrMore = workplaceSize === "fiveOrMore";
  const days = state.days && typeof state.days === "object" ? state.days : {};
  const p = RULEBOOK.premiums;

  const dayRows = [];
  let workedMinutes = 0;
  let nightHours = 0;
  let regularMinutesInWeek = 0; // scheduled hours up to 8 a day on "work" days
  let dailyOvertimeMinutes = 0;
  let holidayMinutes = 0;
  let holidayScheduledMinutes = 0; // the part of a holiday's work that counts for weekly holiday pay, up to 8 h a day

  for (const dayName of DAYS) {
    const raw = days[dayName] || { kind: "off", start: "09:00", end: "18:00", breakMinutes: 0 };
    const kind = KINDS.includes(raw.kind) ? raw.kind : "off";
    const base = { day: dayName, kind: kind, start: raw.start || "09:00", end: raw.end || "18:00", breakMinutes: Number.isInteger(raw.breakMinutes) ? raw.breakMinutes : 0 };
    if (kind === "off") {
      dayRows.push({ ...base, hours: 0, nightHours: 0, regularHours: 0, overtimeHours: 0, holidayHours: 0, countsToWeek: 0 });
      continue;
    }
    const checked = validateDay(base);
    const worked = checked.ok ? workedTime(checked.day) : { hours: 0, nightHours: 0 };
    const minutes = Math.round(worked.hours * 60);
    workedMinutes += minutes;
    nightHours += worked.nightHours;
    let regular = 0;
    let overtime = 0;
    let holiday = 0;
    if (kind === "holiday") {
      holiday = worked.hours;
      holidayMinutes += minutes;
      holidayScheduledMinutes += Math.min(minutes, p.dailyStandardHours * 60);
    } else {
      regular = Math.min(worked.hours, p.dailyStandardHours);
      overtime = Math.max(0, roundHours(worked.hours - p.dailyStandardHours));
      regularMinutesInWeek += Math.round(regular * 60);
      dailyOvertimeMinutes += Math.round(overtime * 60);
    }
    dayRows.push({
      ...base,
      hours: worked.hours,
      nightHours: worked.nightHours,
      regularHours: regular,
      overtimeHours: fiveOrMore ? overtime : 0,
      holidayHours: holiday,
      countsToWeek: regular,
    });
  }

  const workedHours = roundHours(workedMinutes / 60);
  // Weekly scheduled hours for the weekly holiday pay: up to 8 h a day.
  const scheduledMinutesForHoliday = regularMinutesInWeek + holidayScheduledMinutes;
  const scheduledForHolidayHours = roundHours(scheduledMinutesForHoliday / 60);
  const weeklyOvertimeHours = fiveOrMore ? Math.max(0, roundHours(regularMinutesInWeek / 60 - p.weeklyStandardHours)) : 0;
  const dailyOvertimeHours = fiveOrMore ? roundHours(dailyOvertimeMinutes / 60) : 0;
  const overtimeHours = roundHours(dailyOvertimeHours + weeklyOvertimeHours);
  const holidayHours = roundHours(holidayMinutes / 60);
  const holidayOvertimeHours = fiveOrMore ? roundHours(Math.max(0, holidayHours - p.dailyStandardHours)) : 0;

  const holidayRule = RULEBOOK.weeklyHoliday;
  const holidayEligible = scheduledForHolidayHours >= holidayRule.minimumWeeklyHours && workedHours > 0;
  const weeklyHolidayHours = holidayEligible
    ? roundHours(Math.min(holidayRule.capHours, (scheduledForHolidayHours / holidayRule.fullWeekHours) * holidayRule.capHours))
    : 0;

  // Amounts, in whole won.
  const basePayWon = Math.round(workedHours * effectiveHourlyWon);
  const weeklyHolidayWon = Math.round(weeklyHolidayHours * effectiveHourlyWon);
  const overtimeWon = fiveOrMore ? Math.round(overtimeHours * p.overtimeRate * effectiveHourlyWon) : 0;
  const nightWon = fiveOrMore ? Math.round(nightHours * p.nightRate * effectiveHourlyWon) : 0;
  const holidayUpTo8 = Math.min(holidayHours, p.dailyStandardHours);
  const holidayWon = fiveOrMore
    ? Math.round((holidayUpTo8 * p.holidayRateUpTo8h + holidayOvertimeHours * p.holidayRateOver8h) * effectiveHourlyWon)
    : 0;

  const lines = [
    {
      key: "base",
      en: LINE_LABELS.base.en,
      ko: LINE_LABELS.base.ko,
      detailEn: `${formatHours(workedHours)} × ${formatWon(effectiveHourlyWon)}`,
      detailKo: `${formatHours(workedHours)} × ${formatWon(effectiveHourlyWon)}`,
      hours: workedHours,
      amountWon: basePayWon,
    },
    {
      key: "weeklyHoliday",
      en: LINE_LABELS.weeklyHoliday.en,
      ko: LINE_LABELS.weeklyHoliday.ko,
      detailEn: holidayEligible ? `${formatHours(weeklyHolidayHours)} × ${formatWon(effectiveHourlyWon)}` : "Not eligible this week",
      detailKo: holidayEligible ? `${formatHours(weeklyHolidayHours)} × ${formatWon(effectiveHourlyWon)}` : "이번 주 대상 아님",
      hours: weeklyHolidayHours,
      amountWon: weeklyHolidayWon,
    },
    {
      key: "overtime",
      en: LINE_LABELS.overtime.en,
      ko: LINE_LABELS.overtime.ko,
      detailEn: fiveOrMore ? `${formatHours(overtimeHours)} × 0.5 × ${formatWon(effectiveHourlyWon)}` : "Not required with fewer than 5 staff",
      detailKo: fiveOrMore ? `${formatHours(overtimeHours)} × 0.5 × ${formatWon(effectiveHourlyWon)}` : "5인 미만은 법정 가산 없음",
      hours: overtimeHours,
      amountWon: overtimeWon,
    },
    {
      key: "night",
      en: LINE_LABELS.night.en,
      ko: LINE_LABELS.night.ko,
      detailEn: fiveOrMore ? `${formatHours(nightHours)} × 0.5 × ${formatWon(effectiveHourlyWon)}` : "Not required with fewer than 5 staff",
      detailKo: fiveOrMore ? `${formatHours(nightHours)} × 0.5 × ${formatWon(effectiveHourlyWon)}` : "5인 미만은 법정 가산 없음",
      hours: nightHours,
      amountWon: nightWon,
    },
    {
      key: "holiday",
      en: LINE_LABELS.holiday.en,
      ko: LINE_LABELS.holiday.ko,
      detailEn: fiveOrMore ? `${formatHours(holidayUpTo8)} × 0.5 + ${formatHours(holidayOvertimeHours)} × 1.0` : "Not required with fewer than 5 staff",
      detailKo: fiveOrMore ? `${formatHours(holidayUpTo8)} × 0.5 + ${formatHours(holidayOvertimeHours)} × 1.0` : "5인 미만은 법정 가산 없음",
      hours: holidayHours,
      amountWon: holidayWon,
    },
  ];
  const minimumTotalWon = lines.reduce((sum, line) => sum + line.amountWon, 0);

  const paidNumber = state.paidWon === null || state.paidWon === undefined || state.paidWon === "" ? null : Number(state.paidWon);
  const paidWon = paidNumber !== null && Number.isFinite(paidNumber) && paidNumber >= 0 ? Math.round(paidNumber) : null;

  let status;
  if (workedHours <= 0) {
    status = "no-hours";
  } else if (paidWon === null) {
    status = "no-pay-entered";
  } else {
    status = paidWon < minimumTotalWon ? "short" : "ok";
  }
  const gapWon = paidWon === null ? null : minimumTotalWon - paidWon;

  const notices = [];
  if (belowMinimumWage) {
    notices.push({
      code: "below-minimum",
      en: `Your hourly wage of ${formatWon(hourlyWage)} is below the ${year} minimum of ${formatWon(minimumHourlyWon)} (short by ${formatWon(minimumHourlyWon - hourlyWage)} an hour). This check uses the legal minimum for all hours.`,
      ko: `시급 ${formatWon(hourlyWage)}은(는) ${year}년 최저임금 ${formatWon(minimumHourlyWon)}보다 ${formatWon(minimumHourlyWon - hourlyWage)} 낮습니다. 이 계산은 모든 시간에 법정 최저임금을 적용했습니다.`,
    });
  }
  if (!fiveOrMore) {
    notices.push({
      code: "under-five",
      en: "Fewer than 5 staff: the statutory overtime, night and holiday premiums (50%) do not apply. Weekly holiday pay still applies.",
      ko: "상시 5인 미만 사업장: 법정 연장·야간·휴일 가산(50%)은 적용되지 않습니다. 주휴수당은 적용됩니다.",
    });
  }
  if (holidayEligible) {
    notices.push({
      code: "weekly-holiday",
      en: `Weekly holiday pay applies: ${formatHours(weeklyHolidayHours)} for a week with ${formatHours(scheduledForHolidayHours)} of scheduled work (15 h or more, full attendance).`,
      ko: `주휴수당 대상: 소정근로 ${formatHours(scheduledForHolidayHours)}(15시간 이상, 개근)으로 ${formatHours(weeklyHolidayHours)}분이 발생합니다.`,
    });
  } else if (workedHours > 0) {
    notices.push({
      code: "no-weekly-holiday",
      en: `No weekly holiday pay: the week has ${formatHours(scheduledForHolidayHours)} of scheduled work, under the 15 hours a week needed.`,
      ko: `주휴수당 없음: 소정근로 ${formatHours(scheduledForHolidayHours)}으로 주 15시간에 미달합니다.`,
    });
  }
  if (fiveOrMore && overtimeHours > 0) {
    notices.push({
      code: "overtime",
      en: `Overtime: ${formatHours(overtimeHours)} over 8 h a day or 40 h a week, paid 50% extra.`,
      ko: `연장근로: 1일 8시간·주 40시간 초과 ${formatHours(overtimeHours)}, 50% 가산.`,
    });
  }
  if (fiveOrMore && nightHours > 0) {
    notices.push({
      code: "night",
      en: `Night work (22:00–06:00): ${formatHours(nightHours)}, paid 50% extra on top of any other premium.`,
      ko: `야간근로(22:00–06:00): ${formatHours(nightHours)}, 다른 가산과 중복으로 50% 추가.`,
    });
  }
  if (fiveOrMore && holidayHours > 0) {
    notices.push({
      code: "holiday",
      en: `Holiday work: ${formatHours(holidayHours)} at 50% extra up to 8 h and 100% extra after 8 h.`,
      ko: `휴일근로: ${formatHours(holidayHours)}, 8시간 이내 50%·초과 100% 가산.`,
    });
  }
  if (status === "short") {
    notices.push({
      code: "short",
      en: `Short by ${formatWon(gapWon)}: you were paid ${formatWon(paidWon)} for this week and the legal minimum is ${formatWon(minimumTotalWon)}.`,
      ko: `${formatWon(gapWon)} 부족: 이번 주 지급액 ${formatWon(paidWon)}, 법정 최저 ${formatWon(minimumTotalWon)}.`,
    });
  } else if (status === "ok") {
    notices.push({
      code: "ok",
      en: `Paid ${formatWon(paidWon)} meets the legal minimum of ${formatWon(minimumTotalWon)} for this week.`,
      ko: `지급액 ${formatWon(paidWon)}은(는) 이번 주 법정 최저 ${formatWon(minimumTotalWon)} 이상입니다.`,
    });
  } else if (status === "no-pay-entered") {
    notices.push({
      code: "no-pay",
      en: "Enter what you were paid for this week to compare it with the minimum.",
      ko: "이번 주 받은 금액을 입력하면 법정 최저와 비교해 드립니다.",
    });
  } else if (status === "no-hours") {
    notices.push({
      code: "no-hours",
      en: "Set your weekly shifts to see the legal minimum for the week.",
      ko: "근무 시간을 입력하면 이번 주 법정 최저를 계산해 드립니다.",
    });
  }

  return {
    ok: true,
    status: status,
    year: year,
    rulebookVersion: RULEBOOK.version,
    minimumHourlyWon: minimumHourlyWon,
    monthly209hWon: rates.monthly209hWon,
    hourlyWage: hourlyWage,
    belowMinimumWage: belowMinimumWage,
    topUpPerHourWon: Math.max(0, minimumHourlyWon - hourlyWage),
    effectiveHourlyWon: effectiveHourlyWon,
    workplaceSize: workplaceSize,
    days: dayRows,
    totals: {
      workedHours: workedHours,
      scheduledForHolidayHours: scheduledForHolidayHours,
      regularHours: roundHours(regularMinutesInWeek / 60),
      dailyOvertimeHours: dailyOvertimeHours,
      weeklyOvertimeHours: weeklyOvertimeHours,
      overtimeHours: overtimeHours,
      nightHours: roundHours(nightHours),
      holidayHours: holidayHours,
      holidayOvertimeHours: holidayOvertimeHours,
    },
    weeklyHoliday: {
      eligible: holidayEligible,
      hours: weeklyHolidayHours,
      payWon: weeklyHolidayWon,
    },
    lines: lines,
    minimumTotalWon: minimumTotalWon,
    paidWon: paidWon,
    gapWon: gapWon,
    notices: notices,
  };
}

/**
 * A short, public summary of a result: only numbers and rule names, never personal
 * details. Used for the sealed packet's public digest summary.
 */
export function publicSummary(result) {
  if (!result || !result.ok) {
    return {
      ok: false,
      status: result ? result.status : "no-result",
    };
  }
  return {
    year: result.year,
    rulebookVersion: result.rulebookVersion,
    minimumHourlyWon: result.minimumHourlyWon,
    hourlyWage: result.hourlyWage,
    belowMinimumWage: result.belowMinimumWage,
    workplaceSize: result.workplaceSize,
    workedHours: result.totals.workedHours,
    weeklyHolidayHours: result.weeklyHoliday.hours,
    overtimeHours: result.totals.overtimeHours,
    nightHours: result.totals.nightHours,
    holidayHours: result.totals.holidayHours,
    minimumTotalWon: result.minimumTotalWon,
    paidWon: result.paidWon,
    gapWon: result.gapWon,
    status: result.status,
    days: result.days.map((row) => ({
      day: row.day,
      kind: row.kind,
      start: row.start,
      end: row.end,
      breakMinutes: row.breakMinutes,
      hours: row.hours,
    })),
  };
}

/**
 * The headline and detail lines the page shows for a result. Kept here so the page and
 * the assistant's read action give the visitor the same words and numbers.
 *
 * :param result: The object evaluateWeek returns.
 * :return: {headline, detail, hours} as plain strings.
 */
export function describeResult(result) {
  if (!result || !result.ok) {
    return {
      headline: "Enter your hourly wage to check your week",
      detail: result && result.minimumHourlyWon ? `The ${result.year} minimum is ${formatWon(result.minimumHourlyWon)} an hour.` : "",
      hours: "",
    };
  }
  const hoursLine = `${formatHours(result.totals.workedHours)} worked · weekly holiday ${formatHours(result.weeklyHoliday.hours)} · overtime ${formatHours(result.totals.overtimeHours)} · night ${formatHours(result.totals.nightHours)} · holiday ${formatHours(result.totals.holidayHours)}`;
  if (result.status === "no-hours") {
    return {
      headline: "Add your shifts to see the legal minimum",
      detail: `Minimum wage ${formatWon(result.minimumHourlyWon)} an hour (${result.year}).`,
      hours: hoursLine,
    };
  }
  if (result.status === "no-pay-entered") {
    return {
      headline: `Legal minimum for your week: ${formatWon(result.minimumTotalWon)}`,
      detail: `Enter what you were paid for the week to see whether it falls short.`,
      hours: hoursLine,
    };
  }
  if (result.status === "short") {
    return {
      headline: `Short by ${formatWon(result.gapWon)}`,
      detail: `Legal minimum ${formatWon(result.minimumTotalWon)} · Paid ${formatWon(result.paidWon)}`,
      hours: hoursLine,
    };
  }
  return {
    headline: "Paid at or above the legal minimum",
    detail: `Legal minimum ${formatWon(result.minimumTotalWon)} · Paid ${formatWon(result.paidWon)} (${formatWon(-result.gapWon)} above)`,
    hours: hoursLine,
  };
}

/**
 * SHA-256 as lowercase hex. Works in a browser (Web Crypto) and in Node 22.
 *
 * :param text: The text to hash.
 * :return: A promise of the hex digest.
 */
export async function sha256Hex(text) {
  const bytes = new TextEncoder().encode(text);
  const digest = await globalThis.crypto.subtle.digest("SHA-256", bytes);
  return Array.from(new Uint8Array(digest)).map((b) => b.toString(16).padStart(2, "0")).join("");
}
