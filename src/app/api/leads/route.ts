import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { withOrgContext } from "@/lib/db";
import { requireStaff, handleApiError } from "@/lib/auth/session";
import { normalizeIndianPhone } from "@/lib/domain/phone";
import { rupeesToPaise } from "@/lib/domain/money";
import { SITE_TYPES } from "@/lib/config/app";

const createLeadSchema = z.object({
  name: z.string().min(1).max(160),
  phone: z.string().max(24).optional().nullable(),
  email: z.string().email().optional().or(z.literal("")),
  area: z.string().max(120).optional().nullable(),
  city: z.string().max(80).optional().nullable(),
  siteType: z.enum(SITE_TYPES).optional().default("home"),
  pestType: z.string().max(100).optional().nullable(),
  source: z
    .enum(["manual", "paste", "website_form", "webhook", "indiamart", "justdial_webhook"])
    .default("manual"),
  rawMessage: z.string().max(2000).optional().nullable(),
  notes: z.string().max(1000).optional().nullable(),
  estimatedValueRupees: z.number().min(0).optional().nullable(),
});

export async function GET(req: NextRequest) {
  try {
    const session = await requireStaff();
    const stage = req.nextUrl.searchParams.get("stage") || "all";
    const data = await withOrgContext(session, async (client) => {
      const params: unknown[] = [session.orgId];
      let where = "org_id = $1";
      if (stage !== "all") {
        params.push(stage);
        where += ` AND stage = $2`;
      }
      const res = await client.query(
        `SELECT id, name, phone, email, area, city, site_type, pest_type, source,
                raw_message, notes, estimated_value_paise::text, stage, lost_reason,
                first_replied_at::text, converted_customer_id, converted_contract_id,
                created_at::text
         FROM leads
         WHERE ${where}
         ORDER BY
           CASE stage WHEN 'new' THEN 1 WHEN 'contacted' THEN 2 WHEN 'inspection' THEN 3 WHEN 'quoted' THEN 4 WHEN 'won' THEN 5 ELSE 6 END,
           created_at DESC`,
        params
      );
      return {
        leads: res.rows.map((r) => ({
          ...r,
          estimated_value_paise: r.estimated_value_paise
            ? Number(r.estimated_value_paise)
            : null,
        })),
      };
    });
    return NextResponse.json(data);
  } catch (err) {
    return handleApiError(err);
  }
}

export async function POST(req: NextRequest) {
  try {
    const session = await requireStaff();
    const body = createLeadSchema.parse(await req.json());
    let phoneNorm: string | null = null;
    if (body.phone && body.phone.trim()) {
      const p = normalizeIndianPhone(body.phone, { allowDemoPrefix: session.isDemo });
      if (!p.valid) {
        return NextResponse.json({ error: p.reason || "Invalid phone number." }, { status: 400 });
      }
      phoneNorm = p.normalized;
    }

    const created = await withOrgContext(session, async (client) => {
      const res = await client.query<{ id: string }>(
        `INSERT INTO leads (
           org_id, name, phone, email, area, city, site_type, pest_type,
           source, raw_message, notes, estimated_value_paise, stage
         ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,'new')
         RETURNING id`,
        [
          session.orgId,
          body.name.trim(),
          phoneNorm,
          body.email?.trim() || null,
          body.area?.trim() || null,
          body.city?.trim() || "Mumbai",
          body.siteType,
          body.pestType?.trim() || null,
          body.source,
          body.rawMessage || null,
          body.notes || null,
          body.estimatedValueRupees ? rupeesToPaise(body.estimatedValueRupees) : null,
        ]
      );
      return res.rows[0];
    });
    return NextResponse.json({ ok: true, id: created.id }, { status: 201 });
  } catch (err) {
    return handleApiError(err);
  }
}
