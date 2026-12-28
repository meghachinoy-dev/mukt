import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { withOrgContext } from "@/lib/db";
import { requireStaff, handleApiError } from "@/lib/auth/session";
import { diffDays, todayIST } from "@/lib/domain/dates";
import { calculateGst } from "@/lib/domain/gst";
import { rupeesToPaise } from "@/lib/domain/money";

export async function GET(req: NextRequest) {
  try {
    const session = await requireStaff();
    const bucket = req.nextUrl.searchParams.get("bucket") || "all";
    const today = todayIST();

    const data = await withOrgContext(session, async (client) => {
      const [invRes, claimsRes, custRes] = await Promise.all([
        client.query<{
          id: string;
          customer_id: string;
          customer_name: string;
          customer_phone: string | null;
          site_state_code: string | null;
          kind: "tax_invoice" | "opening_balance";
          invoice_number: string | null;
          status: string;
          issue_date: string | null;
          due_date: string;
          is_inter_state: boolean;
          gst_applied: boolean;
          sac_code: string;
          subtotal_paise: string;
          cgst_paise: string;
          sgst_paise: string;
          igst_paise: string;
          round_off_paise: string;
          total_paise: string;
          credit_notes_paise: string;
          paid_paise: string;
          tds_paise: string;
          balance_paise: string;
          waiting_on_customer: boolean;
        }>(
          `SELECT i.id, i.customer_id, cu.name AS customer_name, cu.phone AS customer_phone,
                  s.state_code AS site_state_code, i.kind, i.invoice_number, i.status,
                  i.issue_date::text, i.due_date::text, i.is_inter_state, i.gst_applied,
                  i.sac_code, i.subtotal_paise::text, i.cgst_paise::text, i.sgst_paise::text,
                  i.igst_paise::text, i.round_off_paise::text, i.total_paise::text,
                  i.credit_notes_paise::text, i.paid_paise::text, i.tds_paise::text,
                  i.balance_paise::text, i.waiting_on_customer
           FROM invoices i
           JOIN customers cu ON cu.id = i.customer_id
           LEFT JOIN sites s ON s.id = i.site_id
           WHERE i.org_id = $1
           ORDER BY i.due_date ASC`,
          [session.orgId]
        ),
        client.query<{
          id: string;
          invoice_id: string;
          invoice_number: string | null;
          customer_name: string;
          amount_paise: string;
          reference_note: string | null;
          payment_date: string;
        }>(
          `SELECT p.id, p.invoice_id, i.invoice_number, cu.name AS customer_name,
                  p.amount_paise::text, p.reference_note, p.payment_date::text
           FROM payments p
           JOIN invoices i ON i.id = p.invoice_id
           JOIN customers cu ON cu.id = p.customer_id
           WHERE p.org_id = $1 AND p.status = 'pending_confirmation'
           ORDER BY p.created_at DESC`,
          [session.orgId]
        ),
        client.query<{ id: string; name: string; site_id: string; state_code: string }>(
          `SELECT c.id, c.name,
                  (SELECT s.id FROM sites s WHERE s.customer_id = c.id ORDER BY s.created_at LIMIT 1) AS site_id,
                  (SELECT s.state_code FROM sites s WHERE s.customer_id = c.id ORDER BY s.created_at LIMIT 1) AS state_code
           FROM customers c WHERE c.org_id = $1 AND c.anonymised_at IS NULL ORDER BY c.name ASC LIMIT 120`,
          [session.orgId]
        ),
      ]);

      const ageing = {
        notDuePaise: 0,
        d1_30Paise: 0,
        d31_60Paise: 0,
        d61_90Paise: 0,
        d90PlusPaise: 0,
      };

      const formatted = invRes.rows.map((r) => {
        const balance = Number(r.balance_paise);
        const daysOver = r.status === "draft" || r.status === "paid" || r.status === "lost" || r.status === "void"
          ? 0
          : diffDays(r.due_date, today);
        let ageingBucket: "draft" | "paid" | "lost" | "not_due" | "1_30" | "31_60" | "61_90" | "90_plus" = "not_due";
        if (r.status === "draft") ageingBucket = "draft";
        else if (r.status === "paid" || balance === 0) ageingBucket = "paid";
        else if (r.status === "lost" || r.status === "void") ageingBucket = "lost";
        else if (daysOver <= 0) {
          ageingBucket = "not_due";
          ageing.notDuePaise += balance;
        } else if (daysOver <= 30) {
          ageingBucket = "1_30";
          ageing.d1_30Paise += balance;
        } else if (daysOver <= 60) {
          ageingBucket = "31_60";
          ageing.d31_60Paise += balance;
        } else if (daysOver <= 90) {
          ageingBucket = "61_90";
          ageing.d61_90Paise += balance;
        } else {
          ageingBucket = "90_plus";
          ageing.d90PlusPaise += balance;
        }
        return {
          ...r,
          daysOverdue: Math.max(0, daysOver),
          ageingBucket,
          subtotal_paise: Number(r.subtotal_paise),
          cgst_paise: Number(r.cgst_paise),
          sgst_paise: Number(r.sgst_paise),
          igst_paise: Number(r.igst_paise),
          round_off_paise: Number(r.round_off_paise),
          total_paise: Number(r.total_paise),
          credit_notes_paise: Number(r.credit_notes_paise),
          paid_paise: Number(r.paid_paise),
          tds_paise: Number(r.tds_paise),
          balance_paise: balance,
        };
      });

      const filtered =
        bucket === "all"
          ? formatted
          : bucket === "overdue"
            ? formatted.filter((i) => ["1_30", "31_60", "61_90", "90_plus"].includes(i.ageingBucket))
            : formatted.filter((i) => i.ageingBucket === bucket);

      return {
        today,
        ageing,
        invoices: filtered,
        claims: claimsRes.rows.map((c) => ({ ...c, amount_paise: Number(c.amount_paise) })),
        customers: custRes.rows.filter((c) => Boolean(c.site_id)),
      };
    });

    return NextResponse.json(data);
  } catch (err) {
    return handleApiError(err);
  }
}

