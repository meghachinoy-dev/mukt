import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { withOrgContext } from "@/lib/db";
import { requireStaff, handleApiError } from "@/lib/auth/session";
import { todayIST } from "@/lib/domain/dates";
import { formatInr, rupeesToPaise } from "@/lib/domain/money";
import { computeInvoiceBalance } from "@/lib/domain/gst";

const paySchema = z.object({
  amountRupees: z.number().min(0),
  tdsRupees: z.number().min(0).default(0),
  mode: z.enum(["upi", "cash", "bank", "cheque"]),
  referenceNote: z.string().max(180).optional(),
  paymentDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).default(todayIST()),
});

export async function POST(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const session = await requireStaff();
    const { id } = await context.params;
    const body = paySchema.parse(await req.json());
    const amountPaise = rupeesToPaise(body.amountRupees);
    const tdsPaise = rupeesToPaise(body.tdsRupees);

    if (amountPaise + tdsPaise <= 0) {
      return NextResponse.json({ error: "Enter a payment or TDS amount greater than zero." }, { status: 400 });
    }

    const res = await withOrgContext(session, async (client) => {
      const invRes = await client.query<{
        id: string;
        customer_id: string;
        invoice_number: string | null;
        kind: string;
        total_paise: string;
        credit_notes_paise: string;
        paid_paise: string;
        tds_paise: string;
        status: string;
      }>(
        `SELECT id, customer_id, invoice_number, kind, total_paise::text, credit_notes_paise::text,
                paid_paise::text, tds_paise::text, status
         FROM invoices WHERE id = $1 AND org_id = $2 FOR UPDATE`,
        [id, session.orgId]
      );
      const inv = invRes.rows[0];
      if (!inv) throw Object.assign(new Error("Invoice not found."), { status: 404 });
      if (inv.status === "draft") {
        throw Object.assign(new Error("Issue this draft invoice before recording a payment."), { status: 400 });
      }

      const payIns = await client.query<{ id: string }>(
        `INSERT INTO payments (org_id, invoice_id, customer_id, amount_paise, tds_paise, mode, reference_note, payment_date, status, confirmed_by_member_id, confirmed_at)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,'confirmed',$9,now()) RETURNING id`,
        [session.orgId, inv.id, inv.customer_id, amountPaise, tdsPaise, body.mode, body.referenceNote || null, body.paymentDate, session.memberId]
      );

      const newPaid = Number(inv.paid_paise) + amountPaise;
      const newTds = Number(inv.tds_paise) + tdsPaise;
      const newBalance = computeInvoiceBalance({
        totalPaise: Number(inv.total_paise),
        creditNotesPaise: Number(inv.credit_notes_paise),
        paidPaise: newPaid,
        tdsPaise: newTds,
      });
      const newStatus = newBalance === 0 ? "paid" : "partially_paid";

      await client.query(
        `UPDATE invoices
         SET paid_paise = $2::bigint, tds_paise = $3::bigint, balance_paise = $4::bigint, status = $5,
             waiting_on_customer = CASE WHEN $4::bigint = 0 THEN false ELSE waiting_on_customer END,
             touched_after_import = true, updated_at = now()
         WHERE id = $1 AND org_id = $6`,
        [inv.id, newPaid, newTds, newBalance, newStatus, session.orgId]
      );
      await client.query(
        `INSERT INTO audit_log (org_id, actor_member_id, action, entity_type, entity_id, details)
         VALUES ($1,$2,'payment_recorded','payment',$3,$4::jsonb)`,
        [session.orgId, session.memberId, payIns.rows[0].id, JSON.stringify({ invoiceId: inv.id, amountPaise, tdsPaise, mode: body.mode })]
      );
      await client.query(
        `INSERT INTO activities (org_id, customer_id, actor_member_id, kind, summary, entity_type, entity_id)
         VALUES ($1,$2,$3,'payment',$4,'invoice',$5)`,
        [
          session.orgId, inv.customer_id, session.memberId,
          `Payment ${formatInr(amountPaise)}${tdsPaise > 0 ? ` + TDS ${formatInr(tdsPaise)}` : ""} via ${body.mode.toUpperCase()} for ${inv.invoice_number || "Opening balance"}`,
          inv.id,
        ]
      );

      return { ok: true, paymentId: payIns.rows[0].id, balancePaise: newBalance, status: newStatus };
    });

    return NextResponse.json(res, { status: 201 });
  } catch (err) {
    return handleApiError(err);
  }
}
