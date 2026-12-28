/**
 * Whole-paise integer money utilities. Never use floats for ledger storage.
 */

export function rupeesToPaise(rupees: number | string): number {
  const cleaned =
    typeof rupees === "string" ? rupees.replace(/[₹,\s]/g, "") : String(rupees);
  const parsed = Number(cleaned);
  if (!Number.isFinite(parsed)) {
    throw new Error(`Invalid rupee amount: ${rupees}`);
  }
  return Math.round(parsed * 100);
}

export function paiseToRupees(paise: number): number {
  return paise / 100;
}

/**
 * Formats paise as Indian grouped rupees, e.g. 18450000 -> "₹1,84,500".
 * Shows paise only when non-zero (or when `showPaise` is true).
 */
export function formatInr(
  paise: number,
  options?: { showPaise?: boolean; sign?: boolean }
): string {
  const intPaise = Math.round(paise);
  const neg = intPaise < 0;
  const abs = Math.abs(intPaise);
  const wholeRupees = Math.floor(abs / 100);
  const remPaise = abs % 100;
  const showDecimals = options?.showPaise || remPaise !== 0;
  const formattedWhole = formatIndianDigits(wholeRupees);
  const prefix = neg ? "-₹" : options?.sign && intPaise > 0 ? "+₹" : "₹";
  if (showDecimals) {
    return `${prefix}${formattedWhole}.${String(remPaise).padStart(2, "0")}`;
  }
  return `${prefix}${formattedWhole}`;
}

/**
 * Formats integer rupees using the Indian lakh/crore grouping system.
 */
export function formatIndianDigits(n: number): string {
  const s = String(Math.floor(Math.abs(n)));
  if (s.length <= 3) return s;
  const lastThree = s.slice(-3);
  const rest = s.slice(0, -3);
  const groupedRest = rest.replace(/\B(?=(\d{2})+(?!\d))/g, ",");
  return `${groupedRest},${lastThree}`;
}

/**
 * Compact format for secondary labels: e.g. ₹2.4 L, ₹1.2 Cr, ₹48,000.
 */
export function formatInrCompact(paise: number): string {
  const abs = Math.abs(paise);
  const neg = paise < 0 ? "-" : "";
  const rupees = abs / 100;
  if (rupees >= 10_000_000) {
    return `${neg}₹${(rupees / 10_000_000).toFixed(rupees >= 100_000_000 ? 1 : 2).replace(/\.?0+$/, "")} Cr`;
  }
  if (rupees >= 100_000) {
    return `${neg}₹${(rupees / 100_000).toFixed(rupees >= 1_000_000 ? 1 : 2).replace(/\.?0+$/, "")} L`;
  }
  return formatInr(paise);
}

/**
 * Safe integer multiplication with percentage expressed in basis points (1% = 100 bps).
 * Uses half-up rounding for positive amounts.
 */
export function mulBpsHalfUp(paise: number, bps: number): number {
  const num = paise * bps;
  if (num >= 0) return Math.floor((num + 5000) / 10000);
  return -Math.floor((-num + 5000) / 10000);
}

/**
 * CGST Act Section 170 rounding to the nearest rupee:
 * 50 paise or more rounds up to the next rupee; less than 50 paise is dropped.
 */
export function roundSection170(paise: number): {
  roundedPaise: number;
  roundOffPaise: number;
} {
  const sign = paise < 0 ? -1 : 1;
  const abs = Math.abs(Math.round(paise));
  const rem = abs % 100;
  const base = abs - rem;
  const roundedAbs = rem >= 50 ? base + 100 : base;
  const roundedPaise = sign * roundedAbs;
  return {
    roundedPaise,
    roundOffPaise: roundedPaise - Math.round(paise),
  };
}
