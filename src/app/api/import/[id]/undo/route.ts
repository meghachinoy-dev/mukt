import { NextRequest, NextResponse } from "next/server";
import { withOrgContext } from "@/lib/db";
import { requireStaff, handleApiError } from "@/lib/auth/session";

/**
 * 24-hour undo for an Excel/CSV import. Keeps any records that have been worked on
 * since import (or have payments/visits/certificates) and lists them clearly.
 */
export async function POST(
  _req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const session = await requireStaff();
    const { id } = await context.params;

    const result = await withOrgContext(session, async (client) => {
      const impRes = await client.query<{
        id: string;
        status: string;
        undo_expires_at: string;
      }>(`SELECT id, status, undo_expires_at::text FROM imports WHERE id = $1 AND org_id = $2 FOR UPDATE`, [id, session.orgId]);
      const imp = impRes.rows[0];
      if (!imp) throw Object.assign(new Error("Import record not found."), { status: 404 });
      if (imp.status === "undone") {
        return { ok: true, alreadyUndone: true, removedCustomers: 0, keptRecords: [] };
      }
      if (new Date(imp.undo_expires_at).getTime() < Date.now()) {
        throw Object.assign(new Error("The 24-hour undo window for this import has closed."), { status: 400 });
      }

      const custs = await client.query<{
        id: string;
        name: string;
        touched_after_import: boolean;
      }>(`SELECT id, name, touched_after_import FROM customers WHERE import_id = $1 AND org_id = $2`, [id, session.orgId]);

      const keptRecords: { name: string; reason: string }[] = [];
      let removedCustomers = 0;

      for (const c of custs.rows) {
        const activityCheck = await client.query<{
          has_pay: boolean;
          has_visit: boolean;
          has_touched_contract: boolean;
          has_touched_inv: boolean;
        }>(
          `SELECT
             EXISTS(SELECT 1 FROM payments p WHERE p.customer_id = $1) AS has_pay,
             EXISTS(SELECT 1 FROM visits v WHERE v.customer_id = $1) AS has_visit,
             EXISTS(SELECT 1 FROM contracts ct WHERE ct.customer_id = $1 AND ct.touched_after_import = true) AS has_touched_contract,
             EXISTS(SELECT 1 FROM invoices i WHERE i.customer_id = $1 AND i.touched_after_import = true) AS has_touched_inv`,
          [c.id]
        );
        const flag = activityCheck.rows[0];
        if (
          c.touched_after_import ||
          flag.has_pay ||
          flag.has_visit ||
          flag.has_touched_contract ||
          flag.has_touched_inv
        ) {
          keptRecords.push({
            name: c.name,
            reason: flag.has_pay
              ? "Payment recorded"
              : flag.has_visit
                ? "Visit logged"
                : "Edited after import",
          });
          continue;
        }
        await client.query(`DELETE FROM customers WHERE id = $1 AND org_id = $2`, [c.id, session.orgId]);
        removedCustomers++;
      }

      const finalStatus = keptRecords.length > 0 ? "partial_undone" : "undone";
      await client.query(
        `UPDATE imports SET status = $1, undone_at = now(), summary_json = $2::jsonb WHERE id = $3`,
        [finalStatus, JSON.stringify({ removedCustomers, keptRecords }), id]
      );
      return { ok: true, status: finalStatus, removedCustomers, keptRecords };
    });

    return NextResponse.json(result);
  } catch (err) {
    return handleApiError(err);
  }
}
