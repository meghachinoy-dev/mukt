import { NextRequest, NextResponse } from "next/server";
import { withOrgContext } from "@/lib/db";
import { requireStaff, handleApiError } from "@/lib/auth/session";
import { todayIST } from "@/lib/domain/dates";

export async function POST(
  _req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const session = await requireStaff();
    const { id } = await context.params;
    const today = todayIST();

    const issued = await withOrgContext(session, async (client) => {
      const r = await client.query<{ invoice_number: string; financial_year: string }>(
        `SELECT invoice_number, financial_year FROM issue_invoice_tx($1, $2, $3::date)`,
        [session.orgId, id, today]
      );
      return r.rows[0];
    });
    return NextResponse.json({ ok: true, ...issued });
  } catch (err) {
    return handleApiError(err);
  }
}
