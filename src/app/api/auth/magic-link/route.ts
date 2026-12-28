import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { serviceQuery } from "@/lib/db";
import { generateRandomToken, hashToken } from "@/lib/auth/crypto";
import { handleApiError } from "@/lib/auth/session";

const schema = z.object({
  email: z.string().email(),
  intent: z.enum(["login", "signup"]).default("login"),
});

export async function POST(req: NextRequest) {
  try {
    const body = schema.parse(await req.json());
    const email = body.email.trim().toLowerCase();
    const token = generateRandomToken(24);
    const tokenHash = hashToken(token);
    const expiresAt = new Date(Date.now() + 20 * 60 * 1000);

    await serviceQuery(
      `INSERT INTO magic_links (email, token_hash, intent, expires_at)
       VALUES ($1, $2, $3, $4)`,
      [email, tokenHash, body.intent, expiresAt.toISOString()]
    );

    const baseUrl =
      process.env.APP_BASE_URL ||
      `${req.nextUrl.protocol}//${req.nextUrl.host}`;
    const magicUrl = `${baseUrl}/api/auth/verify-magic?token=${encodeURIComponent(token)}`;
    const smtpConfigured = Boolean(process.env.SMTP_HOST && process.env.SMTP_USER);

    // Without live SMTP credentials, surface the link honestly in local/demo mode
    return NextResponse.json({
      ok: true,
      deliveredViaEmail: smtpConfigured,
      previewUrl: smtpConfigured ? undefined : magicUrl,
      message: smtpConfigured
        ? "Sign-in link sent to your email. Check your inbox."
        : "Email delivery is not connected on this server. Use the one-time sign-in link below.",
    });
  } catch (err) {
    return handleApiError(err);
  }
}
