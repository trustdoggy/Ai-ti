// FairShift page script. Exports App, whose single page object App.page holds the
// week, computes the result with fairshift-rules.js and renders the page. The page's
// own buttons and the assistant's site actions (site-actions.js) call the same methods.
import {
  DAYS,
  DAY_NAMES,
  RULEBOOK,
  WORKPLACE_SIZES,
  blankState,
  clone,
  describeResult,
  evaluateWeek,
  exampleState,
  formatWon,
  publicSummary,
  sha256Hex,
  validateDay,
} from "./fairshift-rules.js";

const PARTNERS = [
  {
    tool: "lingo_bridge",
    label: "Lingo Bridge",
    url: "https://lingo-bridge-271272218381.us-central1.run.app/",
    note: "Another open agentic website. After the visitor approves a consent card, it translates one short sentence (public hours and amounts only). It never receives names or workplace details.",
  },
];

export const DISCLAIMER = "An estimate for one full week you attended as scheduled. Informational only — not legal advice.";

export class App {
  /** The single page object. Set at the end of this module. */
  static page = null;

  /** The clock. Tests replace this with a fixed time. */
  static now = () => new Date();

  constructor() {
    this.state = exampleState();
    this.version = 0;
    this.receipts = [];
    this.startedFromExample = true;
    this.result = evaluateWeek(this.state);
  }

  // ---------------------------------------------------------------- state ----

  /** A deep copy of the week. */
  snapshotState() {
    return {
      year: this.state.year,
      hourlyWage: this.state.hourlyWage,
      workplaceSize: this.state.workplaceSize,
      paidWon: this.state.paidWon,
      days: clone(this.state.days),
    };
  }

  /** The public page state the assistant reads. Private fields never appear here. */
  getState() {
    const now = App.now();
    return {
      page: "FairShift — Korea part-time pay checker (알바 급여 검산소)",
      network: "fairshift",
      today: {
        iso: now.toISOString(),
        kst: new Intl.DateTimeFormat("en-GB", {
          timeZone: "Asia/Seoul",
          weekday: "long",
          year: "numeric",
          month: "short",
          day: "2-digit",
          hour: "2-digit",
          minute: "2-digit",
          hour12: false,
        }).format(now),
      },
      rulebook: {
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
      },
      terms: {
        year: this.state.year,
        hourlyWage: this.state.hourlyWage,
        workplaceSize: this.state.workplaceSize,
        paidWon: this.state.paidWon,
      },
      schedule: clone(this.state.days),
      dayNames: clone(DAY_NAMES),
      result: clone(this.result),
      display: describeResult(this.result),
      receipts: this.receipts.map((packet) => ({
        id: packet.id,
        sealedAt: packet.sealedAt,
        digest: packet.digest,
        minimumTotalWon: packet.public.minimumTotalWon,
        paidWon: packet.public.paidWon,
        gapWon: packet.public.gapWon,
        status: packet.public.status,
      })),
      privateFieldsFilled: {
        name: this.privateDetails().name.length > 0,
        workplace: this.privateDetails().workplace.length > 0,
      },
      partners: clone(PARTNERS),
      disclaimer: DISCLAIMER,
      version: this.version,
    };
  }

  /** The compact answer a write action returns to the model. */
  receipt() {
    return {
      ok: true,
      version: this.version,
      result: clone(this.result),
      display: describeResult(this.result),
    };
  }

  recompute() {
    this.result = evaluateWeek(this.state);
  }

  // ------------------------------------------------------------ operations ----

  /**
   * Change the year, hourly wage or workplace size. Only the fields present change.
   *
   * :param args: {year?, hourlyWage?, workplaceSize?}. hourlyWage null clears it.
   * :return: The receipt, or {ok: false, reason, field}.
   */
  setTerms(args) {
    const input = args || {};
    const next = clone(this.state);
    if (Object.hasOwn(input, "year")) {
      const year = String(input.year);
      if (!RULEBOOK.years[year]) {
        return { ok: false, reason: "Choose the minimum wage year 2026 or 2027.", field: "year" };
      }
      next.year = year;
    }
    if (Object.hasOwn(input, "workplaceSize")) {
      if (!WORKPLACE_SIZES.includes(input.workplaceSize)) {
        return { ok: false, reason: "Workplace size must be fiveOrMore or underFive.", field: "workplaceSize" };
      }
      next.workplaceSize = input.workplaceSize;
    }
    if (Object.hasOwn(input, "hourlyWage")) {
      const wage = input.hourlyWage;
      if (wage === null || wage === "") {
        next.hourlyWage = null;
      } else if (!Number.isInteger(wage) || wage < 1 || wage > 1000000) {
        return { ok: false, reason: "Hourly wage must be a whole number of won between 1 and 1,000,000.", field: "hourlyWage" };
      } else {
        next.hourlyWage = wage;
      }
    }
    if (JSON.stringify(next) === JSON.stringify(this.state)) {
      this.clearFormMessage();
      return this.receipt();
    }
    this.state = next;
    this.version += 1;
    this.recompute();
    this.clearFormMessage();
    this.render();
    return this.receipt();
  }

