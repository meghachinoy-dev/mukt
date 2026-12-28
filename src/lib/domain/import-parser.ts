import * as XLSX from "xlsx";
import { parseFlexibleDate } from "./dates";
import { normalizeIndianPhone } from "./phone";
import { rupeesToPaise } from "./money";
import { SITE_TYPES, type SiteType } from "@/lib/config/app";

export type ImportFieldKey =
  | "name"
  | "phone"
  | "siteType"
  | "area"
  | "city"
  | "state"
  | "treatment"
  | "contractEndDate"
  | "contractValue"
  | "unpaidBalance"
  | "balanceDueDate";

export interface ColumnMapping {
  name?: string;
  phone?: string;
  siteType?: string;
  area?: string;
  city?: string;
  state?: string;
  treatment?: string;
  contractEndDate?: string;
  contractValue?: string;
  unpaidBalance?: string;
  balanceDueDate?: string;
}

export interface ParsedImportRow {
  rowIndex: number; // 1-based sheet row
  name: string;
  phoneRaw: string;
  phoneNormalized: string | null;
  siteType: SiteType;
  area: string;
  city: string;
  stateName: string;
  stateCode: string;
  treatment: string;
  contractEndDate: string | null;
  contractValuePaise: number;
  unpaidBalancePaise: number;
  balanceDueDate: string | null;
  errors: string[];
  isDuplicate: boolean;
  skip: boolean;
}

const HEADER_PATTERNS: Record<ImportFieldKey, RegExp[]> = {
  name: [/^(customer|party|client|society|name|grahak)/i, /name/i],
  phone: [/^(mobile|phone|contact|tel|mob)/i, /mobile|phone/i],
  siteType: [/site.?type|premises|category|property/i],
  area: [/area|locality|sector|suburb|address/i],
  city: [/city|town/i],
  state: [/state|province/i],
  treatment: [/treatment|service|plan|amc.?type|pest/i],
  contractEndDate: [/expiry|end.?dt|end.?date|renewal.?dt|valid.?till|expires/i],
  contractValue: [/amc.?amount|contract.?val|annual.?val|amount|value|rate/i],
  unpaidBalance: [/pending|unpaid|balance|overdue|outstanding|bal\b/i],
  balanceDueDate: [/bal.?due|due.?dt|due.?date|inv.?due/i],
};

const STATE_NAME_TO_CODE: Record<string, string> = {
  maharashtra: "27",
  gujarat: "24",
  karnataka: "29",
  delhi: "07",
  "tamil nadu": "33",
  telangana: "36",
  "west bengal": "19",
  rajasthan: "08",
  "uttar pradesh": "09",
  "madhya pradesh": "23",
  kerala: "32",
  goa: "30",
  haryana: "06",
  punjab: "03",
};

export function guessColumnMapping(headers: string[]): ColumnMapping {
  const mapping: ColumnMapping = {};
  const used = new Set<string>();

  const order: ImportFieldKey[] = [
    "balanceDueDate",
    "contractEndDate",
    "unpaidBalance",
    "contractValue",
    "phone",
    "siteType",
    "treatment",
    "area",
    "city",
    "state",
    "name",
  ];

  for (const field of order) {
    const patterns = HEADER_PATTERNS[field];
    for (const pat of patterns) {
      const hit = headers.find((h) => !used.has(h) && pat.test(h.trim()));
      if (hit) {
        mapping[field] = hit;
        used.add(hit);
        break;
      }
    }
  }
  return mapping;
}

export function extractSpreadsheetRows(buffer: Buffer | Uint8Array): {
  headers: string[];
  rows: Record<string, unknown>[];
} {
  const wb = XLSX.read(buffer, { type: "buffer", raw: false });
  const sheetName = wb.SheetNames[0];
  if (!sheetName) return { headers: [], rows: [] };
  const sheet = wb.Sheets[sheetName];
  const rows = XLSX.utils.sheet_to_json<Record<string, unknown>>(sheet, {
    defval: "",
  });
  const headers =
    rows.length > 0
      ? Object.keys(rows[0])
      : ((XLSX.utils.sheet_to_json<string[]>(sheet, { header: 1 })[0] as string[]) ?? []);
  return { headers, rows };
}

