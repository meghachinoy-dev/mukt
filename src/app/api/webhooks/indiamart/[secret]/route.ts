import { NextRequest, NextResponse } from "next/server";
import { withServiceContext } from "@/lib/db";
import { hashToken } from "@/lib/auth/crypto";
import { parseIndiaMartPushPayload, type IndiaMartPushPayload } from "@/lib/domain/lead-parser";
import { checkRateLimit } from "@/lib/security/rate-limit";

/**
 * Official IndiaMART CRM Push API adapter.
 * IndiaMART does not HMAC-sign requests, so this endpoint enforces:
 *   1. Long per-org secret URL segment (SHA-256 hash stored in DB)
 *   2. Sliding-window rate limit
 *   3. UNIQUE_QUERY_ID deduplication
 * Returns HTTP 200 on accepted or deduplicated leads as required by IndiaMART.
 */
export async function POST(
  req: NextRequest,
  context: { params: Promise<{ secret: string }> }
) {
  const { secret } = await context.params;
  const limit = Number(process.env.INDIAMART_GLOBAL_RATE_LIMIT_PER_MIN || 60);
  const rl = checkRateLimit(`im:${secret.slice(0, 12)}`, limit, 60_000);
  if (!rl.allowed) {
    return NextResponse.json(
      { error: "Rate limit exceeded" },
      { status: 429, headers: { "Retry-After": String(rl.retryAfterSec) } }
    );
  }

  const secretHash = hashToken(decodeURIComponent(secret));
  const payload = (await req.json().catch(() => null)) as IndiaMartPushPayload | null;
  if (!payload) {
    return NextResponse.json({ error: "Invalid JSON payload" }, { status: 400 });
  }

  const result = await withServiceContext(async (client) => {
    const orgRes = await client.query<{ org_id: string; is_demo: boolean }>(
      `SELECT b.org_id, o.is_demo
       FROM org_billing_settings b
       JOIN orgs o ON o.id = b.org_id
       WHERE b.indiamart_webhook_secret_hash = $1`,
      [secretHash]
    );
    const org = orgRes.rows[0];
    if (!org) return { status: 401 as const };

    const parsed = parseIndiaMartPushPayload(payload, { allowDemoPrefix: org.is_demo });
    if (!parsed) return { status: 400 as const };

    const ins = await client.query<{ id: string }>(
      `INSERT INTO leads (
         org_id, name, phone, email, area, city, pest_type,
         source, external_query_id, raw_message, stage
       ) VALUES ($1,$2,$3,$4,$5,$6,$7,'indiamart',$8,$9,'new')
       ON CONFLICT (org_id, source, external_query_id)
       WHERE external_query_id IS NOT NULL DO NOTHING
       RETURNING id`,
      [
        org.org_id, parsed.name, parsed.phone, parsed.email, parsed.area,
        parsed.city, parsed.pestType, parsed.externalQueryId, parsed.rawMessage,
      ]
    );

    return {
      status: 200 as const,
      deduplicated: ins.rowCount === 0,
      leadId: ins.rows[0]?.id ?? null,
    };
  });

  if (result.status === 401) {
    return NextResponse.json({ error: "Unauthorized webhook secret" }, { status: 401 });
  }
  if (result.status === 400) {
    return NextResponse.json({ error: "Missing RESPONSE.UNIQUE_QUERY_ID" }, { status: 400 });
  }
  return NextResponse.json({
    ok: true,
    deduplicated: result.deduplicated,
    leadId: result.leadId,
  });
}
