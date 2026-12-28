import { NextRequest, NextResponse } from "next/server";
import { withOrgContext } from "@/lib/db";
import { requireOwner, handleApiError } from "@/lib/auth/session";

/**
 * Removes/anonymises a customer's personal data while preserving statutory GST invoices
 * and writing an immutable audit log entry.
 */
export async function POST(
  _req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const session = await requireOwner();
    const { id } = await context.params;
    const found = await withOrgContext(session, async (client) => {
      const upd = await client.query(
        `UPDATE customers
         SET name = 'Removed customer',
             name_hi = NULL,
             phone = $2,
             alt_phone = NULL,
             email = NULL,
             billing_address = NULL,
             notes = NULL,
             whatsapp_opted_out = true,
             anonymised_at = now(),
             updated_at = now()
         WHERE id = $1 AND org_id = $3
         RETURNING id`,
        [id, `removed-${id.slice(0, 8)}`, session.orgId]
      );
      if (!upd.rows[0]) return false;

      await client.query(
        `UPDATE sites SET contact_name = NULL, contact_phone = NULL, address = 'Removed address', access_notes = NULL
         WHERE customer_id = $1 AND org_id = $2`,
        [id, session.orgId]
      );
      await client.query(
        `UPDATE leads SET phone = NULL, email = NULL, raw_message = NULL WHERE converted_customer_id = $1 AND org_id = $2`,
        [id, session.orgId]
      );
      await client.query(
        `INSERT INTO audit_log (org_id, actor_member_id, action, entity_type, entity_id, details)
         VALUES ($1,$2,'customer_data_deleted','customer',$3,'{"mode":"anonymised_preserve_gst"}'::jsonb)`,
        [session.orgId, session.memberId, id]
      );
      return true;
    });
    if (!found) return NextResponse.json({ error: "Customer not found." }, { status: 404 });
    return NextResponse.json({ ok: true, anonymised: true });
  } catch (err) {
    return handleApiError(err);
  }
}
