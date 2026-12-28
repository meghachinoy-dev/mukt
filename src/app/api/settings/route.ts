import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { withOrgContext } from "@/lib/db";
import { requireOwner, requireStaff, handleApiError } from "@/lib/auth/session";
import { generateRandomToken, hashToken } from "@/lib/auth/crypto";

export async function GET() {
  try {
    const session = await requireStaff();
    const data = await withOrgContext(session, async (client) => {
      const [orgRes, billRes, memRes, devRes, holRes] = await Promise.all([
        client.query(`SELECT * FROM orgs WHERE id = $1`, [session.orgId]),
        client.query(`SELECT * FROM org_billing_settings WHERE org_id = $1`, [session.orgId]),
        client.query(`SELECT id, role, name, phone, email, preferred_locale, is_active FROM members WHERE org_id = $1 ORDER BY role, name`, [session.orgId]),
        session.role === "owner"
          ? client.query(`SELECT id, member_id, label, bound_at, revoked_at, last_seen_at FROM devices WHERE org_id = $1 ORDER BY created_at DESC`, [session.orgId])
          : Promise.resolve({ rows: [] }),
        client.query(`SELECT id, holiday_date::text, name FROM holidays WHERE org_id = $1 ORDER BY holiday_date ASC`, [session.orgId]),
      ]);
      const bill = billRes.rows[0] ?? {};
      return {
        org: orgRes.rows[0],
        billing: {
          gstin: bill.gstin,
          invoice_prefix: bill.invoice_prefix,
          sac_code: bill.sac_code,
          gst_rate_bps: bill.gst_rate_bps,
          place_of_supply_rule: bill.place_of_supply_rule,
          rounding_mode: bill.rounding_mode,
          upi_id: bill.upi_id,
          upi_payee_name: bill.upi_payee_name,
          bank_details: bill.bank_details,
          renewal_reminder_days: bill.renewal_reminder_days,
          whatsapp_provider: bill.whatsapp_provider,
          whatsapp_rate_card: bill.whatsapp_rate_card,
          whatsapp_weekly_cap: bill.whatsapp_weekly_cap,
          enquiry_form_token: bill.enquiry_form_token,
          has_indiamart_secret: Boolean(bill.indiamart_webhook_secret_hash),
          has_generic_webhook_secret: Boolean(bill.generic_webhook_secret),
        },
        members: memRes.rows,
        devices: devRes.rows,
        holidays: holRes.rows,
        envStatus: {
          googleConfigured: Boolean(process.env.GOOGLE_CLIENT_ID && process.env.GOOGLE_CLIENT_SECRET),
          whatsappCloudConfigured: Boolean(process.env.WHATSAPP_PHONE_NUMBER_ID && process.env.WHATSAPP_ACCESS_TOKEN),
          smtpConfigured: Boolean(process.env.SMTP_HOST && process.env.SMTP_USER),
        },
      };
    });
    return NextResponse.json(data);
  } catch (err) {
    return handleApiError(err);
  }
}

const patchSettingsSchema = z.discriminatedUnion("section", [
  z.object({
    section: z.literal("company"),
    name: z.string().min(1).max(160),
    licenceNumber: z.string().max(100).optional(),
    phone: z.string().max(24).optional(),
    address: z.string().max(260).optional(),
    stateCode: z.string().length(2),
    stateName: z.string().min(1),
    gstRegistered: z.boolean(),
    sundayRule: z.enum(["keep", "next_working_day", "previous_working_day"]),
    holidayRule: z.enum(["keep", "next_working_day", "previous_working_day"]),
    gstin: z.string().max(15).optional().nullable(),
    invoicePrefix: z.string().min(1).max(6),
    sacCode: z.string().min(2).max(10),
    gstRateBps: z.number().int().min(0).max(2800),
    placeOfSupplyRule: z.enum(["site_state", "billing_state"]),
    roundingMode: z.enum(["section_170_half_up", "exact_paise"]),
    upiId: z.string().max(100).optional().nullable(),
    upiPayeeName: z.string().max(120).optional().nullable(),
    renewalReminderDays: z.array(z.number().int()).optional(),
  }),
  z.object({
    section: z.literal("add_holiday"),
    holidayDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
    name: z.string().min(1).max(100),
  }),
  z.object({
    section: z.literal("delete_holiday"),
    id: z.string().uuid(),
  }),
  z.object({
    section: z.literal("add_tech"),
    name: z.string().min(1).max(120),
    phone: z.string().max(24).optional(),
    locale: z.enum(["en", "hi"]).default("en"),
  }),
  z.object({
    section: z.literal("rotate_indiamart_secret"),
  }),
  z.object({
    section: z.literal("whatsapp"),
    whatsappProvider: z.enum(["wa_me", "cloud_api", "fake"]),
    weeklyCap: z.number().int().min(1).max(20),
    utilityInr: z.number().min(0).max(10),
    marketingInr: z.number().min(0).max(10),
    serviceInr: z.number().min(0).max(10),
    freeServiceMessagesPerMonth: z.number().int().min(0).max(100000),
  }),
]);

