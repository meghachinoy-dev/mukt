import { NextResponse } from "next/server";
import { withOrgContext } from "@/lib/db";
import { requireOwner, handleApiError } from "@/lib/auth/session";
import { getMessageProvider } from "@/lib/messaging/provider";

/**
 * Runs pending scheduled jobs (e.g. renewal reminders) for the owner's org.
 * Enforces unique event_key deduplication, STOP opt-out, consent, 9am-8pm IST hours,
 * and weekly message caps via MessageProvider.
 */
export async function POST() {
  try {
    const session = await requireOwner();
    const outcome = await withOrgContext(session, async (client) => {
      const settingsRes = await client.query<{
        whatsapp_provider: "wa_me" | "cloud_api" | "fake";
        whatsapp_weekly_cap: number;
      }>(`SELECT whatsapp_provider, whatsapp_weekly_cap FROM org_billing_settings WHERE org_id = $1`, [session.orgId]);
      const settings = settingsRes.rows[0];
      const provider = getMessageProvider(settings?.whatsapp_provider ?? "wa_me", session.isDemo);

      const due = await client.query<{
        id: string;
        job_type: string;
        unique_key: string;
        payload: { customerId?: string; phone?: string; body?: string; category?: "utility" | "marketing" };
      }>(
        `SELECT id, job_type, unique_key, payload
         FROM jobs
         WHERE org_id = $1 AND status = 'pending' AND run_at <= now()
         ORDER BY run_at ASC
         LIMIT 25
         FOR UPDATE SKIP LOCKED`,
        [session.orgId]
      );

      let processed = 0;
      let blocked = 0;

      for (const job of due.rows) {
        const custId = job.payload.customerId;
        const phone = job.payload.phone;
        const body = job.payload.body || "Reminder from your pest control team.";
        const category = job.payload.category || "utility";

        // Skip if already logged for this event_key
        const existsMsg = await client.query(
          `SELECT 1 FROM messages WHERE org_id = $1 AND event_key = $2 LIMIT 1`,
          [session.orgId, job.unique_key]
        );
        if (existsMsg.rowCount && existsMsg.rowCount > 0) {
          await client.query(`UPDATE jobs SET status = 'done', updated_at = now() WHERE id = $1`, [job.id]);
          continue;
        }

        let optedOut = false;
        let hasConsent = false;
        let weeklyCount = 0;
        if (custId) {
          const cRes = await client.query<{ whatsapp_opted_out: boolean }>(
            `SELECT whatsapp_opted_out FROM customers WHERE id = $1 AND org_id = $2`,
            [custId, session.orgId]
          );
          optedOut = Boolean(cRes.rows[0]?.whatsapp_opted_out);
          const conRes = await client.query<{ granted: boolean }>(
            `SELECT granted FROM consents WHERE org_id = $1 AND customer_id = $2 AND channel = 'whatsapp' AND category = $3`,
            [session.orgId, custId, category]
          );
          hasConsent = Boolean(conRes.rows[0]?.granted);
          const wRes = await client.query<{ c: string }>(
            `SELECT count(*)::text AS c FROM messages WHERE org_id = $1 AND customer_id = $2 AND direction = 'outbound' AND sent_at >= now() - interval '7 days'`,
            [session.orgId, custId]
          );
          weeklyCount = Number(wRes.rows[0]?.c ?? 0);
        }

        const sendRes = phone
          ? await provider.send({
              orgId: session.orgId,
              toPhone: phone,
              body,
              category,
              eventKey: job.unique_key,
              optedOut,
              hasConsent,
              weeklySentCount: weeklyCount,
              weeklyCap: settings?.whatsapp_weekly_cap ?? 3,
              isDemo: session.isDemo,
            })
          : { channel: provider.channel, status: "blocked" as const, estimatedCostInr: 0, blockedReason: "No phone" };

        if (sendRes.status === "blocked") {
          blocked++;
          await client.query(
            `UPDATE jobs SET status = 'cancelled', last_error = $2, updated_at = now() WHERE id = $1`,
            [job.id, sendRes.blockedReason ?? "Blocked"]
          );
        } else {
          await client.query(
            `INSERT INTO messages (org_id, customer_id, channel, category, direction, status, event_key, body_preview, estimated_cost_inr)
             VALUES ($1,$2,$3,$4,'outbound',$5,$6,$7,$8)
             ON CONFLICT (org_id, event_key) WHERE event_key IS NOT NULL DO NOTHING`,
            [session.orgId, custId ?? null, sendRes.channel, category, sendRes.status, job.unique_key, body.slice(0, 240), sendRes.estimatedCostInr]
          );
          await client.query(`UPDATE jobs SET status = 'done', updated_at = now() WHERE id = $1`, [job.id]);
          processed++;
        }
      }

      return { ok: true, processed, blocked, inspected: due.rows.length };
    });

    return NextResponse.json(outcome);
  } catch (err) {
    return handleApiError(err);
  }
}
