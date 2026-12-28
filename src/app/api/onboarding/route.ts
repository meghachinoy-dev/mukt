import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { withOrgContext } from "@/lib/db";
import { requireOwner, handleApiError } from "@/lib/auth/session";

const schema = z.object({
  companyName: z.string().min(1).max(160),
  stateCode: z.string().length(2),
  stateName: z.string().min(1).max(80),
  gstRegistered: z.boolean(),
  gstin: z.string().max(15).optional().nullable(),
  upiId: z.string().max(100).optional().nullable(),
  complete: z.boolean().optional(),
});

export async function POST(req: NextRequest) {
  try {
    const session = await requireOwner();
    const body = schema.parse(await req.json());
    await withOrgContext(session, async (client) => {
      await client.query(
        `UPDATE orgs
         SET name = $1, state_code = $2, state_name = $3, gst_registered = $4,
             onboarding_completed_at = CASE WHEN $5 THEN now() ELSE onboarding_completed_at END,
             updated_at = now()
         WHERE id = $6`,
        [body.companyName.trim(), body.stateCode, body.stateName, body.gstRegistered, Boolean(body.complete), session.orgId]
      );
      await client.query(
        `UPDATE org_billing_settings
         SET gstin = $1, upi_id = $2, upi_payee_name = $3, updated_at = now()
         WHERE org_id = $4`,
        [body.gstin?.trim() || null, body.upiId?.trim() || null, body.companyName.trim(), session.orgId]
      );
    });
    return NextResponse.json({ ok: true });
  } catch (err) {
    return handleApiError(err);
  }
}
