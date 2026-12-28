import { describe, it, expect } from "vitest";
import { checkWhatsAppGuardrails, WaMeProvider } from "@/lib/messaging/provider";
import { DEFAULT_WHATSAPP_RATE_CARD, estimateMessageCostInr } from "@/lib/config/whatsapp-rates";

describe("Phase 6 WhatsApp guardrails & Meta Oct 2026 INR rates", () => {
  it("records wa.me links as opened (never sent) with zero API cost", async () => {
    const p = new WaMeProvider();
    const res = await p.send({
      orgId: "org-1",
      toPhone: "+919820155101",
      body: "Reminder text",
      category: "utility",
    });
    expect(res.status).toBe("opened");
    expect(res.estimatedCostInr).toBe(0);
    expect(res.waMeUrl).toContain("https://wa.me/919820155101");
  });

  it("blocks Cloud API sends after STOP opt-out, without consent, outside 9am-8pm IST, or over weekly cap", () => {
    const noonIST = new Date("2026-12-28T06:30:00Z"); // 12:00 IST
    const lateNightIST = new Date("2026-12-28T16:30:00Z"); // 22:00 IST
    const earlyMorningIST = new Date("2026-12-28T02:30:00Z"); // 08:00 IST

    expect(
      checkWhatsAppGuardrails({
        orgId: "o",
        toPhone: "+919820155101",
        body: "hi",
        category: "utility",
        optedOut: true,
        hasConsent: true,
        now: noonIST,
      })
    ).toMatch(/STOP/i);

    expect(
      checkWhatsAppGuardrails({
        orgId: "o",
        toPhone: "+919820155101",
        body: "hi",
        category: "marketing",
        optedOut: false,
        hasConsent: false,
        now: noonIST,
      })
    ).toMatch(/consent/i);

    expect(
      checkWhatsAppGuardrails({
        orgId: "o",
        toPhone: "+919820155101",
        body: "hi",
        category: "utility",
        hasConsent: true,
        now: lateNightIST,
      })
    ).toMatch(/Outside allowed hours/i);

    expect(
      checkWhatsAppGuardrails({
        orgId: "o",
        toPhone: "+919820155101",
        body: "hi",
        category: "utility",
        hasConsent: true,
        now: earlyMorningIST,
      })
    ).toMatch(/Outside allowed hours/i);

    expect(
      checkWhatsAppGuardrails({
        orgId: "o",
        toPhone: "+919820155101",
        body: "hi",
        category: "utility",
        hasConsent: true,
        weeklySentCount: 3,
        weeklyCap: 3,
        now: noonIST,
      })
    ).toMatch(/Weekly message cap/i);

    expect(
      checkWhatsAppGuardrails({
        orgId: "o",
        toPhone: "+919820155101",
        body: "hi",
        category: "utility",
        hasConsent: true,
        weeklySentCount: 1,
        weeklyCap: 3,
        now: noonIST,
      })
    ).toBeNull();
  });

  it("matches Meta India INR rate card effective Oct 1, 2026", () => {
    expect(DEFAULT_WHATSAPP_RATE_CARD.utilityInr).toBe(0.115);
    expect(DEFAULT_WHATSAPP_RATE_CARD.marketingInr).toBe(0.8631);
    expect(estimateMessageCostInr("utility")).toBe(0.115);
    expect(estimateMessageCostInr("marketing")).toBe(0.8631);
    expect(estimateMessageCostInr("service", DEFAULT_WHATSAPP_RATE_CARD, 999)).toBe(0);
    expect(estimateMessageCostInr("service", DEFAULT_WHATSAPP_RATE_CARD, 1000)).toBe(0.115);
  });
});
