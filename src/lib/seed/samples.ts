import fs from "node:fs";
import path from "node:path";
import * as XLSX from "xlsx";
import { addDays, diffDays } from "../domain/dates";
import { normalizeIndianPhone } from "../domain/phone";
import { rupeesToPaise } from "../domain/money";

export interface SampleExpectedSummary {
  file: string;
  totalRows: number;
  uniqueCustomers: number;
  duplicateRowsSkipped: number;
  renewalsAtRiskCount: number;
  openingBalancesAtRiskCount: number;
  expectedAtRiskPaise: number;
  expectedAtRiskRupees: number;
  generatedForDate: string;
}

/**
 * Generates clean and messy 200-row Excel + CSV sample import files in `/samples/`
 * with dates relative to `today` so demos never go stale.
 */
export function generateSampleFiles(today: string): SampleExpectedSummary {
  const dir = path.resolve(process.cwd(), "samples");
  fs.mkdirSync(dir, { recursive: true });

  // Clean 10-row sample
  const cleanRows = [
    {
      "Customer Name": "Anand Residency CHS",
      Phone: "9820155101",
      "Site Type": "housing_society",
      Area: "Dadar West",
      City: "Mumbai",
      State: "Maharashtra",
      Treatment: "General Pest (Quarterly)",
      "Contract End Date": addDays(today, 12),
      "Contract Value (INR)": 36000,
      "Unpaid Balance (INR)": 0,
      "Balance Due Date": "",
    },
    {
      "Customer Name": "राजेश शर्मा",
      Phone: "098201 55102",
      "Site Type": "home",
      Area: "Malad East",
      City: "Mumbai",
      State: "Maharashtra",
      Treatment: "Cockroach Gel",
      "Contract End Date": addDays(today, 5),
      "Contract Value (INR)": 8500,
      "Unpaid Balance (INR)": 4250,
      "Balance Due Date": addDays(today, -15),
    },
    {
      "Customer Name": "Spice Courtyard Restaurant",
      Phone: "+91 98201-55103",
      "Site Type": "restaurant",
      Area: "Bandra West",
      City: "Mumbai",
      State: "Maharashtra",
      Treatment: "Commercial Kitchen (Monthly)",
      "Contract End Date": addDays(today, 20),
      "Contract Value (INR)": 48000,
      "Unpaid Balance (INR)": 12000,
      "Balance Due Date": addDays(today, -40),
    },
  ];

  const cleanWb = XLSX.utils.book_new();
  const cleanWs = XLSX.utils.json_to_sheet(cleanRows);
  XLSX.utils.book_append_sheet(cleanWb, cleanWs, "Customers");
  XLSX.writeFile(cleanWb, path.join(dir, "clean-import.xlsx"));
  fs.writeFileSync(path.join(dir, "clean-import.csv"), XLSX.utils.sheet_to_csv(cleanWs));

  // Messy 200-row sample with mixed DD/MM/YYYY & ISO dates, spaced phones, leading 0s, Hindi names, duplicates
  const firstNames = [
    "Rajesh", "Priya", "Suresh", "Meena", "Amit", "Neha", "Vikas", "Sunita",
    "रमेश", "कमलेश", "अनीता", "संजय", "Farhan", "Kavita", "Deepak", "Pooja",
    "Kiran", "Rohan", "Nikhil", "Ashok",
  ];
  const lastNames = [
    "Patel", "Deshmukh", "Kulkarni", "शर्मा", "Verma", "Nair", "Mehta", "Joshi",
    "Gupta", "Singh", "Sawant", "Pawar", "Khan", "Shetty", "Iyer", "Chavan",
  ];
  const areas = [
    "Andheri West", "Bandra East", "Powai", "Thane West", "Dadar", "Borivali",
    "Ghatkopar", "Vashi", "Kharghar", "Lower Parel", "Worli", "Chembur",
  ];
  const siteTypes = [
    "home", "housing_society", "restaurant", "hotel", "office", "warehouse", "hospital",
  ];
  const treatments = [
    "General Pest (Quarterly)",
    "Cockroach Gel",
    "Commercial Kitchen (Monthly)",
    "Termite Warranty",
    "Rodent Control",
    "Mosquito Control",
  ];

  const dmy = (iso: string) => {
    const [y, m, d] = iso.split("-");
    return `${d}/${m}/${y}`;
  };

  const messyRows: Record<string, string | number>[] = [];
  const seenPhones = new Set<string>();
  let renewalsAtRiskCount = 0;
  let openingBalancesAtRiskCount = 0;
  let expectedAtRiskPaise = 0;
  let duplicateRowsSkipped = 0;

  for (let i = 0; i < 200; i++) {
    // Rows 185..199 deliberately duplicate earlier phone numbers to exercise duplicate handling
    const isDup = i >= 185;
    const srcIdx = isDup ? i - 185 : i;
    const rawNum = `5${String(100000000 + srcIdx * 37).slice(0, 9)}`;
    const phoneDisplay =
      i % 4 === 0
        ? `0${rawNum.slice(0, 5)} ${rawNum.slice(5)}`
        : i % 4 === 1
          ? `+91 ${rawNum.slice(0, 3)}-${rawNum.slice(3, 6)}-${rawNum.slice(6)}`
          : i % 4 === 2
            ? rawNum
            : `91 ${rawNum}`;

    const name = `${firstNames[srcIdx % firstNames.length]} ${lastNames[(srcIdx * 3) % lastNames.length]}${srcIdx % 7 === 0 ? " CHS" : ""}`;

    // Deterministic end dates: ~25 inside [-30, 30] window, rest outside
    let endOffset: number;
    if (srcIdx < 15) endOffset = 2 + (srcIdx * 2); // 2..30 days left (at risk)
    else if (srcIdx < 22) endOffset = -((srcIdx - 14) * 3); // -3..-21 lapsed (at risk)
    else if (srcIdx < 30) endOffset = -45 - (srcIdx % 10); // >30 days lapsed (NOT at risk)
    else endOffset = 40 + ((srcIdx * 7) % 240); // >30 days left (NOT at risk)

    const endDateIso = addDays(today, endOffset);
    const contractValueInr = (srcIdx % 7 === 0 ? 32000 : 6000 + (srcIdx % 10) * 1500);

    // Unpaid opening balances on ~20 unique rows (some overdue, some not due)
    let unpaidInr = 0;
    let dueDateIso = "";
    if (srcIdx % 9 === 1 && srcIdx < 185) {
      unpaidInr = 2500 + (srcIdx % 5) * 1200;
      const dueOffset = srcIdx % 2 === 0 ? -(10 + (srcIdx % 75)) : 12;
      dueDateIso = addDays(today, dueOffset);
    }

    const norm = normalizeIndianPhone(phoneDisplay, { allowDemoPrefix: true });
    if (norm.valid && norm.normalized && seenPhones.has(norm.normalized)) {
      duplicateRowsSkipped++;
    } else if (norm.valid && norm.normalized) {
      seenPhones.add(norm.normalized);
      const dEnd = diffDays(today, endDateIso);
      if (dEnd >= -30 && dEnd <= 30) {
        renewalsAtRiskCount++;
        expectedAtRiskPaise += rupeesToPaise(contractValueInr);
      }
      if (unpaidInr > 0 && dueDateIso && diffDays(dueDateIso, today) > 0) {
        openingBalancesAtRiskCount++;
        expectedAtRiskPaise += rupeesToPaise(unpaidInr);
      }
    }

    messyRows.push({
      "Party Name": name,
      "Mobile No": phoneDisplay,
      "Premises Type": siteTypes[srcIdx % siteTypes.length],
      Locality: areas[srcIdx % areas.length],
      City: srcIdx % 25 === 0 ? "Pune" : "Mumbai",
      State: srcIdx % 33 === 0 ? "Gujarat" : "Maharashtra",
      "Service Plan": treatments[srcIdx % treatments.length],
      "Expiry Dt": i % 2 === 0 ? dmy(endDateIso) : endDateIso,
      "AMC Amount": i % 5 === 0 ? `₹${contractValueInr.toLocaleString("en-IN")}` : contractValueInr,
      "Pending Bal": unpaidInr > 0 ? unpaidInr : "",
      "Bal Due Dt": dueDateIso ? (i % 3 === 0 ? dmy(dueDateIso) : dueDateIso) : "",
    });
  }

  const messyWb = XLSX.utils.book_new();
  const messyWs = XLSX.utils.json_to_sheet(messyRows);
  XLSX.utils.book_append_sheet(messyWb, messyWs, "AMC_Sheet_2026");
  XLSX.writeFile(messyWb, path.join(dir, "messy-200-import.xlsx"));
  fs.writeFileSync(path.join(dir, "messy-200-import.csv"), XLSX.utils.sheet_to_csv(messyWs));

  const summary: SampleExpectedSummary = {
    file: "samples/messy-200-import.xlsx",
    totalRows: messyRows.length,
    uniqueCustomers: seenPhones.size,
    duplicateRowsSkipped,
    renewalsAtRiskCount,
    openingBalancesAtRiskCount,
    expectedAtRiskPaise,
    expectedAtRiskRupees: expectedAtRiskPaise / 100,
    generatedForDate: today,
  };
  fs.writeFileSync(
    path.join(dir, "messy-200-expected.json"),
    JSON.stringify(summary, null, 2) + "\n"
  );
  return summary;
}
