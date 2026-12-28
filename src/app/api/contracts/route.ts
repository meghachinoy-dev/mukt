import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { withOrgContext } from "@/lib/db";
import { requireStaff, handleApiError } from "@/lib/auth/session";
import { addDays, addMonthsAnchored, generateContractVisits, todayIST } from "@/lib/domain/dates";
import { calculateGst } from "@/lib/domain/gst";
import { rupeesToPaise } from "@/lib/domain/money";

const createContractSchema = z.object({
  customerId: z.string().uuid(),
  siteId: z.string().uuid(),
  templateId: z.string().uuid().optional().nullable(),
  title: z.string().min(1).max(160),
  startDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  durationMonths: z.number().int().min(1).max(60).default(12),
  visitsTotal: z.number().int().min(1).max(52),
  cadence: z.enum(["fortnightly", "monthly", "quarterly", "half_yearly", "annual", "one_time", "custom"]).default("quarterly"),
  intervalDays: z.number().int().positive().optional().nullable(),
  paymentTerms: z.enum(["annual_upfront", "semi_annual", "quarterly", "monthly", "per_visit"]).default("annual_upfront"),
  priceExGstRupees: z.number().min(0),
  warrantyMonths: z.number().int().min(0).max(120).default(0),
});

export async function POST(req: NextRequest) {
  try {
    const session = await requireStaff();
    const body = createContractSchema.parse(await req.json());

    const result = await withOrgContext(session, async (client) => {
      const [orgRes, billRes, siteRes, holidayRes] = await Promise.all([
        client.query<{ state_code: string; gst_registered: boolean; sunday_rule: "keep" | "next_working_day" | "previous_working_day"; holiday_rule: "keep" | "next_working_day" | "previous_working_day" }>(
          `SELECT state_code, gst_registered, sunday_rule, holiday_rule FROM orgs WHERE id = $1`,
          [session.orgId]
        ),
        client.query<{ gst_rate_bps: number; sac_code: string; rounding_mode: "section_170_half_up" | "exact_paise"; place_of_supply_rule: "site_state" | "billing_state" }>(
          `SELECT gst_rate_bps, sac_code, rounding_mode, place_of_supply_rule FROM org_billing_settings WHERE org_id = $1`,
          [session.orgId]
        ),
        client.query<{ state_code: string; customer_id: string }>(`SELECT state_code, customer_id FROM sites WHERE id = $1 AND org_id = $2`, [body.siteId, session.orgId]),
        client.query<{ holiday_date: string }>(`SELECT holiday_date::text FROM holidays WHERE org_id = $1`, [session.orgId]),
      ]);
      const org = orgRes.rows[0];
      const bill = billRes.rows[0];
      const site = siteRes.rows[0];
      if (!site || site.customer_id !== body.customerId) {
        throw Object.assign(new Error("Site not found for customer."), { status: 404 });
      }

      const endDate = addDays(addMonthsAnchored(body.startDate, body.durationMonths), -1);
      const subtotalPaise = rupeesToPaise(body.priceExGstRupees);
      const gst = calculateGst({
        subtotalPaise,
        gstRegistered: org.gst_registered,
        gstRateBps: bill.gst_rate_bps,
        supplierStateCode: org.state_code,
        placeOfSupplyStateCode: site.state_code,
        roundingMode: bill.rounding_mode,
      });

      const contractRes = await client.query<{ id: string }>(
        `INSERT INTO contracts (
           org_id, customer_id, site_id, template_id, title, start_date, end_date,
           visits_total, cadence, interval_days, payment_terms, price_ex_gst_paise,
           gst_rate_bps, value_incl_gst_paise, status
         ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,'active')
         RETURNING id`,
        [
          session.orgId, body.customerId, body.siteId, body.templateId ?? null, body.title.trim(),
          body.startDate, endDate, body.visitsTotal, body.cadence, body.intervalDays ?? null,
          body.paymentTerms, subtotalPaise, org.gst_registered ? bill.gst_rate_bps : 0, gst.totalPaise,
        ]
      );
      const contractId = contractRes.rows[0].id;

      await client.query(
        `INSERT INTO pest_contract_details (contract_id, org_id, treatment_type, warranty_months)
         VALUES ($1,$2,$3,$4)`,
        [contractId, session.orgId, body.title.trim(), body.warrantyMonths]
      );

      const generated = generateContractVisits({
        startDate: body.startDate,
        endDate,
        visitsTotal: body.visitsTotal,
        cadence: body.cadence,
        intervalDays: body.intervalDays,
        sundayRule: org.sunday_rule,
        holidayRule: org.holiday_rule,
        holidays: holidayRes.rows.map((h) => h.holiday_date),
      });

      for (const v of generated) {
        const vRes = await client.query<{ id: string }>(
          `INSERT INTO visits (org_id, contract_id, customer_id, site_id, sequence_number, sequence_total, scheduled_date, status)
           VALUES ($1,$2,$3,$4,$5,$6,$7,'scheduled') RETURNING id`,
          [session.orgId, contractId, body.customerId, body.siteId, v.sequenceNumber, v.sequenceTotal, v.scheduledDate]
        );
        await client.query(
          `INSERT INTO pest_visit_details (visit_id, org_id, treatment_type, areas_treated)
           VALUES ($1,$2,$3,$4)`,
          [vRes.rows[0].id, session.orgId, body.title.trim(), ["Kitchen", "Bathrooms"]]
        );
      }

      // Create draft first invoice automatically
      const invRes = await client.query<{ id: string }>(
        `INSERT INTO invoices (
           org_id, customer_id, site_id, contract_id, kind, status, due_date,
           place_of_supply_state_code, is_inter_state, gst_applied, sac_code, gst_rate_bps,
           subtotal_paise, cgst_paise, sgst_paise, igst_paise, round_off_paise, total_paise, balance_paise
         ) VALUES ($1,$2,$3,$4,'tax_invoice','draft',$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$16)
         RETURNING id`,
        [
          session.orgId, body.customerId, body.siteId, contractId, addDays(todayIST(), 15),
          site.state_code, gst.isInterState, gst.gstApplied, bill.sac_code, org.gst_registered ? bill.gst_rate_bps : 0,
          gst.subtotalPaise, gst.cgstPaise, gst.sgstPaise, gst.igstPaise, gst.roundOffPaise, gst.totalPaise,
        ]
      );
      await client.query(
        `INSERT INTO invoice_lines (org_id, invoice_id, description, sac_code, quantity, unit_price_paise, taxable_paise)
         VALUES ($1,$2,$3,$4,1,$5,$5)`,
        [session.orgId, invRes.rows[0].id, body.title.trim(), bill.sac_code, gst.subtotalPaise]
      );

      return { id: contractId, endDate, visitsCreated: generated.length, draftInvoiceId: invRes.rows[0].id };
    });

    return NextResponse.json({ ok: true, ...result }, { status: 201 });
  } catch (err) {
    return handleApiError(err);
  }
}
