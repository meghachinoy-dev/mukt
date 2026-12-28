import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { withOrgContext, withServiceContext, closePool } from "@/lib/db";
import { DEMO_IDS, runSeed } from "@/lib/seed/seed";

const ALL_TENANT_TABLES = [
  "org_billing_settings",
  "members",
  "devices",
  "imports",
  "customers",
  "sites",
  "pest_site_details",
  "leads",
  "contract_templates",
  "contracts",
  "pest_contract_details",
  "products",
  "product_batches",
  "visits",
  "pest_visit_details",
  "visit_products",
  "visit_media",
  "certificates",
  "quotes",
  "invoice_counters",
  "invoices",
  "invoice_lines",
  "credit_notes",
  "payments",
  "message_templates",
  "messages",
  "consents",
  "activities",
  "audit_log",
  "holidays",
  "jobs",
  "public_links",
] as const;

const TECHNICIAN_DENIED_TABLES = [
  "org_billing_settings",
  "imports",
  "leads",
  "contract_templates",
  "contracts",
  "pest_contract_details",
  "quotes",
  "invoice_counters",
  "invoices",
  "invoice_lines",
  "credit_notes",
  "payments",
  "message_templates",
  "messages",
  "consents",
  "activities",
  "holidays",
  "jobs",
  "public_links",
] as const;

const TECHNICIAN_READABLE_TABLES = [
  "orgs",
  "members",
  "devices",
  "customers",
  "sites",
  "pest_site_details",
  "products",
  "product_batches",
  "visits",
  "pest_visit_details",
  "visit_products",
  "visit_media",
  "certificates",
] as const;

