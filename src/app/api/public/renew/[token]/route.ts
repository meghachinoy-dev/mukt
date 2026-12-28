import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { withServiceContext } from "@/lib/db";
import { hashToken } from "@/lib/auth/crypto";
import { acceptRenewalQuoteInTx } from "@/lib/server/renewal-service";
import { handleApiError } from "@/lib/auth/session";

const schema = z.object({
  decision: z.enum(["accept", "decline"]),
  reason: z.string().max(240).optional(),
});

export async function POST(
  req: NextRequest,
  context: { params: Promise<{ token: string }> }
) {
  try {
    const { token } = await context.params;
    const body = schema.parse(await req.json());
    const tokenHash = hashToken(decodeURIComponent(token));

    const outcome = await withServiceContext(async (client) => {
      const linkRes = await client.query<{
        org_id: string;
        entity_id: string;
        expires_at: string | null;
        revoked_at: string | null;
      }>(
        `SELECT org_id, entity_id, expires_at::text, revoked_at::text FROM public_links
         WHERE token_hash = $1 AND kind = 'renewal_quote'`,
        [tokenHash]
      );
      const link = linkRes.rows[0];
      if (!link) return { status: 404 as const, error: "Renewal link not found." };
      if (link.revoked_at) return { status: 410 as const, error: "This renewal link is no longer active." };
      if (link.expires_at && new Date(link.expires_at).getTime() < Date.now()) {
        return { status: 410 as const, error: "This renewal link has expired. Ask for an updated quote." };
      }

      if (body.decision === "decline") {
        const qRes = await client.query<{ contract_id: string }>(
          `UPDATE quotes SET status = 'declined', declined_at = now(), decline_reason = $2
           WHERE id = $1 AND status <> 'accepted' RETURNING contract_id`,
          [link.entity_id, body.reason ?? "Customer declined"]
        );
        if (qRes.rows[0]) {
          await client.query(
            `UPDATE contracts SET waiting_on_customer = false WHERE id = $1`,
            [qRes.rows[0].contract_id]
          );
          await client.query(
            `UPDATE jobs SET status = 'cancelled', updated_at = now()
             WHERE org_id = $1 AND payload->>'contractId' = $2 AND status = 'pending'`,
            [link.org_id, qRes.rows[0].contract_id]
          );
        }
        return { status: 200 as const, decision: "declined" };
      }

      const accepted = await acceptRenewalQuoteInTx(client, link.entity_id);
      return { status: 200 as const, decision: "accepted", ...accepted };
    });

    if (outcome.status !== 200) {
      return NextResponse.json({ error: outcome.error }, { status: outcome.status });
    }
    return NextResponse.json({ ok: true, ...outcome });
  } catch (err) {
    return handleApiError(err);
  }
}
