import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { withOrgContext } from "@/lib/db";
import { requireStaff, handleApiError } from "@/lib/auth/session";
import { SITE_TYPES } from "@/lib/config/app";

const addSiteSchema = z.object({
  name: z.string().min(1).max(160),
  siteType: z.enum(SITE_TYPES),
  address: z.string().min(1).max(260),
  area: z.string().max(100).default(""),
  city: z.string().max(80).default("Mumbai"),
  stateCode: z.string().length(2).default("27"),
  stateName: z.string().max(80).default("Maharashtra"),
  contactName: z.string().max(120).optional(),
  contactPhone: z.string().max(24).optional(),
});

export async function GET(
  _req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const session = await requireStaff();
    const { id } = await context.params;
    const data = await withOrgContext(session, async (client) => {
      const custRes = await client.query(
        `SELECT id, name, name_hi, phone, alt_phone, email, gstin, billing_address,
                billing_state_code, notes, whatsapp_opted_out, anonymised_at, created_at
         FROM customers WHERE id = $1 AND org_id = $2`,
        [id, session.orgId]
      );
      if (!custRes.rows[0]) return null;

      const [sites, contracts, visits, invoices, certs, messages, activities, complaintsByTech, templates] =
        await Promise.all([
          client.query(`SELECT * FROM sites WHERE customer_id = $1 AND org_id = $2 ORDER BY created_at ASC`, [id, session.orgId]),
          client.query(
            `SELECT c.*, s.name AS site_name, p.treatment_type, p.warranty_months
             FROM contracts c
             JOIN sites s ON s.id = c.site_id
             LEFT JOIN pest_contract_details p ON p.contract_id = c.id
             WHERE c.customer_id = $1 AND c.org_id = $2
             ORDER BY c.end_date DESC`,
            [id, session.orgId]
          ),
          client.query(
            `SELECT v.id, v.site_id, v.contract_id, v.scheduled_date::text, v.scheduled_slot,
                    v.sequence_number, v.sequence_total, v.status, v.is_warranty_complaint,
                    v.original_visit_id, m.name AS technician_name, p.treatment_type, p.areas_treated
             FROM visits v
             LEFT JOIN members m ON m.id = v.technician_member_id
             LEFT JOIN pest_visit_details p ON p.visit_id = v.id
             WHERE v.customer_id = $1 AND v.org_id = $2
             ORDER BY v.scheduled_date DESC
             LIMIT 40`,
            [id, session.orgId]
          ),
          client.query(
            `SELECT id, invoice_number, kind, status, issue_date::text, due_date::text,
                    total_paise::text, paid_paise::text, tds_paise::text, credit_notes_paise::text,
                    balance_paise::text, is_inter_state, waiting_on_customer
             FROM invoices WHERE customer_id = $1 AND org_id = $2
             ORDER BY due_date DESC`,
            [id, session.orgId]
          ),
          client.query(
            `SELECT id, visit_id, certificate_number, issued_date::text, next_service_date::text,
                    treatment_summary, revoked_at
             FROM certificates WHERE customer_id = $1 AND org_id = $2
             ORDER BY issued_date DESC`,
            [id, session.orgId]
          ),
          client.query(
            `SELECT id, channel, category, direction, status, body_preview, sent_at
             FROM messages WHERE customer_id = $1 AND org_id = $2
             ORDER BY sent_at DESC LIMIT 30`,
            [id, session.orgId]
          ),
          client.query(
            `SELECT id, kind, summary, created_at FROM activities
             WHERE customer_id = $1 AND org_id = $2
             ORDER BY created_at DESC LIMIT 40`,
            [id, session.orgId]
          ),
          client.query(
            `SELECT COALESCE(m.name, 'Unassigned') AS tech_name,
                    COALESCE(p.treatment_type, 'General') AS treatment,
                    count(*)::int AS count
             FROM visits v
             LEFT JOIN members m ON m.id = v.technician_member_id
             LEFT JOIN pest_visit_details p ON p.visit_id = v.id
             WHERE v.customer_id = $1 AND v.org_id = $2 AND v.is_warranty_complaint = true
             GROUP BY tech_name, treatment`,
            [id, session.orgId]
          ),
          client.query(`SELECT id, code, name, name_hi, default_duration_months, visits_per_year, interval_days, warranty_months, default_price_ex_gst_paise::text, default_payment_terms FROM contract_templates WHERE org_id = $1 AND is_active = true ORDER BY name`, [session.orgId]),
        ]);

      return {
        customer: custRes.rows[0],
        sites: sites.rows,
        contracts: contracts.rows.map((c) => ({
          ...c,
          price_ex_gst_paise: Number(c.price_ex_gst_paise),
          value_incl_gst_paise: Number(c.value_incl_gst_paise),
        })),
        visits: visits.rows,
        invoices: invoices.rows.map((i) => ({
          ...i,
          total_paise: Number(i.total_paise),
          paid_paise: Number(i.paid_paise),
          tds_paise: Number(i.tds_paise),
          credit_notes_paise: Number(i.credit_notes_paise),
          balance_paise: Number(i.balance_paise),
        })),
        certificates: certs.rows,
        messages: messages.rows,
        activities: activities.rows,
        complaints: complaintsByTech.rows,
        templates: templates.rows.map((t) => ({
          ...t,
          default_price_ex_gst_paise: Number(t.default_price_ex_gst_paise),
        })),
      };
    });

    if (!data) {
      return NextResponse.json({ error: "Customer not found." }, { status: 404 });
    }
    return NextResponse.json(data);
  } catch (err) {
    return handleApiError(err);
  }
}

export async function POST(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const session = await requireStaff();
    const { id } = await context.params;
    const body = addSiteSchema.parse(await req.json());
    const site = await withOrgContext(session, async (client) => {
      const exists = await client.query(`SELECT id FROM customers WHERE id = $1 AND org_id = $2`, [id, session.orgId]);
      if (!exists.rows[0]) throw Object.assign(new Error("Customer not found."), { status: 404 });
      const res = await client.query<{ id: string }>(
        `INSERT INTO sites (org_id, customer_id, name, site_type, address, area, city, state_code, state_name, contact_name, contact_phone)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) RETURNING id`,
        [
          session.orgId,
          id,
          body.name.trim(),
          body.siteType,
          body.address.trim(),
          body.area.trim(),
          body.city.trim(),
          body.stateCode,
          body.stateName,
          body.contactName ?? null,
          body.contactPhone ?? null,
        ]
      );
      return res.rows[0];
    });
    return NextResponse.json({ ok: true, id: site.id }, { status: 201 });
  } catch (err) {
    return handleApiError(err);
  }
}
