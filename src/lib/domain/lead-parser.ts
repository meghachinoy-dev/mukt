import { normalizeIndianPhone } from "./phone";

export interface ParsedLead {
  name: string;
  phone: string | null;
  area: string | null;
  pestType: string | null;
  city: string | null;
  email: string | null;
  rawMessage: string;
}

const PEST_KEYWORDS: { pattern: RegExp; label: string }[] = [
  { pattern: /termite|दीमक|dimak/i, label: "Termite" },
  { pattern: /cockroach|roach|कॉकरोच|तिलचट्टा/i, label: "Cockroach" },
  { pattern: /bed\s*bug|bedbug|खटमल|khatmal/i, label: "Bed Bug" },
  { pattern: /rodent|rat|mice|mouse|चूहा|चूहे/i, label: "Rodent" },
  { pattern: /mosquito|मच्छर|machhar/i, label: "Mosquito" },
  { pattern: /kitchen|restaurant|hotel|किचन|होटल|रसोई/i, label: "Commercial Kitchen" },
  { pattern: /ant|चींटी|चींटियाँ/i, label: "Ant" },
  { pattern: /lizard|छिपकली/i, label: "Lizard" },
  { pattern: /general\s*pest|सामान्य|pest\s*control/i, label: "General Pest" },
];

const KNOWN_AREAS = [
  "Andheri West", "Andheri East", "Andheri", "Bandra West", "Bandra East", "Bandra",
  "Powai", "Thane West", "Thane", "Dadar", "Borivali", "Malad", "Ghatkopar",
  "Chembur", "Worli", "Lower Parel", "Vashi", "Kharghar", "Colaba", "Kurla",
  "Goregaon", "Kandivali", "Santacruz", "Juhu", "Mulund", "Bhiwandi", "Pune",
  "Surat", "Bengaluru", "अंधेरी", "ठाणे", "बांद्रा", "दादर", "बोरीवली", "मलाड", "पवई",
];

/**
 * Simple deterministic rules extracting name, phone, area, and pest from a
 * pasted WhatsApp/SMS/Justdial enquiry in English or Hindi. User confirms before saving.
 */
