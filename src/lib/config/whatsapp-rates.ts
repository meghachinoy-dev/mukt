export interface WhatsAppRateCard {
  effectiveDate: string;
  currency: "INR";
  market: "India";
  /** Prices per delivered message in INR, excluding 18% GST. */
  utilityInr: number;
  marketingInr: number;
  authenticationInr: number;
  serviceInr: number;
  /** Monthly free service message allowance per business phone number (since Oct 1, 2026). */
  freeServiceMessagesPerMonth: number;
  /** Utility templates inside an open 24h customer service window are charged since Oct 1, 2026. */
  utilityChargedInServiceWindow: boolean;
  sourceNote: string;
}

/**
 * Meta WhatsApp Business Platform India INR list rates, checked against
 * developers.facebook.com pricing updates effective 1 October 2026.
 * Editable per organization in Settings -> WhatsApp.
 */
export const DEFAULT_WHATSAPP_RATE_CARD: WhatsAppRateCard = {
  effectiveDate: "2026-10-01",
  currency: "INR",
  market: "India",
  utilityInr: 0.115,
  marketingInr: 0.8631,
  authenticationInr: 0.115,
  serviceInr: 0.115,
  freeServiceMessagesPerMonth: 1000,
  utilityChargedInServiceWindow: true,
  sourceNote:
    "Meta INR rate card effective 1 Oct 2026 (ex-18% GST). Utility templates in open 24h windows became chargeable on 1 Oct 2026.",
};

export function estimateMessageCostInr(
  category: "utility" | "marketing" | "authentication" | "service",
  card: WhatsAppRateCard = DEFAULT_WHATSAPP_RATE_CARD,
  deliveredServiceCountThisMonth = 0
): number {
  if (category === "marketing") return card.marketingInr;
  if (category === "authentication") return card.authenticationInr;
  if (category === "service") {
    return deliveredServiceCountThisMonth < card.freeServiceMessagesPerMonth
      ? 0
      : card.serviceInr;
  }
  return card.utilityInr;
}