export async function PATCH(req: NextRequest) {
  try {
    const session = await requireOwner();
    const body = patchSettingsSchema.parse(await req.json());

    const res = await withOrgContext(session, async (client) => {
      if (body.section === "company") {
        await client.query(
          `UPDATE orgs SET name=$1, licence_number=$2, phone=$3, address=$4,
                  state_code=$5, state_name=$6, gst_registered=$7, sunday_rule=$8,
                  holiday_rule=$9, updated_at=now() WHERE id=$10`,
          [
            body.name, body.licenceNumber ?? null, body.phone ?? null, body.address ?? null,
            body.stateCode, body.stateName, body.gstRegistered, body.sundayRule, body.holidayRule,
            session.orgId,
          ]
        );
        await client.query(
          `UPDATE org_billing_settings SET gstin=$1, invoice_prefix=$2, sac_code=$3,
                  gst_rate_bps=$4, place_of_supply_rule=$5, rounding_mode=$6,
                  upi_id=$7, upi_payee_name=$8,
                  renewal_reminder_days=COALESCE($9::int[], renewal_reminder_days),
                  updated_at=now() WHERE org_id=$10`,
          [
            body.gstin ?? null, body.invoicePrefix, body.sacCode, body.gstRateBps,
            body.placeOfSupplyRule, body.roundingMode, body.upiId ?? null,
            body.upiPayeeName ?? null, body.renewalReminderDays ?? null, session.orgId,
          ]
        );
        return { ok: true };
      }
      if (body.section === "add_holiday") {
        await client.query(
          `INSERT INTO holidays (org_id, holiday_date, name) VALUES ($1,$2,$3) ON CONFLICT (org_id, holiday_date) DO UPDATE SET name=EXCLUDED.name`,
          [session.orgId, body.holidayDate, body.name]
        );
        return { ok: true };
      }
      if (body.section === "delete_holiday") {
        await client.query(`DELETE FROM holidays WHERE id=$1 AND org_id=$2`, [body.id, session.orgId]);
        return { ok: true };
      }
      if (body.section === "add_tech") {
        const m = await client.query<{ id: string }>(
          `INSERT INTO members (org_id, role, name, phone, preferred_locale) VALUES ($1,'technician',$2,$3,$4) RETURNING id`,
          [session.orgId, body.name, body.phone ?? null, body.locale]
        );
        return { ok: true, id: m.rows[0].id };
      }
      if (body.section === "rotate_indiamart_secret") {
        const secret = generateRandomToken(24);
        await client.query(
          `UPDATE org_billing_settings SET indiamart_webhook_secret_hash=$1, updated_at=now() WHERE org_id=$2`,
          [hashToken(secret), session.orgId]
        );
        return { ok: true, secret };
      }
      // whatsapp
      const cur = await client.query<{ whatsapp_rate_card: Record<string, unknown> }>(
        `SELECT whatsapp_rate_card FROM org_billing_settings WHERE org_id=$1`,
        [session.orgId]
      );
      const nextCard = {
        ...(cur.rows[0]?.whatsapp_rate_card ?? {}),
        utilityInr: body.utilityInr,
        marketingInr: body.marketingInr,
        serviceInr: body.serviceInr,
        freeServiceMessagesPerMonth: body.freeServiceMessagesPerMonth,
      };
      await client.query(
        `UPDATE org_billing_settings SET whatsapp_provider=$1, whatsapp_weekly_cap=$2, whatsapp_rate_card=$3::jsonb, updated_at=now() WHERE org_id=$4`,
        [body.whatsappProvider, body.weeklyCap, JSON.stringify(nextCard), session.orgId]
      );
      return { ok: true };
    });

    return NextResponse.json(res);
  } catch (err) {
    return handleApiError(err);
  }
}
