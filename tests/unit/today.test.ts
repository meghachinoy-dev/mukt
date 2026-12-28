import { describe, it, expect } from "vitest";
import {
  computeTodaySummary,
  renewalUrgencyWeight,
  overdueUrgencyWeight,
} from "@/lib/domain/today";

describe("Phase 2 Today ranking, At-Risk, and Recovered math", () => {
  const today = "2026-12-28";
  const nowMs = new Date("2026-12-28T04:00:00Z").getTime();

  it("applies exact urgency weights for renewals and overdue invoices", () => {
    expect(renewalUrgencyWeight(20)).toBe(1.0);
    expect(renewalUrgencyWeight(15)).toBe(1.3);
    expect(renewalUrgencyWeight(8)).toBe(1.3);
    expect(renewalUrgencyWeight(7)).toBe(1.6);
    expect(renewalUrgencyWeight(0)).toBe(1.6);
    expect(renewalUrgencyWeight(-1)).toBe(1.8);

    expect(overdueUrgencyWeight(1)).toBe(1.0);
    expect(overdueUrgencyWeight(30)).toBe(1.0);
    expect(overdueUrgencyWeight(31)).toBe(1.3);
    expect(overdueUrgencyWeight(60)).toBe(1.3);
    expect(overdueUrgencyWeight(61)).toBe(1.6);
    expect(overdueUrgencyWeight(90)).toBe(1.6);
    expect(overdueUrgencyWeight(91)).toBe(1.8);
  });

  it("ranks groups strictly 1..5, sorts group 5 by amount * urgency, and handles waiting/snooze rules", () => {
    const res = computeTodaySummary({
      today,
      nowMs,
      leads: [
        {
          id: "l-fresh",
          name: "Priya",
          phone: "+915000000001",
          area: "Andheri",
          pestType: "Termite",
          stage: "new",
          firstRepliedAt: null,
          createdAt: new Date(nowMs - 14 * 60000).toISOString(),
          snoozedUntil: null,
        },
        {
          id: "l-old",
          name: "Rakesh",
          phone: "+915000000002",
          area: "Thane",
          pestType: "Cockroach",
          stage: "new",
          firstRepliedAt: null,
          createdAt: new Date(nowMs - 48 * 3600000).toISOString(),
          snoozedUntil: null,
        },
      ],
      missedVisits: [
        {
          id: "mv1",
          customerId: "c1",
          customerName: "Hotel Sagar",
          customerPhone: "+915000000003",
          siteName: "Main",
          scheduledDate: "2026-12-27",
          sequenceNumber: 4,
          sequenceTotal: 12,
          status: "missed",
          snoozedUntil: null,
        },
      ],
      unassignedTomorrow: [
        { id: "u1", customerName: "A", siteName: "Site A", scheduledDate: "2026-12-29", scheduledSlot: "morning" },
        { id: "u2", customerName: "B", siteName: "Site B", scheduledDate: "2026-12-29", scheduledSlot: "afternoon" },
      ],
      renewals: [
        {
          id: "r1",
          customerId: "c2",
          customerName: "Green Acres CHS",
          customerPhone: "+915000000004",
          title: "AMC",
          siteName: "Powai",
          endDate: "2027-01-06", // 9 days left -> 1.3x
          valueInclGstPaise: 4800000, // 48,000 * 1.3 = 62,400
          status: "active",
          acceptedRenewalAt: null,
          waitingOnCustomer: false,
          snoozedUntil: null,
          reminderChannel: null,
          reminderOpenedAt: null,
          reminderSentAt: null,
        },
        {
          id: "r-waiting",
          customerId: "c3",
          customerName: "Waiting Society",
          customerPhone: "+915000000005",
          title: "AMC",
          siteName: "Dadar",
          endDate: "2027-01-02",
          valueInclGstPaise: 2000000, // stays in At-Risk, moves to waitingOnCustomers
          status: "active",
          acceptedRenewalAt: null,
          waitingOnCustomer: true,
          snoozedUntil: null,
          reminderChannel: "wa_me",
          reminderOpenedAt: "2026-12-27T00:00:00Z",
          reminderSentAt: null,
        },
        {
          id: "r-outside",
          customerId: "c4",
          customerName: "Far Future CHS",
          customerPhone: null,
          title: "AMC",
          siteName: "Worli",
          endDate: "2027-02-05", // 39 days left -> excluded!
          valueInclGstPaise: 9000000,
          status: "active",
          acceptedRenewalAt: null,
          waitingOnCustomer: false,
          snoozedUntil: null,
          reminderChannel: null,
          reminderOpenedAt: null,
          reminderSentAt: null,
        },
      ],
      invoices: [
        {
          id: "i1",
          customerId: "c5",
          customerName: "Urgent Hotel",
          customerPhone: null,
          invoiceNumber: "SRK/26-27/0001",
          kind: "tax_invoice",
          dueDate: "2026-09-20", // 99 days overdue -> 1.8x
          balancePaise: 4000000, // 40,000 * 1.8 = 72,000 (> Green Acres!)
          status: "issued",
          waitingOnCustomer: false,
          snoozedUntil: null,
          reminderChannel: null,
          reminderOpenedAt: null,
          reminderSentAt: null,
        },
        {
          id: "i-snoozed",
          customerId: "c6",
          customerName: "Snoozed Client",
          customerPhone: null,
          invoiceNumber: "SRK/26-27/0002",
          kind: "tax_invoice",
          dueDate: "2026-12-20",
          balancePaise: 1000000, // STILL in At-Risk, hidden from queue
          status: "issued",
          waitingOnCustomer: false,
          snoozedUntil: "2027-01-05",
          reminderChannel: null,
          reminderOpenedAt: null,
          reminderSentAt: null,
        },
      ],
      recoveredEvents: [
        {
          id: "rec-1",
          kind: "accepted_renewal",
          label: "Bharati Renewal",
          date: "2026-12-10",
          amountPaise: 10000000,
          hadPriorReminder: true,
          channel: "wa_me",
        },
        {
          id: "rec-double",
          kind: "overdue_payment",
          label: "First invoice of renewed contract",
          date: "2026-12-12",
          amountPaise: 2500000,
          isFromRenewalContract: true, // MUST BE EXCLUDED
          hadPriorReminder: true,
          channel: "wa_me",
          wasDueBeforePayment: true,
        },
        {
          id: "rec-no-rem",
          kind: "overdue_payment",
          label: "Paid without reminder",
          date: "2026-12-15",
          amountPaise: 500000,
          hadPriorReminder: false, // MUST BE EXCLUDED
          channel: null,
          wasDueBeforePayment: true,
        },
      ],
    });

    // At risk = 48k + 20k + 40k + 10k = 1,18,000 (leads, missed visits, day-39 renewal excluded)
    expect(res.atRiskPaise).toBe(11800000);
    // Waiting on customers = 20k
    expect(res.waitingOnCustomersPaise).toBe(2000000);
    expect(res.counts.renewals).toBe(2);
    expect(res.counts.overdueInvoices).toBe(2);
    expect(res.counts.missedVisits).toBe(1);

    // Queue order: 1 fresh lead, 2 missed visit, 3 unassigned, 4 older lead, 5 Urgent Hotel (72k score), 6 Green Acres (62.4k score)
    expect(res.queue.map((q) => q.id)).toEqual([
      "l-fresh",
      "mv1",
      "u1",
      "l-old",
      "i1",
      "r1",
    ]);

    // Recovered excludes renewal's own invoice and unreminded payments
    expect(res.recovered.totalPaise).toBe(10000000);
    expect(res.recovered.viaWaMeOpenedPaise).toBe(10000000);
  });
});
