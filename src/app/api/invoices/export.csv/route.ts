import { NextResponse } from "next/server";
import { withOrgContext } from "@/lib/db";
import { requireStaff, handleApiError } from "@/lib/auth/session";

function csvCell(v: unknown): string {
  const s = v == null ? "" : String(v);
  if (/[",\n\r]/.test(s)) return `"${s.replace(/"/g, '""')}"`;
  return s;
}

export async function GET() {
  try {
    const session = await requireStaff();
    const rows = await withOrgContext(session, async (client) => {
      const res = await client.query<{
        kind: string;
        invoice_number: string | null;
        issue_date: string | null;
        due_date: string;
        status: string;
        customer_name: string;
        customer_gstin: string | null;
        place_of_supply_state_code: string;
        sac_code: string;
        subtotal_paise: string;
        cgst_paise: string;
        sgst_paise: string;
        igst_paise: string;
        round_off_paise: string;
        total_paise: string;
        credit_notes_paise: string;
        paid_paise: string;
        tds_paise: string;
        balance_paise: string;
      }>(
        `SELECT i.kind, i.invoice_number, i.issue_date::text, i.due_date::text, i.status,
                cu.name AS customer_name, i.customer_gstin, i.place_of_supply_state_code,
                i.sac_code, i.subtotal_paise::text, i.cgst_paise::text, i.sgst_paise::text,
                i.igst_paise::text, i.round_off_paise::text, i.total_paise::text,
                i.credit_notes_paise::text, i.paid_paise::text, i.tds_paise::text, i.balance_paise::text
         FROM invoices i
         JOIN customers cu ON cu.id = i.customer_id
         WHERE i.org_id = $1
         ORDER BY COALESCE(i.issue_date, i.due_date) ASC, i.invoice_number ASC`,
        [session.orgId]
      );
      return res.rows;
    });

    const header = [
      "Type", "Invoice No", "Issue Date", "Due Date", "Status",
      "Customer", "Customer GSTIN", "Place of Supply", "SAC",
      "Taxable (INR)", "CGST (INR)", "SGST (INR)", "IGST (INR)",
      "Round-off (INR)", "Total (INR)", "Credit Notes (INR)",
      "Paid (INR)", "TDS Deducted (INR)", "Balance (INR)",
    ];
    const fmt = (paise: string) => (Number(paise) / 100).toFixed(2);
    const lines = [
      header.map(csvCell).join(","),
      ...rows.map((r) =>
        [
          r.kind, r.invoice_number || "", r.issue_date || "", r.due_date, r.status,
          r.customer_name, r.customer_gstin || "", r.place_of_supply_state_code, r.sac_code,
          fmt(r.subtotal_paise), fmt(r.cgst_paise), fmt(r.sgst_paise), fmt(r.igst_paise),
          fmt(r.round_off_paise), fmt(r.total_paise), fmt(r.credit_notes_paise),
          fmt(r.paid_paise), fmt(r.tds_paise), fmt(r.balance_paise),
        ].map(csvCell).join(",")
      ),
    ];

    return new NextResponse(lines.join("\n"), {
      status: 200,
      headers: {
        "Content-Type": "text/csv; charset=utf-8",
        "Content-Disposition": 'attachment; filename="invoices-accountant-export.csv"',
      },
    });
  } catch (err) {
    return handleApiError(err);
  }
}
