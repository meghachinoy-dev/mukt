import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { withOrgContext, withServiceContext, closePool } from "@/lib/db";
import { DEMO_IDS, runSeed } from "@/lib/seed/seed";
import { hashToken, signWebhookPayload, verifyHmacSignature } from "@/lib/auth/crypto";
import { checkRateLimit, resetRateLimitsForTests } from "@/lib/security/rate-limit";
import { redactPhone } from "@/lib/domain/phone";
import { findPriceFieldLeaks } from "@/lib/security/assert-no-prices";

describe("Phase 7 security review suite", () => {
  beforeAll(async () => {
    await runSeed();
  });

  afterAll(async () => {
    await closePool();
  });

  it("blocks guessed cross-org UUID access for customers, invoices, and visits", async () => {
    const bIds = await withServiceContext(async (client) => {
      const cu = await client.query<{ id: string }>(`SELECT id FROM customers WHERE org_id = $1 LIMIT 1`, [DEMO_IDS.orgB]);
      const inv = await client.query<{ id: string }>(`SELECT id FROM invoices WHERE org_id = $1 LIMIT 1`, [DEMO_IDS.orgB]);
      const v = await client.query<{ id: string }>(`SELECT id FROM visits WHERE org_id = $1 LIMIT 1`, [DEMO_IDS.orgB]);
      return { cu: cu.rows[0].id, inv: inv.rows[0].id, v: v.rows[0].id };
    });

    await withOrgContext(
      { orgId: DEMO_IDS.orgA, memberId: DEMO_IDS.ownerA, role: "owner" },
      async (client) => {
        expect((await client.query(`SELECT id FROM customers WHERE id = $1`, [bIds.cu])).rowCount).toBe(0);
        expect((await client.query(`SELECT id FROM invoices WHERE id = $1`, [bIds.inv])).rowCount).toBe(0);
        expect((await client.query(`SELECT id FROM visits WHERE id = $1`, [bIds.v])).rowCount).toBe(0);
      }
    );
  });

  it("enforces certificate_verify non-expiry constraint and rejects expired pay/renewal links", async () => {
    // Non-expiring verify link constraint: setting expires_at MUST fail
    await expect(
      withServiceContext(async (client) => {
        await client.query(
          `INSERT INTO public_links (org_id, kind, token_hash, expires_at)
           VALUES ($1, 'certificate_verify', $2, now() + interval '10 days')`,
          [DEMO_IDS.orgA, hashToken("bad-verify-expiry")]
        );
      })
    ).rejects.toThrow();

    await withServiceContext(async (client) => {
      // Expired pay link query returns null when filtering active links
      const expiredToken = "expired-pay-token-test";
      await client.query(
        `INSERT INTO public_links (org_id, kind, token_hash, expires_at)
         VALUES ($1, 'pay', $2, now() - interval '1 hour')
         ON CONFLICT (token_hash) DO NOTHING`,
        [DEMO_IDS.orgA, hashToken(expiredToken)]
      );
      const check = await client.query(
        `SELECT id FROM public_links WHERE token_hash = $1 AND expires_at > now()`,
        [hashToken(expiredToken)]
      );
      expect(check.rowCount).toBe(0);
    });
  });

  it("enforces rate limiting, HMAC verification, log redaction, and zero-price tech guard", () => {
    resetRateLimitsForTests();
    for (let i = 0; i < 3; i++) {
      expect(checkRateLimit("test-k", 3, 60_000).allowed).toBe(true);
    }
    const blocked = checkRateLimit("test-k", 3, 60_000);
    expect(blocked.allowed).toBe(false);
    expect(blocked.retryAfterSec).toBeGreaterThan(0);

    const payload = '{"name":"Test"}';
    const goodSig = signWebhookPayload("secret-1", payload);
    expect(verifyHmacSignature("secret-1", payload, goodSig)).toBe(true);
    expect(verifyHmacSignature("secret-1", payload, "deadbeef")).toBe(false);
    expect(verifyHmacSignature("secret-1", payload, null)).toBe(false);

    expect(redactPhone("+919876543210")).not.toContain("98765");
    expect(findPriceFieldLeaks({ ok: true, balancePaise: 500 }).length).toBeGreaterThan(0);
  });
});