const createSchema = z.object({
  customerId: z.string().uuid(),
  siteId: z.string().uuid().optional().nullable(),
  description: z.string().min(1).max(200),
  amountExGstRupees: z.number().positive(),
  dueDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  placeOfSupplyStateCode: z.string().length(2).optional(),
  issueImmediately: z.boolean().optional(),
});

export async function POST(req: NextRequest) {
  try {
    const session = await requireStaff();
    const body = createSchema.parse(await req.json());
    const today = todayIST();

    const created = await withOrgContext(session, async (client) => {
      const [orgRes, billRes, custRes, siteRes] = await Promise.all([
        client.query<{ state_code: string; gst_registered: boolean }>(`SELECT state_code, gst_registered FROM orgs WHERE id = $1`, [session.orgId]),
        client.query<{ gst_rate_bps: number; sac_code: string; rounding_mode: "section_170_half_up" | "exact_paise"; place_of_supply_rule: "site_state" | "billing_state" }>(`SELECT gst_rate_bps, sac_code, rounding_mode, place_of_supply_rule FROM org_billing_settings WHERE org_id = $1`, [session.orgId]),
        client.query<{ gstin: string | null; billing_state_code: string }>(`SELECT gstin, billing_state_code FROM customers WHERE id = $1 AND org_id = $2`, [body.customerId, session.orgId]),
        body.siteId
          ? client.query<{ state_code: string }>(`SELECT state_code FROM sites WHERE id = $1 AND org_id = $2`, [body.siteId, session.orgId])
          : Promise.resolve({ rows: [] as { state_code: string }[] }),
      ]);
      const org = orgRes.rows[0];
      const bill = billRes.rows[0];
      const cust = custRes.rows[0];
      if (!cust) throw Object.assign(new Error("Customer not found."), { status: 404 });

      const pos =
        body.placeOfSupplyStateCode ||
        (bill.place_of_supply_rule === "site_state" && siteRes.rows[0]?.state_code
          ? siteRes.rows[0].state_code
          : cust.billing_state_code);

      const gst = calculateGst({
        subtotalPaise: rupeesToPaise(body.amountExGstRupees),
        gstRegistered: org.gst_registered,
        gstRateBps: bill.gst_rate_bps,
        supplierStateCode: org.state_code,
        placeOfSupplyStateCode: pos,
        roundingMode: bill.rounding_mode,
      });

      const invRes = await client.query<{ id: string }>(
        `INSERT INTO invoices (
           org_id, customer_id, site_id, kind, status, due_date,
           place_of_supply_state_code, is_inter_state, gst_applied, sac_code, gst_rate_bps,
           customer_gstin, subtotal_paise, cgst_paise, sgst_paise, igst_paise,
           round_off_paise, total_paise, balance_paise
         ) VALUES ($1,$2,$3,'tax_invoice','draft',$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$16)
         RETURNING id`,
        [
          session.orgId, body.customerId, body.siteId ?? null, body.dueDate, pos,
          gst.isInterState, gst.gstApplied, bill.sac_code, org.gst_registered ? bill.gst_rate_bps : 0,
          cust.gstin, gst.subtotalPaise, gst.cgstPaise, gst.sgstPaise, gst.igstPaise,
          gst.roundOffPaise, gst.totalPaise,
        ]
      );
      const id = invRes.rows[0].id;
      await client.query(
        `INSERT INTO invoice_lines (org_id, invoice_id, description, sac_code, quantity, unit_price_paise, taxable_paise)
         VALUES ($1,$2,$3,$4,1,$5,$5)`,
        [session.orgId, id, body.description, bill.sac_code, gst.subtotalPaise]
      );

      let invoiceNumber: string | null = null;
      if (body.issueImmediately) {
        const issued = await client.query<{ invoice_number: string }>(
          `SELECT invoice_number FROM issue_invoice_tx($1, $2, $3::date)`,
          [session.orgId, id, today]
        );
        invoiceNumber = issued.rows[0].invoice_number;
      }

      return { id, invoiceNumber, totalPaise: gst.totalPaise };
    });

    return NextResponse.json({ ok: true, ...created }, { status: 201 });
  } catch (err) {
    return handleApiError(err);
  }
}
