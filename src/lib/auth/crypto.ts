import crypto from "node:crypto";

export function generateRandomToken(byteLength = 32): string {
  return crypto.randomBytes(byteLength).toString("base64url");
}

export function hashToken(token: string): string {
  return crypto.createHash("sha256").update(token).digest("hex");
}

export function hashPin(pin: string, existingSalt?: string): {
  hash: string;
  salt: string;
} {
  if (!/^\d{6}$/.test(pin)) {
    throw new Error("PIN must be exactly 6 digits");
  }
  const salt = existingSalt ?? crypto.randomBytes(16).toString("hex");
  const derived = crypto.scryptSync(pin, salt, 32).toString("hex");
  return { hash: derived, salt };
}

export function verifyPin(pin: string, storedHash: string, salt: string): boolean {
  if (!/^\d{6}$/.test(pin)) return false;
  const { hash } = hashPin(pin, salt);
  const a = Buffer.from(hash, "hex");
  const b = Buffer.from(storedHash, "hex");
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

export function signWebhookPayload(secret: string, rawBody: string): string {
  return crypto.createHmac("sha256", secret).update(rawBody).digest("hex");
}

export function verifyHmacSignature(
  secret: string,
  rawBody: string,
  providedSignature: string | null | undefined
): boolean {
  if (!providedSignature || !secret) return false;
  const clean = providedSignature.replace(/^sha256=/, "").trim();
  const expected = signWebhookPayload(secret, rawBody);
  try {
    const a = Buffer.from(clean, "hex");
    const b = Buffer.from(expected, "hex");
    if (a.length !== b.length || a.length === 0) return false;
    return crypto.timingSafeEqual(a, b);
  } catch {
    return false;
  }
}

export function safeTokenEquals(a: string, b: string): boolean {
  const bufA = Buffer.from(a);
  const bufB = Buffer.from(b);
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}
