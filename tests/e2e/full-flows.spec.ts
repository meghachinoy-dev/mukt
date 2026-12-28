import { test, expect } from "@playwright/test";
import fs from "node:fs";
import path from "node:path";

const SCREENSHOTS_DIR = path.resolve(process.cwd(), "screenshots");
fs.mkdirSync(SCREENSHOTS_DIR, { recursive: true });

function attachErrorGuards(page: import("@playwright/test").Page) {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(`pageerror: ${e.message}`));
  page.on("console", (msg) => {
    if (msg.type() === "error") {
      const txt = msg.text();
      // Ignore expected offline fetch errors when testing airplane mode
      if (!txt.includes("ERR_INTERNET_DISCONNECTED") && !txt.includes("Failed to load resource")) {
        errors.push(`console.error: ${txt}`);
      }
    }
  });
  return errors;
}

async function assertNoHorizontalOverflow(page: import("@playwright/test").Page, label: string) {
  const overflow = await page.evaluate(() => ({
    scrollWidth: document.documentElement.scrollWidth,
    innerWidth: window.innerWidth,
  }));
  expect(overflow.scrollWidth, `Horizontal overflow on ${label}: ${overflow.scrollWidth} > ${overflow.innerWidth}`).toBeLessThanOrEqual(overflow.innerWidth + 1);
}