  /**
   * Set one day's shift.
   *
   * :param day: mon, tue, wed, thu, fri, sat or sun.
   * :param patch: {kind, start?, end?, breakMinutes?}.
   * :return: The receipt, or {ok: false, reason, field}.
   */
  setDay(day, patch) {
    if (!DAYS.includes(day)) {
      return { ok: false, reason: "Day must be one of mon, tue, wed, thu, fri, sat, sun.", field: "day" };
    }
    const input = patch || {};
    const merged = {
      kind: Object.hasOwn(input, "kind") ? input.kind : this.state.days[day].kind,
      start: Object.hasOwn(input, "start") ? input.start : this.state.days[day].start,
      end: Object.hasOwn(input, "end") ? input.end : this.state.days[day].end,
      breakMinutes: Object.hasOwn(input, "breakMinutes") ? input.breakMinutes : this.state.days[day].breakMinutes,
    };
    const checked = validateDay(merged);
    if (!checked.ok) {
      return checked;
    }
    if (JSON.stringify(checked.day) === JSON.stringify(this.state.days[day])) {
      this.clearFormMessage();
      return this.receipt();
    }
    this.state.days[day] = checked.day;
    this.version += 1;
    this.recompute();
    this.clearFormMessage();
    this.render();
    return this.receipt();
  }

  /**
   * Set what the visitor was paid for the week (null clears it).
   *
   * :param paidWon: Whole won, or null.
   * :return: The receipt, or {ok: false, reason, field}.
   */
  setPaid(paidWon) {
    let next;
    if (paidWon === null || paidWon === "") {
      next = null;
    } else if (!Number.isInteger(paidWon) || paidWon < 0 || paidWon > 10000000) {
      return { ok: false, reason: "The amount paid must be a whole number of won from 0 to 10,000,000.", field: "paidWon" };
    } else {
      next = paidWon;
    }
    if (next === this.state.paidWon) {
      this.clearFormMessage();
      return this.receipt();
    }
    this.state.paidWon = next;
    this.version += 1;
    this.recompute();
    this.clearFormMessage();
    this.render();
    return this.receipt();
  }

  /** Replace the week with the made-up example. */
  loadExample() {
    this.state = exampleState();
    this.version += 1;
    this.startedFromExample = true;
    this.recompute();
    this.clearFormMessage();
    this.render();
    return this.receipt();
  }

  /** Empty the week: no wage, every day off, no pay entered. */
  clearWeek() {
    this.state = blankState();
    this.version += 1;
    this.startedFromExample = false;
    this.recompute();
    this.clearFormMessage();
    this.render();
    return this.receipt();
  }

