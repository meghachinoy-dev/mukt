import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { withOrgContext } from "@/lib/db";
import { requireStaff, requireOwner, handleApiError } from "@/lib/auth/session";
import { rupeesToPaise } from "@/lib/domain/money";

export async function GET() {
  try {
    const session = await requireStaff();
    const templates = await withOrgContext(session, async (client) => {
      const res = await client.query(
        `SELECT id, code, name, name_hi, default_duration_months, visits_per_year,
                interval_days, warranty_months, default_price_ex_gst_paise::text,
                default_payment_terms, default_areas, is_active
         FROM contract_templates WHERE org_id = $1 ORDER BY name ASC`,
        [session.orgId]
      );
      return res.rows.map((r) => ({
        ...r,
        default_price_ex_gst_paise: Number(r.default_price_ex_gst_paise),
      }));
    });
    return NextResponse.json({ templates });
  } catch (err) {
    return handleApiError(err);
  }
}

const patchSchema = z.object({
  id: z.string().uuid(),
  name: z.string().min(1).max(120),
  nameHi: z.string().min(1).max(120),
  defaultDurationMonths: z.number().int().min(1).max(60),
  visitsPerYear: z.number().int().min(1).max(52),
  warrantyMonths: z.number().int().min(0).max(120),
  defaultPriceExGstRupees: z.number().min(0),
  defaultPaymentTerms: z.enum(["annual_upfront", "semi_annual", "quarterly", "monthly", "per_visit"]),
});

export async function PATCH(req: NextRequest) {
  try {
    const session = await requireOwner();
    const body = patchSchema.parse(await req.json());
    await withOrgContext(session, async (client) => {
      await client.query(
        `UPDATE contract_templates
         SET name = $2, name_hi = $3, default_duration_months = $4, visits_per_year = $5,
             warranty_months = $6, default_price_ex_gst_paise = $7, default_payment_terms = $8
         WHERE id = $1 AND org_id = $9`,
        [
          body.id, body.name, body.nameHi, body.defaultDurationMonths,
          body.visitsPerYear, body.warrantyMonths, rupeesToPaise(body.defaultPriceExGstRupees),
          body.defaultPaymentTerms, session.orgId,
        ]
      );
    });
    return NextResponse.json({ ok: true });
  } catch (err) {
    return handleApiError(err);
  }
}
