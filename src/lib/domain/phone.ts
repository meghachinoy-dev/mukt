/**
 * Indian phone number normalization to `+91XXXXXXXXXX`.
 * Production companies accept Indian mobile prefixes 6–9 only.
 * Demo companies (`allowDemoPrefix: true`) also accept prefix `5` for fictional data.
 */

export interface PhoneParseResult {
  valid: boolean;
  normalized: string | null;
  reason?: string;
}

export function normalizeIndianPhone(
  raw: string | null | undefined,
  options?: { allowDemoPrefix?: boolean }
): PhoneParseResult {
  if (!raw || !raw.trim()) {
    return { valid: false, normalized: null, reason: "Phone number is empty" };
  }
  const digits = raw.replace(/\D/g, "");
  let national: string;
  if (digits.length === 10) {
    national = digits;
  } else if (digits.length === 11 && digits.startsWith("0")) {
    national = digits.slice(1);
  } else if (digits.length === 12 && digits.startsWith("91")) {
    national = digits.slice(2);
  } else if (digits.length === 13 && digits.startsWith("091")) {
    national = digits.slice(3);
  } else {
    return {
      valid: false,
      normalized: null,
      reason: `Expected 10-digit Indian mobile number, got ${digits.length} digits`,
    };
  }

  const first = national[0];
  const validStarts = options?.allowDemoPrefix
    ? ["5", "6", "7", "8", "9"]
    : ["6", "7", "8", "9"];

  if (!validStarts.includes(first)) {
    return {
      valid: false,
      normalized: null,
      reason: options?.allowDemoPrefix
        ? "Indian mobile numbers must start with 6–9 (or 5 in demo mode)"
        : "Indian mobile numbers must start with 6, 7, 8, or 9",
    };
  }

  return { valid: true, normalized: `+91${national}` };
}

/**
 * Masks phone numbers for safe diagnostic logs (never log raw phone numbers).
 */
export function redactPhone(phone: string | null | undefined): string {
  if (!phone) return "[none]";
  const digits = phone.replace(/\D/g, "");
  if (digits.length < 4) return "[redacted]";
  return `[phone:***${digits.slice(-4)}]`;
}

/**
 * Formats `+919876543210` for readable display as `+91 98765 43210`.
 */
export function formatPhoneDisplay(phone: string | null | undefined): string {
  if (!phone) return "—";
  const m = phone.match(/^\+91(\d{5})(\d{5})$/);
  if (m) return `+91 ${m[1]} ${m[2]}`;
  return phone;
}
