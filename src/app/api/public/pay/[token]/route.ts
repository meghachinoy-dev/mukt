import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { withServiceContext } from "@/lib/db";
import { hashToken } from "@/lib/auth/crypto";
import { todayIST } from "@/lib/domain/dates";
import { handleApiError } from "@/lib/auth/session";

const claimSchema = z.object({
  utrOrNote: z.string().max(180).optional(),
  amountRupees: z.number().positive().optional(),
});

export async function POST(
  req: NextRequest,
  context: { params: Promise<{ token: string }> }
) {
  try {
    const { token } = await context.params;
    const body = claimSchema.parse(await req.json().catch(() => ({})));
    const tokenHash = hashToken(decodeURIComponent(token));
    const today = todayIST();

    const outcome = await withServiceContext(async (client) => {
      const linkRes = await client.query<{
        org_id: string;
        entity_id: string;
        expires_at: string | null;
        revoked_at: string | null;
      }>(
        `SELECT org_id, entity_id, expires_at::text, revoked_at::text FROM public_links
         WHERE token_hash = $1 AND kind = 'pay'`,
        [tokenHash]
      );
      const link = linkRes.rows[0];
      if (!link) return { status: 404 as const, error: "Payment link not found." };
      if (link.revoked_at) return { status: 410 as const, error: "This payment link was revoked." };
      if (link.expires_at && new Date(link.expires_at).getTime() < Date.now()) {
        return { status: 410 as const, error: "This payment link has expired. Ask the company for a fresh link." };
      }

      const invRes = await client.query<{ id: string; customer_id: string; balance_paise: string }>(
        `SELECT id, customer_id, balance_paise::text FROM invoices WHERE id = $1 AND org_id = $2`,
        [link.entity_id, link.org_id]
      );
      const inv = invRes.rows[0];
      if (!inv) return { status: 404 as const, error: "Invoice not found." };
      const claimPaise = body.amountRupees
        ? Math.min(Number(inv.balance_paise), Math.round(body.amountRupees * 100))
        : Number(inv.balance_paise);

      await client.query(
        `INSERT INTO payments (org_id, invoice_id, customer_id, amount_paise, tds_paise, mode, reference_note, payment_date, status)
         VALUES ($1,$2,$3,$4,0,'customer_claim',$5,$6,'pending_confirmation')`,
        [link.org_id, inv.id, inv.customer_id, claimPaise, body.utrOrNote?.trim() || "Customer tapped I have paid", today]
      );
      return { status: 201 as const, ok: true };
    });

    if (outcome.status !== 201) {
      return NextResponse.json({ error: outcome.error }, { status: outcome.status });
    }
    return NextResponse.json({ ok: true, message: "Thank you. The company will confirm your payment shortly." }, { status: 201 });
  } catch (err) {
    return handleApiError(err);
  }
}