describe("Phase 1 RLS isolation & role matrix", () => {
  beforeAll(async () => {
    await runSeed();
  });

  afterAll(async () => {
    await closePool();
  });

  it("Company A owner cannot read Company B rows in ANY tenant table", async () => {
    await withOrgContext(
      { orgId: DEMO_IDS.orgA, memberId: DEMO_IDS.ownerA, role: "owner" },
      async (client) => {
        for (const table of ALL_TENANT_TABLES) {
          const res = await client.query<{ org_id: string }>(
            `SELECT org_id FROM ${table} WHERE org_id = $1`,
            [DEMO_IDS.orgB]
          );
          expect(res.rowCount, `orgA leaked rows from ${table}`).toBe(0);
        }
        const orgRes = await client.query(
          `SELECT id FROM orgs WHERE id = $1`,
          [DEMO_IDS.orgB]
        );
        expect(orgRes.rowCount).toBe(0);
      }
    );
  });

  it("Company B owner cannot read Company A customers, contracts, invoices, or visits", async () => {
    await withOrgContext(
      { orgId: DEMO_IDS.orgB, memberId: DEMO_IDS.ownerB, role: "owner" },
      async (client) => {
        for (const table of ["customers", "sites", "contracts", "invoices", "visits", "leads", "products"]) {
          const res = await client.query(
            `SELECT org_id FROM ${table} WHERE org_id = $1`,
            [DEMO_IDS.orgA]
          );
          expect(res.rowCount, `orgB leaked rows from ${table}`).toBe(0);
        }
      }
    );
  });

  it("Company A cannot UPDATE or INSERT rows belonging to Company B", async () => {
    await expect(
      withOrgContext(
        { orgId: DEMO_IDS.orgA, memberId: DEMO_IDS.ownerA, role: "owner" },
        async (client) => {
          await client.query(
            `INSERT INTO customers (org_id, name, phone) VALUES ($1, 'Spoofed', '+915999999999')`,
            [DEMO_IDS.orgB]
          );
        }
      )
    ).rejects.toThrow();

    await withOrgContext(
      { orgId: DEMO_IDS.orgA, memberId: DEMO_IDS.ownerA, role: "owner" },
      async (client) => {
        const res = await client.query(
          `UPDATE customers SET name = 'Hacked' WHERE org_id = $1`,
          [DEMO_IDS.orgB]
        );
        expect(res.rowCount).toBe(0);
      }
    );
  });

  it("Technician is strictly denied ALL rows in every price/balance/admin table", async () => {
    await withOrgContext(
      { orgId: DEMO_IDS.orgA, memberId: DEMO_IDS.techsA[0], role: "technician" },
      async (client) => {
        for (const table of TECHNICIAN_DENIED_TABLES) {
          const res = await client.query(`SELECT * FROM ${table}`);
          expect(res.rowCount, `technician must see 0 rows in ${table}`).toBe(0);
        }
      }
    );
  });

  it("ZERO price or balance columns exist in ANY technician-readable table", async () => {
    await withServiceContext(async (client) => {
      const res = await client.query<{ table_name: string; column_name: string }>(
        `SELECT table_name, column_name
         FROM information_schema.columns
         WHERE table_schema = 'public'
           AND table_name = ANY($1::text[])
           AND (
             column_name ILIKE '%price%'
             OR column_name ILIKE '%balance%'
             OR column_name ILIKE '%paise%'
             OR column_name ILIKE '%total%'
             OR column_name ILIKE '%gst%'
             OR column_name ILIKE '%upi%'
             OR column_name ILIKE '%bank%'
           )`,
        [TECHNICIAN_READABLE_TABLES]
      );
      // Exclude non-money metadata columns (sequence_total, gst_registered, gstin)
      const forbidden = res.rows.filter(
        (r) =>
          !(r.table_name === "visits" && r.column_name === "sequence_total") &&
          !(r.table_name === "orgs" && r.column_name === "gst_registered") &&
          !(r.table_name === "customers" && r.column_name === "gstin")
      );
      expect(forbidden, `Price/balance columns leaked: ${JSON.stringify(forbidden)}`).toEqual([]);
    });
  });

  it("Technician sees ONLY their own visits and customers linked to those visits", async () => {
    const techId = DEMO_IDS.techsA[0];
    const otherTechId = DEMO_IDS.techsA[1];
    await withOrgContext(
      { orgId: DEMO_IDS.orgA, memberId: techId, role: "technician" },
      async (client) => {
        const visits = await client.query<{
          technician_member_id: string;
          completed_by_member_id: string | null;
        }>(`SELECT technician_member_id, completed_by_member_id FROM visits`);
        expect(visits.rowCount).toBeGreaterThan(0);
        for (const v of visits.rows) {
          expect(
            v.technician_member_id === techId || v.completed_by_member_id === techId
          ).toBe(true);
        }

        const otherVisits = await client.query(
          `SELECT id FROM visits WHERE technician_member_id = $1 AND completed_by_member_id IS DISTINCT FROM $2`,
          [otherTechId, techId]
        );
        expect(otherVisits.rowCount).toBe(0);

        // Customers visible to tech must be strictly fewer than all 120 org customers
        const custs = await client.query(`SELECT id FROM customers`);
        expect(custs.rowCount!).toBeGreaterThan(0);
        expect(custs.rowCount!).toBeLessThan(120);

        // Tech sees only self in members
        const mems = await client.query<{ id: string }>(`SELECT id FROM members`);
        expect(mems.rowCount).toBe(1);
        expect(mems.rows[0].id).toBe(techId);
      }
    );
  });

  it("Office role can read org billing settings and invoices, but cannot modify org billing settings", async () => {
    await withOrgContext(
      { orgId: DEMO_IDS.orgA, memberId: DEMO_IDS.officeA, role: "office" },
      async (client) => {
        const invs = await client.query(`SELECT id FROM invoices`);
        expect(invs.rowCount!).toBeGreaterThan(0);

        const settings = await client.query(`SELECT org_id FROM org_billing_settings`);
        expect(settings.rowCount).toBe(1);

        const upd = await client.query(
          `UPDATE org_billing_settings SET invoice_prefix = 'BAD' WHERE org_id = $1`,
          [DEMO_IDS.orgA]
        );
        expect(upd.rowCount).toBe(0);
      }
    );
  });

  it("mukt_app role cannot read auth secret tables", async () => {
    for (const secretTable of ["auth_users", "magic_links", "auth_sessions"]) {
      await expect(
        withOrgContext(
          { orgId: DEMO_IDS.orgA, memberId: DEMO_IDS.ownerA, role: "owner" },
          async (client) => {
            await client.query(`SELECT * FROM ${secretTable}`);
          }
        )
      ).rejects.toThrow(/permission denied/i);
    }
  });
});
