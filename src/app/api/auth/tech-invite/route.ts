import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import QRCode from "qrcode";
import { withOrgContext } from "@/lib/db";
import { requireOwner, handleApiError } from "@/lib/auth/session";
import { generateRandomToken, hashToken } from "@/lib/auth/crypto";

const inviteSchema = z.object({
  memberId: z.string().uuid(),
  label: z.string().min(1).max(80).default("Technician phone"),
});

const revokeSchema = z.object({
  deviceId: z.string().uuid(),
});

/**
 * Owner creates a single-use device invite link & QR code for a technician.
 */
export async function POST(req: NextRequest) {
  try {
    const session = await requireOwner();
    const body = inviteSchema.parse(await req.json());
    const rawToken = generateRandomToken(24);
    const tokenHash = hashToken(rawToken);
    const expiresAt = new Date(Date.now() + 48 * 60 * 60 * 1000);

    const device = await withOrgContext(session, async (client) => {
      const mem = await client.query<{ id: string; name: string; role: string }>(
        `SELECT id, name, role FROM members WHERE id = $1 AND org_id = $2`,
        [body.memberId, session.orgId]
      );
      if (!mem.rows[0] || mem.rows[0].role !== "technician") {
        throw Object.assign(new Error("Technician not found."), { status: 404 });
      }
      const res = await client.query<{ id: string }>(
        `INSERT INTO devices (org_id, member_id, label, invite_token_hash, invite_expires_at)
         VALUES ($1, $2, $3, $4, $5) RETURNING id`,
        [session.orgId, body.memberId, body.label, tokenHash, expiresAt.toISOString()]
      );
      return { id: res.rows[0].id, name: mem.rows[0].name };
    });

    const baseUrl =
      process.env.APP_BASE_URL || `${req.nextUrl.protocol}//${req.nextUrl.host}`;
    const inviteUrl = `${baseUrl}/tech/invite/${encodeURIComponent(rawToken)}`;
    const qrSvg = await QRCode.toString(inviteUrl, { type: "svg", margin: 1 });

    return NextResponse.json({
      ok: true,
      deviceId: device.id,
      technicianName: device.name,
      inviteUrl,
      qrSvg,
      expiresAt: expiresAt.toISOString(),
    });
  } catch (err) {
    return handleApiError(err);
  }
}

/**
 * Owner instantly revokes a technician device. All active sessions drop immediately.
 */
export async function DELETE(req: NextRequest) {
  try {
    const session = await requireOwner();
    const body = revokeSchema.parse(await req.json());
    await withOrgContext(session, async (client) => {
      await client.query(
        `UPDATE devices SET revoked_at = now() WHERE id = $1 AND org_id = $2`,
        [body.deviceId, session.orgId]
      );
    });
    return NextResponse.json({ ok: true, revoked: true });
  } catch (err) {
    return handleApiError(err);
  }
}
