import { describe, it, expect } from "vitest";
import { hashPin, verifyPin, hashToken, verifyHmacSignature, signWebhookPayload } from "@/lib/auth/crypto";
import { normalizeIndianPhone, redactPhone } from "@/lib/domain/phone";
import { formatInr, formatInrCompact } from "@/lib/domain/money";

describe("Auth crypto, phone & money primitives", () => {
  it("hashes and verifies 6-digit PINs with scrypt and rejects wrong PINs", () => {
    const { hash, salt } = hashPin("482910");
    expect(hash).not.toBe("482910");
    expect(verifyPin("482910", hash, salt)).toBe(true);
    expect(verifyPin("482911", hash, salt)).toBe(false);
    expect(() => hashPin("12345")).toThrow();
    expect(() => hashPin("abcdef")).toThrow();
  });

  it("hashes tokens deterministically with SHA-256 and verifies HMAC webhook signatures", () => {
    expect(hashToken("abc")).toBe(hashToken("abc"));
    expect(hashToken("abc")).not.toBe(hashToken("abd"));

    const body = JSON.stringify({ event: "lead.created" });
    const sig = signWebhookPayload("my-secret", body);
    expect(verifyHmacSignature("my-secret", body, `sha256=${sig}`)).toBe(true);
    expect(verifyHmacSignature("my-secret", body, sig)).toBe(true);
    expect(verifyHmacSignature("wrong", body, sig)).toBe(false);
    expect(verifyHmacSignature("my-secret", body + " ", sig)).toBe(false);
  });

  it("normalizes Indian phone numbers to +91 and restricts 5-prefix to demo mode only", () => {
    expect(normalizeIndianPhone("098201 55102").normalized).toBe("+919820155102");
    expect(normalizeIndianPhone("+91 98201-55102").normalized).toBe("+919820155102");
    expect(normalizeIndianPhone("919820155102").normalized).toBe("+919820155102");
    expect(normalizeIndianPhone("5001010001").valid).toBe(false);
    expect(normalizeIndianPhone("5001010001", { allowDemoPrefix: true }).normalized).toBe("+915001010001");
    expect(redactPhone("+919820155102")).toBe("[phone:***5102]");
  });

  it("formats Indian rupee amounts with lakh/crore grouping", () => {
    expect(formatInr(18450000)).toBe("₹1,84,500");
    expect(formatInr(23600000)).toBe("₹2,36,000");
    expect(formatInr(4800050)).toBe("₹48,000.50");
    expect(formatInrCompact(24000000)).toBe("₹2.4 L");
    expect(formatInrCompact(1250000000)).toBe("₹1.25 Cr");
  });
});
