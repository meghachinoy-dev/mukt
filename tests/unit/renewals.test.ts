import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { withServiceContext, closePool } from "@/lib/db";
import { DEMO_IDS, runSeed } from "@/lib/seed/seed";
import { acceptRenewalQuoteInTx } from "@/lib/server/renewal-service";
import { renewalStartDate } from "@/lib/domain/dates";
import { loadTodaySummaryFromDb } from "@/lib/server/today-service";

describe("Phase 5 renewals, double-tap idempotency & reminder cancellation", () => {
  beforeAll(async () => {
    await runSeed();
  });

  afterAll(async () => {
    await closePool();
  });

  it("sets renewal start date to day after old end, or today if already lapsed", () => {
    expect(renewalStartDate("2027-01-06", "2026-12-28")).toBe("2027-01-07");
    expect(renewalStartDate("2026-12-10", "2026-12-28")).toBe("2026-12-28");
  });

  it("concurrent double-tap Accept creates exactly ONE contract, ONE invoice, ONE set of visits, and cancels reminder jobs", async () => {
    const setup = await withServiceContext(async (client) => {
      const q = await client.query<{ id: string; contract_id: string }>(
        `SELECT id, contract_id FROM quotes WHERE org_id = $1 AND status = 'draft' LIMIT 1`,
        [DEMO_IDS.orgA]
      );
      const quote = q.rows[0];
      // Insert a pending renewal reminder job that MUST be cancelled on Accept
      await client.query(
        `INSERT INTO jobs (org_id, job_type, unique_key, payload, run_at, status)
         VALUES ($1, 'renewal_reminder', $2, $3::jsonb, now() + interval '1 day', 'pending')`,
        [DEMO_IDS.orgA, `ren-test-${quote.contract_id}`, JSON.stringify({ contractId: quote.contract_id })]
      );
      return quote;
    });

    // Fire TWO simultaneous Accept transactions (simulating impatient phone double-tap)
    const [r1, r2] = await Promise.all([
      withServiceContext((client) => acceptRenewalQuoteInTx(client, setup.id)),
      withServiceContext((client) => acceptRenewalQuoteInTx(client, setup.id)),
    ]);

    expect(r1.newContractId).toBe(r2.newContractId);
    expect(r1.newInvoiceId).toBe(r2.newInvoiceId);
    expect([r1.alreadyAccepted, r2.alreadyAccepted].filter(Boolean).length).toBe(1);

    const checks = await withServiceContext(async (client) => {
      const cCount = await client.query<{ c: string }>(
        `SELECT count(*)::text AS c FROM contracts WHERE renewed_from_contract_id = $1`,
        [setup.contract_id]
      );
      const invFlag = await client.query<{ is_from_renewal_contract: boolean }>(
        `SELECT is_from_renewal_contract FROM invoices WHERE id = $1`,
        [r1.newInvoiceId]
      );
      const jobsLeft = await client.query<{ c: string }>(
        `SELECT count(*)::text AS c FROM jobs WHERE payload->>'contractId' = $1 AND status = 'pending'`,
        [setup.contract_id]
      );
      return {
        contractsCreated: Number(cCount.rows[0].c),
        isFromRenewal: invFlag.rows[0].is_from_renewal_contract,
        pendingJobs: Number(jobsLeft.rows[0].c),
      };
    });

    expect(checks.contractsCreated).toBe(1);
    expect(checks.isFromRenewal).toBe(true);
    expect(checks.pendingJobs).toBe(0);

    // Confirm At-Risk dropped cleanly after renewal acceptance
    const after = await withServiceContext((client) =>
      loadTodaySummaryFromDb(client, DEMO_IDS.orgA)
    );
    expect(after.counts.renewals).toBe(5);
  });
});
