import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { withOrgContext } from "@/lib/db";
import { requireStaff, handleApiError } from "@/lib/auth/session";
import { addDays, addMonthsAnchored, generateContractVisits, todayIST } from "@/lib/domain/dates";
import { calculateGst } from "@/lib/domain/gst";
import { rupeesToPaise } from "@/lib/domain/money";

const convertSchema = z.object({
  priceExGstRupees: z.number().min(0).default(8000),
  visitsTotal: z.number().int().min(1).max(52).default(4),
  cadence: z.enum(["fortnightly", "monthly", "quarterly", "half_yearly", "annual", "one_time", "custom"]).default("quarterly"),
});

/**
 * Converts a Won lead directly into Customer + Site + Contract + Visits + Draft invoice
 * with zero retyping.
 */
export async function POST(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const session = await requireStaff();
    const { id } = await context.params;
    const body = convertSchema.parse(await req.json().catch(() => ({})));
    const today = todayIST();

    const outcome = await withOrgContext(session, async (client) => {
      const lRes = await client.query<{
        id: string;
        name: string;
        phone: string | null;
        email: string | null;
        area: string | null;
        city: string | null;
        site_type: string | null;
        pest_type: string | null;
        converted_customer_id: string | null;
        converted_contract_id: string | null;
      }>(`SELECT * FROM leads WHERE id = $1 AND org_id = $2 FOR UPDATE`, [id, session.orgId]);
      const lead = lRes.rows[0];
      if (!lead) throw Object.assign(new Error("Lead not found."), { status: 404 });
      if (lead.converted_customer_id) {
        return {
          alreadyConverted: true,
          customerId: lead.converted_customer_id,
          contractId: lead.converted_contract_id,
        };
      }

      const [orgRes, billRes, holRes] = await Promise.all([
        client.query<{ state_code: string; state_name: string; gst_registered: boolean; sunday_rule: "keep" | "next_working_day" | "previous_working_day"; holiday_rule: "keep" | "next_working_day" | "previous_working_day" }>(
          `SELECT state_code, state_name, gst_registered, sunday_rule, holiday_rule FROM orgs WHERE id = $1`,
          [session.orgId]
        ),
        client.query<{ gst_rate_bps: number; sac_code: string; rounding_mode: "section_170_half_up" | "exact_paise" }>(
          `SELECT gst_rate_bps, sac_code, rounding_mode FROM org_billing_settings WHERE org_id = $1`,
          [session.orgId]
        ),
        client.query<{ holiday_date: string }>(`SELECT holiday_date::text FROM holidays WHERE org_id = $1`, [session.orgId]),
      ]);
      const org = orgRes.rows[0];
      const bill = billRes.rows[0];

      const phone = lead.phone || (session.isDemo ? "+915009990000" : "+919000000000");
      const custRes = await client.query<{ id: string }>(
        `INSERT INTO customers (org_id, name, phone, email, billing_address, billing_state_code)
         VALUES ($1,$2,$3,$4,$5,$6) RETURNING id`,
        [session.orgId, lead.name, phone, lead.email, [lead.area, lead.city].filter(Boolean).join(", "), org.state_code]
      );
      const customerId = custRes.rows[0].id;

      const siteRes = await client.query<{ id: string }>(
        `INSERT INTO sites (org_id, customer_id, name, site_type, address, area, city, state_code, state_name)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9) RETURNING id`,
        [
          session.orgId, customerId, `${lead.name} (${lead.area || lead.city || "Main"})`,
          lead.site_type || "home", [lead.area, lead.city].filter(Boolean).join(", ") || "Main site",
          lead.area || "", lead.city || "Mumbai", org.state_code, org.state_name,
        ]
      );
      const siteId = siteRes.rows[0].id;

      const title = lead.pest_type ? `${lead.pest_type} Control` : "General Pest Control";
      const endDate = addDays(addMonthsAnchored(today, 12), -1);
      const gst = calculateGst({
        subtotalPaise: rupeesToPaise(body.priceExGstRupees),
        gstRegistered: org.gst_registered,
        gstRateBps: bill.gst_rate_bps,
        supplierStateCode: org.state_code,
        placeOfSupplyStateCode: org.state_code,
        roundingMode: bill.rounding_mode,
      });

      const ctRes = await client.query<{ id: string }>(
        `INSERT INTO contracts (
           org_id, customer_id, site_id, title, start_date, end_date, visits_total, cadence,
           payment_terms, price_ex_gst_paise, gst_rate_bps, value_incl_gst_paise, status
         ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,'annual_upfront',$9,$10,$11,'active') RETURNING id`,
        [
          session.orgId, customerId, siteId, title, today, endDate, body.visitsTotal,
          body.cadence, gst.subtotalPaise, org.gst_registered ? bill.gst_rate_bps : 0, gst.totalPaise,
        ]
      );
      const contractId = ctRes.rows[0].id;

      const generated = generateContractVisits({
        startDate: today,
        endDate,
        visitsTotal: body.visitsTotal,
        cadence: body.cadence,
        sundayRule: org.sunday_rule,
        holidayRule: org.holiday_rule,
        holidays: holRes.rows.map((h) => h.holiday_date),
      });
      for (const v of generated) {
        const vRes = await client.query<{ id: string }>(
          `INSERT INTO visits (org_id, contract_id, customer_id, site_id, sequence_number, sequence_total, scheduled_date, status)
           VALUES ($1,$2,$3,$4,$5,$6,$7,'scheduled') RETURNING id`,
          [session.orgId, contractId, customerId, siteId, v.sequenceNumber, v.sequenceTotal, v.scheduledDate]
        );
        await client.query(
          `INSERT INTO pest_visit_details (visit_id, org_id, treatment_type, areas_treated) VALUES ($1,$2,$3,$4)`,
          [vRes.rows[0].id, session.orgId, title, ["Kitchen", "Bathrooms"]]
        );
      }

      const invRes = await client.query<{ id: string }>(
        `INSERT INTO invoices (
           org_id, customer_id, site_id, contract_id, kind, status, due_date,
           place_of_supply_state_code, is_inter_state, gst_applied, sac_code, gst_rate_bps,
           subtotal_paise, cgst_paise, sgst_paise, igst_paise, round_off_paise, total_paise, balance_paise
         ) VALUES ($1,$2,$3,$4,'tax_invoice','draft',$5,$6,false,$7,$8,$9,$10,$11,$12,0,$13,$14,$14) RETURNING id`,
        [
          session.orgId, customerId, siteId, contractId, addDays(today, 15), org.state_code,
          gst.gstApplied, bill.sac_code, org.gst_registered ? bill.gst_rate_bps : 0,
          gst.subtotalPaise, gst.cgstPaise, gst.sgstPaise, gst.roundOffPaise, gst.totalPaise,
        ]
      );
      await client.query(
        `INSERT INTO invoice_lines (org_id, invoice_id, description, sac_code, quantity, unit_price_paise, taxable_paise)
         VALUES ($1,$2,$3,$4,1,$5,$5)`,
        [session.orgId, invRes.rows[0].id, title, bill.sac_code, gst.subtotalPaise]
      );

      await client.query(
        `UPDATE leads SET stage = 'won', converted_customer_id = $2, converted_contract_id = $3, updated_at = now()
         WHERE id = $1`,
        [lead.id, customerId, contractId]
      );
      await client.query(
        `INSERT INTO activities (org_id, customer_id, site_id, actor_member_id, kind, summary)
         VALUES ($1,$2,$3,$4,'lead',$5)`,
        [session.orgId, customerId, siteId, session.memberId, `Converted won lead (${lead.name}) into active contract`]
      );

      return { alreadyConverted: false, customerId, siteId, contractId, visitsCreated: generated.length };
    });

    return NextResponse.json({ ok: true, ...outcome }, { status: 201 });
  } catch (err) {
    return handleApiError(err);
  }
}
