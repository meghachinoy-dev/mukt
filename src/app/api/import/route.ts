import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { withOrgContext } from "@/lib/db";
import { requireStaff, handleApiError } from "@/lib/auth/session";
import {
  extractSpreadsheetRows,
  guessColumnMapping,
  mapAndValidateImportRows,
  type ColumnMapping,
} from "@/lib/domain/import-parser";
import { addDays, todayIST } from "@/lib/domain/dates";
import { normalizeIndianPhone } from "@/lib/domain/phone";
import { loadTodaySummaryFromDb } from "@/lib/server/today-service";

export async function GET() {
  try {
    const session = await requireStaff();
    const imports = await withOrgContext(session, async (client) => {
      const res = await client.query(
        `SELECT id, filename, row_count, created_customers, created_sites,
                created_contracts, created_opening_invoices, status,
                undo_expires_at, undone_at, created_at, summary_json
         FROM imports WHERE org_id = $1 ORDER BY created_at DESC LIMIT 20`,
        [session.orgId]
      );
      return res.rows;
    });
    return NextResponse.json({ imports });
  } catch (err) {
    return handleApiError(err);
  }
}

const commitSchema = z.object({
  filename: z.string().min(1).max(200),
  rows: z.array(
    z.object({
      name: z.string().min(1),
      phone: z.string().min(6),
      siteType: z.enum([
        "home", "housing_society", "restaurant", "hotel",
        "office", "warehouse", "hospital", "other",
      ]).default("other"),
      area: z.string().default(""),
      city: z.string().default("Mumbai"),
      stateName: z.string().default("Maharashtra"),
      stateCode: z.string().length(2).default("27"),
      treatment: z.string().default("General Pest (Quarterly)"),
      contractEndDate: z.string().nullable().optional(),
      contractValuePaise: z.number().int().min(0).default(0),
      unpaidBalancePaise: z.number().int().min(0).default(0),
      balanceDueDate: z.string().nullable().optional(),
      skip: z.boolean().optional(),
    })
  ),
});

export async function POST(req: NextRequest) {
  try {
    const session = await requireStaff();
    const contentType = req.headers.get("content-type") || "";

    // Mode 1: Multipart upload -> parse, guess columns, preview
    if (contentType.includes("multipart/form-data")) {
      const form = await req.formData();
      const file = form.get("file") as File | null;
      if (!file) {
        return NextResponse.json({ error: "Attach an .xlsx or .csv file first." }, { status: 400 });
      }
      const mappingJson = form.get("mapping") as string | null;
      const buf = Buffer.from(await file.arrayBuffer());
      const { headers, rows } = extractSpreadsheetRows(buf);
      const mapping: ColumnMapping = mappingJson
        ? JSON.parse(mappingJson)
        : guessColumnMapping(headers);

      const existingPhones = await withOrgContext(session, async (client) => {
        const res = await client.query<{ phone: string }>(
          `SELECT phone FROM customers WHERE org_id = $1 AND anonymised_at IS NULL`,
          [session.orgId]
        );
        return new Set(res.rows.map((r) => r.phone));
      });

      const parsed = mapAndValidateImportRows(rows, mapping, {
        allowDemoPrefix: session.isDemo,
        existingPhones,
      });

      return NextResponse.json({
        filename: file.name,
        headers,
        mapping,
        totalRows: rows.length,
        rows: parsed,
      });
    }

    // Mode 2: JSON commit
    const body = commitSchema.parse(await req.json());
    const today = todayIST();

    const outcome = await withOrgContext(session, async (client) => {
      const impRes = await client.query<{ id: string }>(
        `INSERT INTO imports (org_id, created_by_member_id, filename, row_count)
         VALUES ($1, $2, $3, $4) RETURNING id`,
        [session.orgId, session.memberId, body.filename, body.rows.length]
      );
      const importId = impRes.rows[0].id;

      let createdCustomers = 0;
      let createdSites = 0;
      let createdContracts = 0;
      let createdOpeningInvoices = 0;

      for (const r of body.rows) {
        if (r.skip) continue;
        const phoneParsed = normalizeIndianPhone(r.phone, {
          allowDemoPrefix: session.isDemo,
        });
        if (!phoneParsed.valid || !phoneParsed.normalized) continue;

        const custRes = await client.query<{ id: string }>(
          `INSERT INTO customers (org_id, name, phone, billing_address, billing_state_code, import_id)
           VALUES ($1,$2,$3,$4,$5,$6) RETURNING id`,
          [session.orgId, r.name.trim(), phoneParsed.normalized, [r.area, r.city].filter(Boolean).join(", "), r.stateCode, importId]
        );
        const customerId = custRes.rows[0].id;
        createdCustomers++;

        const siteRes = await client.query<{ id: string }>(
          `INSERT INTO sites (org_id, customer_id, name, site_type, address, area, city, state_code, state_name, import_id)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) RETURNING id`,
          [session.orgId, customerId, `${r.name.trim()} (${r.area || r.city})`, r.siteType, [r.area, r.city].filter(Boolean).join(", ") || r.city, r.area, r.city, r.stateCode, r.stateName, importId]
        );
        const siteId = siteRes.rows[0].id;
        createdSites++;

        if (r.contractEndDate && r.contractValuePaise > 0) {
          const startDate = addDays(r.contractEndDate, -364);
          await client.query(
            `INSERT INTO contracts (
               org_id, customer_id, site_id, title, start_date, end_date,
               visits_total, cadence, price_ex_gst_paise, gst_rate_bps, value_incl_gst_paise,
               status, import_id
             ) VALUES ($1,$2,$3,$4,$5,$6,4,'quarterly',$7,0,$7,$8,$9)`,
            [
              session.orgId, customerId, siteId, r.treatment, startDate, r.contractEndDate,
              r.contractValuePaise, r.contractEndDate < today ? "expired" : "active", importId,
            ]
          );
          createdContracts++;
        }

        // Imported unpaid balances are opening balances: NO GST invoice number ever assigned!
        if (r.unpaidBalancePaise > 0) {
          const dueDate = r.balanceDueDate || addDays(today, -1);
          await client.query(
            `INSERT INTO invoices (
               org_id, customer_id, site_id, kind, invoice_number, status, due_date,
               place_of_supply_state_code, is_inter_state, gst_applied, sac_code, gst_rate_bps,
               subtotal_paise, total_paise, balance_paise, import_id, notes
             ) VALUES ($1,$2,$3,'opening_balance',NULL,'issued',$4,$5,false,false,'998531',0,$6,$6,$6,$7,'Imported opening balance')`,
            [session.orgId, customerId, siteId, dueDate, r.stateCode, r.unpaidBalancePaise, importId]
          );
          createdOpeningInvoices++;
        }
      }

      await client.query(
        `UPDATE imports
         SET created_customers = $2, created_sites = $3, created_contracts = $4, created_opening_invoices = $5
         WHERE id = $1`,
        [importId, createdCustomers, createdSites, createdContracts, createdOpeningInvoices]
      );

      const summary = await loadTodaySummaryFromDb(client, session.orgId);
      return {
        ok: true,
        importId,
        createdCustomers,
        createdSites,
        createdContracts,
        createdOpeningInvoices,
        atRiskPaise: summary.atRiskPaise,
      };
    });

    return NextResponse.json(outcome, { status: 201 });
  } catch (err) {
    return handleApiError(err);
  }
}