  /**
   * Read the page's form fields into the week. Used by the page's own form only.
   *
   * :return: True when every field was accepted.
   */
  applyForm() {
    // Read every field first: each operation renders the page, which would otherwise
    // replace a field this form has not read yet.
    const problems = [];
    const valueOf = (id) => {
      const input = document.getElementById(id);
      return input.value === "" || input.value === null || input.value === undefined ? null : String(input.value);
    };
    const readNumber = (id) => {
      const raw = valueOf(id);
      return raw === null ? null : Number(raw);
    };
    const fields = {
      wage: readNumber("wage-input"),
      year: valueOf("year-select") || this.state.year,
      size: valueOf("size-select") || this.state.workplaceSize,
      paid: readNumber("paid-input"),
      days: {},
    };
    for (const day of DAYS) {
      const breakRaw = valueOf(`day-${day}-break`);
      fields.days[day] = {
        kind: valueOf(`day-${day}-kind`) || "off",
        start: valueOf(`day-${day}-start`) || "09:00",
        end: valueOf(`day-${day}-end`) || "18:00",
        breakMinutes: breakRaw === null ? 0 : Number(breakRaw),
      };
    }

    if (fields.wage !== null && (!Number.isInteger(fields.wage) || fields.wage < 1 || fields.wage > 1000000)) {
      problems.push({ reason: "Hourly wage must be a whole number of won between 1 and 1,000,000.", field: "hourlyWage" });
    } else {
      const answer = this.setTerms({
        year: fields.year,
        workplaceSize: fields.size,
        hourlyWage: fields.wage,
      });
      if (!answer.ok) {
        problems.push(answer);
      }
    }

    for (const day of DAYS) {
      const answer = this.setDay(day, fields.days[day]);
      if (!answer.ok) {
        problems.push({ ...answer, day: day });
      }
    }

    if (fields.paid !== null && (!Number.isInteger(fields.paid) || fields.paid < 0 || fields.paid > 10000000)) {
      problems.push({ reason: "The amount paid must be a whole number of won from 0 to 10,000,000.", field: "paidWon" });
    } else {
      const answer = this.setPaid(fields.paid);
      if (!answer.ok) {
        problems.push(answer);
      }
    }

    this.render();
    if (problems.length > 0) {
      const first = problems[0];
      const dayNote = first.day ? ` (${DAY_NAMES[first.day]})` : "";
      this.setFormMessage(`${first.reason}${dayNote}`);
      return false;
    }
    this.setFormMessage("");
    return true;
  }

  // ------------------------------------------------------- private details ----

  /** The visitor's own name and workplace, read from the page's private fields. */
  privateDetails() {
    const nameEl = document.getElementById("pkt-name");
    const workplaceEl = document.getElementById("pkt-workplace");
    return {
      name: nameEl.value ? String(nameEl.value).trim().slice(0, 80) : "",
      workplace: workplaceEl.value ? String(workplaceEl.value).trim().slice(0, 120) : "",
    };
  }

  // ------------------------------------------------------- evidence packet ----

  /**
   * The read-only check the seal runs first. Changes nothing.
   *
   * :param args: {expectedVersion}.
   * :return: {ok: true, details} with what the dialog shows, or {ok: false, reason}.
   */
  checkSeal(args) {
    const input = args || {};
    if (!Number.isInteger(input.expectedVersion) || input.expectedVersion !== this.version) {
      return {
        ok: false,
        reason: "The page changed since it was read. Read the current state again, then seal.",
        field: "expectedVersion",
      };
    }
    if (!this.result.ok) {
      return { ok: false, reason: "Enter your hourly wage and at least one shift before sealing an evidence packet.", field: "hourlyWage" };
    }
    if (this.result.totals.workedHours <= 0) {
      return { ok: false, reason: "Set at least one worked shift before sealing an evidence packet.", field: "days" };
    }
    const gap = this.result.gapWon === null
      ? "Not entered"
      : this.result.gapWon > 0
        ? `${formatWon(this.result.gapWon)} short`
        : `${formatWon(-this.result.gapWon)} above the minimum`;
    return {
      ok: true,
      details: {
        "Year and minimum wage": `${this.result.year} · ${formatWon(this.result.minimumHourlyWon)} an hour`,
        "Your hourly wage": formatWon(this.result.hourlyWage),
        "Hours worked": `${this.result.totals.workedHours} h (weekly holiday ${this.result.weeklyHoliday.hours} h)`,
        "Legal minimum for the week": formatWon(this.result.minimumTotalWon),
        "Paid (you entered)": this.result.paidWon === null ? "Not entered" : formatWon(this.result.paidWon),
        "Gap": gap,
      },
    };
  }

