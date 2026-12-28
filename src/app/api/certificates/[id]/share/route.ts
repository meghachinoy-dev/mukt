import { NextRequest, NextResponse } from "next/server";
import { withOrgContext, withServiceContext } from "@/lib/db";
import { requireSession, handleApiError } from "@/lib/auth/session";
import { generateRandomToken, hashToken } from "@/lib/auth/crypto";
import { APP_CONFIG } from "@/lib/config/app";

export async function POST(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const session = await requireSession();
    const { id } = await context.params;
    const rawVerify = generateRandomToken(24);
    const rawView = generateRandomToken(24);
    const viewExpires = new Date(
      Date.now() + APP_CONFIG.publicLinkExpiryDays.certificate_view * 86400000
    );

    const found = await withOrgContext(session, async (client) => {
      const exists = await client.query(`SELECT id FROM certificates WHERE id = $1 AND org_id = $2`, [id, session.orgId]);
      return Boolean(exists.rows[0]);
    });
    if (!found) throw Object.assign(new Error("Certificate not found."), { status: 404 });

    await withServiceContext(async (client) => {
      await client.query(
        `INSERT INTO public_links (org_id, kind, entity_id, token_hash, expires_at, created_by_member_id)
         VALUES ($1, 'certificate_verify', $2, $3, NULL, $5),
                ($1, 'certificate_view', $2, $4, $6, $5)`,
        [session.orgId, id, hashToken(rawVerify), hashToken(rawView), session.memberId, viewExpires.toISOString()]
      );
    });

    const baseUrl = process.env.APP_BASE_URL || `${req.nextUrl.protocol}//${req.nextUrl.host}`;
    return NextResponse.json({
      ok: true,
      verifyUrl: `${baseUrl}/verify/${encodeURIComponent(rawVerify)}`,
      viewUrl: `${baseUrl}/c/${encodeURIComponent(rawView)}`,
    });
  } catch (err) {
    return handleApiError(err);
  }
}
