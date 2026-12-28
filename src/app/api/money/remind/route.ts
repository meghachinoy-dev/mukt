import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { withOrgContext } from "@/lib/db";
import { requireStaff, handleApiError } from "@/lib/auth/session";
import { generateRandomToken, hashToken } from "@/lib/auth/crypto";
import { diffDays, formatDisplayDate, todayIST } from "@/lib/domain/dates";
import { formatInr } from "@/lib/domain/money";
import { getMessageProvider } from "@/lib/messaging/provider";
import { loadTodaySummaryFromDb } from "@/lib/server/today-service";
import { APP_CONFIG } from "@/lib/config/app";

const schema = z.object({
  invoiceId: z.string().uuid(),
});

function politeReminderText(params: {
  customerName: string;
  label: string;
  amount: string;
  dueDate: string;
  daysOverdue: number;
  payUrl: string;
}): string {
  if (params.daysOverdue <= 30) {
    return `Hi ${params.customerName}, a quick reminder that ${params.label} for ${params.amount} was due on ${params.dueDate}. You can pay easily by UPI here: ${params.payUrl}`;
  }
  if (params.daysOverdue <= 60) {
    return `Hi ${params.customerName}, following up on ${params.label} (${params.amount}), due since ${params.dueDate}. Please clear it using this UPI link: ${params.payUrl}`;
  }
  if (params.daysOverdue <= 90) {
    return `Hi ${params.customerName}, ${params.label} for ${params.amount} is now ${params.daysOverdue} days overdue. Please pay via ${params.payUrl} or let us know if there is any issue.`;
  }
  return `Hi ${params.customerName}, ${params.label} for ${params.amount} has been pending for ${params.daysOverdue} days (due ${params.dueDate}). Please share a payment date or settle at ${params.payUrl}.`;
}

export async function POST(req: NextRequest) {
  try {
    const session = await requireStaff();
    const body = schema.parse(await req.json());
    const today = todayIST();

    const result = await withOrgContext(session, async (client) => {
      const [invRes, billRes] = await Promise.all([
        client.query<{
          id: string;
          customer_id: string;
          customer_name: string;
          customer_phone: string | null;
          whatsapp_opted_out: boolean;
          invoice_number: string | null;
          kind: "tax_invoice" | "opening_balance";
          due_date: string;
          balance_paise: string;
        }>(
          `SELECT i.id, i.customer_id, cu.name AS customer_name, cu.phone AS customer_phone,
                  cu.whatsapp_opted_out, i.invoice_number, i.kind, i.due_date::text, i.balance_paise::text
           FROM invoices i
           JOIN customers cu ON cu.id = i.customer_id
           WHERE i.id = $1 AND i.org_id = $2`,
          [body.invoiceId, session.orgId]
        ),
        client.query<{ whatsapp_provider: "wa_me" | "cloud_api" | "fake" }>(
          `SELECT whatsapp_provider FROM org_billing_settings WHERE org_id = $1`,
          [session.orgId]
        ),
      ]);

      const inv = invRes.rows[0];
      if (!inv) throw Object.assign(new Error("Invoice not found."), { status: 404 });

      const rawToken = generateRandomToken(24);
      const expiresAt = new Date(
        Date.now() + APP_CONFIG.publicLinkExpiryDays.pay * 86400000
      );
      await client.query(
        `INSERT INTO public_links (org_id, kind, entity_id, token_hash, expires_at, created_by_member_id)
         VALUES ($1, 'pay', $2, $3, $4, $5)`,
        [session.orgId, inv.id, hashToken(rawToken), expiresAt.toISOString(), session.memberId]
      );

      const baseUrl =
        process.env.APP_BASE_URL || `${req.nextUrl.protocol}//${req.nextUrl.host}`;
      const payUrl = `${baseUrl}/pay/${encodeURIComponent(rawToken)}`;
      const daysOverdue = Math.max(0, diffDays(inv.due_date, today));
      const label = inv.kind === "opening_balance" ? "your opening balance" : `invoice ${inv.invoice_number || ""}`.trim();
      const text = politeReminderText({
        customerName: inv.customer_name,
        label,
        amount: formatInr(Number(inv.balance_paise)),
        dueDate: formatDisplayDate(inv.due_date),
        daysOverdue,
        payUrl,
      });

      const provider = getMessageProvider(billRes.rows[0]?.whatsapp_provider ?? "wa_me", session.isDemo);
      const sendRes = inv.customer_phone
        ? await provider.send({
            orgId: session.orgId,
            toPhone: inv.customer_phone,
            body: text,
            category: "utility",
            optedOut: inv.whatsapp_opted_out,
            hasConsent: true,
            isDemo: session.isDemo,
          })
        : { channel: provider.channel, status: "opened" as const, estimatedCostInr: 0, waMeUrl: undefined, blockedReason: undefined };

      if (sendRes.status !== "blocked") {
        await client.query(
          `UPDATE invoices
           SET waiting_on_customer = true,
               reminder_channel = $2,
               reminder_opened_at = CASE WHEN $3 = 'opened' THEN now() ELSE reminder_opened_at END,
               reminder_sent_at = CASE WHEN $3 IN ('sent','delivered') THEN now() ELSE reminder_sent_at END,
               touched_after_import = true,
               updated_at = now()
           WHERE id = $1 AND org_id = $4`,
          [inv.id, sendRes.channel, sendRes.status, session.orgId]
        );
      }

      await client.query(
        `INSERT INTO messages (org_id, customer_id, entity_type, entity_id, channel, category, direction, status, body_preview, estimated_cost_inr, error_reason)
         VALUES ($1,$2,'invoice',$3,$4,'utility','outbound',$5,$6,$7,$8)`,
        [
          session.orgId, inv.customer_id, inv.id, sendRes.channel, sendRes.status,
          text.slice(0, 240), sendRes.estimatedCostInr, sendRes.blockedReason ?? null,
        ]
      );
      await client.query(
        `INSERT INTO activities (org_id, customer_id, actor_member_id, kind, summary, entity_type, entity_id)
         VALUES ($1,$2,$3,'message',$4,'invoice',$5)`,
        [session.orgId, inv.customer_id, session.memberId, `Payment reminder for ${label} (${sendRes.channel}: ${sendRes.status})`, inv.id]
      );

      const summary = await loadTodaySummaryFromDb(client, session.orgId);
      return {
        ok: true,
        payUrl,
        channel: sendRes.channel,
        status: sendRes.status,
        waMeUrl: sendRes.waMeUrl,
        blockedReason: sendRes.blockedReason,
        summary,
      };
    });

    return NextResponse.json(result);
  } catch (err) {
    return handleApiError(err);
  }
}
