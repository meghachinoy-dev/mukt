export const APP_CONFIG = {
  /** Single constant for the product working name. */
  name: "Mukt",
  tagline: "Pest control CRM that finds lost money",
  taglineHi: "बकाया और नवीनीकरण बचाने वाला पेस्ट कंट्रोल ऐप",
  defaultLocale: "en" as const,
  supportedLocales: ["en", "hi"] as const,
  futureLocales: ["mr", "gu", "ta", "te", "kn"] as const,
  timeZone: "Asia/Kolkata",
  defaultSacCode: "998531",
  defaultGstRateBps: 1800, // 18.00%
  defaultRenewalReminderDays: [45, 30, 15, 7, 1, -7] as number[],
  atRiskRenewalWindowDays: 30,
  atRiskLapsedWindowDays: 30,
  maxInvoiceNumberLength: 16,
  publicLinkExpiryDays: {
    pay: 30,
    renewal_quote: 21,
    certificate_view: 90,
    enquiry_form: 365,
    certificate_verify: null, // Never expires; revocable only
  },
  technicianPinMaxAttempts: 5,
  technicianPinLockMinutes: 15,
  whatsappAllowedHoursIST: { start: 9, end: 20 },
  whatsappWeeklyCapPerCustomer: 3,
} as const;

export const INDIAN_STATES: { code: string; name: string }[] = [
  { code: "01", name: "Jammu and Kashmir" },
  { code: "02", name: "Himachal Pradesh" },
  { code: "03", name: "Punjab" },
  { code: "04", name: "Chandigarh" },
  { code: "05", name: "Uttarakhand" },
  { code: "06", name: "Haryana" },
  { code: "07", name: "Delhi" },
  { code: "08", name: "Rajasthan" },
  { code: "09", name: "Uttar Pradesh" },
  { code: "10", name: "Bihar" },
  { code: "11", name: "Sikkim" },
  { code: "12", name: "Arunachal Pradesh" },
  { code: "13", name: "Nagaland" },
  { code: "14", name: "Manipur" },
  { code: "15", name: "Mizoram" },
  { code: "16", name: "Tripura" },
  { code: "17", name: "Meghalaya" },
  { code: "18", name: "Assam" },
  { code: "19", name: "West Bengal" },
  { code: "20", name: "Jharkhand" },
  { code: "21", name: "Odisha" },
  { code: "22", name: "Chhattisgarh" },
  { code: "23", name: "Madhya Pradesh" },
  { code: "24", name: "Gujarat" },
  { code: "26", name: "Dadra and Nagar Haveli and Daman and Diu" },
  { code: "27", name: "Maharashtra" },
  { code: "29", name: "Karnataka" },
  { code: "30", name: "Goa" },
  { code: "31", name: "Lakshadweep" },
  { code: "32", name: "Kerala" },
  { code: "33", name: "Tamil Nadu" },
  { code: "34", name: "Puducherry" },
  { code: "36", name: "Telangana" },
  { code: "37", name: "Andhra Pradesh" },
  { code: "38", name: "Ladakh" },
];

export const SITE_TYPES = [
  "home",
  "housing_society",
  "restaurant",
  "hotel",
  "office",
  "warehouse",
  "hospital",
  "other",
] as const;

export type SiteType = (typeof SITE_TYPES)[number];

export const LABEL_COLOUR_CLASSES = {
  red: {
    hex: "#B91C1C",
    labelEn: "Red · Class I · Extremely Toxic",
    labelHi: "लाल · वर्ग I · अत्यंत विषैला",
  },
  yellow: {
    hex: "#B45309",
    labelEn: "Yellow · Class II · Highly Toxic",
    labelHi: "पीला · वर्ग II · उच्च विषैला",
  },
  blue: {
    hex: "#1D4ED8",
    labelEn: "Blue · Class III · Moderately Toxic",
    labelHi: "नीला · वर्ग III · मध्यम विषैला",
  },
  green: {
    hex: "#15803D",
    labelEn: "Green · Class IV · Slightly Toxic",
    labelHi: "हरा · वर्ग IV · थोड़ा विषैला",
  },
} as const;

export type LabelColourClass = keyof typeof LABEL_COLOUR_CLASSES;
