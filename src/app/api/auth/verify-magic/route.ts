import { NextRequest, NextResponse } from "next/server";
import { withServiceContext } from "@/lib/db";
import { generateRandomToken, hashToken } from "@/lib/auth/crypto";
import { attachSessionCookie, createSession } from "@/lib/auth/session";
import { DEFAULT_WHATSAPP_RATE_CARD } from "@/lib/config/whatsapp-rates";

export async function GET(req: NextRequest) {
  const origin =
    process.env.APP_BASE_URL ||
    `${req.headers.get("x-forwarded-proto") || req.nextUrl.protocol.replace(":", "")}://${req.headers.get("x-forwarded-host") || req.headers.get("host") || req.nextUrl.host}`;
  const token = req.nextUrl.searchParams.get("token");
  if (!token) {
    return NextResponse.redirect(new URL("/?error=invalid_link", origin));
  }
  const tokenHash = hashToken(token);

  try {
    const result = await withServiceContext(async (client) => {
      const linkRes = await client.query<{
        id: string;
        email: string;
        intent: string;
      }>(
        `UPDATE magic_links
         SET used_at = now()
         WHERE token_hash = $1 AND used_at IS NULL AND expires_at > now()
         RETURNING id, email, intent`,
        [tokenHash]
      );
      const link = linkRes.rows[0];
      if (!link) return null;

      // Find or create user
      let userRes = await client.query<{ id: string; display_name: string }>(
        `SELECT id, display_name FROM auth_users WHERE email = $1`,
        [link.email]
      );
      if (!userRes.rows[0]) {
        const displayName = link.email.split("@")[0].replace(/[._-]+/g, " ");
        userRes = await client.query(
          `INSERT INTO auth_users (email, display_name) VALUES ($1, $2) RETURNING id, display_name`,
          [link.email, displayName]
        );
      }
      const userId = userRes.rows[0].id;

      // Check existing membership
      const memRes = await client.query<{
        id: string;
        org_id: string;
        role: "owner" | "office" | "technician";
        onboarding_completed_at: string | null;
      }>(
        `SELECT m.id, m.org_id, m.role, o.onboarding_completed_at
         FROM members m
         JOIN orgs o ON o.id = m.org_id
         WHERE m.user_id = $1 AND m.is_active = true
         ORDER BY m.created_at ASC
         LIMIT 1`,
        [userId]
      );

      if (memRes.rows[0]) {
        return {
          orgId: memRes.rows[0].org_id,
          memberId: memRes.rows[0].id,
          role: memRes.rows[0].role,
          redirectTo:
            memRes.rows[0].role === "technician"
              ? "/tech"
              : memRes.rows[0].onboarding_completed_at
                ? "/today"
                : "/onboarding",
        };
      }

      // First-time sign-up creates a fresh company (not demo)
      const slug = `org-${generateRandomToken(6).toLowerCase().replace(/[^a-z0-9]/g, "")}`;
      const orgRes = await client.query<{ id: string }>(
        `INSERT INTO orgs (name, slug, email, is_demo)
         VALUES ($1, $2, $3, false) RETURNING id`,
        ["My Pest Control Company", slug, link.email]
      );
      const orgId = orgRes.rows[0].id;
      await client.query(
        `INSERT INTO org_billing_settings (org_id, invoice_prefix, whatsapp_provider, whatsapp_rate_card, generic_webhook_secret, enquiry_form_token)
         VALUES ($1, 'INV', 'wa_me', $2::jsonb, $3, $4)`,
        [
          orgId,
          JSON.stringify(DEFAULT_WHATSAPP_RATE_CARD),
          generateRandomToken(20),
          generateRandomToken(16),
        ]
      );

      // Seed default 7 templates for the new org
      const defaultTpls = [
        ["general_quarterly", "General Pest (Quarterly)", "सामान्य पेस्ट कंट्रोल (तिमाही)", 12, 4, null, 3, 800000],
        ["cockroach_gel", "Cockroach Gel", "कॉकरोच जेल उपचार", 12, 4, null, 3, 450000],
        ["termite_warranty", "Termite (Multi-Year Warranty)", "दीमक रोकथाम (बहु-वर्षीय वारंटी)", 36, 3, null, 36, 2800000],
        ["bed_bug_followup", "Bed Bug (With Follow-Up)", "खटमल नियंत्रण (फॉलो-अप सहित)", 3, 2, 15, 2, 650000],
        ["commercial_kitchen", "Commercial Kitchen (Monthly)", "कमर्शियल किचन (मासिक)", 12, 12, null, 1, 3600000],
        ["mosquito_control", "Mosquito Control", "मच्छर नियंत्रण", 12, 12, null, 1, 1800000],
        ["rodent_control", "Rodent Control", "चूहा नियंत्रण", 12, 12, null, 1, 2400000],
      ] as const;
      for (const [code, name, nameHi, months, visits, interval, warranty, price] of defaultTpls) {
        await client.query(
          `INSERT INTO contract_templates (org_id, code, name, name_hi, default_duration_months, visits_per_year, interval_days, warranty_months, default_price_ex_gst_paise)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)`,
          [orgId, code, name, nameHi, months, visits, interval, warranty, price]
        );
      }

      const newMem = await client.query<{ id: string }>(
        `INSERT INTO members (org_id, user_id, role, name, email)
         VALUES ($1, $2, 'owner', $3, $4) RETURNING id`,
        [orgId, userId, userRes.rows[0].display_name, link.email]
      );

      return {
        orgId,
        memberId: newMem.rows[0].id,
        role: "owner" as const,
        redirectTo: "/onboarding",
      };
    });

    if (!result) {
      return NextResponse.redirect(new URL("/?error=expired_link", origin));
    }

    const { token: sessionToken, expiresAt } = await createSession({
      orgId: result.orgId,
      memberId: result.memberId,
      role: result.role,
    });
    const res = NextResponse.redirect(new URL(result.redirectTo, origin));
    attachSessionCookie(res, sessionToken, expiresAt);
    return res;
  } catch (err) {
    console.error("[verify-magic]", err instanceof Error ? err.message : "err");
    return NextResponse.redirect(new URL("/?error=auth_failed", origin));
  }
}
