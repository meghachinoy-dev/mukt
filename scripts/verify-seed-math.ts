import fs from "node:fs";
import path from "node:path";
import { withServiceContext, closePool } from "../src/lib/db";
import { DEMO_IDS } from "../src/lib/seed/seed";
import { loadTodaySummaryFromDb } from "../src/lib/server/today-service";
import { startOfMonthIST, todayIST, toISTDateString } from "../src/lib/domain/dates";
import { formatInr } from "../src/lib/domain/money";

function loadEnvLocal(): void {
  const envPath = path.resolve(process.cwd(), ".env");
  if (!fs.existsSync(envPath)) return;
  for (const line of fs.readFileSync(envPath, "utf8").split(/\r?\n/)) {
    const m = line.match(/^([A-Z0-9_]+)=(.*)$/);
    if (m && process.env[m[1]] === undefined) process.env[m[1]] = m[2];
  }
}

async function main() {
  loadEnvLocal();
  const today = todayIST();
  const monthStart = startOfMonthIST(today);

  const report = await withServiceContext(async (client) => {
    const appSummary = await loadTodaySummaryFromDb(client, DEMO_IDS.orgA);

    // Independent SQL calculation from raw tables
    const renSumRes = await client.query<{ total: string; cnt: string }>(
      `SELECT COALESCE(sum(value_incl_gst_paise), 0)::text AS total, count(*)::text AS cnt
       FROM contracts
       WHERE org_id = $1
         AND status IN ('active', 'expired')
         AND accepted_renewal_at IS NULL
         AND end_date BETWEEN $2::date - 30 AND $2::date + 30`,
      [DEMO_IDS.orgA, today]
    );
    const invSumRes = await client.query<{ total: string; cnt: string }>(
      `SELECT COALESCE(sum(balance_paise), 0)::text AS total, count(*)::text AS cnt
       FROM invoices
       WHERE org_id = $1
         AND status IN ('issued', 'partially_paid')
         AND balance_paise > 0
         AND due_date < $2::date`,
      [DEMO_IDS.orgA, today]
    );
    const missedRes = await client.query<{ cnt: string }>(
      `SELECT count(*)::text AS cnt FROM visits WHERE org_id = $1 AND status = 'missed'`,
      [DEMO_IDS.orgA]
    );

    const recRenRes = await client.query<{ total: string }>(
      `SELECT COALESCE(sum(q.total_paise), 0)::text AS total
       FROM quotes q
       JOIN contracts c ON c.id = q.contract_id
       WHERE q.org_id = $1
         AND q.status = 'accepted'
         AND q.accepted_at >= $2::date
         AND (c.renewal_reminder_opened_at IS NOT NULL OR c.renewal_reminder_sent_at IS NOT NULL)`,
      [DEMO_IDS.orgA, monthStart]
    );
    const recPayRes = await client.query<{ amount_paise: string; payment_date: string; due_date: string; rem: string | null }>(
      `SELECT p.amount_paise::text, p.payment_date::text, i.due_date::text,
              COALESCE(i.reminder_opened_at, i.reminder_sent_at)::text AS rem
       FROM payments p
       JOIN invoices i ON i.id = p.invoice_id
       WHERE p.org_id = $1
         AND p.status = 'confirmed'
         AND p.payment_date >= $2::date
         AND i.is_from_renewal_contract = false`,
      [DEMO_IDS.orgA, monthStart]
    );

    let independentRecoveredPay = 0;
    for (const row of recPayRes.rows) {
      if (row.rem && toISTDateString(row.rem) <= row.payment_date && row.due_date < row.payment_date) {
        independentRecoveredPay += Number(row.amount_paise);
      }
    }

    const independentAtRisk = Number(renSumRes.rows[0].total) + Number(invSumRes.rows[0].total);
    const independentRecovered = Number(recRenRes.rows[0].total) + independentRecoveredPay;

    return {
      today,
      appAtRisk: appSummary.atRiskPaise,
      independentAtRisk,
      appCounts: appSummary.counts,
      independentCounts: {
        renewals: Number(renSumRes.rows[0].cnt),
        overdueInvoices: Number(invSumRes.rows[0].cnt),
        missedVisits: Number(missedRes.rows[0].cnt),
      },
      appRecovered: appSummary.recovered.totalPaise,
      independentRecovered,
      recoveredBreakdown: {
        waMeOpened: appSummary.recovered.viaWaMeOpenedPaise,
        cloudApiSent: appSummary.recovered.viaCloudApiSentPaise,
      },
    };
  });

  console.log("[verify-seed-math]", JSON.stringify(report, null, 2));
  if (report.appAtRisk !== report.independentAtRisk) {
    throw new Error(`At-risk mismatch: app=${report.appAtRisk} independent=${report.independentAtRisk}`);
  }
  if (report.appRecovered !== report.independentRecovered) {
    throw new Error(`Recovered mismatch: app=${report.appRecovered} independent=${report.independentRecovered}`);
  }
  console.log(
    `[verify-seed-math] MATCH: At-Risk = ${formatInr(report.appAtRisk)} (${report.appCounts.renewals} renewals, ${report.appCounts.overdueInvoices} overdue invoices, ${report.appCounts.missedVisits} missed visits); Recovered = ${formatInr(report.appRecovered)}.`
  );
  await closePool();
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
