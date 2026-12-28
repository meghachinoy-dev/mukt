import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { withOrgContext } from "@/lib/db";
import { requireStaff, handleApiError } from "@/lib/auth/session";
import { normalizeIndianPhone } from "@/lib/domain/phone";
import { SITE_TYPES } from "@/lib/config/app";
import { todayIST } from "@/lib/domain/dates";

const createCustomerSchema = z.object({
  name: z.string().min(1).max(160),
  nameHi: z.string().max(160).optional().nullable(),
  phone: z.string().min(6).max(24),
  email: z.string().email().optional().or(z.literal("")),
  gstin: z.string().max(15).optional().nullable(),
  siteName: z.string().min(1).max(160).optional(),
  siteType: z.enum(SITE_TYPES).default("home"),
  address: z.string().max(260).default(""),
  area: z.string().max(100).default(""),
  city: z.string().max(80).default("Mumbai"),
  stateCode: z.string().length(2).default("27"),
  stateName: z.string().max(80).default("Maharashtra"),
  allowDuplicate: z.boolean().optional(),
});

export async function GET(req: NextRequest) {
  try {
    const session = await requireStaff();
    const q = (req.nextUrl.searchParams.get("q") || "").trim();
    const filter = req.nextUrl.searchParams.get("filter") || "all";
    const limit = Math.min(200, Math.max(1, Number(req.nextUrl.searchParams.get("limit") || 50)));
    const today = todayIST();

    const data = await withOrgContext(session, async (client) => {
      const startMs = Date.now();
      const params: unknown[] = [session.orgId];
      const conds: string[] = ["c.org_id = $1", "c.anonymised_at IS NULL"];

      if (q) {
        params.push(`%${q.toLowerCase()}%`);
        const idx = params.length;
        conds.push(`(lower(c.name) LIKE $${idx} OR COALESCE(c.name_hi, '') LIKE $${idx} OR c.phone LIKE $${idx})`);
      }

      if (filter === "renewals") {
        params.push(today);
        conds.push(`EXISTS (
          SELECT 1 FROM contracts ct
          WHERE ct.customer_id = c.id AND ct.org_id = $1
            AND ct.status IN ('active', 'expired')
            AND ct.accepted_renewal_at IS NULL
            AND ct.end_date BETWEEN $${params.length}::date - 30 AND $${params.length}::date + 30
        )`);
      } else if (filter === "overdue") {
        params.push(today);
        conds.push(`EXISTS (
          SELECT 1 FROM invoices inv
          WHERE inv.customer_id = c.id AND inv.org_id = $1
            AND inv.status IN ('issued', 'partially_paid')
            AND inv.balance_paise > 0
            AND inv.due_date < $${params.length}::date
        )`);
      }

      params.push(today);
      const todayParamIdx = params.length;
      params.push(limit);
      const limitParamIdx = params.length;
      const res = await client.query<{
        id: string;
        name: string;
        name_hi: string | null;
        phone: string;
        gstin: string | null;
        billing_state_code: string;
        site_count: string;
        overdue_paise: string;
        active_contracts: string;
        primary_area: string | null;
      }>(
        `SELECT c.id, c.name, c.name_hi, c.phone, c.gstin, c.billing_state_code,
                (SELECT count(*)::text FROM sites s WHERE s.customer_id = c.id) AS site_count,
                COALESCE((SELECT sum(balance_paise)::text FROM invoices i WHERE i.customer_id = c.id AND i.status IN ('issued','partially_paid') AND i.due_date < $${todayParamIdx}::date), '0') AS overdue_paise,
                (SELECT count(*)::text FROM contracts ct WHERE ct.customer_id = c.id AND ct.status = 'active') AS active_contracts,
                (SELECT s.area FROM sites s WHERE s.customer_id = c.id ORDER BY s.created_at LIMIT 1) AS primary_area
         FROM customers c
         WHERE ${conds.join(" AND ")}
         ORDER BY c.name ASC
         LIMIT $${limitParamIdx}`,
        params
      );

      return {
        customers: res.rows.map((r) => ({
          id: r.id,
          name: r.name,
          nameHi: r.name_hi,
          phone: r.phone,
          gstin: r.gstin,
          billingStateCode: r.billing_state_code,
          siteCount: Number(r.site_count),
          overduePaise: Number(r.overdue_paise),
          activeContracts: Number(r.active_contracts),
          area: r.primary_area,
        })),
        queryMs: Date.now() - startMs,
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
    const body = createCustomerSchema.parse(await req.json());
    const phoneParsed = normalizeIndianPhone(body.phone, {
      allowDemoPrefix: session.isDemo,
    });
    if (!phoneParsed.valid || !phoneParsed.normalized) {
      return NextResponse.json(
        { error: phoneParsed.reason || "Invalid Indian phone number." },
        { status: 400 }
      );
    }

    const created = await withOrgContext(session, async (client) => {
      if (!body.allowDuplicate) {
        const dup = await client.query<{ id: string; name: string }>(
          `SELECT id, name FROM customers WHERE org_id = $1 AND phone = $2 AND anonymised_at IS NULL LIMIT 1`,
          [session.orgId, phoneParsed.normalized]
        );
        if (dup.rows[0]) {
          return { duplicate: dup.rows[0] };
        }
      }

      const cust = await client.query<{ id: string }>(
        `INSERT INTO customers (org_id, name, name_hi, phone, email, gstin, billing_address, billing_state_code)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8) RETURNING id`,
        [
          session.orgId,
          body.name.trim(),
          body.nameHi?.trim() || null,
          phoneParsed.normalized,
          body.email?.trim() || null,
          body.gstin?.trim() || null,
          [body.address, body.area, body.city].filter(Boolean).join(", "),
          body.stateCode,
        ]
      );
      const customerId = cust.rows[0].id;
      const site = await client.query<{ id: string }>(
        `INSERT INTO sites (org_id, customer_id, name, site_type, address, area, city, state_code, state_name)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9) RETURNING id`,
        [
          session.orgId,
          customerId,
          body.siteName?.trim() || `${body.name.trim()} (${body.area || body.city})`,
          body.siteType,
          body.address.trim() || `${body.area || body.city}`,
          body.area.trim(),
          body.city.trim(),
          body.stateCode,
          body.stateName,
        ]
      );
      await client.query(
        `INSERT INTO activities (org_id, customer_id, site_id, actor_member_id, kind, summary)
         VALUES ($1, $2, $3, $4, 'note', $5)`,
        [session.orgId, customerId, site.rows[0].id, session.memberId, `Customer added: ${body.name.trim()}`]
      );
      return { id: customerId, siteId: site.rows[0].id };
    });

    if ("duplicate" in created && created.duplicate) {
      return NextResponse.json(
        {
          error: `A customer with this phone already exists (${created.duplicate.name}).`,
          duplicate: created.duplicate,
        },
        { status: 409 }
      );
    }

    return NextResponse.json({ ok: true, ...created }, { status: 201 });
  } catch (err) {
    return handleApiError(err);
  }
}
