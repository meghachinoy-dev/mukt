import { describe, it, expect } from "vitest";
import {
  addMonthsAnchored,
  generateContractVisits,
  regenerateFutureVisits,
  parseFlexibleDate,
  financialYearLabel,
  renewalStartDate,
} from "@/lib/domain/dates";

describe("Phase 2 date & schedule generation rules", () => {
  it("handles 31 January monthly clamping across normal and leap years", () => {
    expect(addMonthsAnchored("2026-01-31", 1, 31)).toBe("2026-02-28");
    expect(addMonthsAnchored("2026-01-31", 2, 31)).toBe("2026-03-31");
    expect(addMonthsAnchored("2026-01-31", 3, 31)).toBe("2026-04-30");
    // 2028 is a leap year
    expect(addMonthsAnchored("2028-01-31", 1, 31)).toBe("2028-02-29");
    expect(addMonthsAnchored("2028-01-31", 2, 31)).toBe("2028-03-31");
  });

  it("shifts visits off Sundays and holidays according to owner rule", () => {
    // 2026-01-25 is Sunday, 2026-01-26 is Republic Day holiday
    const nextRule = generateContractVisits({
      startDate: "2026-01-25",
      endDate: "2026-02-28",
      visitsTotal: 1,
      cadence: "one_time",
      sundayRule: "next_working_day",
      holidayRule: "next_working_day",
      holidays: ["2026-01-26"],
    });
    expect(nextRule[0].scheduledDate).toBe("2026-01-27");

    const prevRule = generateContractVisits({
      startDate: "2026-01-25",
      endDate: "2026-02-28",
      visitsTotal: 1,
      cadence: "one_time",
      sundayRule: "previous_working_day",
      holidayRule: "previous_working_day",
      holidays: ["2026-01-26"],
    });
    expect(prevRule[0].scheduledDate).toBe("2026-01-24");

    const keepRule = generateContractVisits({
      startDate: "2026-01-25",
      endDate: "2026-02-28",
      visitsTotal: 1,
      cadence: "one_time",
      sundayRule: "keep",
      holidayRule: "keep",
      holidays: ["2026-01-26"],
    });
    expect(keepRule[0].scheduledDate).toBe("2026-01-25");
  });

  it("generates full term visits anchored to start date without drifting off the 31st", () => {
    const visits = generateContractVisits({
      startDate: "2026-01-31",
      endDate: "2026-12-31",
      visitsTotal: 4,
      cadence: "monthly",
      sundayRule: "keep",
      holidayRule: "keep",
    });
    expect(visits.map((v) => v.scheduledDate)).toEqual([
      "2026-01-31",
      "2026-02-28",
      "2026-03-31",
      "2026-04-30",
    ]);
  });

  it("mid-term edit keeps completed visits intact and regenerates only future visits", () => {
    const existing = [
      { id: "v1", status: "completed", scheduledDate: "2026-01-10", sequenceNumber: 1 },
      { id: "v2", status: "completed", scheduledDate: "2026-04-10", sequenceNumber: 2 },
      { id: "v3", status: "scheduled", scheduledDate: "2026-07-10", sequenceNumber: 3 },
      { id: "v4", status: "scheduled", scheduledDate: "2026-10-10", sequenceNumber: 4 },
    ];
    const plan = regenerateFutureVisits(
      existing,
      {
        startDate: "2026-01-10",
        endDate: "2026-12-31",
        visitsTotal: 6,
        cadence: "custom",
        intervalDays: 60,
        sundayRule: "keep",
        holidayRule: "keep",
      },
      "2026-05-01"
    );
    expect(plan.keepHistoricalIds).toEqual(["v1", "v2"]);
    expect(plan.cancelFutureIds).toEqual(["v3", "v4"]);
    expect(plan.createVisits.length).toBe(4);
    expect(plan.createVisits[0].sequenceNumber).toBe(3);
  });

  it("parses DD/MM/YYYY, ISO, and computes April–March FY and renewal start date", () => {
    expect(parseFlexibleDate("31/12/2026")).toBe("2026-12-31");
    expect(parseFlexibleDate("05-02-2027")).toBe("2027-02-05");
    expect(parseFlexibleDate("2026-04-01")).toBe("2026-04-01");
    expect(financialYearLabel("2026-03-31")).toBe("25-26");
    expect(financialYearLabel("2026-04-01")).toBe("26-27");
    expect(renewalStartDate("2026-12-31", "2026-12-28")).toBe("2027-01-01");
    expect(renewalStartDate("2026-12-10", "2026-12-28")).toBe("2026-12-28");
  });
});
