/**
 * Pure IST (`Asia/Kolkata`) business date arithmetic and visit schedule generation.
 * All business dates use ISO strings `YYYY-MM-DD` to avoid UTC timezone drift.
 */

export type ShiftRule = "keep" | "next_working_day" | "previous_working_day";
export type Cadence =
  | "fortnightly"
  | "monthly"
  | "quarterly"
  | "half_yearly"
  | "annual"
  | "one_time"
  | "custom";

const IST_OFFSET_MS = 5.5 * 60 * 60 * 1000;
const MS_PER_DAY = 24 * 60 * 60 * 1000;

/**
 * Returns today's business date (`YYYY-MM-DD`) in `Asia/Kolkata`.
 */
export function todayIST(now: Date = new Date()): string {
  const ist = new Date(now.getTime() + IST_OFFSET_MS);
  const y = ist.getUTCFullYear();
  const m = String(ist.getUTCMonth() + 1).padStart(2, "0");
  const d = String(ist.getUTCDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

/**
 * Converts a UTC Date into `YYYY-MM-DD` in IST.
 */
export function toISTDateString(dt: Date | string): string {
  if (typeof dt === "string" && /^\d{4}-\d{2}-\d{2}$/.test(dt)) return dt;
  const d = typeof dt === "string" ? new Date(dt) : dt;
  return todayIST(d);
}

/**
 * Returns current hour (0..23) in IST.
 */
export function currentHourIST(now: Date = new Date()): number {
  const ist = new Date(now.getTime() + IST_OFFSET_MS);
  return ist.getUTCHours();
}

export function isValidIsoDate(s: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) return false;
  const [y, m, d] = s.split("-").map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  return (
    dt.getUTCFullYear() === y &&
    dt.getUTCMonth() === m - 1 &&
    dt.getUTCDate() === d
  );
}

export function parseIsoDateUTC(dateStr: string): Date {
  const [y, m, d] = dateStr.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d));
}

