import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { calculateGst, computeInvoiceBalance } from "@/lib/domain/gst";
import { financialYearLabel } from "@/lib/domain/dates";
import { withServiceContext, closePool } from "@/lib/db";
import { DEMO_IDS, runSeed } from "@/lib/seed/seed";

describe("Phase 4 Indian GST math, immutability, and 20-concurrent issuance", () => {
  beforeAll(async () => {
    await runSeed();
  });

  afterAll(async () => {
    await closePool();
  });

  it("splits intra-state 18% GST evenly into CGST 9% + SGST 9%", () => {
    const r = calculateGst({
      subtotalPaise: 1000000, // ₹10,000
      gstRegistered: true,
      gstRateBps: 1800,
      supplierStateCode: "27",
      placeOfSupplyStateCode: "27",
    });
    expect(r.isInterState).toBe(false);
    expect(r.cgstPaise).toBe(90000);
    expect(r.sgstPaise).toBe(90000);
    expect(r.igstPaise).toBe(0);
    expect(r.totalPaise).toBe(1180000);
  });

  it("charges inter-state 18% GST as IGST when site state differs from supplier state", () => {
    const r = calculateGst({
      subtotalPaise: 2000000, // ₹20,000
      gstRegistered: true,
      gstRateBps: 1800,
      supplierStateCode: "27", // Maharashtra
      placeOfSupplyStateCode: "24", // Gujarat
    });
    expect(r.isInterState).toBe(true);
    expect(r.cgstPaise).toBe(0);
    expect(r.sgstPaise).toBe(0);
    expect(r.igstPaise).toBe(360000);
    expect(r.totalPaise).toBe(2360000);
  });

  it("hides tax lines and computes zero tax for unregistered businesses", () => {
    const r = calculateGst({
      subtotalPaise: 850000,
      gstRegistered: false,
      gstRateBps: 1800,
      supplierStateCode: "27",
      placeOfSupplyStateCode: "29",
    });
    expect(r.gstApplied).toBe(false);
    expect(r.taxTotalPaise).toBe(0);
    expect(r.totalPaise).toBe(850000);
  });

  it("applies CGST Section 170 50-paise half-up rounding and supports exact paise override", () => {
    // 100.50 -> 101.00 (+50p)
    const up = calculateGst({
      subtotalPaise: 10050,
      gstRegistered: false,
      gstRateBps: 0,
      supplierStateCode: "27",
      placeOfSupplyStateCode: "27",
      roundingMode: "section_170_half_up",
    });
    expect(up.roundOffPaise).toBe(50);
    expect(up.totalPaise).toBe(10100);

    // 100.49 -> 100.00 (-49p)
    const down = calculateGst({
      subtotalPaise: 10049,
      gstRegistered: false,
      gstRateBps: 0,
      supplierStateCode: "27",
      placeOfSupplyStateCode: "27",
      roundingMode: "section_170_half_up",
    });
    expect(down.roundOffPaise).toBe(-49);
    expect(down.totalPaise).toBe(10000);

    const exact = calculateGst({
      subtotalPaise: 10049,
      gstRegistered: false,
      gstRateBps: 0,
      supplierStateCode: "27",
      placeOfSupplyStateCode: "27",
      roundingMode: "exact_paise",
    });
    expect(exact.roundOffPaise).toBe(0);
    expect(exact.totalPaise).toBe(10049);
  });

  it("computes invoice balance with credit notes, partial payments, and explicit TDS", () => {
    expect(
      computeInvoiceBalance({
        totalPaise: 1180000, // ₹11,800
        creditNotesPaise: 180000, // -₹1,800 credit note
        paidPaise: 980000, // ₹9,800 bank
        tdsPaise: 20000, // ₹200 TDS
      })
    ).toBe(0);

    expect(
      computeInvoiceBalance({
        totalPaise: 1180000,
        creditNotesPaise: 0,
        paidPaise: 600000,
        tdsPaise: 20000,
      })
    ).toBe(560000);
  });

  it("rolls invoice financial year cleanly on 1 April", () => {
    expect(financialYearLabel("2026-03-31")).toBe("25-26");
    expect(financialYearLabel("2026-04-01")).toBe("26-27");
    expect(financialYearLabel("2027-03-31")).toBe("26-27");
    expect(financialYearLabel("2027-04-01")).toBe("27-28");
  });

  it("blocks editing financial fields on an issued invoice via DB immutability trigger", async () => {
    await expect(
      withServiceContext(async (client) => {
        await client.query(
          `UPDATE invoices SET subtotal_paise = 100 WHERE org_id = $1 AND status = 'issued' AND kind = 'tax_invoice'`,
          [DEMO_IDS.orgA]
        );
      })
    ).rejects.toThrow(/immutable/i);
  });

  it("issues 20 invoices concurrently with ZERO duplicates and ZERO sequence gaps", async () => {
    // Create 20 draft invoices for Company B on FY 27-28 (clean counter starting at 1)
    const draftIds = await withServiceContext(async (client) => {
      const cust = await client.query<{ id: string }>(
        `SELECT id FROM customers WHERE org_id = $1 LIMIT 1`,
        [DEMO_IDS.orgB]
      );
      const ids: string[] = [];
      for (let i = 0; i < 20; i++) {
        const res = await client.query<{ id: string }>(
          `INSERT INTO invoices (org_id, customer_id, kind, status, due_date, subtotal_paise, cgst_paise, sgst_paise, total_paise, balance_paise)
           VALUES ($1, $2, 'tax_invoice', 'draft', '2027-04-20', 100000, 9000, 9000, 118000, 118000) RETURNING id`,
          [DEMO_IDS.orgB, cust.rows[0].id]
        );
        ids.push(res.rows[0].id);
      }
      return ids;
    });

    // Fire all 20 issue_invoice_tx calls simultaneously
    const results = await Promise.all(
      draftIds.map((invId) =>
        withServiceContext(async (client) => {
          const r = await client.query<{ invoice_number: string; financial_year: string }>(
            `SELECT invoice_number, financial_year FROM issue_invoice_tx($1, $2, '2027-04-05'::date)`,
            [DEMO_IDS.orgB, invId]
          );
          return r.rows[0].invoice_number;
        })
      )
    );

    expect(results.length).toBe(20);
    expect(new Set(results).size).toBe(20);
    for (const num of results) {
      expect(num.length).toBeLessThanOrEqual(16);
      expect(num.startsWith("SHK/27-28/")).toBe(true);
    }
    const seqs = results.map((n) => Number(n.split("/")[2])).sort((a, b) => a - b);
    expect(seqs).toEqual(Array.from({ length: 20 }, (_, i) => i + 1));
  });
});
