import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { withServiceContext } from "@/lib/db";
import { generateRandomToken, hashPin, hashToken, verifyPin } from "@/lib/auth/crypto";
import { attachSessionCookie, createSession, handleApiError } from "@/lib/auth/session";
import { APP_CONFIG } from "@/lib/config/app";

const bindSchema = z.object({
  inviteToken: z.string().min(10),
  pin: z.string().regex(/^\d{6}$/, "PIN must be exactly 6 digits"),
  deviceLabel: z.string().max(80).optional(),
});

const pinLoginSchema = z.object({
  deviceId: z.string().uuid(),
  deviceSecret: z.string().min(10),
  pin: z.string().regex(/^\d{6}$/, "PIN must be exactly 6 digits"),
});

/**
 * Technician redeems a single-use invite token, binds their device, and sets a 6-digit PIN.
 */
export async function POST(req: NextRequest) {
  try {
    const json = await req.json();
    if ("inviteToken" in json) {
      const body = bindSchema.parse(json);
      const tokenHash = hashToken(body.inviteToken);
      const deviceSecret = generateRandomToken(24);
      const deviceSecretHash = hashToken(deviceSecret);
      const { hash: pinHash, salt: pinSalt } = hashPin(body.pin);

      const bound = await withServiceContext(async (client) => {
        const res = await client.query<{
          id: string;
          org_id: string;
          member_id: string;
        }>(
          `UPDATE devices
           SET invite_token_hash = NULL,
               invite_expires_at = NULL,
               device_secret_hash = $2,
               pin_hash = $3,
               pin_salt = $4,
               label = COALESCE($5, label),
               failed_pin_attempts = 0,
               locked_until = NULL,
               bound_at = now(),
               last_seen_at = now()
           WHERE invite_token_hash = $1
             AND invite_expires_at > now()
             AND revoked_at IS NULL
           RETURNING id, org_id, member_id`,
          [tokenHash, deviceSecretHash, pinHash, pinSalt, body.deviceLabel ?? null]
        );
        return res.rows[0] ?? null;
      });

      if (!bound) {
        return NextResponse.json(
          { error: "This invite link has expired or was already used. Ask the owner for a new link." },
          { status: 400 }
        );
      }

      const { token, expiresAt } = await createSession({
        orgId: bound.org_id,
        memberId: bound.member_id,
        deviceId: bound.id,
        role: "technician",
      });
      const res = NextResponse.json({
        ok: true,
        deviceId: bound.id,
        deviceSecret,
        redirectTo: "/tech",
      });
      attachSessionCookie(res, token, expiresAt);
      return res;
    }

    // Returning technician PIN unlock with 5-attempt lockout
    const body = pinLoginSchema.parse(json);
    const outcome = await withServiceContext(async (client) => {
      const devRes = await client.query<{
        id: string;
        org_id: string;
        member_id: string;
        device_secret_hash: string | null;
        pin_hash: string | null;
        pin_salt: string | null;
        failed_pin_attempts: number;
        locked_until: string | null;
        revoked_at: string | null;
      }>(`SELECT * FROM devices WHERE id = $1 FOR UPDATE`, [body.deviceId]);
      const dev = devRes.rows[0];
      if (!dev || dev.revoked_at || !dev.device_secret_hash || !dev.pin_hash || !dev.pin_salt) {
        return { status: 403 as const, error: "This device is no longer active. Ask the owner for a new invite link." };
      }
      if (hashToken(body.deviceSecret) !== dev.device_secret_hash) {
        return { status: 403 as const, error: "Device verification failed." };
      }
      if (dev.locked_until && new Date(dev.locked_until).getTime() > Date.now()) {
        return { status: 429 as const, error: "Too many wrong PIN attempts. Wait 15 minutes or ask the owner to reset." };
      }
      const ok = verifyPin(body.pin, dev.pin_hash, dev.pin_salt);
      if (!ok) {
        const attempts = dev.failed_pin_attempts + 1;
        const lock =
          attempts >= APP_CONFIG.technicianPinMaxAttempts
            ? new Date(Date.now() + APP_CONFIG.technicianPinLockMinutes * 60 * 1000).toISOString()
            : null;
        await client.query(
          `UPDATE devices SET failed_pin_attempts = $2, locked_until = $3 WHERE id = $1`,
          [dev.id, attempts, lock]
        );
        return {
          status: 401 as const,
          error: lock
            ? "Too many wrong attempts. Device locked for 15 minutes."
            : `Wrong PIN. ${APP_CONFIG.technicianPinMaxAttempts - attempts} attempts left.`,
        };
      }

      await client.query(
        `UPDATE devices SET failed_pin_attempts = 0, locked_until = NULL, last_seen_at = now() WHERE id = $1`,
        [dev.id]
      );
      return {
        status: 200 as const,
        orgId: dev.org_id,
        memberId: dev.member_id,
        deviceId: dev.id,
      };
    });

    if (outcome.status !== 200) {
      return NextResponse.json({ error: outcome.error }, { status: outcome.status });
    }

    const { token, expiresAt } = await createSession({
      orgId: outcome.orgId,
      memberId: outcome.memberId,
      deviceId: outcome.deviceId,
      role: "technician",
    });
    const res = NextResponse.json({ ok: true, redirectTo: "/tech" });
    attachSessionCookie(res, token, expiresAt);
    return res;
  } catch (err) {
    return handleApiError(err);
  }
}
