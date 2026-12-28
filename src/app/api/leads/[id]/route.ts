import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { withOrgContext } from "@/lib/db";
import { requireStaff, handleApiError } from "@/lib/auth/session";

const patchSchema = z.object({
  stage: z.enum(["new", "contacted", "inspection", "quoted", "won", "lost"]).optional(),
  lostReason: z.string().max(240).optional(),
  notes: z.string().max(1000).optional(),
});

export async function PATCH(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const session = await requireStaff();
    const { id } = await context.params;
    const body = patchSchema.parse(await req.json());
    await withOrgContext(session, async (client) => {
      await client.query(
        `UPDATE leads
         SET stage = COALESCE($2, stage),
             lost_reason = COALESCE($3, lost_reason),
             notes = COALESCE($4, notes),
             updated_at = now()
         WHERE id = $1 AND org_id = $5`,
        [id, body.stage ?? null, body.lostReason ?? null, body.notes ?? null, session.orgId]
      );
    });
    return NextResponse.json({ ok: true });
  } catch (err) {
    return handleApiError(err);
  }
}
