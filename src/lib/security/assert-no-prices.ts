const FORBIDDEN_TECH_KEYS = [
  /price/i,
  /balance/i,
  /paise/i,
  /rupee/i,
  /subtotal/i,
  /cgst/i,
  /sgst/i,
  /igst/i,
  /tds/i,
  /amount/i,
  /invoice/i,
  /gstin/i,
  /upi/i,
  /bank/i,
];

/**
 * Recursively asserts that no technician-facing API payload contains any
 * price, balance, tax, invoice, or payment field.
 */
export function findPriceFieldLeaks(obj: unknown, path = "$"): string[] {
  const leaks: string[] = [];
  if (obj === null || typeof obj !== "object") return leaks;
  if (Array.isArray(obj)) {
    obj.forEach((item, idx) => {
      leaks.push(...findPriceFieldLeaks(item, `${path}[${idx}]`));
    });
    return leaks;
  }
  for (const [key, val] of Object.entries(obj)) {
    if (FORBIDDEN_TECH_KEYS.some((re) => re.test(key))) {
      leaks.push(`${path}.${key}`);
    }
    leaks.push(...findPriceFieldLeaks(val, `${path}.${key}`));
  }
  return leaks;
}

export function assertNoPriceFields(payload: unknown): void {
  const leaks = findPriceFieldLeaks(payload);
  if (leaks.length > 0) {
    throw new Error(`Security check failed: technician payload leaked money fields (${leaks.join(", ")})`);
  }
}