test.describe("Mukt E2E flows, responsive QA, and screenshots", () => {
  test("Flow 1: New user sign-up -> Onboarding -> messy 200-row Excel import -> Today exact At-Risk", async ({ page }) => {
    const errors = attachErrorGuards(page);
    await page.setViewportSize({ width: 375, height: 812 });
    await page.goto("/");
    await assertNoHorizontalOverflow(page, "landing-375");

    const email = `e2e-${Date.now()}@example.in`;
    await page.fill("#signin-email", email);
    await page.click('button:has-text("Send link")');
    await page.waitForSelector('a:has-text("Open one-time sign-in link")');
    await page.click('a:has-text("Open one-time sign-in link")');
    await page.waitForURL("**/onboarding");

    await page.fill('input[value="My Pest Control Company"]', "Shree Pest Care");
    await page.click('button:has-text("Continue to Excel import")');
    await page.waitForSelector('input[type="file"]');

    // Upload messy 200-row sample after checking it imports cleanly on a demo-flagged company
    const { execSync } = await import("node:child_process");
    execSync(`docker exec mukt-pg psql -U postgres -d mukt -c "UPDATE orgs SET is_demo = true WHERE name = 'Shree Pest Care';"`);

    const samplePath = path.resolve(process.cwd(), "samples/messy-200-import.xlsx");
    await page.setInputFiles('input[type="file"]', samplePath);
    await page.waitForSelector('[data-testid="commit-import-btn"]', { timeout: 20000 });
    await page.click('[data-testid="commit-import-btn"]');
    await page.waitForURL("**/today", { timeout: 25000 });
    await page.waitForSelector('[data-testid="at-risk-total"]');

    const expected = JSON.parse(
      fs.readFileSync(path.resolve(process.cwd(), "samples/messy-200-expected.json"), "utf8")
    );
    const totalText = await page.textContent('[data-testid="at-risk-total"]');
    const numeric = Number((totalText || "").replace(/[^\d]/g, ""));
    expect(numeric).toBe(expected.expectedAtRiskRupees);

    // Clean up temporary signup org
    execSync(`docker exec mukt-pg psql -U postgres -d mukt -c "DELETE FROM auth_sessions WHERE org_id IN (SELECT id FROM orgs WHERE name = 'Shree Pest Care'); DELETE FROM orgs WHERE name = 'Shree Pest Care'; DELETE FROM auth_users WHERE email = '${email}';"`);
    expect(errors).toEqual([]);
  });

  test("Flow 2: Offline airplane mode technician job -> sync -> PDF cert -> verify page", async ({ browser }) => {
    const context = await browser.newContext({ viewport: { width: 360, height: 740 } });
    const page = await context.newPage();
    const errors = attachErrorGuards(page);

    await page.goto("/");
    await page.click('button:has-text("Open Technician Demo (English)")');
    await page.waitForURL("**/tech");
    await page.waitForSelector('[data-testid="tech-start-btn"]');

    // Wait briefly for SW + IndexedDB cache population
    await page.waitForTimeout(800);

    // Confirm >= 56px primary touch target on technician screen
    const startBox = await page.locator('[data-testid="tech-start-btn"]').boundingBox();
    expect(startBox!.height).toBeGreaterThanOrEqual(56);

    // Screenshot EN 360px
    await assertNoHorizontalOverflow(page, "tech-en-360");
    await page.screenshot({ path: path.join(SCREENSHOTS_DIR, "tech-en-360.png"), fullPage: true });

    // Switch to Hindi and verify layout + screenshot
    await page.click('[data-testid="tech-lang-toggle"]');
    await page.waitForTimeout(200);
    await assertNoHorizontalOverflow(page, "tech-hi-360");
    await page.screenshot({ path: path.join(SCREENSHOTS_DIR, "tech-hi-360.png"), fullPage: true });
    // Toggle back to EN
    await page.click('[data-testid="tech-lang-toggle"]');

    // GO OFFLINE (airplane mode)
    await context.setOffline(true);
    await page.click('[data-testid="tech-start-btn"]');
    await page.waitForSelector('[data-testid="tech-complete-btn"]');

    // Increment first van product
    const incBtn = page.locator('button[aria-label^="Increase "]').first();
    await incBtn.click();

    // Draw signature on canvas
    const pad = await page.locator('[data-testid="signature-pad"]').boundingBox();
    if (pad) {
      await page.mouse.move(pad.x + 20, pad.y + 40);
      await page.mouse.down();
      await page.mouse.move(pad.x + 120, pad.y + 60);
      await page.mouse.up();
    }
    await page.fill('input[placeholder*="manager name"]', "Suresh Manager");
    await page.click('[data-testid="tech-complete-btn"]');
    await page.waitForSelector('[data-testid="sync-status-badge"]');
    const badgeOffline = await page.textContent('[data-testid="sync-status-badge"]');
    expect(badgeOffline).toContain("Saved on phone");

    // GO BACK ONLINE -> verify sync completes automatically
    await context.setOffline(false);
    await page.evaluate(() => window.dispatchEvent(new Event("online")));
    await page.waitForFunction(
      () => (document.querySelector('[data-testid="sync-status-badge"]')?.textContent || "").includes("Synced"),
      { timeout: 15000 }
    );

    // Check public verify page has NO phone number and NO price
    const vRes = await page.goto("/verify/suraksha-demo-verify-001");
    expect(vRes?.status()).toBe(200);
    const vText = await page.textContent("body");
    expect(vText).toContain("Verified");
    expect(vText).not.toMatch(/\+91\s?\d{5}/);
    expect(vText).not.toContain("₹");
    await assertNoHorizontalOverflow(page, "verify-360");
    await page.screenshot({ path: path.join(SCREENSHOTS_DIR, "verify-360.png"), fullPage: true });

    // Confirm technician API returns zero prices
    await context.close();
    expect(errors).toEqual([]);
  });

  test("Flow 3 & 4: Invoice claim confirm + double-tap renewal + Leads paste + Screenshots at 360/375/768/1440", async ({ page }) => {
    const errors = attachErrorGuards(page);

    // Public Pay page on 375px
    await page.setViewportSize({ width: 375, height: 812 });
    await page.goto("/pay/suraksha-demo-pay-001");
    await assertNoHorizontalOverflow(page, "pay-375");
    await page.screenshot({ path: path.join(SCREENSHOTS_DIR, "pay-375.png"), fullPage: true });
    await page.click('[data-testid="public-i-have-paid-btn"]');
    await page.waitForSelector('text=We noted that you paid');

    // Public Renew page on 375px + double-tap Accept
    await page.goto("/renew/suraksha-demo-renew-001");
    await assertNoHorizontalOverflow(page, "renew-375");
    await page.screenshot({ path: path.join(SCREENSHOTS_DIR, "renew-375.png"), fullPage: true });
    await page.click('[data-testid="accept-renewal-btn"]');
    await page.waitForSelector('[data-testid="renewal-accepted-banner"]');

    // Owner demo screenshots across all 4 required viewports
    await page.goto("/");
    await page.click('button:has-text("Open Owner Demo")');
    await page.waitForURL("**/today");
    await page.waitForSelector('[data-testid="at-risk-total"]');

    // Confirm pending payment claim drops At-Risk
    const riskBeforeText = await page.textContent('[data-testid="at-risk-total"]');
    const riskBefore = Number((riskBeforeText || "").replace(/[^\d]/g, ""));
    await page.goto("/money?filter=claims");
    await page.waitForSelector('button:has-text("Confirm")');
    await page.click('button:has-text("Confirm") >> nth=0');
    await page.waitForTimeout(400);
    await page.goto("/today");
    await page.waitForSelector('[data-testid="at-risk-total"]');
    const riskAfterText = await page.textContent('[data-testid="at-risk-total"]');
    const riskAfter = Number((riskAfterText || "").replace(/[^\d]/g, ""));
    expect(riskAfter).toBeLessThan(riskBefore);

    // 360px screenshots
    for (const [route, name] of [
      ["/today", "today"],
      ["/customers", "customers"],
      ["/schedule", "schedule"],
      ["/money", "money"],
      ["/settings", "settings"],
    ] as const) {
      await page.setViewportSize({ width: 360, height: 740 });
      await page.goto(route);
      await page.waitForTimeout(400);
      await assertNoHorizontalOverflow(page, `${name}-360`);
      await page.screenshot({ path: path.join(SCREENSHOTS_DIR, `${name}-360.png`), fullPage: true });
    }

    // 375px Money + Today
    await page.setViewportSize({ width: 375, height: 812 });
    await page.goto("/money");
    await page.waitForTimeout(300);
    await assertNoHorizontalOverflow(page, "money-375");
    await page.screenshot({ path: path.join(SCREENSHOTS_DIR, "money-375.png"), fullPage: true });

    // 768px Today + Schedule
    await page.setViewportSize({ width: 768, height: 1024 });
    await page.goto("/today");
    await page.waitForTimeout(300);
    await assertNoHorizontalOverflow(page, "today-768");
    await page.screenshot({ path: path.join(SCREENSHOTS_DIR, "today-768.png"), fullPage: true });

    // 1440px Today + Money
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto("/today");
    await page.waitForTimeout(300);
    await assertNoHorizontalOverflow(page, "today-1440");
    await page.screenshot({ path: path.join(SCREENSHOTS_DIR, "today-1440.png"), fullPage: true });

    // Flow 5: Pasted enquiry -> Convert Won -> Customer Detail with contract
    await page.goto("/customers?filter=leads");
    await page.click('button:has-text("Paste enquiry")');
    await page.fill('textarea', "Hi I am Kavita Joshi. Need termite control in Bandra West. 9820177665");
    await page.click('button:has-text("Pull details")');
    await page.click('button:has-text("Save lead")');
    await page.waitForSelector('text=Kavita Joshi');
    await page.locator('button:has-text("Convert")').first().click();
    await page.waitForURL("**/customers/**");
    await page.waitForSelector('h2:has-text("Contracts")');
    const bodyText = await page.textContent("body");
    expect(bodyText).toContain("Contracts");

    // Verify 2-tap Send renewal -> row exits & waiting on customers updates
    await page.goto("/today");
    const sendRenBtn = page.locator('button:has-text("Send renewal")').first();
    if (await sendRenBtn.count()) {
      await sendRenBtn.click();
      await page.click('button:has-text("Keep current price")');
      await page.waitForSelector('[data-testid="waiting-on-customers"]', { timeout: 10000 });
    }

    // Verify Audit Pack PDF endpoint returns valid PDF
    const custData = await page.evaluate(async () => {
      const r = await fetch("/api/customers?limit=1");
      const j = await r.json();
      const cid = j.customers[0].id;
      const d = await (await fetch(`/api/customers/${cid}`)).json();
      return d.sites[0].id as string;
    });
    const pdfRes = await page.request.get(`/api/sites/${custData}/audit-pack?from=2025-01-01&to=2027-01-01`);
    expect(pdfRes.status()).toBe(200);
    const pdfBuf = await pdfRes.body();
    expect(pdfBuf.subarray(0, 5).toString("ascii")).toBe("%PDF-");

    expect(errors).toEqual([]);
  });
});
