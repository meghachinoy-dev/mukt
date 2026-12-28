import { diffDays } from "./dates";

export type QueueItemKind =
  | "lead_fresh"
  | "missed_visit"
  | "unassigned_tomorrow"
  | "lead_older"
  | "renewal"
  | "overdue_invoice";

export interface RenewalCandidate {
  id: string;
  customerId: string;
  customerName: string;
  customerPhone: string | null;
  title: string;
  siteName: string;
  endDate: string; // YYYY-MM-DD
  valueInclGstPaise: number;
  status: string; // active | expired | renewed | lost | cancelled
  acceptedRenewalAt: string | null;
  waitingOnCustomer: boolean;
  snoozedUntil: string | null;
  reminderChannel: "wa_me" | "cloud_api" | "fake" | null;
  reminderOpenedAt: string | null;
  reminderSentAt: string | null;
}

export interface OverdueInvoiceCandidate {
  id: string;
  customerId: string;
  customerName: string;
  customerPhone: string | null;
  invoiceNumber: string | null;
  kind: "tax_invoice" | "opening_balance";
  dueDate: string; // YYYY-MM-DD
  balancePaise: number;
  status: string; // draft | issued | partially_paid | paid | lost | void
  waitingOnCustomer: boolean;
  snoozedUntil: string | null;
  reminderChannel: "wa_me" | "cloud_api" | "fake" | null;
  reminderOpenedAt: string | null;
  reminderSentAt: string | null;
}

export interface LeadCandidate {
  id: string;
  name: string;
  phone: string | null;
  area: string | null;
  pestType: string | null;
  stage: string; // new | contacted | inspection | quoted | won | lost
  firstRepliedAt: string | null;
  createdAt: string; // ISO UTC
  snoozedUntil: string | null;
}

export interface MissedVisitCandidate {
  id: string;
  customerId: string;
  customerName: string;
  customerPhone: string | null;
  siteName: string;
  scheduledDate: string;
  sequenceNumber: number;
  sequenceTotal: number;
  status: string;
  snoozedUntil: string | null;
}

export interface UnassignedTomorrowCandidate {
  id: string;
  customerName: string;
  siteName: string;
  scheduledDate: string;
  scheduledSlot: string | null;
}

export interface QueueRow {
  key: string;
  id: string;
  kind: QueueItemKind;
  priorityGroup: 1 | 2 | 3 | 4 | 5;
  urgencyWeight: number;
  rankScore: number;
  title: string;
  subtitle: string;
  amountPaise: number | null;
  actionLabel: string;
  actionKind: "reply" | "reschedule" | "assign" | "send_renewal" | "send_reminder";
  customerId: string | null;
  customerPhone: string | null;
  daysDelta?: number;
  invoiceKind?: "tax_invoice" | "opening_balance";
  meta?: Record<string, unknown>;
}

export interface AtRiskBreakdownItem {
  id: string;
  kind: "renewal" | "overdue_invoice";
  label: string;
  reason: string;
  amountPaise: number;
  waitingOnCustomer: boolean;
  snoozed: boolean;
}

export interface RecoveredEventInput {
  id: string;
  kind: "accepted_renewal" | "overdue_payment";
  label: string;
  date: string; // YYYY-MM-DD (IST)
  amountPaise: number;
  /** True if this payment is against an invoice created from a renewal contract (excluded to prevent double counting). */
  isFromRenewalContract?: boolean;
  /** Whether a reminder preceded this recovery in the allowed channel. */
  hadPriorReminder: boolean;
  channel: "wa_me" | "cloud_api" | "fake" | null;
  wasDueBeforePayment?: boolean;
}

/**
 * Pure urgency weight function for renewals:
 * - > 15 days left: 1.0
 * - 8–15 days left: 1.3
 * - 0–7 days left: 1.6
 * - lapsed (< 0 days left): 1.8
 */
export function renewalUrgencyWeight(daysUntilEnd: number): number {
  if (daysUntilEnd < 0) return 1.8;
  if (daysUntilEnd <= 7) return 1.6;
  if (daysUntilEnd <= 15) return 1.3;
  return 1.0;
}

/**
 * Pure urgency weight function for overdue invoices:
 * - 1–30 days overdue: 1.0
 * - 31–60 days overdue: 1.3
 * - 61–90 days overdue: 1.6
 * - > 90 days overdue: 1.8
 */
