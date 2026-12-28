import { mulBpsHalfUp, roundSection170 } from "./money";

export type RoundingMode = "section_170_half_up" | "exact_paise";

export interface GstCalculationInput {
  subtotalPaise: number;
  gstRegistered: boolean;
  gstRateBps: number; // e.g., 1800 for 18%
  supplierStateCode: string; // e.g., "27" Maharashtra
  placeOfSupplyStateCode: string; // defaults to site state code
  roundingMode?: RoundingMode;
}

export interface GstCalculationResult {
  subtotalPaise: number;
  gstApplied: boolean;
  isInterState: boolean;
  cgstRateBps: number;
  sgstRateBps: number;
  igstRateBps: number;
  cgstPaise: number;
  sgstPaise: number;
  igstPaise: number;
  taxTotalPaise: number;
  rawTotalPaise: number;
  roundOffPaise: number;
  totalPaise: number;
}

/**
 * Pure GST calculator for Indian service invoices (SAC 998531 default, 18% default).
 * Unregistered businesses emit zero tax lines and zero tax amounts.
 * Intra-state splits evenly into CGST + SGST (half rate each).
 * Inter-state charges full rate as IGST.
 * Defaults to CGST Section 170 50-paise rounding to nearest rupee.
 */
export function calculateGst(input: GstCalculationInput): GstCalculationResult {
  const subtotal = Math.round(input.subtotalPaise);
  const roundingMode = input.roundingMode ?? "section_170_half_up";

  if (!input.gstRegistered || input.gstRateBps <= 0) {
    const rawTotal = subtotal;
    const rounded =
      roundingMode === "section_170_half_up"
        ? roundSection170(rawTotal)
        : { roundedPaise: rawTotal, roundOffPaise: 0 };
    return {
      subtotalPaise: subtotal,
      gstApplied: false,
      isInterState: false,
      cgstRateBps: 0,
      sgstRateBps: 0,
      igstRateBps: 0,
      cgstPaise: 0,
      sgstPaise: 0,
      igstPaise: 0,
      taxTotalPaise: 0,
      rawTotalPaise: rawTotal,
      roundOffPaise: rounded.roundOffPaise,
      totalPaise: rounded.roundedPaise,
    };
  }

  const isInterState =
    input.supplierStateCode.trim() !== input.placeOfSupplyStateCode.trim();

  let cgstRateBps = 0;
  let sgstRateBps = 0;
  let igstRateBps = 0;
  let cgstPaise = 0;
  let sgstPaise = 0;
  let igstPaise = 0;

  if (isInterState) {
    igstRateBps = input.gstRateBps;
    igstPaise = mulBpsHalfUp(subtotal, igstRateBps);
  } else {
    cgstRateBps = Math.floor(input.gstRateBps / 2);
    sgstRateBps = input.gstRateBps - cgstRateBps;
    cgstPaise = mulBpsHalfUp(subtotal, cgstRateBps);
    sgstPaise = mulBpsHalfUp(subtotal, sgstRateBps);
  }

  const taxTotalPaise = cgstPaise + sgstPaise + igstPaise;
  const rawTotalPaise = subtotal + taxTotalPaise;
  const rounded =
    roundingMode === "section_170_half_up"
      ? roundSection170(rawTotalPaise)
      : { roundedPaise: rawTotalPaise, roundOffPaise: 0 };

  return {
    subtotalPaise: subtotal,
    gstApplied: true,
    isInterState,
    cgstRateBps,
    sgstRateBps,
    igstRateBps,
    cgstPaise,
    sgstPaise,
    igstPaise,
    taxTotalPaise,
    rawTotalPaise,
    roundOffPaise: rounded.roundOffPaise,
    totalPaise: rounded.roundedPaise,
  };
}

/**
 * Computes unpaid balance after credit notes, confirmed payments, and TDS deducted.
 * Never assumes a TDS rate or prints a section number.
 */
export function computeInvoiceBalance(params: {
  totalPaise: number;
  creditNotesPaise: number;
  paidPaise: number;
  tdsPaise: number;
}): number {
  return Math.max(
    0,
    Math.round(params.totalPaise) -
      Math.round(params.creditNotesPaise) -
      Math.round(params.paidPaise) -
      Math.round(params.tdsPaise)
  );
}

/**
 * Splits a contract value into installment invoices according to payment terms.
 */
export function installmentCountForTerms(
  terms: "annual_upfront" | "semi_annual" | "quarterly" | "monthly" | "per_visit",
  visitsTotal: number
): number {
  switch (terms) {
    case "annual_upfront":
      return 1;
    case "semi_annual":
      return 2;
    case "quarterly":
      return 4;
    case "monthly":
      return 12;
    case "per_visit":
      return Math.max(1, visitsTotal);
  }
}
