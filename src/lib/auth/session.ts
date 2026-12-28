import { cookies } from "next/headers";
import { NextResponse } from "next/server";
import { serviceQuery, type AppRole } from "@/lib/db";
import { generateRandomToken, hashToken } from "./crypto";

export const SESSION_COOKIE_NAME = "mukt_session";
const SESSION_DAYS = 14;

export interface SessionInfo {
  sessionId: string;
  orgId: string;
  memberId: string;
  deviceId: string | null;
  role: AppRole;
  memberName: string;
  orgName: string;
  isDemo: boolean;
  preferredLocale: "en" | "hi";
}

export async function createSession(params: {
  orgId: string;
  memberId: string;
  role: AppRole;
  deviceId?: string | null;
}): Promise<{ token: string; expiresAt: Date }> {
  const token = generateRandomToken(32);
  const tokenHash = hashToken(token);
  const expiresAt = new Date(Date.now() + SESSION_DAYS * 24 * 60 * 60 * 1000);
  await serviceQuery(
    `INSERT INTO auth_sessions (token_hash, org_id, member_id, device_id, role, expires_at)
     VALUES ($1, $2, $3, $4, $5, $6)`,
    [tokenHash, params.orgId, params.memberId, params.deviceId ?? null, params.role, expiresAt.toISOString()]
  );
  return { token, expiresAt };
}

export function attachSessionCookie(
  res: NextResponse,
  token: string,
  expiresAt: Date
): void {
  res.cookies.set(SESSION_COOKIE_NAME, token, {
    httpOnly: true,
    sameSite: "lax",
    path: "/",
    expires: expiresAt,
    secure: process.env.NODE_ENV === "production" && process.env.APP_BASE_URL?.startsWith("https://"),
  });
}

export function clearSessionCookie(res: NextResponse): void {
  res.cookies.set(SESSION_COOKIE_NAME, "", {
    httpOnly: true,
    sameSite: "lax",
    path: "/",
    maxAge: 0,
  });
}

export async function getSessionFromToken(
  rawToken: string | undefined | null
): Promise<SessionInfo | null> {
  if (!rawToken) return null;
  const tokenHash = hashToken(rawToken);
  const res = await serviceQuery<{
    session_id: string;
    org_id: string;
    member_id: string;
    device_id: string | null;
    role: AppRole;
    member_name: string;
    org_name: string;
    is_demo: boolean;
    preferred_locale: "en" | "hi";
    device_revoked_at: string | null;
    member_active: boolean;
  }>(
    `SELECT s.id AS session_id, s.org_id, s.member_id, s.device_id, s.role,
            m.name AS member_name, m.is_active AS member_active,
            m.preferred_locale, o.name AS org_name, o.is_demo,
            d.revoked_at AS device_revoked_at
     FROM auth_sessions s
     JOIN members m ON m.id = s.member_id
     JOIN orgs o ON o.id = s.org_id
     LEFT JOIN devices d ON d.id = s.device_id
     WHERE s.token_hash = $1
       AND s.revoked_at IS NULL
       AND s.expires_at > now()`,
    [tokenHash]
  );
  const row = res.rows[0];
  if (!row) return null;
  if (!row.member_active) return null;
  if (row.device_id && row.device_revoked_at) return null;

  return {
    sessionId: row.session_id,
    orgId: row.org_id,
    memberId: row.member_id,
    deviceId: row.device_id,
    role: row.role,
    memberName: row.member_name,
    orgName: row.org_name,
    isDemo: row.is_demo,
    preferredLocale: row.preferred_locale === "hi" ? "hi" : "en",
  };
}

export async function getSession(): Promise<SessionInfo | null> {
  const store = await cookies();
  return getSessionFromToken(store.get(SESSION_COOKIE_NAME)?.value);
}

export async function revokeSessionByToken(
  rawToken: string | undefined | null
): Promise<void> {
  if (!rawToken) return;
  await serviceQuery(
    `UPDATE auth_sessions SET revoked_at = now() WHERE token_hash = $1`,
    [hashToken(rawToken)]
  );
}

export async function requireSession(): Promise<SessionInfo> {
  const session = await getSession();
  if (!session) {
    throw new AuthError("Please sign in to continue.", 401);
  }
  return session;
}

export async function requireStaff(): Promise<SessionInfo> {
  const session = await requireSession();
  if (session.role !== "owner" && session.role !== "office") {
    throw new AuthError("This action is limited to owner and office accounts.", 403);
  }
  return session;
}

export async function requireOwner(): Promise<SessionInfo> {
  const session = await requireSession();
  if (session.role !== "owner") {
    throw new AuthError("Only the owner can perform this action.", 403);
  }
  return session;
}

export class AuthError extends Error {
  status: number;
  constructor(message: string, status: number) {
    super(message);
    this.status = status;
  }
}

export function handleApiError(err: unknown): NextResponse {
  if (err instanceof AuthError) {
    return NextResponse.json({ error: err.message }, { status: err.status });
  }
  if (err && typeof err === "object" && "status" in err && typeof err.status === "number") {
    const message = err instanceof Error ? err.message : "Request failed";
    return NextResponse.json({ error: message }, { status: err.status });
  }
  if (err && typeof err === "object" && "code" in err) {
    const pgCode = String(err.code);
    if (pgCode === "22P02") {
      return NextResponse.json({ error: "Invalid identifier format." }, { status: 400 });
    }
    if (pgCode === "23505") {
      return NextResponse.json({ error: "That record already exists." }, { status: 409 });
    }
    if (pgCode === "42501") {
      return NextResponse.json({ error: "You do not have permission for this record." }, { status: 403 });
    }
  }
  const msg = err instanceof Error ? err.message : "Unexpected error";
  // Never log phone numbers, tokens, or addresses in unhandled errors
  console.error("[mukt-api-error]", msg.replace(/\+?\d{10,13}/g, "[redacted]"));
  return NextResponse.json({ error: msg }, { status: 500 });
}
