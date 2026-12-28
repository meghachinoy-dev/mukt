import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { withOrgContext } from "@/lib/db";
import { requireStaff, handleApiError } from "@/lib/auth/session";
import { todayIST } from "@/lib/domain/dates";
import { calculateGst, computeInvoiceBalance } from "@/lib/domain/gst";
import { rupeesToPaise } from "@/lib/domain/money";

const cnSchema = z.object({
  amountExGstRupees: z.number().positive(),
  reason: z.string().min(2).max(240),
});

export async function POST(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const session = await requireStaff();
    const { id } = await context.params;
    const body = cnSchema.parse(await req.json());
    const today = todayIST();

    const result = await withOrgContext(session, async (client) => {
      const [invRes, orgRes] = await Promise.all([
        client.query<{
          id: string;
          customer_id: string;
          kind: string;
          status: string;
          gst_applied: boolean;
          gst_rate_bps: number;
          place_of_supply_state_code: string;
          total_paise: string;
          credit_notes_paise: string;
          paid_paise: string;
          tds_paise: string;
        }>(`SELECT * FROM invoices WHERE id = $1 AND org_id = $2 FOR UPDATE`, [id, session.orgId]),
        client.query<{ state_code: string }>(`SELECT state_code FROM orgs WHERE id = $1`, [session.orgId]),
      ]);
      const inv = invRes.rows[0];
      if (!inv || inv.kind !== "tax_invoice" || inv.status === "draft") {
        throw Object.assign(new Error("Credit notes can only be issued against issued tax invoices."), { status: 400 });
      }

      const gst = calculateGst({
        subtotalPaise: rupeesToPaise(body.amountExGstRupees),
        gstRegistered: inv.gst_applied,
        gstRateBps: inv.gst_rate_bps,
        supplierStateCode: orgRes.rows[0].state_code,
        placeOfSupplyStateCode: inv.place_of_supply_state_code,
      });

      const numRes = await client.query<{ credit_note_number: string; financial_year: string }>(
        `SELECT credit_note_number, financial_year FROM next_credit_note_number_tx($1, $2::date)`,
        [session.orgId, today]
      );
      const { credit_note_number, financial_year } = numRes.rows[0];

      const cnIns = await client.query<{ id: string }>(
        `INSERT INTO credit_notes (
           org_id, invoice_id, credit_note_number, financial_year, issue_date, reason,
           subtotal_paise, cgst_paise, sgst_paise, igst_paise, round_off_paise, total_paise, created_by_member_id
         ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13) RETURNING id`,
        [
          session.orgId, inv.id, credit_note_number, financial_year, today, body.reason,
          gst.subtotalPaise, gst.cgstPaise, gst.sgstPaise, gst.igstPaise, gst.roundOffPaise,
          gst.totalPaise, session.memberId,
        ]
      );

      const newCn = Number(inv.credit_notes_paise) + gst.totalPaise;
      const newBalance = computeInvoiceBalance({
        totalPaise: Number(inv.total_paise),
        creditNotesPaise: newCn,
        paidPaise: Number(inv.paid_paise),
        tdsPaise: Number(inv.tds_paise),
      });

      await client.query(
        `UPDATE invoices SET credit_notes_paise = $2::bigint, balance_paise = $3::bigint,
         status = CASE WHEN $3::bigint = 0 THEN 'paid' ELSE status END, updated_at = now()
         WHERE id = $1 AND org_id = $4`,
        [inv.id, newCn, newBalance, session.orgId]
      );
      await client.query(
        `INSERT INTO audit_log (org_id, actor_member_id, action, entity_type, entity_id, details)
         VALUES ($1,$2,'credit_note_issued','credit_note',$3,$4::jsonb)`,
        [session.orgId, session.memberId, cnIns.rows[0].id, JSON.stringify({ invoiceId: inv.id, credit_note_number, totalPaise: gst.totalPaise })]
      );

      return { ok: true, id: cnIns.rows[0].id, creditNoteNumber: credit_note_number, totalPaise: gst.totalPaise, balancePaise: newBalance };
    });

    return NextResponse.json(result, { status: 201 });
  } catch (err) {
    return handleApiError(err);
  }
}
