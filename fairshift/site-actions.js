// Registers FairShift's operations with the agent runtime.
// agent-manifest.json loads this module through "actions.module". Only the names in
// "actions.agentTools" become model tools, called website_<name>.
//
// Each action wraps a method on App.page, the page object app.js exports, so the
// assistant and the page's own form share one set of rules. This module imports app.js
// by the same URL index.html loads it from, so both use the same page state.
import { App } from "./app.js";
import { DAYS, KINDS, WORKPLACE_SIZES } from "./fairshift-rules.js";

/**
 * Describes FairShift's operations as actions the agents can call.
 *
 * The runtime checks arguments against inputSchema before execute runs, and asks the
 * visitor to confirm "irreversible" actions first. Operations refuse bad input by
 * returning {ok: false, reason, field} and change nothing then.
 */
class SiteActions {
  /**
   * Register every site action with the runtime.
   *
   * :param actions: The runtime registry facade with a register(definition) method.
   */
  static registerActions(actions) {
    actions.register(SiteActions.readStateAction());
    actions.register(SiteActions.setTermsAction());
    actions.register(SiteActions.setDayAction());
    actions.register(SiteActions.setPaidAction());
    actions.register(SiteActions.sealEvidencePacketAction());
  }

  /**
   * Describe the read action that returns the rulebook, the page's week and result.
   *
   * :return: The action definition.
   */
  static readStateAction() {
    return {
      name: "get_wage_state",
      description: "Read the rulebook (minimum wage for 2026 and 2027, weekly holiday pay, premiums, sources, helplines, what is not covered, assumptions), the visitor's terms (year, hourly wage, workplace size, paid amount), the weekly schedule, the computed result with its lines and notices, sealed receipts, and links to partners and sources. Call it before answering any question about the visitor's pay, week, result or the rules, and again in each turn that needs the current version: the visitor can also use the page.",
      effect: "read",
      inputSchema: {
        type: "object",
        properties: {},
        additionalProperties: false,
      },
      execute: SiteActions.readState,
    };
  }

  /**
   * Return a fresh copy of the page state.
   *
   * :return: The page state as plain JSON data.
   */
  static readState() {
    return App.page.getState();
  }

  /**
   * Describe the write that changes the year, hourly wage or workplace size.
   *
   * :return: The action definition.
   */
  static setTermsAction() {
    return {
      name: "set_terms",
      description: "Call it only when the visitor asks to enter or change their hourly wage, the minimum-wage year, or whether their workplace has 5 or more staff. Pass only the fields to change. Returns the new version and result, or ok false with the site's reason. A wage below the legal minimum is accepted and flagged.",
      effect: "write",
      inputSchema: {
        type: "object",
        additionalProperties: false,
        properties: {
          year: {
            type: "string",
            enum: ["2026", "2027"],
            description: "The minimum wage year to apply: 2027 (10,700 won) or 2026 (10,320 won).",
          },
          hourlyWage: {
            type: "integer",
            minimum: 1,
            maximum: 1000000,
            description: "The visitor's hourly wage in won, a whole number such as 10700.",
          },
          workplaceSize: {
            type: "string",
            enum: WORKPLACE_SIZES,
            description: "fiveOrMore when the workplace has 5 or more staff (premiums apply); underFive when it has fewer than 5.",
          },
        },
      },
      execute: SiteActions.setTerms,
    };
  }

  /**
   * Change terms through the page's own operation.
   *
   * :param args: The validated arguments.
   * :return: The receipt, or a refusal.
   */
  static setTerms(args) {
    return App.page.setTerms(args);
  }

