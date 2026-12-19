// The actions FairShift shares with other agent sites, through its action bridge.
// bridge/agent-manifest.json loads this module in the bridge frame, which has no page.
// It returns only public rule data and a public calculation: never the visitor's terms,
// schedule, pay, receipts, name or workplace.
//
// Both reads return only what the public page shows (the rulebook and a calculation
// from arguments the caller sends), so they are shared with every site ("*").
import {
  DAYS,
  KINDS,
  RULEBOOK,
  WORKPLACE_SIZES,
  clone,
  describeResult,
  evaluateWeek,
  validateDay,
} from "../fairshift-rules.js";

/** The page's public name, used in the bridge answers. */
const PAGE_NAME = "FairShift — Korea part-time pay checker (알바 급여 검산소)";

const DISCLAIMER = "An estimate for one full week attended as scheduled. Informational only — not legal advice.";

/**
 * Shares FairShift's rulebook and a stateless weekly calculation with any agent site
 * that calls FairShift's network.
 */
class BridgeActions {
  /** Every site on the web: both reads return public rule data only. */
  static EVERY_SITE = ["*"];

  /**
   * Register the shared reads with the bridge's registry.
   *
   * :param actions: The runtime registry facade with a register(definition) method.
   */
  static registerActions(actions) {
    actions.register(BridgeActions.getWageStateAction());
    actions.register(BridgeActions.checkWeekAction());
  }

  /**
   * The public rulebook, as the page's get_wage_state returns it.
   *
   * :return: The rulebook object.
   */
  static rulebook() {
    return {
      id: RULEBOOK.id,
      version: RULEBOOK.version,
      updated: RULEBOOK.updated,
      country: RULEBOOK.country,
      years: clone(RULEBOOK.years),
      weeklyHoliday: clone(RULEBOOK.weeklyHoliday),
      premiums: clone(RULEBOOK.premiums),
      delayLimitText: RULEBOOK.delayLimitText,
      helplines: clone(RULEBOOK.helplines),
      notCovered: clone(RULEBOOK.notCovered),
      assumptions: clone(RULEBOOK.assumptions),
      sources: clone(RULEBOOK.sources),
    };
  }

  /**
   * Describe the shared read of the public rulebook.
   *
   * :return: The action definition.
   */
  static getWageStateAction() {
    return {
      name: "get_wage_state",
      description: "Read FairShift's public rulebook for part-time pay in Korea: the minimum wage for 2026 and 2027, weekly holiday pay (주휴수당) rules, overtime, night and holiday premium rates, assumptions, what is not covered, sources and helplines. Changes nothing. It does not read any visitor's schedule, pay or receipt. Call it before using check_week, or when asked about Korea's minimum wage rules.",
      effect: "read",
      availability: "bridge",
      callerOrigins: BridgeActions.EVERY_SITE,
      inputSchema: {
        type: "object",
        properties: {},
        additionalProperties: false,
      },
      execute: BridgeActions.getWageState,
    };
  }

  /**
   * Return the public rulebook.
   *
   * :return: The rulebook and the page's disclaimer.
   */
  static getWageState() {
    return {
      page: PAGE_NAME,
      rulebook: BridgeActions.rulebook(),
      disclaimer: DISCLAIMER,
    };
  }

  /** One day's schema, shared by all seven days of check_week. */
  static daySchema() {
    return {
      type: "object",
      additionalProperties: false,
      properties: {
        kind: {
          type: "string",
          enum: KINDS,
          description: "off, work, or holiday (worked on a weekly or public holiday).",
        },
        start: { type: "string", maxLength: 5, description: "Start time as HH:MM, such as 18:00." },
        end: { type: "string", maxLength: 5, description: "End time as HH:MM, such as 22:00. At or before start means the next day." },
        breakMinutes: { type: "integer", minimum: 0, maximum: 240, description: "Unpaid break in minutes." },
      },
    };
  }

  /**
   * Describe the shared stateless weekly calculation.
   *
   * :return: The action definition.
   */
  static checkWeekAction() {
    const dayProperties = {};
    for (const day of DAYS) {
      dayProperties[day] = { ...BridgeActions.daySchema(), description: `The shift on ${day}. Leave it out for a day off.` };
    }
    return {
      name: "check_week",
      description: "Work out the legal minimum for one full week in Korea from a weekly schedule someone gives you: minimum wage, weekly holiday pay (주휴수당), and, with 5 or more staff, overtime, night and holiday premiums. Takes the year, hourly wage, workplace size and optional days; returns the lines, totals and notices. It changes nothing and reads no page. Call get_wage_state first for the rules; say the result is an estimate, not legal advice.",
      effect: "read",
      availability: "bridge",
      callerOrigins: BridgeActions.EVERY_SITE,
      inputSchema: {
        type: "object",
        additionalProperties: false,
        required: ["year", "hourlyWage", "workplaceSize"],
        properties: {
          year: { type: "string", enum: ["2026", "2027"], description: "The minimum wage year: 2027 (10,700 won) or 2026 (10,320 won)." },
          hourlyWage: { type: "integer", minimum: 1, maximum: 1000000, description: "The hourly wage in won, a whole number." },
          workplaceSize: { type: "string", enum: WORKPLACE_SIZES, description: "fiveOrMore (premiums apply) or underFive (no statutory premiums)." },
          days: {
            type: "object",
            additionalProperties: false,
            description: "The week's shifts, keyed by day. Leave a day out for a day off.",
            properties: dayProperties,
          },
        },
      },
      execute: BridgeActions.checkWeek,
    };
  }

  /**
   * Run the page's own rule engine on the arguments, with a fresh week.
   *
   * :param args: The validated arguments.
   * :return: The result, or {ok: false, reason} for an invalid day.
   */
  static checkWeek(args) {
    const days = {};
    for (const day of DAYS) {
      days[day] = { kind: "off", start: "09:00", end: "18:00", breakMinutes: 0 };
    }
    const given = args.days || {};
    for (const day of DAYS) {
      if (!Object.hasOwn(given, day)) {
        continue;
      }
      const input = given[day];
      const merged = {
        kind: input.kind === undefined ? "off" : input.kind,
        start: input.start === undefined ? "09:00" : input.start,
        end: input.end === undefined ? "18:00" : input.end,
        breakMinutes: input.breakMinutes === undefined ? 0 : input.breakMinutes,
      };
      const checked = validateDay(merged);
      if (!checked.ok) {
        return { ok: false, reason: `${day}: ${checked.reason}`, field: day };
      }
      days[day] = checked.day;
    }
    const result = evaluateWeek({
      year: args.year,
      hourlyWage: args.hourlyWage,
      workplaceSize: args.workplaceSize,
      days: days,
      paidWon: null,
    });
    return {
      ok: result.ok,
      rulebookVersion: RULEBOOK.version,
      result: result,
      display: describeResult(result),
      disclaimer: DISCLAIMER,
    };
  }
}

// The bridge calls the module's registerActions export.
export const registerActions = BridgeActions.registerActions;
