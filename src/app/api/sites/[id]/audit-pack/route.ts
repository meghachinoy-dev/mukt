import { NextRequest, NextResponse } from "next/server";
import { withOrgContext } from "@/lib/db";
import { requireStaff, handleApiError } from "@/lib/auth/session";
import { escapeHtml, getEmbeddedAnekFontCss, renderHtmlToPdf } from "@/lib/pdf/render-pdf";
import { formatDisplayDate, todayIST } from "@/lib/domain/dates";
import { LABEL_COLOUR_CLASSES, type LabelColourClass } from "@/lib/config/app";

/**
 * Commercial Audit Pack: pick a site and date range, download one combined PDF
 * with cover summary, chronological product usage log, and every service report.
 */
export async function GET(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const session = await requireStaff();
    const { id } = await context.params;
    const today = todayIST();
    const from = req.nextUrl.searchParams.get("from") || `${Number(today.slice(0, 4)) - 1}${today.slice(4)}`;
    const to = req.nextUrl.searchParams.get("to") || today;

    const data = await withOrgContext(session, async (client) => {
      const siteRes = await client.query<{
        id: string;
        name: string;
        site_type: string;
        address: string;
        area: string | null;
        city: string;
        customer_name: string;
        org_name: string;
        licence_number: string | null;
      }>(
        `SELECT s.id, s.name, s.site_type, s.address, s.area, s.city,
                cu.name AS customer_name, o.name AS org_name, o.licence_number
         FROM sites s
         JOIN customers cu ON cu.id = s.customer_id
         JOIN orgs o ON o.id = s.org_id
         WHERE s.id = $1 AND s.org_id = $2`,
        [id, session.orgId]
      );
      const site = siteRes.rows[0];
      if (!site) return null;

      const visitsRes = await client.query<{
        id: string;
        scheduled_date: string;
        status: string;
        sequence_number: number;
        sequence_total: number;
        is_warranty_complaint: boolean;
        technician_name: string | null;
        treatment_type: string | null;
        areas_treated: string[] | null;
        observations: string | null;
        certificate_number: string | null;
      }>(
        `SELECT v.id, v.scheduled_date::text, v.status, v.sequence_number, v.sequence_total,
                v.is_warranty_complaint, m.name AS technician_name,
                p.treatment_type, p.areas_treated, p.observations,
                c.certificate_number
         FROM visits v
         LEFT JOIN members m ON m.id = v.technician_member_id
         LEFT JOIN pest_visit_details p ON p.visit_id = v.id
         LEFT JOIN certificates c ON c.visit_id = v.id
         WHERE v.site_id = $1 AND v.org_id = $2
           AND v.status = 'completed'
           AND v.scheduled_date BETWEEN $3::date AND $4::date
         ORDER BY v.scheduled_date ASC`,
        [id, session.orgId, from, to]
      );

      const prodRes = await client.query<{
        scheduled_date: string;
        product_name: string;
        active_ingredient: string | null;
        registration_number: string;
        label_colour_class: LabelColourClass;
        batch_number: string | null;
        quantity_used: string;
        unit: string;
      }>(
        `SELECT v.scheduled_date::text, pr.name AS product_name, pr.active_ingredient,
                pr.registration_number, pr.label_colour_class,
                b.batch_number, vp.quantity_used::text, vp.unit
         FROM visit_products vp
         JOIN visits v ON v.id = vp.visit_id
         JOIN products pr ON pr.id = vp.product_id
         LEFT JOIN product_batches b ON b.id = vp.batch_id
         WHERE v.site_id = $1 AND v.org_id = $2
           AND v.status = 'completed'
           AND v.scheduled_date BETWEEN $3::date AND $4::date
         ORDER BY v.scheduled_date ASC`,
        [id, session.orgId, from, to]
      );

      return { site, visits: visitsRes.rows, products: prodRes.rows };
    });

    if (!data) return NextResponse.json({ error: "Site not found." }, { status: 404 });

    const { site, visits, products } = data;
    const fontCss = getEmbeddedAnekFontCss();
    const html = `<!doctype html><html><head><meta charset="utf-8" /><style>
      ${fontCss}
      body { font-family: 'Anek Latin', 'Anek Devanagari', 'Lohit Devanagari', sans-serif; color: #10131A; font-size: 12px; line-height: 1.45; margin: 0; }
      .cover { border-bottom: 2px solid #0B5C5E; padding-bottom: 14px; margin-bottom: 18px; }
      h1 { color: #0B5C5E; font-size: 22px; margin: 0 0 4px; }
      h2 { color: #0B5C5E; font-size: 14px; margin: 20px 0 8px; border-bottom: 1px solid #E2E7EC; padding-bottom: 4px; }
      .muted { color: #4A5568; font-size: 11px; }
      table { width: 100%; border-collapse: collapse; margin-top: 6px; }
      th, td { border-bottom: 1px solid #E2E7EC; padding: 6px 4px; text-align: left; vertical-align: top; }
      .num { text-align: right; font-variant-numeric: tabular-nums; white-space: nowrap; }
      .swatch { display: inline-block; width: 8px; height: 8px; border-radius: 2px; margin-right: 4px; vertical-align: middle; }
      .report { border-bottom: 1px solid #E2E7EC; padding: 10px 0; page-break-inside: avoid; }
    </style></head><body>
      <div class="cover">
        <h1>Commercial Service Audit Pack</h1>
        <div style="font-size:15px;font-weight:600">${escapeHtml(site.customer_name)} — ${escapeHtml(site.name)}</div>
        <div class="muted">${escapeHtml(site.address)} · Period: ${formatDisplayDate(from)} to ${formatDisplayDate(to)}</div>
        <div class="muted" style="margin-top:4px">Provider: ${escapeHtml(site.org_name)}${site.licence_number ? ` · Licence: ${escapeHtml(site.licence_number)}` : ""}</div>
        <div class="muted">Completed visits: ${visits.length} · Product log entries: ${products.length}</div>
      </div>

      <h2>Chronological Product Usage Log (owner-entered from product labels)</h2>
      <table>
        <thead><tr><th>Date</th><th>Product</th><th>Reg. No.</th><th>Label Class</th><th>Batch</th><th class="num">Qty</th></tr></thead>
        <tbody>
          ${products.length === 0 ? `<tr><td colspan="6" class="muted">No products recorded in this date range.</td></tr>` : products.map((p) => {
            const cls = LABEL_COLOUR_CLASSES[p.label_colour_class] ?? LABEL_COLOUR_CLASSES.blue;
            return `<tr>
              <td class="num" style="text-align:left">${formatDisplayDate(p.scheduled_date)}</td>
              <td>${escapeHtml(p.product_name)}${p.active_ingredient ? `<div class="muted">${escapeHtml(p.active_ingredient)}</div>` : ""}</td>
              <td>${escapeHtml(p.registration_number || "—")}</td>
              <td><span class="swatch" style="background:${cls.hex}"></span>${escapeHtml(cls.labelEn)}</td>
              <td>${escapeHtml(p.batch_number || "—")}</td>
              <td class="num">${p.quantity_used} ${escapeHtml(p.unit)}</td>
            </tr>`;
          }).join("")}
        </tbody>
      </table>

      <h2>Service Visit Reports</h2>
      ${visits.length === 0 ? `<p class="muted">No completed service visits in this date range.</p>` : visits.map((v) => `
        <div class="report">
          <div style="display:flex;justify-content:space-between;font-weight:600">
            <span>${formatDisplayDate(v.scheduled_date)} · ${escapeHtml(v.treatment_type || "Pest control")} ${v.is_warranty_complaint ? "(Warranty complaint)" : `(${v.sequence_number}/${v.sequence_total})`}</span>
            <span class="num">${escapeHtml(v.certificate_number || "No certificate")}</span>
          </div>
          <div class="muted">Technician: ${escapeHtml(v.technician_name || "—")} · Areas: ${escapeHtml((v.areas_treated ?? []).join(", ") || "—")}</div>
          ${v.observations ? `<div style="margin-top:3px">${escapeHtml(v.observations)}</div>` : ""}
        </div>`).join("")}
    </body></html>`;

    const pdf = await renderHtmlToPdf(html);
    return new NextResponse(new Uint8Array(pdf), {
      status: 200,
      headers: {
        "Content-Type": "application/pdf",
        "Content-Disposition": `inline; filename="audit-pack-${from}-to-${to}.pdf"`,
        "Cache-Control": "no-store",
      },
    });
  } catch (err) {
    return handleApiError(err);
  }
}
