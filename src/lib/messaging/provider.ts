import { currentHourIST } from "@/lib/domain/dates";
import {
  DEFAULT_WHATSAPP_RATE_CARD,
  estimateMessageCostInr,
  type WhatsAppRateCard,
} from "@/lib/config/whatsapp-rates";
import { APP_CONFIG } from "@/lib/config/app";
import { redactPhone } from "@/lib/domain/phone";

export type MessageCategory = "utility" | "marketing" | "authentication" | "service";
export type MessageChannel = "wa_me" | "cloud_api" | "fake";

export interface SendMessageInput {
  orgId: string;
  toPhone: string;
  body: string;
  category: MessageCategory;
  templateName?: string;
  language?: "en" | "hi";
  templateParams?: string[];
  eventKey?: string;
  optedOut?: boolean;
  hasConsent?: boolean;
  weeklySentCount?: number;
  weeklyCap?: number;
  now?: Date;
  deliveredServiceCountThisMonth?: number;
  rateCard?: WhatsAppRateCard;
  isDemo?: boolean;
}

export interface SendMessageResult {
  channel: MessageChannel;
  status: "opened" | "sent" | "delivered" | "blocked" | "failed";
  waMeUrl?: string;
  providerMessageId?: string;
  estimatedCostInr: number;
  blockedReason?: string;
}

export interface MessageProvider {
  readonly channel: MessageChannel;
  send(input: SendMessageInput): Promise<SendMessageResult>;
}

/**
 * Pure compliance guard enforced before automated Cloud API sends:
 * - Honours STOP opt-out
 * - Requires recorded consent for that category
 * - Restricts automated sends to 09:00–20:00 IST
 * - Caps weekly messages per customer
 */
export function checkWhatsAppGuardrails(input: SendMessageInput): string | null {
  if (input.optedOut) return "Customer opted out (STOP received).";
  if (input.hasConsent === false) return `Missing WhatsApp consent for ${input.category} messages.`;
  const hour = currentHourIST(input.now ?? new Date());
  if (
    hour < APP_CONFIG.whatsappAllowedHoursIST.start ||
    hour >= APP_CONFIG.whatsappAllowedHoursIST.end
  ) {
    return `Outside allowed hours (${APP_CONFIG.whatsappAllowedHoursIST.start}:00–${APP_CONFIG.whatsappAllowedHoursIST.end}:00 IST).`;
  }
  const cap = input.weeklyCap ?? APP_CONFIG.whatsappWeeklyCapPerCustomer;
  if ((input.weeklySentCount ?? 0) >= cap) {
    return `Weekly message cap (${cap}) already reached for this customer.`;
  }
  return null;
}

export function buildWaMeUrl(phone: string, text: string): string {
  const digits = phone.replace(/\D/g, "");
  return `https://wa.me/${digits}?text=${encodeURIComponent(text)}`;
}

/** Level 1 default: opens WhatsApp app via wa.me. Never claims "sent" — records "opened". */
export class WaMeProvider implements MessageProvider {
  readonly channel = "wa_me" as const;

  async send(input: SendMessageInput): Promise<SendMessageResult> {
    if (input.optedOut) {
      return {
        channel: "wa_me",
        status: "blocked",
        estimatedCostInr: 0,
        blockedReason: "Customer opted out (STOP received).",
      };
    }
    return {
      channel: "wa_me",
      status: "opened",
      waMeUrl: buildWaMeUrl(input.toPhone, input.body),
      estimatedCostInr: 0,
    };
  }
}

/** Level 2 optional: Official Meta WhatsApp Cloud API. */
export class CloudApiProvider implements MessageProvider {
  readonly channel = "cloud_api" as const;
  private readonly phoneNumberId: string;
  private readonly accessToken: string;
  private readonly apiVersion: string;
  private readonly fetchImpl: typeof fetch;

