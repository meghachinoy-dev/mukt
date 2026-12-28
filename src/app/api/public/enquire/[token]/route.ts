import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { withServiceContext } from "@/lib/db";
import { hashToken } from "@/lib/auth/crypto";
import { normalizeIndianPhone } from "@/lib/domain/phone";
import { checkRateLimit } from "@/lib/security/rate-limit";

const schema = z.object({
  name: z.string().min(1).max(160),
  phone: z.string().min(6).max(24),
  area: z.string().max(120).optional(),
  pestType: z.string().max(100).optional(),
  notes: z.string().max(1000).optional(),
});

export async function POST(
  req: NextRequest,
  context: { params: Promise<{ token: string }> }
) {
  const { token } = await context.params;
  const rl = checkRateLimit(`enq:${token.slice(0, 12)}`, 20, 60_000);
  if (!rl.allowed) {
    return NextResponse.json({ error: "Too many submissions. Please wait a minute." }, { status: 429 });
  }
  const tokenHash = hashToken(decodeURIComponent(token));
  const body = schema.parse(await req.json());

  const out = await withServiceContext(async (client) => {
    const link = await client.query<{ org_id: string; is_demo: boolean; expires_at: string | null }>(
      `SELECT l.org_id, o.is_demo, l.expires_at::text
       FROM public_links l JOIN orgs o ON o.id = l.org_id
       WHERE l.token_hash = $1 AND l.kind = 'enquiry_form' AND l.revoked_at IS NULL`,
      [tokenHash]
    );
    const row = link.rows[0];
    if (!row) return { status: 404 as const, error: "Enquiry form not found." };
    if (row.expires_at && new Date(row.expires_at).getTime() < Date.now()) {
      return { status: 410 as const, error: "This enquiry form link has expired." };
    }
    const phoneParsed = normalizeIndianPhone(body.phone, { allowDemoPrefix: row.is_demo });
    if (!phoneParsed.valid || !phoneParsed.normalized) {
      return { status: 400 as const, error: phoneParsed.reason || "Invalid phone number." };
    }
    const ins = await client.query<{ id: string }>(
      `INSERT INTO leads (org_id, name, phone, area, pest_type, source, raw_message, stage)
       VALUES ($1,$2,$3,$4,$5,'website_form',$6,'new') RETURNING id`,
      [row.org_id, body.name.trim(), phoneParsed.normalized, body.area?.trim() || null, body.pestType?.trim() || null, body.notes?.trim() || null]
    );
    return { status: 201 as const, id: ins.rows[0].id };
  });

  if (out.status !== 201) {
    return NextResponse.json({ error: out.error }, { status: out.status });
  }
  return NextResponse.json({ ok: true, id: out.id }, { status: 201 });
}