export function overdueUrgencyWeight(daysOverdue: number): number {
  if (daysOverdue > 90) return 1.8;
  if (daysOverdue >= 61) return 1.6;
  if (daysOverdue >= 31) return 1.3;
  return 1.0;
}

function isSnoozed(snoozedUntil: string | null, today: string): boolean {
  return Boolean(snoozedUntil && snoozedUntil > today);
}

/**
 * Formats relative waiting duration for unanswered leads.
 */
export function formatWaitingLabel(createdAtIso: string, nowMs: number): string {
  const diffMin = Math.max(1, Math.floor((nowMs - new Date(createdAtIso).getTime()) / 60000));
  if (diffMin < 60) return `waiting ${diffMin} min`;
  const diffHrs = Math.floor(diffMin / 60);
  if (diffHrs < 24) return `waiting ${diffHrs} hr${diffHrs === 1 ? "" : "s"}`;
  const days = Math.floor(diffHrs / 24);
  return `waiting ${days} day${days === 1 ? "" : "s"}`;
}

/**
 * Computes the complete Today screen summary and ranked queue.
 * Pure, deterministic, and strictly implements every contradiction resolution:
 * - At-Risk includes renewals ending <= 30d or lapsed <= 30d (no accepted renewal, not lost)
 *   + unpaid balances of overdue invoices (not lost). Both include GST.
 * - Leads and missed visits add ₹0 to At-Risk.
 * - Snoozing hides a row from the Queue and leaves At-Risk untouched.
 * - Sending/opening a reminder removes the row from the Queue and moves its amount into
 *   `waitingOnCustomersPaise`; the big At-Risk number stays until actually paid, accepted, or lost.
 */
