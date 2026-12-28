import { NextRequest, NextResponse } from "next/server";
import { withOrgContext } from "@/lib/db";
import { requireStaff, handleApiError } from "@/lib/auth/session";
import { escapeHtml, getEmbeddedAnekFontCss, renderHtmlToPdf } from "@/lib/pdf/render-pdf";
import { formatInr } from "@/lib/domain/money";
import { formatDisplayDate } from "@/lib/domain/dates";

export async function GET(
  _req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const session = await requireStaff();
    const { id } = await context.params;
    const data = await withOrgContext(session, async (client) => {
      const invRes = await client.query<{
        id: string;
        kind: string;
        invoice_number: string | null;
        issue_date: string | null;
        due_date: string;
        place_of_supply_state_code: string;
        is_inter_state: boolean;
        gst_applied: boolean;
        sac_code: string;
        gst_rate_bps: number;
        customer_gstin: string | null;
        subtotal_paise: string;
        cgst_paise: string;
        sgst_paise: string;
        igst_paise: string;
        round_off_paise: string;
        total_paise: string;
        paid_paise: string;
        tds_paise: string;
        credit_notes_paise: string;
        balance_paise: string;
        customer_name: string;
        billing_address: string | null;
        org_name: string;
        org_address: string | null;
        org_gstin: string | null;
        upi_id: string | null;
      }>(
        `SELECT i.*, cu.name AS customer_name, cu.billing_address,
                o.name AS org_name, o.address AS org_address,
                b.gstin AS org_gstin, b.upi_id
         FROM invoices i
         JOIN customers cu ON cu.id = i.customer_id
         JOIN orgs o ON o.id = i.org_id
         JOIN org_billing_settings b ON b.org_id = i.org_id
         WHERE i.id = $1 AND i.org_id = $2`,
        [id, session.orgId]
      );
      if (!invRes.rows[0]) return null;
      const lines = await client.query<{ description: string; sac_code: string; quantity: string; taxable_paise: string }>(
        `SELECT description, sac_code, quantity::text, taxable_paise::text FROM invoice_lines WHERE invoice_id = $1`,
        [id]
      );
      return { inv: invRes.rows[0], lines: lines.rows };
    });

    if (!data) return NextResponse.json({ error: "Invoice not found." }, { status: 404 });
    const { inv, lines } = data;
    const fontCss = getEmbeddedAnekFontCss();
    const ratePct = (inv.gst_rate_bps / 100).toFixed(inv.gst_rate_bps % 100 === 0 ? 0 : 1);

    const html = `<!doctype html><html><head><meta charset="utf-8" /><style>
      ${fontCss}
      body { font-family: 'Anek Latin', 'Anek Devanagari', 'Lohit Devanagari', sans-serif; color: #10131A; font-size: 13px; margin: 0; }
      .head { display: flex; justify-content: space-between; border-bottom: 2px solid #0B5C5E; padding-bottom: 12px; margin-bottom: 18px; }
      h1 { margin: 0; font-size: 20px; color: #0B5C5E; }
      .muted { color: #4A5568; font-size: 11px; }
      .num { text-align: right; font-variant-numeric: tabular-nums; }
      table { width: 100%; border-collapse: collapse; margin: 16px 0; }
      th, td { border-bottom: 1px solid #E2E7EC; padding: 8px 4px; text-align: left; }
      .totals { width: 280px; margin-left: auto; border-collapse: collapse; }
      .totals td { padding: 4px 0; border-bottom: 1px solid #F1F5F9; }
      .grand td { font-weight: 700; font-size: 15px; border-top: 1px solid #10131A; padding-top: 8px; }
    </style></head><body>
      <div class="head">
        <div>
          <h1>${escapeHtml(inv.org_name)}</h1>
          <div class="muted">${escapeHtml(inv.org_address || "")}</div>
          ${inv.gst_applied && inv.org_gstin ? `<div class="muted">GSTIN: ${escapeHtml(inv.org_gstin)}</div>` : ""}
        </div>
        <div style="text-align:right">
          <div style="font-size:16px;font-weight:700">${inv.gst_applied ? "TAX INVOICE" : inv.kind === "opening_balance" ? "OPENING BALANCE STATEMENT" : "BILL OF SUPPLY"}</div>
          <div class="num" style="font-weight:600">${escapeHtml(inv.invoice_number || "DRAFT")}</div>
          <div class="muted">Issued: ${formatDisplayDate(inv.issue_date)} · Due: ${formatDisplayDate(inv.due_date)}</div>
        </div>
      </div>
      <div>
        <strong>Billed to:</strong> ${escapeHtml(inv.customer_name)}
        <div class="muted">${escapeHtml(inv.billing_address || "")}</div>
        ${inv.customer_gstin ? `<div class="muted">GSTIN: ${escapeHtml(inv.customer_gstin)}</div>` : ""}
        <div class="muted">Place of supply (state code): ${escapeHtml(inv.place_of_supply_state_code)}</div>
      </div>
      <table>
        <thead><tr><th>Description</th><th>SAC</th><th class="num">Qty</th><th class="num">Amount</th></tr></thead>
        <tbody>
          ${(lines.length > 0 ? lines : [{ description: "Pest control service", sac_code: inv.sac_code, quantity: "1", taxable_paise: inv.subtotal_paise }])
            .map((l) => `<tr><td>${escapeHtml(l.description)}</td><td>${escapeHtml(l.sac_code)}</td><td class="num">${l.quantity}</td><td class="num">${formatInr(Number(l.taxable_paise), { showPaise: true })}</td></tr>`)
            .join("")}
        </tbody>
      </table>
      <table class="totals">
        <tr><td>Subtotal</td><td class="num">${formatInr(Number(inv.subtotal_paise), { showPaise: true })}</td></tr>
        ${inv.gst_applied && !inv.is_inter_state ? `<tr><td>CGST (${Number(ratePct) / 2}%)</td><td class="num">${formatInr(Number(inv.cgst_paise), { showPaise: true })}</td></tr><tr><td>SGST (${Number(ratePct) / 2}%)</td><td class="num">${formatInr(Number(inv.sgst_paise), { showPaise: true })}</td></tr>` : ""}
        ${inv.gst_applied && inv.is_inter_state ? `<tr><td>IGST (${ratePct}%)</td><td class="num">${formatInr(Number(inv.igst_paise), { showPaise: true })}</td></tr>` : ""}
        ${Number(inv.round_off_paise) !== 0 ? `<tr><td>Round off</td><td class="num">${formatInr(Number(inv.round_off_paise), { showPaise: true, sign: true })}</td></tr>` : ""}
        <tr class="grand"><td>Total</td><td class="num">${formatInr(Number(inv.total_paise))}</td></tr>
        ${Number(inv.credit_notes_paise) > 0 ? `<tr><td>Credit notes</td><td class="num">-${formatInr(Number(inv.credit_notes_paise))}</td></tr>` : ""}
        ${Number(inv.paid_paise) > 0 ? `<tr><td>Paid</td><td class="num">-${formatInr(Number(inv.paid_paise))}</td></tr>` : ""}
        ${Number(inv.tds_paise) > 0 ? `<tr><td>TDS deducted</td><td class="num">-${formatInr(Number(inv.tds_paise))}</td></tr>` : ""}
        <tr><td><strong>Balance due</strong></td><td class="num"><strong>${formatInr(Number(inv.balance_paise))}</strong></td></tr>
      </table>
      ${inv.upi_id ? `<div class="muted" style="margin-top:20px">Pay via UPI: ${escapeHtml(inv.upi_id)}</div>` : ""}
    </body></html>`;

    const pdf = await renderHtmlToPdf(html);
    return new NextResponse(new Uint8Array(pdf), {
      status: 200,
      headers: {
        "Content-Type": "application/pdf",
        "Content-Disposition": `inline; filename="${(inv.invoice_number || "invoice").replace(/\//g, "-")}.pdf"`,
      },
    });
  } catch (err) {
    return handleApiError(err);
  }
}