  /** The complaint draft text for a sealed packet. Written by site code, not the model. */
  static complaintDraft(packet) {
    const row = packet.public;
    const name = packet.details.name || "[your name]";
    const workplace = packet.details.workplace || "[workplace]";
    const lines = [];
    lines.push("[English]");
    lines.push(`To: ${workplace}`);
    lines.push(`From: ${name} · sealed ${packet.sealedAt} · receipt ${packet.id}`);
    lines.push("");
    lines.push(`I worked the following week and was paid less than the legal minimum. I ask you to pay the difference.`);
    lines.push(`- Week: ${row.days.filter((d) => d.kind !== "off").map((d) => `${d.day} ${d.start}-${d.end}`).join(", ") || "no shifts"}`);
    lines.push(`- Hours worked: ${row.workedHours} h (weekly holiday ${row.weeklyHolidayHours} h, overtime ${row.overtimeHours} h, night ${row.nightHours} h, holiday ${row.holidayHours} h)`);
    lines.push(`- Hourly wage: ${formatWon(row.hourlyWage)} (${row.year} minimum: ${formatWon(row.minimumHourlyWon)})`);
    lines.push(`- Legal minimum for the week: ${formatWon(row.minimumTotalWon)}`);
    lines.push(`- Paid: ${row.paidWon === null ? "not entered" : formatWon(row.paidWon)}${row.gapWon !== null && row.gapWon > 0 ? ` — short by ${formatWon(row.gapWon)}` : ""}`);
    lines.push("");
    lines.push("Rulebook: FairShift " + RULEBOOK.version + " (근로기준법 제55조·제56조, 최저임금법, 고용노동부 고시 제2026-60호).");
    lines.push("");
    lines.push("[한국어]");
    lines.push(`수신: ${workplace} / 발신: ${name}`);
    lines.push(`위 근무 주에 지급된 급여가 법정 최저임금(주휴수당·가산수당 포함)에 미달하여 차액 지급을 요청드립니다.`);
    lines.push(`법정 최저 ${formatWon(row.minimumTotalWon)} · 지급액 ${row.paidWon === null ? "미입력" : formatWon(row.paidWon)}${row.gapWon !== null && row.gapWon > 0 ? ` · 부족액 ${formatWon(row.gapWon)}` : ""}`);
    lines.push(`(이 문서는 FairShift 앱에서 위 입력값으로 자동 작성된 초안이며 법률 자문이 아닙니다.)`);
    return lines.join("\n");
  }

  /**
   * Seal an evidence packet: a dated summary with a SHA-256 fingerprint, kept in this
   * tab and shown on the page. Irreversible: it adds a receipt to the ledger.
   *
   * :param args: {expectedVersion, note?}.
   * :return: A promise of the receipt, with the visitor's own fields in sly_data so no
   *   model reads them, or {ok: false, reason}.
   */
  async sealPacket(args) {
    const check = this.checkSeal(args);
    if (!check.ok) {
      return check;
    }
    const note = args && typeof args.note === "string" ? args.note.trim().slice(0, 160) : "";
    const details = this.privateDetails();
    const sealedAt = App.now().toISOString();
    const publicPart = publicSummary(this.result);
    if (note) {
      publicPart.note = note;
    }
    const digest = await sha256Hex(JSON.stringify({ packet: "fairshift-evidence-v1", sealedAt: sealedAt, public: publicPart, details: details }));
    const id = `FS-${sealedAt.slice(0, 10).replace(/-/g, "")}-${digest.slice(0, 6).toUpperCase()}`;
    const packet = {
      packet: "fairshift-evidence-v1",
      id: id,
      sealedAt: sealedAt,
      digest: digest,
      rulebookVersion: RULEBOOK.version,
      details: details,
      public: publicPart,
    };
    packet.draft = App.complaintDraft(packet);
    this.receipts.unshift(packet);
    this.version += 1;
    this.clearFormMessage();
    this.render();
    const result = {
      ok: true,
      packetId: packet.id,
      sealedAt: packet.sealedAt,
      digest: packet.digest,
      minimumTotalWon: packet.public.minimumTotalWon,
      paidWon: packet.public.paidWon,
      gapWon: packet.public.gapWon,
      draftSaved: true,
      note: "Sealed in this tab. The visitor sees the receipt and the complaint draft on the page; the receipt is not sent anywhere.",
    };
    if (details.name || details.workplace) {
      result.sly_data = { visitor_name: details.name, workplace_name: details.workplace };
    }
    return result;
  }

  // ----------------------------------------------------------------- render ----

  clearFormMessage() {
    this.setFormMessage("");
  }

  setFormMessage(text) {
    const message = document.getElementById("form-message");
    message.textContent = text;
  }

