import type { DbClient } from "@/lib/db";
import { addDays, startOfMonthIST, toISTDateString, todayIST } from "@/lib/domain/dates";
import {
  computeTodaySummary,
  type RecoveredEventInput,
} from "@/lib/domain/today";

export async function loadTodaySummaryFromDb(client: DbClient, orgId: string) {
  const today = todayIST();
  const tomorrow = addDays(today, 1);
  const monthStart = startOfMonthIST(today);

  const [contractsRes, invoicesRes, leadsRes, missedRes, unassignedRes, recoveredRenewalsRes, recoveredPaymentsRes, techsRes, pendingClaimsRes] =
    await Promise.all([
      client.query<{
        id: string;
        customer_id: string;
        customer_name: string;
        customer_phone: string | null;
        title: string;
        site_name: string;
        end_date: string;
        value_incl_gst_paise: string;
        status: string;
        accepted_renewal_at: string | null;
        waiting_on_customer: boolean;
        snoozed_until: string | null;
        renewal_reminder_channel: "wa_me" | "cloud_api" | "fake" | null;
        renewal_reminder_opened_at: string | null;
        renewal_reminder_sent_at: string | null;
      }>(
        `SELECT c.id, c.customer_id, cu.name AS customer_name, cu.phone AS customer_phone,
                c.title, s.name AS site_name, c.end_date::text AS end_date,
                c.value_incl_gst_paise::text, c.status, c.accepted_renewal_at::text,
                c.waiting_on_customer, c.snoozed_until::text,
                c.renewal_reminder_channel, c.renewal_reminder_opened_at::text,
                c.renewal_reminder_sent_at::text
         FROM contracts c
         JOIN customers cu ON cu.id = c.customer_id
         JOIN sites s ON s.id = c.site_id
         WHERE c.org_id = $1
           AND c.status IN ('active', 'expired')
           AND c.end_date BETWEEN $2::date - 30 AND $2::date + 30`,
        [orgId, today]
      ),
      client.query<{
        id: string;
        customer_id: string;
        customer_name: string;
        customer_phone: string | null;
        invoice_number: string | null;
        kind: "tax_invoice" | "opening_balance";
        due_date: string;
        balance_paise: string;
        status: string;
        waiting_on_customer: boolean;
        snoozed_until: string | null;
        reminder_channel: "wa_me" | "cloud_api" | "fake" | null;
        reminder_opened_at: string | null;
        reminder_sent_at: string | null;
      }>(
        `SELECT i.id, i.customer_id, cu.name AS customer_name, cu.phone AS customer_phone,
                i.invoice_number, i.kind, i.due_date::text AS due_date,
                i.balance_paise::text, i.status, i.waiting_on_customer, i.snoozed_until::text,
                i.reminder_channel, i.reminder_opened_at::text, i.reminder_sent_at::text
         FROM invoices i
         JOIN customers cu ON cu.id = i.customer_id
         WHERE i.org_id = $1
           AND i.status IN ('issued', 'partially_paid')
           AND i.balance_paise > 0
           AND i.due_date < $2::date`,
        [orgId, today]
      ),
      client.query<{
        id: string;
        name: string;
        phone: string | null;
        area: string | null;
        pest_type: string | null;
        stage: string;
        first_replied_at: string | null;
        created_at: string;
        snoozed_until: string | null;
      }>(
        `SELECT id, name, phone, area, pest_type, stage,
                first_replied_at::text, created_at::text, snoozed_until::text
         FROM leads
         WHERE org_id = $1 AND stage NOT IN ('won', 'lost') AND first_replied_at IS NULL`,
        [orgId]
      ),
      client.query<{
        id: string;
        customer_id: string;
        customer_name: string;
        customer_phone: string | null;
        site_name: string;
        scheduled_date: string;
        sequence_number: number;
        sequence_total: number;
        status: string;
        snoozed_until: string | null;
      }>(
        `SELECT v.id, v.customer_id, cu.name AS customer_name, cu.phone AS customer_phone,
                s.name AS site_name, v.scheduled_date::text, v.sequence_number, v.sequence_total,
                v.status, v.snoozed_until::text
         FROM visits v
         JOIN customers cu ON cu.id = v.customer_id
         JOIN sites s ON s.id = v.site_id
         WHERE v.org_id = $1 AND v.status = 'missed'`,
        [orgId]
      ),
      client.query<{
        id: string;
        customer_name: string;
        site_name: string;
        scheduled_date: string;
        scheduled_slot: string | null;
      }>(
        `SELECT v.id, cu.name AS customer_name, s.name AS site_name,
                v.scheduled_date::text, v.scheduled_slot
         FROM visits v
         JOIN customers cu ON cu.id = v.customer_id
         JOIN sites s ON s.id = v.site_id
         WHERE v.org_id = $1
           AND v.scheduled_date = $2::date
           AND v.status = 'scheduled'
           AND v.technician_member_id IS NULL`,
        [orgId, tomorrow]
      ),
      client.query<{
        id: string;
        customer_name: string;
        total_paise: string;
        accepted_at: string;
        renewal_reminder_channel: "wa_me" | "cloud_api" | "fake" | null;
        renewal_reminder_opened_at: string | null;
        renewal_reminder_sent_at: string | null;
      }>(
        `SELECT q.id, cu.name AS customer_name, q.total_paise::text, q.accepted_at::text,
                c.renewal_reminder_channel, c.renewal_reminder_opened_at::text, c.renewal_reminder_sent_at::text
         FROM quotes q
         JOIN contracts c ON c.id = q.contract_id
         JOIN customers cu ON cu.id = q.customer_id
         WHERE q.org_id = $1
           AND q.status = 'accepted'
           AND q.accepted_at >= $2::date`,
        [orgId, monthStart]
      ),
      client.query<{
        id: string;
        customer_name: string;
        invoice_number: string | null;
        amount_paise: string;
        payment_date: string;
        due_date: string;
        is_from_renewal_contract: boolean;
        reminder_channel: "wa_me" | "cloud_api" | "fake" | null;
        reminder_opened_at: string | null;
        reminder_sent_at: string | null;
      }>(
        `SELECT p.id, cu.name AS customer_name, i.invoice_number, p.amount_paise::text,
                p.payment_date::text, i.due_date::text, i.is_from_renewal_contract,
                i.reminder_channel, i.reminder_opened_at::text, i.reminder_sent_at::text
         FROM payments p
         JOIN invoices i ON i.id = p.invoice_id
         JOIN customers cu ON cu.id = p.customer_id
         WHERE p.org_id = $1
           AND p.status = 'confirmed'
           AND p.payment_date >= $2::date`,
        [orgId, monthStart]
      ),
      client.query<{ id: string; name: string }>(
        `SELECT id, name FROM members WHERE org_id = $1 AND role = 'technician' AND is_active = true ORDER BY name`,
        [orgId]
      ),
      client.query<{ count: string }>(
        `SELECT count(*)::text AS count FROM payments WHERE org_id = $1 AND status = 'pending_confirmation'`,
        [orgId]
      ),
    ]);

  const recoveredEvents: RecoveredEventInput[] = [];
  for (const r of recoveredRenewalsRes.rows) {
    const hadReminder = Boolean(r.renewal_reminder_opened_at || r.renewal_reminder_sent_at);
    recoveredEvents.push({
      id: `ren:${r.id}`,
      kind: "accepted_renewal",
      label: `${r.customer_name} (renewal accepted)`,
      date: toISTDateString(r.accepted_at),
      amountPaise: Number(r.total_paise),
      hadPriorReminder: hadReminder,
      channel: r.renewal_reminder_channel ?? (r.renewal_reminder_opened_at ? "wa_me" : r.renewal_reminder_sent_at ? "cloud_api" : null),
    });
  }
  for (const p of recoveredPaymentsRes.rows) {
    const remTime = p.reminder_opened_at || p.reminder_sent_at;
    const remDate = remTime ? toISTDateString(remTime) : null;
    const hadPrior = Boolean(remDate && remDate <= p.payment_date);
    recoveredEvents.push({
      id: `pay:${p.id}`,
      kind: "overdue_payment",
      label: `${p.customer_name} (${p.invoice_number || "Opening balance"})`,
      date: p.payment_date,
      amountPaise: Number(p.amount_paise),
      isFromRenewalContract: p.is_from_renewal_contract,
      hadPriorReminder: hadPrior,
      channel: p.reminder_channel,
      wasDueBeforePayment: p.due_date < p.payment_date,
    });
  }

  const summary = computeTodaySummary({
    today,
    renewals: contractsRes.rows.map((c) => ({
      id: c.id,
      customerId: c.customer_id,
      customerName: c.customer_name,
      customerPhone: c.customer_phone,
      title: c.title,
      siteName: c.site_name,
      endDate: c.end_date,
      valueInclGstPaise: Number(c.value_incl_gst_paise),
      status: c.status,
      acceptedRenewalAt: c.accepted_renewal_at,
      waitingOnCustomer: c.waiting_on_customer,
      snoozedUntil: c.snoozed_until,
      reminderChannel: c.renewal_reminder_channel,
      reminderOpenedAt: c.renewal_reminder_opened_at,
      reminderSentAt: c.renewal_reminder_sent_at,
    })),
    invoices: invoicesRes.rows.map((i) => ({
      id: i.id,
      customerId: i.customer_id,
      customerName: i.customer_name,
      customerPhone: i.customer_phone,
      invoiceNumber: i.invoice_number,
      kind: i.kind,
      dueDate: i.due_date,
      balancePaise: Number(i.balance_paise),
      status: i.status,
      waitingOnCustomer: i.waiting_on_customer,
      snoozedUntil: i.snoozed_until,
      reminderChannel: i.reminder_channel,
      reminderOpenedAt: i.reminder_opened_at,
      reminderSentAt: i.reminder_sent_at,
    })),
    leads: leadsRes.rows.map((l) => ({
      id: l.id,
      name: l.name,
      phone: l.phone,
      area: l.area,
      pestType: l.pest_type,
      stage: l.stage,
      firstRepliedAt: l.first_replied_at,
      createdAt: l.created_at,
      snoozedUntil: l.snoozed_until,
    })),
    missedVisits: missedRes.rows.map((v) => ({
      id: v.id,
      customerId: v.customer_id,
      customerName: v.customer_name,
      customerPhone: v.customer_phone,
      siteName: v.site_name,
      scheduledDate: v.scheduled_date,
      sequenceNumber: v.sequence_number,
      sequenceTotal: v.sequence_total,
      status: v.status,
      snoozedUntil: v.snoozed_until,
    })),
    unassignedTomorrow: unassignedRes.rows.map((u) => ({
      id: u.id,
      customerName: u.customer_name,
      siteName: u.site_name,
      scheduledDate: u.scheduled_date,
      scheduledSlot: u.scheduled_slot,
    })),
    recoveredEvents,
    monthStart,
  });

  return {
    today,
    ...summary,
    technicians: techsRes.rows,
    unassignedTomorrowItems: unassignedRes.rows,
    pendingClaimsCount: Number(pendingClaimsRes.rows[0]?.count ?? 0),
  };
}
