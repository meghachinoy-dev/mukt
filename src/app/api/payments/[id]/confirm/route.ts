import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { withOrgContext } from "@/lib/db";
import { requireStaff, handleApiError } from "@/lib/auth/session";
import { computeInvoiceBalance } from "@/lib/domain/gst";

const schema = z.object({
  decision: z.enum(["confirm", "reject"]),
});

export async function POST(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const session = await requireStaff();
    const { id } = await context.params;
    const body = schema.parse(await req.json());

    const res = await withOrgContext(session, async (client) => {
      const pRes = await client.query<{
        id: string;
        invoice_id: string;
        amount_paise: string;
        status: string;
      }>(`SELECT id, invoice_id, amount_paise::text, status FROM payments WHERE id = $1 AND org_id = $2 FOR UPDATE`, [id, session.orgId]);
      const pay = pRes.rows[0];
      if (!pay) throw Object.assign(new Error("Payment claim not found."), { status: 404 });
      if (pay.status !== "pending_confirmation") {
        return { ok: true, status: pay.status };
      }

      if (body.decision === "reject") {
        await client.query(`UPDATE payments SET status = 'rejected' WHERE id = $1`, [pay.id]);
        return { ok: true, status: "rejected" };
      }

      const invRes = await client.query<{
        id: string;
        total_paise: string;
        credit_notes_paise: string;
        paid_paise: string;
        tds_paise: string;
      }>(`SELECT id, total_paise::text, credit_notes_paise::text, paid_paise::text, tds_paise::text FROM invoices WHERE id = $1 FOR UPDATE`, [pay.invoice_id]);
      const inv = invRes.rows[0];
      const newPaid = Number(inv.paid_paise) + Number(pay.amount_paise);
      const newBal = computeInvoiceBalance({
        totalPaise: Number(inv.total_paise),
        creditNotesPaise: Number(inv.credit_notes_paise),
        paidPaise: newPaid,
        tdsPaise: Number(inv.tds_paise),
      });

      await client.query(
        `UPDATE payments SET status = 'confirmed', confirmed_by_member_id = $2, confirmed_at = now() WHERE id = $1`,
        [pay.id, session.memberId]
      );
      await client.query(
        `UPDATE invoices SET paid_paise = $2::bigint, balance_paise = $3::bigint,
         status = CASE WHEN $3::bigint = 0 THEN 'paid' ELSE 'partially_paid' END,
         waiting_on_customer = CASE WHEN $3::bigint = 0 THEN false ELSE waiting_on_customer END,
         updated_at = now()
         WHERE id = $1`,
        [inv.id, newPaid, newBal]
      );
      await client.query(
        `INSERT INTO audit_log (org_id, actor_member_id, action, entity_type, entity_id, details)
         VALUES ($1,$2,'payment_claim_confirmed','payment',$3,$4::jsonb)`,
        [session.orgId, session.memberId, pay.id, JSON.stringify({ invoiceId: inv.id, amountPaise: Number(pay.amount_paise) })]
      );
      return { ok: true, status: "confirmed", balancePaise: newBal };
    });

    return NextResponse.json(res);
  } catch (err) {
    return handleApiError(err);
  }
}
