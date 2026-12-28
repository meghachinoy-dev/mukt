import { NextRequest, NextResponse } from "next/server";
import { withServiceContext } from "@/lib/db";
import { verifyHmacSignature } from "@/lib/auth/crypto";
import { normalizeIndianPhone } from "@/lib/domain/phone";

/**
 * Official WhatsApp Cloud API webhook:
 * - GET handles Meta hub.challenge verification
 * - POST updates delivery statuses (`sent`, `delivered`, `read`, `failed`)
 *   and honours inbound `STOP` opt-out immediately by cancelling pending reminder jobs.
 */
export async function GET(req: NextRequest) {
  const mode = req.nextUrl.searchParams.get("hub.mode");
  const token = req.nextUrl.searchParams.get("hub.verify_token");
  const challenge = req.nextUrl.searchParams.get("hub.challenge");
  const expected = process.env.WHATSAPP_WEBHOOK_VERIFY_TOKEN;
  if (mode === "subscribe" && expected && token === expected) {
    return new NextResponse(challenge || "", { status: 200 });
  }
  return NextResponse.json({ error: "Verification failed" }, { status: 403 });
}

export async function POST(req: NextRequest) {
  const rawBody = await req.text();
  const appSecret = process.env.WHATSAPP_APP_SECRET || "";
  if (appSecret) {
    const sig = req.headers.get("x-hub-signature-256");
    if (!verifyHmacSignature(appSecret, rawBody, sig)) {
      return NextResponse.json({ error: "Invalid signature" }, { status: 401 });
    }
  }

  let body: {
    entry?: {
      changes?: {
        value?: {
          statuses?: { id: string; status: string }[];
          messages?: { from: string; text?: { body?: string } }[];
        };
      }[];
    }[];
  };
  try {
    body = JSON.parse(rawBody);
  } catch {
    return NextResponse.json({ error: "Invalid JSON" }, { status: 400 });
  }

  await withServiceContext(async (client) => {
    for (const entry of body.entry ?? []) {
      for (const change of entry.changes ?? []) {
        const val = change.value;
        for (const st of val?.statuses ?? []) {
          if (["sent", "delivered", "read", "failed"].includes(st.status)) {
            await client.query(
              `UPDATE messages SET status = $2 WHERE provider_message_id = $1`,
              [st.id, st.status]
            );
          }
        }
        for (const msg of val?.messages ?? []) {
          const text = (msg.text?.body || "").trim().toUpperCase();
          if (text === "STOP" || text === "UNSUBSCRIBE") {
            const p = normalizeIndianPhone(msg.from, { allowDemoPrefix: true });
            if (p.normalized) {
              const custs = await client.query<{ id: string; org_id: string }>(
                `UPDATE customers SET whatsapp_opted_out = true, whatsapp_opted_out_at = now()
                 WHERE phone = $1 RETURNING id, org_id`,
                [p.normalized]
              );
              for (const cu of custs.rows) {
                await client.query(
                  `UPDATE jobs SET status = 'cancelled', updated_at = now()
                   WHERE org_id = $1 AND payload->>'customerId' = $2 AND status = 'pending'`,
                  [cu.org_id, cu.id]
                );
                await client.query(
                  `UPDATE consents SET granted = false, revoked_at = now()
                   WHERE org_id = $1 AND customer_id = $2 AND channel = 'whatsapp'`,
                  [cu.org_id, cu.id]
                );
              }
            }
          }
        }
      }
    }
  });

  return NextResponse.json({ ok: true });
}
