import { describe, it, expect } from "vitest";
import fs from "node:fs";
import path from "node:path";
import {
  extractSpreadsheetRows,
  guessColumnMapping,
  mapAndValidateImportRows,
} from "@/lib/domain/import-parser";
import { diffDays } from "@/lib/domain/dates";
import { generateSampleFiles } from "@/lib/seed/samples";
import { todayIST } from "@/lib/domain/dates";

describe("Phase 2 messy 200-row Excel import", () => {
  it("guesses columns, normalizes spaced/0-prefix phones, parses DD/MM/YYYY and Hindi names, and matches expected At-Risk total", () => {
    const today = todayIST();
    const expected = generateSampleFiles(today);
    const xlsxBuf = fs.readFileSync(
      path.resolve(process.cwd(), "samples/messy-200-import.xlsx")
    );
    const { headers, rows } = extractSpreadsheetRows(xlsxBuf);
    expect(rows.length).toBe(200);

    const mapping = guessColumnMapping(headers);
    expect(mapping.name).toBe("Party Name");
    expect(mapping.phone).toBe("Mobile No");
    expect(mapping.contractEndDate).toBe("Expiry Dt");
    expect(mapping.contractValue).toBe("AMC Amount");
    expect(mapping.unpaidBalance).toBe("Pending Bal");
    expect(mapping.balanceDueDate).toBe("Bal Due Dt");

    const parsed = mapAndValidateImportRows(rows, mapping, {
      allowDemoPrefix: true,
    });
    const accepted = parsed.filter((r) => !r.skip);
    const dups = parsed.filter((r) => r.isDuplicate);
    expect(dups.length).toBe(expected.duplicateRowsSkipped);
    expect(accepted.length).toBe(expected.uniqueCustomers);

    // Ensure Hindi names survive intact
    expect(accepted.some((r) => /[\u0900-\u097F]/.test(r.name))).toBe(true);

    // Verify At-Risk total matches expected JSON to the exact paisa
    let computedAtRisk = 0;
    for (const r of accepted) {
      if (r.contractEndDate) {
        const dEnd = diffDays(today, r.contractEndDate);
        if (dEnd >= -30 && dEnd <= 30) {
          computedAtRisk += r.contractValuePaise;
        }
      }
      if (r.unpaidBalancePaise > 0 && r.balanceDueDate && diffDays(r.balanceDueDate, today) > 0) {
        computedAtRisk += r.unpaidBalancePaise;
      }
    }
    expect(computedAtRisk).toBe(expected.expectedAtRiskPaise);
  });
});
