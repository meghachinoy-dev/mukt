import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { withOrgContext } from "@/lib/db";
import { requireOwner, handleApiError } from "@/lib/auth/session";

const schema = z.object({
  reason: z.string().min(1).max(200).default("Revoked by owner"),
});

export async function POST(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const session = await requireOwner();
    const { id } = await context.params;
    const body = schema.parse(await req.json().catch(() => ({})));
    await withOrgContext(session, async (client) => {
      await client.query(
        `UPDATE certificates SET revoked_at = now(), revoke_reason = $1 WHERE id = $2 AND org_id = $3`,
        [body.reason, id, session.orgId]
      );
      await client.query(
        `UPDATE public_links SET revoked_at = now() WHERE entity_id = $1 AND org_id = $2 AND kind IN ('certificate_verify', 'certificate_view')`,
        [id, session.orgId]
      );
      await client.query(
        `INSERT INTO audit_log (org_id, actor_member_id, action, entity_type, entity_id, details)
         VALUES ($1, $2, 'certificate_revoked', 'certificate', $3, $4::jsonb)`,
        [session.orgId, session.memberId, id, JSON.stringify({ reason: body.reason })]
      );
    });
    return NextResponse.json({ ok: true, revoked: true });
  } catch (err) {
    return handleApiError(err);
  }
}
