import { test, expect } from "@playwright/test";
import crypto from "node:crypto";
import { withServiceContext, closePool } from "../../src/lib/db";

test.describe("Performance benchmarks (throttled mid-range Android + 10k customers)", () => {
  test.afterAll(async () => {
    await closePool();
  });

  test("Today loads usable < 2.5s and taps respond < 100ms on throttled Android profile; 10k search < 200ms", async ({ page }) => {
    // Sign in as owner first
    await page.goto("/");
    await page.click('button:has-text("Open Owner Demo")');
    await page.waitForURL("**/today");

    // Apply mid-range Android CDP throttling (4x CPU slowdown, 1.6 Mbps down / 750 Kbps up / 150ms RTT)
    const cdp = await page.context().newCDPSession(page);
    await cdp.send("Emulation.setCPUThrottlingRate", { rate: 4 });
    await cdp.send("Network.enable");
    await cdp.send("Network.emulateNetworkConditions", {
      offline: false,
      downloadThroughput: (1.6 * 1024 * 1024) / 8,
      uploadThroughput: (750 * 1024) / 8,
      latency: 150,
    });

    await page.setViewportSize({ width: 375, height: 812 });
    const t0 = Date.now();
    await page.goto("/today", { waitUntil: "domcontentloaded" });
    await page.waitForSelector('[data-testid="at-risk-total"]');
    const loadMs = Date.now() - t0;

    // Measure true in-page tap-to-modal response time
    const tapMs = await page.evaluate(async () => {
      return new Promise<number>((resolve) => {
        const btn = document.querySelector('[data-testid="at-risk-total"]') as HTMLElement;
        const start = performance.now();
        const obs = new MutationObserver(() => {
          if (document.querySelector('[role="dialog"]')) {
            const elapsed = performance.now() - start;
            obs.disconnect();
            resolve(Math.round(elapsed));
          }
        });
        obs.observe(document.body, { childList: true, subtree: true });
        btn.click();
      });
    });

    console.log(`[perf] throttled Android /today usable: ${loadMs} ms; tap response: ${tapMs} ms`);
    await cdp.send("Emulation.setCPUThrottlingRate", { rate: 1 });
    await cdp.send("Network.emulateNetworkConditions", {
      offline: false,
      downloadThroughput: -1,
      uploadThroughput: -1,
      latency: 0,
    });

    expect(loadMs).toBeLessThan(2500);
    expect(tapMs).toBeLessThan(100);

    // 10,000-customer search benchmark in isolated temp org (cleaned up immediately)
    const benchOrgId = crypto.randomUUID();
    const benchMemberId = crypto.randomUUID();
    try {
      await withServiceContext(async (client) => {
        await client.query(
          `INSERT INTO orgs (id, name, slug, is_demo) VALUES ($1, 'Bench Org', $2, true)`,
          [benchOrgId, `bench-${benchOrgId.slice(0, 8)}`]
        );
        await client.query(
          `INSERT INTO members (id, org_id, role, name) VALUES ($1, $2, 'owner', 'Bench Owner')`,
          [benchMemberId, benchOrgId]
        );
        await client.query(
          `INSERT INTO customers (org_id, name, phone)
           SELECT $1,
                  CASE WHEN g = 7777 THEN 'Needle Residency Powai' ELSE 'Customer ' || g || ' Society' END,
                  '+915' || lpad(g::text, 9, '0')
           FROM generate_series(1, 10000) AS g`,
          [benchOrgId]
        );
      });

      const searchMs = await withServiceContext(async (client) => {
        const s0 = performance.now();
        const r = await client.query(
          `SELECT id, name, phone FROM customers
           WHERE org_id = $1 AND (lower(name) LIKE $2 OR phone LIKE $2)
           ORDER BY name ASC LIMIT 50`,
          [benchOrgId, "%needle residency%"]
        );
        const dt = performance.now() - s0;
        expect(r.rowCount).toBe(1);
        return Math.round(dt);
      });

      console.log(`[perf] 10,000-customer search query latency: ${searchMs} ms`);
      expect(searchMs).toBeLessThan(200);
    } finally {
      await withServiceContext(async (client) => {
        await client.query(`DELETE FROM orgs WHERE id = $1`, [benchOrgId]);
      });
    }
  });
});