export function computeTodaySummary(input: {
  today: string;
  nowMs?: number;
  renewals: RenewalCandidate[];
  invoices: OverdueInvoiceCandidate[];
  leads: LeadCandidate[];
  missedVisits: MissedVisitCandidate[];
  unassignedTomorrow: UnassignedTomorrowCandidate[];
  recoveredEvents?: RecoveredEventInput[];
  monthStart?: string;
}): {
  atRiskPaise: number;
  waitingOnCustomersPaise: number;
  counts: {
    renewals: number;
    overdueInvoices: number;
    missedVisits: number;
    unassignedTomorrow: number;
    leadsFresh: number;
    leadsOlder: number;
  };
  breakdown: AtRiskBreakdownItem[];
  queue: QueueRow[];
  recovered: {
    totalPaise: number;
    viaWaMeOpenedPaise: number;
    viaCloudApiSentPaise: number;
    viaDemoFakePaise: number;
    items: RecoveredEventInput[];
  };
} {
  const { today } = input;
  const nowMs = input.nowMs ?? Date.now();
  const monthStart = input.monthStart ?? `${today.slice(0, 7)}-01`;

  const breakdown: AtRiskBreakdownItem[] = [];
  const queue: QueueRow[] = [];
  let atRiskPaise = 0;
  let waitingOnCustomersPaise = 0;
  let renewalCount = 0;
  let overdueCount = 0;

  // 1. Fresh leads (< 24h unanswered) and 4. Older leads (>= 24h unanswered)
  let leadsFresh = 0;
  let leadsOlder = 0;
  for (const lead of input.leads) {
    if (lead.stage === "won" || lead.stage === "lost") continue;
    if (lead.firstRepliedAt) continue;
    if (isSnoozed(lead.snoozedUntil, today)) continue;
    const ageHours = (nowMs - new Date(lead.createdAt).getTime()) / 3600000;
    const waitLabel = formatWaitingLabel(lead.createdAt, nowMs);
    const parts = [
      lead.area ? `${lead.name}, ${lead.area}` : lead.name,
    ];
    const subParts = [lead.pestType || "Enquiry", waitLabel];

    if (ageHours < 24) {
      leadsFresh++;
      queue.push({
        key: `lead:${lead.id}`,
        id: lead.id,
        kind: "lead_fresh",
        priorityGroup: 1,
        urgencyWeight: 2.0,
        rankScore: 1000000 - ageHours,
        title: parts[0],
        subtitle: subParts.join(" · "),
        amountPaise: null,
        actionLabel: "Reply",
        actionKind: "reply",
        customerId: null,
        customerPhone: lead.phone,
        meta: { ageHours: Math.round(ageHours * 10) / 10 },
      });
    } else {
      leadsOlder++;
      queue.push({
        key: `lead:${lead.id}`,
        id: lead.id,
        kind: "lead_older",
        priorityGroup: 4,
        urgencyWeight: 1.0,
        rankScore: ageHours,
        title: parts[0],
        subtitle: subParts.join(" · "),
        amountPaise: null,
        actionLabel: "Reply",
        actionKind: "reply",
        customerId: null,
        customerPhone: lead.phone,
        meta: { ageHours: Math.round(ageHours * 10) / 10 },
      });
    }
  }

  // 2. Missed visits (do not add to At-Risk)
  let missedVisitCount = 0;
  for (const v of input.missedVisits) {
    if (v.status !== "missed") continue;
    missedVisitCount++;
    if (isSnoozed(v.snoozedUntil, today)) continue;
    const daysAgo = diffDays(v.scheduledDate, today);
    const when =
      daysAgo === 1
        ? "was due yesterday"
        : daysAgo === 0
          ? "due today"
          : `was due ${daysAgo} days ago`;
    queue.push({
      key: `visit:${v.id}`,
      id: v.id,
      kind: "missed_visit",
      priorityGroup: 2,
      urgencyWeight: 1.5,
      rankScore: daysAgo,
      title: v.customerName,
      subtitle: `service ${v.sequenceNumber} of ${v.sequenceTotal} ${when}`,
      amountPaise: null,
      actionLabel: "Reschedule",
      actionKind: "reschedule",
      customerId: v.customerId,
      customerPhone: v.customerPhone,
      daysDelta: -daysAgo,
    });
  }

  // 3. Tomorrow's unassigned visits (grouped into one concise row when > 0)
  const unassignedCount = input.unassignedTomorrow.length;
  if (unassignedCount > 0) {
    queue.push({
      key: `unassigned:${today}`,
      id: input.unassignedTomorrow[0].id,
      kind: "unassigned_tomorrow",
      priorityGroup: 3,
      urgencyWeight: 1.2,
      rankScore: unassignedCount,
      title:
        unassignedCount === 1
          ? "1 visit tomorrow has no technician"
          : `${unassignedCount} visits tomorrow have no technician`,
      subtitle: input.unassignedTomorrow
        .slice(0, 2)
        .map((u) => u.siteName)
        .join(" · "),
      amountPaise: null,
      actionLabel: "Assign",
      actionKind: "assign",
      customerId: null,
      customerPhone: null,
      meta: { visitIds: input.unassignedTomorrow.map((u) => u.id) },
    });
  }

  // 5a. Renewals at risk: ending within 30 days OR lapsed within last 30 days, no accepted renewal, not lost
  const group5: QueueRow[] = [];
  for (const c of input.renewals) {
    if (c.status === "renewed" || c.status === "lost" || c.status === "cancelled") {
      continue;
    }
    if (c.acceptedRenewalAt) continue;
    const daysUntilEnd = diffDays(today, c.endDate);
    if (daysUntilEnd > 30 || daysUntilEnd < -30) continue;

    const amount = Math.max(0, Math.round(c.valueInclGstPaise));
    atRiskPaise += amount;
    renewalCount++;
    const snoozed = isSnoozed(c.snoozedUntil, today);
    const reason =
      daysUntilEnd < 0
        ? `lapsed ${Math.abs(daysUntilEnd)} day${Math.abs(daysUntilEnd) === 1 ? "" : "s"} ago`
        : daysUntilEnd === 0
          ? "ends today"
          : `ends in ${daysUntilEnd} day${daysUntilEnd === 1 ? "" : "s"}`;

    breakdown.push({
      id: c.id,
      kind: "renewal",
      label: c.customerName,
      reason: `${c.title} · ${reason}`,
      amountPaise: amount,
      waitingOnCustomer: c.waitingOnCustomer,
      snoozed,
    });

    if (c.waitingOnCustomer) {
      waitingOnCustomersPaise += amount;
      continue;
    }
    if (snoozed) continue;

    const weight = renewalUrgencyWeight(daysUntilEnd);
    group5.push({
      key: `renewal:${c.id}`,
      id: c.id,
      kind: "renewal",
      priorityGroup: 5,
      urgencyWeight: weight,
      rankScore: amount * weight,
      title: c.customerName,
      subtitle: `${reason} · ${c.siteName}`,
      amountPaise: amount,
      actionLabel: "Send renewal",
      actionKind: "send_renewal",
      customerId: c.customerId,
      customerPhone: c.customerPhone,
      daysDelta: daysUntilEnd,
    });
  }

  // 5b. Overdue invoices: unpaid balance past due date, not lost/draft/void
  for (const inv of input.invoices) {
    if (
      inv.status === "draft" ||
      inv.status === "paid" ||
      inv.status === "lost" ||
      inv.status === "void"
    ) {
      continue;
    }
    const balance = Math.max(0, Math.round(inv.balancePaise));
    if (balance <= 0) continue;
    const daysOverdue = diffDays(inv.dueDate, today);
    if (daysOverdue <= 0) continue;

    atRiskPaise += balance;
    overdueCount++;
    const snoozed = isSnoozed(inv.snoozedUntil, today);
    const invLabel =
      inv.kind === "opening_balance"
        ? "Opening balance"
        : inv.invoiceNumber || "Invoice";
    const reason = `${invLabel} · ${daysOverdue} day${daysOverdue === 1 ? "" : "s"} overdue`;

    breakdown.push({
      id: inv.id,
      kind: "overdue_invoice",
      label: inv.customerName,
      reason,
      amountPaise: balance,
      waitingOnCustomer: inv.waitingOnCustomer,
      snoozed,
    });

    if (inv.waitingOnCustomer) {
      waitingOnCustomersPaise += balance;
      continue;
    }
    if (snoozed) continue;

    const weight = overdueUrgencyWeight(daysOverdue);
    group5.push({
      key: `invoice:${inv.id}`,
      id: inv.id,
      kind: "overdue_invoice",
      priorityGroup: 5,
      urgencyWeight: weight,
      rankScore: balance * weight,
      title: inv.customerName,
      subtitle: `${daysOverdue} day${daysOverdue === 1 ? "" : "s"} overdue · ${invLabel}`,
      amountPaise: balance,
      actionLabel: "Send reminder",
      actionKind: "send_reminder",
      customerId: inv.customerId,
      customerPhone: inv.customerPhone,
      daysDelta: -daysOverdue,
      invoiceKind: inv.kind,
    });
  }

  // Sort queue: fixed priority group (1..5), then descending rankScore (amount * urgency for group 5)
  queue.push(...group5);
  queue.sort((a, b) => {
    if (a.priorityGroup !== b.priorityGroup) return a.priorityGroup - b.priorityGroup;
    if (b.rankScore !== a.rankScore) return b.rankScore - a.rankScore;
    return a.title.localeCompare(b.title);
  });

  // Recovered this month (no double counting renewal contract's own invoices)
  let totalRecovered = 0;
  let viaWaMeOpenedPaise = 0;
  let viaCloudApiSentPaise = 0;
  let viaDemoFakePaise = 0;
  const recoveredItems: RecoveredEventInput[] = [];

  for (const ev of input.recoveredEvents ?? []) {
    if (ev.date < monthStart || ev.date > today) continue;
    if (!ev.hadPriorReminder) continue;
    if (ev.kind === "overdue_payment") {
      if (ev.isFromRenewalContract) continue; // Never count renewal's own invoice twice
      if (ev.wasDueBeforePayment === false) continue; // Only overdue payments
    }
    const amt = Math.max(0, Math.round(ev.amountPaise));
    if (amt <= 0) continue;
    totalRecovered += amt;
    if (ev.channel === "wa_me") viaWaMeOpenedPaise += amt;
    else if (ev.channel === "cloud_api") viaCloudApiSentPaise += amt;
    else viaDemoFakePaise += amt;
    recoveredItems.push(ev);
  }

  return {
    atRiskPaise,
    waitingOnCustomersPaise,
    counts: {
      renewals: renewalCount,
      overdueInvoices: overdueCount,
      missedVisits: missedVisitCount,
      unassignedTomorrow: unassignedCount,
      leadsFresh,
      leadsOlder,
    },
    breakdown: breakdown.sort((a, b) => b.amountPaise - a.amountPaise),
    queue,
    recovered: {
      totalPaise: totalRecovered,
      viaWaMeOpenedPaise,
      viaCloudApiSentPaise,
      viaDemoFakePaise,
      items: recoveredItems,
    },
  };
}