  constructor(opts?: {
    phoneNumberId?: string;
    accessToken?: string;
    apiVersion?: string;
    fetchImpl?: typeof fetch;
  }) {
    this.phoneNumberId = opts?.phoneNumberId ?? process.env.WHATSAPP_PHONE_NUMBER_ID ?? "";
    this.accessToken = opts?.accessToken ?? process.env.WHATSAPP_ACCESS_TOKEN ?? "";
    this.apiVersion = opts?.apiVersion ?? process.env.WHATSAPP_CLOUD_API_VERSION ?? "v22.0";
    this.fetchImpl = opts?.fetchImpl ?? fetch;
  }

  isConfigured(): boolean {
    return Boolean(this.phoneNumberId && this.accessToken);
  }

  async send(input: SendMessageInput): Promise<SendMessageResult> {
    const blocked = checkWhatsAppGuardrails(input);
    if (blocked) {
      return {
        channel: "cloud_api",
        status: "blocked",
        estimatedCostInr: 0,
        blockedReason: blocked,
      };
    }
    if (!this.isConfigured()) {
      return {
        channel: "cloud_api",
        status: "failed",
        estimatedCostInr: 0,
        blockedReason: "WhatsApp Cloud API credentials are not configured.",
      };
    }

    const toDigits = input.toPhone.replace(/\D/g, "");
    const payload = input.templateName
      ? {
          messaging_product: "whatsapp",
          to: toDigits,
          type: "template",
          template: {
            name: input.templateName,
            language: { code: input.language === "hi" ? "hi" : "en" },
            components: input.templateParams?.length
              ? [
                  {
                    type: "body",
                    parameters: input.templateParams.map((text) => ({
                      type: "text",
                      text,
                    })),
                  },
                ]
              : [],
          },
        }
      : {
          messaging_product: "whatsapp",
          to: toDigits,
          type: "text",
          text: { body: input.body },
        };

    const res = await this.fetchImpl(
      `https://graph.facebook.com/${this.apiVersion}/${this.phoneNumberId}/messages`,
      {
        method: "POST",
        headers: {
          Authorization: `Bearer ${this.accessToken}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify(payload),
      }
    );

    if (!res.ok) {
      const errText = await res.text().catch(() => "Unknown error");
      console.error("[whatsapp-cloud-api]", res.status, redactPhone(input.toPhone));
      return {
        channel: "cloud_api",
        status: "failed",
        estimatedCostInr: 0,
        blockedReason: `Meta API returned ${res.status}: ${errText.slice(0, 120)}`,
      };
    }

    const data = (await res.json()) as { messages?: { id?: string }[] };
    const cost = estimateMessageCostInr(
      input.category,
      input.rateCard ?? DEFAULT_WHATSAPP_RATE_CARD,
      input.deliveredServiceCountThisMonth ?? 0
    );
    return {
      channel: "cloud_api",
      status: "sent",
      providerMessageId: data.messages?.[0]?.id ?? `wamid-${Date.now()}`,
      estimatedCostInr: cost,
    };
  }
}

/** Demo-mode provider: never contacts Meta or any real phone number. */
export class FakeProvider implements MessageProvider {
  readonly channel = "fake" as const;

  async send(input: SendMessageInput): Promise<SendMessageResult> {
    if (input.optedOut) {
      return {
        channel: "fake",
        status: "blocked",
        estimatedCostInr: 0,
        blockedReason: "Customer opted out (STOP received).",
      };
    }
    return {
      channel: "fake",
      status: "sent",
      waMeUrl: undefined,
      providerMessageId: `demo-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
      estimatedCostInr: estimateMessageCostInr(
        input.category,
        input.rateCard ?? DEFAULT_WHATSAPP_RATE_CARD,
        input.deliveredServiceCountThisMonth ?? 0
      ),
    };
  }
}

export function getMessageProvider(
  configured: MessageChannel,
  isDemo: boolean
): MessageProvider {
  // Demo mode always uses FakeProvider so no real messages are ever sent
  if (isDemo) return new FakeProvider();
  if (configured === "cloud_api") {
    const cloud = new CloudApiProvider();
    if (cloud.isConfigured()) return cloud;
  }
  if (configured === "fake") return new FakeProvider();
  return new WaMeProvider();
}
