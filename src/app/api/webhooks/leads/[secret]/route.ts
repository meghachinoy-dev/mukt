import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { withServiceContext } from "@/lib/db";
import { verifyHmacSignature } from "@/lib/auth/crypto";
import { normalizeIndianPhone } from "@/lib/domain/phone";
import { checkRateLimit } from "@/lib/security/rate-limit";

const payloadSchema = z.object({
  externalId: z.string().max(120).optional(),
  name: z.string().min(1).max(160),
  phone: z.string().max(24).optional(),
  email: z.string().email().optional(),
  area: z.string().max(120).optional(),
  city: z.string().max(80).optional(),
  pestType: z.string().max(100).optional(),
  source: z.enum(["webhook", "justdial_webhook", "website_form"]).optional().default("webhook"),
  message: z.string().max(2000).optional(),
});

/**
 * Signed generic / Justdial webhook. Verifies `X-Mukt-Signature: sha256=<hex>` HMAC-SHA256.
 */
export async function POST(
  req: NextRequest,
  context: { params: Promise<{ secret: string }> }
) {
  const { secret } = await context.params;
  const rl = checkRateLimit(`gen:${secret.slice(0, 10)}`, 60, 60_000);
  if (!rl.allowed) {
    return NextResponse.json({ error: "Rate limit exceeded" }, { status: 429 });
  }

  const rawBody = await req.text();
  const sig =
    req.headers.get("x-mukt-signature") ||
    req.headers.get("x-signature-256");

  const org = await withServiceContext(async (client) => {
    const r = await client.query<{ org_id: string; generic_webhook_secret: string; is_demo: boolean }>(
      `SELECT b.org_id, b.generic_webhook_secret, o.is_demo
       FROM org_billing_settings b
       JOIN orgs o ON o.id = b.org_id
       WHERE b.enquiry_form_token = $1 OR b.generic_webhook_secret = $1`,
      [decodeURIComponent(secret)]
    );
    return r.rows[0] ?? null;
  });

  if (!org || !verifyHmacSignature(org.generic_webhook_secret, rawBody, sig)) {
    return NextResponse.json({ error: "Invalid webhook signature" }, { status: 401 });
  }

  let parsedBody;
  try {
    parsedBody = payloadSchema.parse(JSON.parse(rawBody));
  } catch {
    return NextResponse.json({ error: "Invalid lead payload" }, { status: 400 });
  }

  const phoneNorm = parsedBody.phone
    ? normalizeIndianPhone(parsedBody.phone, { allowDemoPrefix: org.is_demo }).normalized
    : null;

  const created = await withServiceContext(async (client) => {
    const ins = await client.query<{ id: string }>(
      `INSERT INTO leads (org_id, name, phone, email, area, city, pest_type, source, external_query_id, raw_message, stage)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,'new')
       ON CONFLICT (org_id, source, external_query_id) WHERE external_query_id IS NOT NULL DO NOTHING
       RETURNING id`,
      [
        org.org_id, parsedBody.name, phoneNorm, parsedBody.email ?? null,
        parsedBody.area ?? null, parsedBody.city ?? null, parsedBody.pestType ?? null,
        parsedBody.source, parsedBody.externalId ?? null, parsedBody.message ?? null,
      ]
    );
    return ins.rows[0] ?? null;
  });

  return NextResponse.json({ ok: true, deduplicated: !created, leadId: created?.id ?? null });
}