export function parsePastedEnquiry(
  rawMessage: string,
  options?: { allowDemoPrefix?: boolean }
): ParsedLead {
  const clean = rawMessage.trim();

  // Phone extraction: find 10-13 digit phone sequences
  let phone: string | null = null;
  const phoneCandidates = clean.match(/(?:\+?91[\s\-]?)?0?[5-9]\d{2}[\s\-]?\d{3}[\s\-]?\d{4}|(?:\+?91[\s\-]?)?0?[5-9]\d{4}[\s\-]?\d{5}|\b0?[5-9]\d{9}\b/g);
  if (phoneCandidates) {
    for (const cand of phoneCandidates) {
      const p = normalizeIndianPhone(cand, { allowDemoPrefix: options?.allowDemoPrefix });
      if (p.valid && p.normalized) {
        phone = p.normalized;
        break;
      }
    }
  }

  // Email extraction
  const emailMatch = clean.match(/[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/);
  const email = emailMatch ? emailMatch[0].toLowerCase() : null;

  // Pest extraction
  let pestType: string | null = null;
  for (const kw of PEST_KEYWORDS) {
    if (kw.pattern.test(clean)) {
      pestType = kw.label;
      break;
    }
  }

  // Area extraction
  let area: string | null = null;
  const lower = clean.toLowerCase();
  for (const a of KNOWN_AREAS) {
    if (lower.includes(a.toLowerCase())) {
      area = a;
      break;
    }
  }
  if (!area) {
    const locMatch = clean.match(/(?:area|locality|location|in|at|near)\s*[:\-]?\s*([A-Za-z\u0900-\u097F][A-Za-z\u0900-\u097F\s]{2,28})(?:[,.\n]|$)/i);
    if (locMatch) area = locMatch[1].trim();
  }

  // Name extraction: look for explicit label first, otherwise first short name-like phrase
  let name = "";
  const explicitName = clean.match(/(?:name|from|नाम|caller|contact)\s*[:\-]\s*([A-Za-z\u0900-\u097F][A-Za-z\u0900-\u097F\s.]{1,40})(?:[,.\n]|$)/i);
  if (explicitName) {
    name = explicitName[1].trim();
  } else {
    const hiIntro = clean.match(/(?:i am|this is|my name is|मेरा नाम)\s+([A-Za-z\u0900-\u097F][A-Za-z\u0900-\u097F\s]{1,30})(?:\s+from|\s+in|[,.\n]|$)/i);
    if (hiIntro) {
      name = hiIntro[1].trim();
    } else {
      const firstLine = clean.split(/[\n,]+/)[0]?.trim() || "";
      if (firstLine && firstLine.length <= 36 && !/\d{5}/.test(firstLine) && !/need|want|looking|urgent/i.test(firstLine)) {
        name = firstLine;
      }
    }
  }

  return {
    name: name || "New Enquiry",
    phone,
    area,
    pestType,
    city: area === "Pune" ? "Pune" : area === "Surat" ? "Surat" : area === "Bengaluru" ? "Bengaluru" : null,
    email,
    rawMessage: clean,
  };
}

export interface IndiaMartPushPayload {
  CODE?: number;
  STATUS?: string;
  RESPONSE?: {
    UNIQUE_QUERY_ID?: string;
    QUERY_TYPE?: string;
    QUERY_TIME?: string;
    SENDER_NAME?: string;
    SENDER_MOBILE?: string;
    SENDER_MOBILE_ALT?: string;
    SENDER_EMAIL?: string;
    SUBJECT?: string;
    SENDER_COMPANY?: string;
    SENDER_ADDRESS?: string;
    SENDER_CITY?: string;
    SENDER_STATE?: string;
    SENDER_PINCODE?: string;
    SENDER_COUNTRY_ISO?: string;
    QUERY_PRODUCT_NAME?: string;
    QUERY_MESSAGE?: string;
    QUERY_MCAT_NAME?: string;
    CALL_DURATION?: string;
    RECEIVER_MOBILE?: string;
  };
}

export function parseIndiaMartPushPayload(
  payload: IndiaMartPushPayload,
  options?: { allowDemoPrefix?: boolean }
): {
  externalQueryId: string;
  name: string;
  phone: string | null;
  email: string | null;
  area: string | null;
  city: string | null;
  pestType: string | null;
  rawMessage: string;
} | null {
  const r = payload?.RESPONSE;
  if (!r || !r.UNIQUE_QUERY_ID) return null;

  const phoneRaw = r.SENDER_MOBILE || r.SENDER_MOBILE_ALT || "";
  const phoneNorm = normalizeIndianPhone(phoneRaw, {
    allowDemoPrefix: options?.allowDemoPrefix,
  });
  const combinedText = [r.SUBJECT, r.QUERY_PRODUCT_NAME, r.QUERY_MCAT_NAME, r.QUERY_MESSAGE]
    .filter(Boolean)
    .join(" — ");

  let pestType: string | null = r.QUERY_PRODUCT_NAME || r.QUERY_MCAT_NAME || null;
  for (const kw of PEST_KEYWORDS) {
    if (kw.pattern.test(combinedText)) {
      pestType = kw.label;
      break;
    }
  }

  return {
    externalQueryId: String(r.UNIQUE_QUERY_ID).trim(),
    name: (r.SENDER_NAME || r.SENDER_COMPANY || "IndiaMART Buyer").trim(),
    phone: phoneNorm.valid ? phoneNorm.normalized : null,
    email: r.SENDER_EMAIL?.trim() || null,
    area: r.SENDER_ADDRESS?.trim() || r.SENDER_CITY?.trim() || null,
    city: r.SENDER_CITY?.trim() || null,
    pestType,
    rawMessage: combinedText,
  };
}