function normalizeSiteType(raw: string): SiteType {
  const s = raw.trim().toLowerCase().replace(/\s+/g, "_");
  if ((SITE_TYPES as readonly string[]).includes(s)) return s as SiteType;
  if (s.includes("society") || s.includes("chs") || s.includes("apt")) return "housing_society";
  if (s.includes("rest") || s.includes("cafe") || s.includes("bakery")) return "restaurant";
  if (s.includes("hotel") || s.includes("resort")) return "hotel";
  if (s.includes("ware") || s.includes("godown")) return "warehouse";
  if (s.includes("hosp") || s.includes("clinic")) return "hospital";
  if (s.includes("off") || s.includes("corp")) return "office";
  if (s.includes("home") || s.includes("flat") || s.includes("res")) return "home";
  return "other";
}

function parseMoneyCell(raw: unknown): number {
  if (raw == null || raw === "") return 0;
  const cleaned = String(raw).replace(/[₹,\sINRinr]/g, "");
  if (!cleaned) return 0;
  const n = Number(cleaned);
  if (!Number.isFinite(n) || n < 0) return -1;
  return rupeesToPaise(n);
}

export function mapAndValidateImportRows(
  rawRows: Record<string, unknown>[],
  mapping: ColumnMapping,
  options?: { allowDemoPrefix?: boolean; existingPhones?: Set<string> }
): ParsedImportRow[] {
  const seenPhones = new Set<string>(options?.existingPhones ?? []);
  const out: ParsedImportRow[] = [];

  for (let i = 0; i < rawRows.length; i++) {
    const r = rawRows[i];
    const get = (key: ImportFieldKey) => {
      const col = mapping[key];
      return col ? r[col] : "";
    };

    const name = String(get("name") ?? "").trim();
    const phoneRaw = String(get("phone") ?? "").trim();
    const errors: string[] = [];

    if (!name) errors.push("Missing customer name");
    const phoneParsed = normalizeIndianPhone(phoneRaw, {
      allowDemoPrefix: options?.allowDemoPrefix,
    });
    if (!phoneParsed.valid) errors.push(phoneParsed.reason || "Invalid phone number");

    const contractEndRaw = get("contractEndDate");
    const contractEndDate = parseFlexibleDate(contractEndRaw);
    if (contractEndRaw && String(contractEndRaw).trim() && !contractEndDate) {
      errors.push(`Unrecognised end date: ${String(contractEndRaw)}`);
    }

    const contractValuePaise = parseMoneyCell(get("contractValue"));
    if (contractValuePaise < 0) errors.push("Invalid contract value");

    const unpaidBalancePaise = parseMoneyCell(get("unpaidBalance"));
    if (unpaidBalancePaise < 0) errors.push("Invalid unpaid balance");

    const balanceDueRaw = get("balanceDueDate");
    const balanceDueDate = parseFlexibleDate(balanceDueRaw);
    if (balanceDueRaw && String(balanceDueRaw).trim() && !balanceDueDate) {
      errors.push(`Unrecognised balance due date: ${String(balanceDueRaw)}`);
    }

    const stateRaw = String(get("state") ?? "Maharashtra").trim() || "Maharashtra";
    const stateCode = STATE_NAME_TO_CODE[stateRaw.toLowerCase()] ?? "27";

    let isDuplicate = false;
    if (phoneParsed.normalized) {
      if (seenPhones.has(phoneParsed.normalized)) {
        isDuplicate = true;
      } else {
        seenPhones.add(phoneParsed.normalized);
      }
    }

    out.push({
      rowIndex: i + 1,
      name,
      phoneRaw,
      phoneNormalized: phoneParsed.normalized,
      siteType: normalizeSiteType(String(get("siteType") ?? "")),
      area: String(get("area") ?? "").trim(),
      city: String(get("city") ?? "Mumbai").trim() || "Mumbai",
      stateName: stateRaw,
      stateCode,
      treatment: String(get("treatment") ?? "General Pest (Quarterly)").trim() || "General Pest (Quarterly)",
      contractEndDate,
      contractValuePaise: Math.max(0, contractValuePaise),
      unpaidBalancePaise: Math.max(0, unpaidBalancePaise),
      balanceDueDate,
      errors,
      isDuplicate,
      skip: isDuplicate || errors.length > 0,
    });
  }

  return out;
}
