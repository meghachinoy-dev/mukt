import { NextRequest, NextResponse } from "next/server";
import { withOrgContext } from "@/lib/db";
import { requireStaff, handleApiError } from "@/lib/auth/session";

export async function GET(
  _req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const session = await requireStaff();
    const { id } = await context.params;
    const bundle = await withOrgContext(session, async (client) => {
      const cust = await client.query(`SELECT * FROM customers WHERE id = $1 AND org_id = $2`, [id, session.orgId]);
      if (!cust.rows[0]) return null;
      const sites = await client.query(`SELECT * FROM sites WHERE customer_id = $1 AND org_id = $2`, [id, session.orgId]);
      const contracts = await client.query(`SELECT * FROM contracts WHERE customer_id = $1 AND org_id = $2`, [id, session.orgId]);
      const visits = await client.query(`SELECT * FROM visits WHERE customer_id = $1 AND org_id = $2`, [id, session.orgId]);
      const certificates = await client.query(`SELECT * FROM certificates WHERE customer_id = $1 AND org_id = $2`, [id, session.orgId]);
      const invoices = await client.query(`SELECT * FROM invoices WHERE customer_id = $1 AND org_id = $2`, [id, session.orgId]);
      const payments = await client.query(`SELECT * FROM payments WHERE customer_id = $1 AND org_id = $2`, [id, session.orgId]);
      const messages = await client.query(`SELECT * FROM messages WHERE customer_id = $1 AND org_id = $2`, [id, session.orgId]);
      const consents = await client.query(`SELECT * FROM consents WHERE customer_id = $1 AND org_id = $2`, [id, session.orgId]);
      const activities = await client.query(`SELECT * FROM activities WHERE customer_id = $1 AND org_id = $2`, [id, session.orgId]);
      await client.query(
        `INSERT INTO audit_log (org_id, actor_member_id, action, entity_type, entity_id)
         VALUES ($1,$2,'customer_data_exported','customer',$3)`,
        [session.orgId, session.memberId, id]
      );
      return {
        exportedAt: new Date().toISOString(),
        customer: cust.rows[0],
        sites: sites.rows,
        contracts: contracts.rows,
        visits: visits.rows,
        certificates: certificates.rows,
        invoices: invoices.rows,
        payments: payments.rows,
        messages: messages.rows,
        consents: consents.rows,
        activities: activities.rows,
      };
    });
    if (!bundle) return NextResponse.json({ error: "Customer not found." }, { status: 404 });
    return new NextResponse(JSON.stringify(bundle, null, 2), {
      status: 200,
      headers: {
        "Content-Type": "application/json; charset=utf-8",
        "Content-Disposition": `attachment; filename="customer-${id.slice(0, 8)}-export.json"`,
      },
    });
  } catch (err) {
    return handleApiError(err);
  }
}