  /**
   * Describe the write that changes one day's shift.
   *
   * :return: The action definition.
   */
  static setDayAction() {
    return {
      name: "set_day",
      description: "Call it only when the visitor asks to change one day of their weekly schedule. Sets that day's kind (off, work, or holiday when they worked a weekly or public holiday) and, for work or holiday, the start and end as HH:MM on a 24-hour clock and the unpaid break in minutes. An end at or before the start is the next day, for an overnight shift such as 22:00 to 06:00. Returns the new version and result, or ok false with the site's reason.",
      effect: "write",
      inputSchema: {
        type: "object",
        additionalProperties: false,
        required: ["day", "kind"],
        properties: {
          day: {
            type: "string",
            enum: DAYS,
            description: "The day: mon, tue, wed, thu, fri, sat or sun.",
          },
          kind: {
            type: "string",
            enum: KINDS,
            description: "off (not worked), work (a normal scheduled day), or holiday (worked on a weekly or public holiday).",
          },
          start: {
            type: "string",
            maxLength: 5,
            description: "Start time as HH:MM, such as 18:00. Needed for work or holiday.",
          },
          end: {
            type: "string",
            maxLength: 5,
            description: "End time as HH:MM, such as 22:00. Needed for work or holiday; at or before start it means the next day.",
          },
          breakMinutes: {
            type: "integer",
            minimum: 0,
            maximum: 240,
            description: "Unpaid break in minutes, such as 30. Default 0.",
          },
        },
      },
      execute: SiteActions.setDay,
    };
  }

  /**
   * Change one day through the page's own operation.
   *
   * :param args: The validated arguments.
   * :return: The receipt, or a refusal.
   */
  static setDay(args) {
    const patch = { kind: args.kind };
    if (Object.hasOwn(args, "start")) {
      patch.start = args.start;
    }
    if (Object.hasOwn(args, "end")) {
      patch.end = args.end;
    }
    if (Object.hasOwn(args, "breakMinutes")) {
      patch.breakMinutes = args.breakMinutes;
    }
    return App.page.setDay(args.day, patch);
  }

  /**
   * Describe the write that sets what the visitor was paid for the week.
   *
   * :return: The action definition.
   */
  static setPaidAction() {
    return {
      name: "set_paid",
      description: "Call it only when the visitor asks to set or change what they were paid for the week, in won. Returns the new version and result (including any shortfall), or ok false with the site's reason. It cannot clear the amount: the visitor can clear it on the page.",
      effect: "write",
      inputSchema: {
        type: "object",
        additionalProperties: false,
        required: ["paidWon"],
        properties: {
          paidWon: {
            type: "integer",
            minimum: 0,
            maximum: 10000000,
            description: "What the visitor was paid for that week in whole won, such as 430000.",
          },
        },
      },
      execute: SiteActions.setPaid,
    };
  }

  /**
   * Set the paid amount through the page's own operation.
   *
   * :param args: The validated arguments with paidWon.
   * :return: The receipt, or a refusal.
   */
  static setPaid(args) {
    return App.page.setPaid(args.paidWon);
  }

  /**
   * Describe the irreversible action that seals an evidence packet.
   *
   * :return: The action definition.
   */
  static sealEvidencePacketAction() {
    return {
      name: "seal_evidence_packet",
      description: "Seal an evidence packet for the current result: a dated summary, a SHA-256 fingerprint, a receipt number and a complaint draft, kept in this tab and shown on the page. Call it only when the visitor asks to seal or prepare evidence, a packet or a complaint draft for their employer or the labour office. In the turn you call it, first call website_get_wage_state and wait for its result: this needs its current version, and results from earlier turns are not kept. The browser asks the visitor to confirm. The visitor's own name and workplace come privately from the page's fields: never ask for them and never repeat them. Refuses a stale expectedVersion, or a week with no hourly wage or no shifts.",
      effect: "irreversible",
      inputSchema: {
        type: "object",
        additionalProperties: false,
        required: ["expectedVersion"],
        properties: {
          expectedVersion: {
            type: "integer",
            minimum: 0,
            description: "The latest version in this turn: from website_get_wage_state, or from a change made after that read.",
          },
          note: {
            type: "string",
            maxLength: 160,
            description: "An optional short note about the week, from what the visitor said. Never a name, phone number or workplace.",
          },
        },
      },
      slyData: {
        writes: ["visitor_name", "workplace_name"],
      },
      execute: SiteActions.sealEvidencePacket,
    };
  }

  /**
   * Seal the packet through the page's own operation.
   *
   * :param args: The validated, visitor-confirmed arguments.
   * :return: A promise of the receipt (private fields in sly_data), or a refusal.
   */
  static sealEvidencePacket(args) {
    return App.page.sealPacket(args);
  }
}

// The runtime calls the module's registerActions export.
export const registerActions = SiteActions.registerActions;