  render() {
    const wageInput = document.getElementById("wage-input");
    const yearInput = document.getElementById("year-select");
    const sizeInput = document.getElementById("size-select");
    const paidInput = document.getElementById("paid-input");
    wageInput.value = this.state.hourlyWage === null ? "" : String(this.state.hourlyWage);
    yearInput.value = this.state.year;
    sizeInput.value = this.state.workplaceSize;
    paidInput.value = this.state.paidWon === null ? "" : String(this.state.paidWon);
    for (const day of DAYS) {
      const row = this.state.days[day];
      document.getElementById(`day-${day}-kind`).value = row.kind;
      document.getElementById(`day-${day}-start`).value = row.start;
      document.getElementById(`day-${day}-end`).value = row.end;
      document.getElementById(`day-${day}-break`).value = String(row.breakMinutes);
      // A day off keeps its times for switching back on, greyed out.
      const off = row.kind === "off";
      for (const part of ["start", "end", "break"]) {
        document.getElementById(`day-${day}-${part}`).disabled = off;
      }
    }

    const display = describeResult(this.result);
    document.getElementById("result-status").textContent = display.headline;
    document.getElementById("result-detail").textContent = display.detail;
    document.getElementById("result-hours").textContent = display.hours;

    const linesByKey = new Map((this.result.ok ? this.result.lines : []).map((line) => [line.key, line]));
    for (const key of ["base", "weeklyHoliday", "overtime", "night", "holiday"]) {
      const line = linesByKey.get(key);
      document.getElementById(`line-${key}-detail`).textContent = line ? line.detailEn : "—";
      document.getElementById(`line-${key}-amount`).textContent = line ? formatWon(line.amountWon) : "—";
    }
    document.getElementById("result-total").textContent = this.result.ok ? formatWon(this.result.minimumTotalWon) : "—";
    document.getElementById("result-notices").textContent = this.result.ok ? this.result.notices.map((notice) => `• ${notice.en}`).join("\n") : "";

    const version = document.getElementById("rulebook-version");
    if (version) {
      version.textContent = RULEBOOK.version;
    }
    const exampleNote = document.getElementById("example-note");
    if (exampleNote) {
      exampleNote.textContent = this.startedFromExample
        ? "The page opens with a made-up example week. Change any number to match your own."
        : "Your week — nothing you enter leaves this browser.";
    }

    const receiptBox = document.getElementById("receipt-box");
    const downloadButton = document.getElementById("download-button");
    const printButton = document.getElementById("print-button");
    if (this.receipts.length > 0) {
      const latest = this.receipts[0];
      document.getElementById("receipt-id").textContent = latest.id;
      document.getElementById("receipt-time").textContent = latest.sealedAt;
      document.getElementById("receipt-digest").textContent = latest.digest;
      document.getElementById("receipt-draft").textContent = latest.draft;
      receiptBox.hidden = false;
      downloadButton.disabled = false;
      printButton.disabled = false;
    } else {
      receiptBox.hidden = true;
      downloadButton.disabled = true;
      printButton.disabled = true;
    }
  }

  // ------------------------------------------------------------ page events ----

  mount() {
    const form = document.getElementById("week-form");
    form.addEventListener("submit", (event) => {
      event.preventDefault();
      this.applyForm();
    });
    for (const id of ["wage-input", "year-select", "size-select", "paid-input"]) {
      document.getElementById(id).addEventListener("change", () => this.applyForm());
    }
    for (const day of DAYS) {
      for (const part of ["kind", "start", "end", "break"]) {
        document.getElementById(`day-${day}-${part}`).addEventListener("change", () => this.applyForm());
      }
    }
    document.getElementById("load-example").addEventListener("click", () => this.loadExample());
    document.getElementById("clear-week").addEventListener("click", () => this.clearWeek());
    document.getElementById("seal-button").addEventListener("click", () => this.sealFromPage());
    document.getElementById("download-button").addEventListener("click", () => this.downloadPacket());
    document.getElementById("print-button").addEventListener("click", () => {
      if (typeof window !== "undefined" && typeof window.print === "function") {
        window.print();
      }
    });
    for (const id of ["pkt-name", "pkt-workplace"]) {
      document.getElementById(id).addEventListener("change", () => this.render());
    }
    this.render();
  }

  /** The page's own "Seal evidence packet" button. */
  async sealFromPage() {
    const status = document.getElementById("receipt-status");
    status.textContent = "Sealing…";
    try {
      const answer = await this.sealPacket({ expectedVersion: this.version });
      if (answer.ok) {
        status.textContent = `Sealed ${answer.packetId}. A copy is in this tab only — download or print it to keep it.`;
      } else {
        status.textContent = answer.reason;
      }
    } catch (error) {
      status.textContent = "Could not seal the packet. Try again.";
      console.error("Sealing failed", error);
    }
  }

  /** Download the latest sealed packet as a .json file. */
  downloadPacket() {
    if (this.receipts.length === 0) {
      return;
    }
    if (typeof URL === "undefined" || typeof URL.createObjectURL !== "function" || typeof Blob === "undefined") {
      return;
    }
    const packet = this.receipts[0];
    const blob = new Blob([JSON.stringify(packet, null, 2)], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = `${packet.id}.json`;
    document.body.append(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
}

App.page = new App();
App.page.mount();