export function formatIsoDateUTC(dt: Date): string {
  const y = dt.getUTCFullYear();
  const m = String(dt.getUTCMonth() + 1).padStart(2, "0");
  const d = String(dt.getUTCDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

export function addDays(dateStr: string, days: number): string {
  const dt = parseIsoDateUTC(dateStr);
  return formatIsoDateUTC(new Date(dt.getTime() + days * MS_PER_DAY));
}

/**
 * Whole day difference `b - a` (positive if `b` is after `a`).
 */
export function diffDays(a: string, b: string): number {
  return Math.round(
    (parseIsoDateUTC(b).getTime() - parseIsoDateUTC(a).getTime()) / MS_PER_DAY
  );
}

export function daysInMonth(year: number, month1To12: number): number {
  return new Date(Date.UTC(year, month1To12, 0)).getUTCDate();
}

export function isLeapYear(year: number): boolean {
  return (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0;
}

/**
 * Adds months while preserving an explicit `anchorDay` (e.g. Jan 31 + 1 month
 * = Feb 28/29, Jan 31 + 2 months = Mar 31).
 */
export function addMonthsAnchored(
  dateStr: string,
  monthsToAdd: number,
  anchorDay?: number
): string {
  const [y, m, d] = dateStr.split("-").map(Number);
  const targetAnchor = anchorDay ?? d;
  const totalMonths = y * 12 + (m - 1) + monthsToAdd;
  const newYear = Math.floor(totalMonths / 12);
  const newMonth = (totalMonths % 12) + 1;
  const clampedDay = Math.min(targetAnchor, daysInMonth(newYear, newMonth));
  return `${newYear}-${String(newMonth).padStart(2, "0")}-${String(clampedDay).padStart(2, "0")}`;
}

/**
 * Returns day of week: 0 = Sunday, 6 = Saturday.
 */
export function dayOfWeek(dateStr: string): number {
  return parseIsoDateUTC(dateStr).getUTCDay();
}

export function applyWorkingDayRules(
  dateStr: string,
  options: {
    sundayRule: ShiftRule;
    holidayRule: ShiftRule;
    holidays: Set<string>;
  }
): string {
  let current = dateStr;
  const maxSteps = 30;
  for (let i = 0; i < maxSteps; i++) {
    const isSunday = dayOfWeek(current) === 0;
    const isHoliday = options.holidays.has(current);
    if (isSunday && options.sundayRule !== "keep") {
      current = addDays(
        current,
        options.sundayRule === "next_working_day" ? 1 : -1
      );
      continue;
    }
    if (isHoliday && options.holidayRule !== "keep") {
      current = addDays(
        current,
        options.holidayRule === "next_working_day" ? 1 : -1
      );
      continue;
    }
    break;
  }
  return current;
}

export interface VisitGenerationInput {
  startDate: string;
  endDate: string;
  visitsTotal: number;
  cadence: Cadence;
  intervalDays?: number | null;
  sundayRule: ShiftRule;
  holidayRule: ShiftRule;
  holidays?: string[];
}

export interface GeneratedVisit {
  sequenceNumber: number;
  sequenceTotal: number;
  scheduledDate: string;
}

/**
 * Generates every visit date for the full contract term, anchoring month-end
 * dates (e.g. 31 Jan monthly -> 28/29 Feb -> 31 Mar) and shifting Sundays and
 * holidays by the owner's rules.
 */
export function generateContractVisits(
  input: VisitGenerationInput
): GeneratedVisit[] {
  const holidaySet = new Set(input.holidays ?? []);
  const anchorDay = Number(input.startDate.split("-")[2]);
  const total = Math.max(1, input.visitsTotal);
  const visits: GeneratedVisit[] = [];

  for (let i = 0; i < total; i++) {
    let rawDate: string;
    if (i === 0) {
      rawDate = input.startDate;
    } else if (input.cadence === "monthly") {
      rawDate = addMonthsAnchored(input.startDate, i, anchorDay);
    } else if (input.cadence === "quarterly") {
      rawDate = addMonthsAnchored(input.startDate, i * 3, anchorDay);
    } else if (input.cadence === "half_yearly") {
      rawDate = addMonthsAnchored(input.startDate, i * 6, anchorDay);
    } else if (input.cadence === "annual") {
      rawDate = addMonthsAnchored(input.startDate, i * 12, anchorDay);
    } else if (input.cadence === "fortnightly") {
      rawDate = addDays(input.startDate, i * 14);
    } else if (input.cadence === "one_time") {
      rawDate = input.startDate;
    } else {
      const step =
        input.intervalDays && input.intervalDays > 0
          ? input.intervalDays
          : Math.max(1, Math.floor(diffDays(input.startDate, input.endDate) / Math.max(1, total - 1)));
      rawDate = addDays(input.startDate, i * step);
    }

    if (rawDate > input.endDate && i > 0) {
      rawDate = input.endDate;
    }

    const shifted = applyWorkingDayRules(rawDate, {
      sundayRule: input.sundayRule,
      holidayRule: input.holidayRule,
      holidays: holidaySet,
    });

    visits.push({
      sequenceNumber: i + 1,
      sequenceTotal: total,
      scheduledDate: shifted,
    });
  }

  return visits;
}

/**
 * Computes replacement future visits when a contract is edited mid-term.
 * Never alters completed or in-progress historical visits.
 */
export function regenerateFutureVisits<
  T extends { id: string; status: string; scheduledDate: string; sequenceNumber: number }
>(
  existingVisits: T[],
  newInput: VisitGenerationInput,
  asOfDate: string
): {
  keepHistoricalIds: string[];
  cancelFutureIds: string[];
  createVisits: GeneratedVisit[];
} {
  const historical = existingVisits.filter(
    (v) => v.status === "completed" || v.status === "in_progress"
  );
  const futureEditable = existingVisits.filter(
    (v) => v.status === "scheduled" || v.status === "missed"
  );
  const allNew = generateContractVisits(newInput);
  const doneCount = historical.length;
  const remaining = allNew
    .filter((v) => v.sequenceNumber > doneCount && v.scheduledDate >= asOfDate)
    .map((v, idx) => ({
      ...v,
      sequenceNumber: doneCount + idx + 1,
      sequenceTotal: Math.max(newInput.visitsTotal, doneCount + idx + 1),
    }));

  // If all remaining generated dates fell before asOfDate but visitsTotal > doneCount,
  // place remaining starting at asOfDate so nothing silently disappears.
  if (remaining.length === 0 && newInput.visitsTotal > doneCount) {
    const needed = newInput.visitsTotal - doneCount;
    const fallback = generateContractVisits({
      ...newInput,
      startDate: asOfDate,
      visitsTotal: needed,
    });
    for (let i = 0; i < fallback.length; i++) {
      remaining.push({
        sequenceNumber: doneCount + i + 1,
        sequenceTotal: newInput.visitsTotal,
        scheduledDate: fallback[i].scheduledDate,
      });
    }
  }

  return {
    keepHistoricalIds: historical.map((v) => v.id),
    cancelFutureIds: futureEditable.map((v) => v.id),
    createVisits: remaining,
  };
}

/**
 * Formats YYYY-MM-DD as "28 Dec 2026".
 */
const MONTHS_SHORT = [
  "Jan", "Feb", "Mar", "Apr", "May", "Jun",
  "Jul", "Aug", "Sep", "Oct", "Nov", "Dec",
];

export function formatDisplayDate(dateStr: string | null | undefined): string {
  if (!dateStr) return "—";
  const clean = dateStr.slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(clean)) return dateStr;
  const [y, m, d] = clean.split("-").map(Number);
  return `${String(d).padStart(2, "0")} ${MONTHS_SHORT[m - 1]} ${y}`;
}

/**
 * Indian April–March financial year short label, e.g. 2026-04-01 -> "26-27".
 */
export function financialYearLabel(dateStr: string): string {
  const [y, m] = dateStr.split("-").map(Number);
  const startYear = m >= 4 ? y : y - 1;
  const endYear = startYear + 1;
  return `${String(startYear % 100).padStart(2, "0")}-${String(endYear % 100).padStart(2, "0")}`;
}

/**
 * Computes renewal start date: the day after old contract ends, or today if already lapsed.
 */
export function renewalStartDate(oldEndDate: string, today: string): string {
  const dayAfter = addDays(oldEndDate, 1);
  return dayAfter < today ? today : dayAfter;
}

/**
 * Parses flexible date inputs from Excel/CSV (`DD/MM/YYYY`, `DD-MM-YYYY`, `YYYY-MM-DD`, Excel serial).
 */
export function parseFlexibleDate(raw: unknown): string | null {
  if (raw == null || raw === "") return null;
  if (typeof raw === "number" && raw > 25000 && raw < 80000) {
    // Excel serial date (epoch 1899-12-30)
    const dt = new Date(Date.UTC(1899, 11, 30) + Math.round(raw) * MS_PER_DAY);
    return formatIsoDateUTC(dt);
  }
  const s = String(raw).trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(s) && isValidIsoDate(s)) return s;

  // DD/MM/YYYY or DD-MM-YYYY or DD.MM.YYYY
  const dmy = s.match(/^(\d{1,2})[\/\-.](\d{1,2})[\/\-.](\d{2,4})$/);
  if (dmy) {
    const day = Number(dmy[1]);
    const month = Number(dmy[2]);
    let year = Number(dmy[3]);
    if (year < 100) year += year >= 70 ? 1900 : 2000;
    const candidate = `${year}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
    return isValidIsoDate(candidate) ? candidate : null;
  }

  // Fallback: e.g. "12 Jan 2026"
  const parsed = new Date(s);
  if (!Number.isNaN(parsed.getTime())) {
    return toISTDateString(parsed);
  }
  return null;
}

/**
 * Returns first day of current IST month (`YYYY-MM-01`).
 */
export function startOfMonthIST(dateStr: string): string {
  return `${dateStr.slice(0, 7)}-01`;
}
