import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { withOrgContext } from "@/lib/db";
import { requireStaff, handleApiError } from "@/lib/auth/session";
import { loadTodaySummaryFromDb } from "@/lib/server/today-service";
import { addDays, todayIST } from "@/lib/domain/dates";
import { getMessageProvider } from "@/lib/messaging/provider";

const actionSchema = z.discriminatedUnion("action", [
  z.object({
    action: z.literal("snooze"),
    kind: z.enum(["lead_fresh", "lead_older", "missed_visit", "renewal", "overdue_invoice"]),
    id: z.string().uuid(),
    untilDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  }),
  z.object({
    action: z.literal("mark_lost"),
    kind: z.enum(["lead_fresh", "lead_older", "renewal", "overdue_invoice"]),
    id: z.string().uuid(),
    reason: z.string().min(1).max(200),
  }),
  z.object({
    action: z.literal("reschedule_visit"),
    id: z.string().uuid(),
    newDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
    technicianMemberId: z.string().uuid().optional().nullable(),
  }),
  z.object({
    action: z.literal("assign_visit"),
    visitId: z.string().uuid(),
    technicianMemberId: z.string().uuid(),
  }),
  z.object({
    action: z.literal("reply_lead"),
    id: z.string().uuid(),
    message: z.string().min(1).max(1000).optional(),
  }),
]);

export async function GET() {
  try {
    const session = await requireStaff();
    const data = await withOrgContext(session, async (client) => {
      return loadTodaySummaryFromDb(client, session.orgId);
    });
    return NextResponse.json(data);
  } catch (err) {
    return handleApiError(err);
  }
}

export async function POST(req: NextRequest) {
  try {
    const session = await requireStaff();
    const body = actionSchema.parse(await req.json());

    const result = await withOrgContext(session, async (client) => {
      if (body.action === "snooze") {
        const table =
          body.kind === "lead_fresh" || body.kind === "lead_older"
            ? "leads"
            : body.kind === "missed_visit"
              ? "visits"
              : body.kind === "renewal"
                ? "contracts"
                : "invoices";
        await client.query(
          `UPDATE ${table} SET snoozed_until = $1 WHERE id = $2 AND org_id = $3`,
          [body.untilDate, body.id, session.orgId]
        );
        return { ok: true, updated: table };
      }

      if (body.action === "mark_lost") {
        if (body.kind === "renewal") {
          await client.query(
            `UPDATE contracts SET status = 'lost', lost_reason = $1, touched_after_import = true, updated_at = now()
             WHERE id = $2 AND org_id = $3`,
            [body.reason, body.id, session.orgId]
          );
          await client.query(
            `UPDATE jobs SET status = 'cancelled' WHERE org_id = $1 AND payload->>'contractId' = $2 AND status = 'pending'`,
            [session.orgId, body.id]
          );
        } else if (body.kind === "overdue_invoice") {
          await client.query(
            `UPDATE invoices SET status = 'lost', lost_reason = $1, touched_after_import = true, updated_at = now()
             WHERE id = $2 AND org_id = $3`,
            [body.reason, body.id, session.orgId]
          );
        } else {
          await client.query(
            `UPDATE leads SET stage = 'lost', lost_reason = $1, updated_at = now()
             WHERE id = $2 AND org_id = $3`,
            [body.reason, body.id, session.orgId]
          );
        }
        await client.query(
          `INSERT INTO audit_log (org_id, actor_member_id, action, entity_type, entity_id, details)
           VALUES ($1, $2, 'marked_lost', $3, $4, $5::jsonb)`,
          [session.orgId, session.memberId, body.kind, body.id, JSON.stringify({ reason: body.reason })]
        );
        return { ok: true };
      }

      if (body.action === "reschedule_visit") {
        await client.query(
          `UPDATE visits
           SET scheduled_date = $1,
               status = 'scheduled',
               technician_member_id = COALESCE($2, technician_member_id),
               snoozed_until = NULL,
               updated_at = now()
           WHERE id = $3 AND org_id = $4`,
          [body.newDate, body.technicianMemberId ?? null, body.id, session.orgId]
        );
        return { ok: true };
      }

      if (body.action === "assign_visit") {
        await client.query(
          `UPDATE visits SET technician_member_id = $1, updated_at = now()
           WHERE id = $2 AND org_id = $3`,
          [body.technicianMemberId, body.visitId, session.orgId]
        );
        return { ok: true };
      }

      // reply_lead
      const leadRes = await client.query<{
        id: string;
        name: string;
        phone: string | null;
        pest_type: string | null;
      }>(`SELECT id, name, phone, pest_type FROM leads WHERE id = $1 AND org_id = $2`, [
        body.id,
        session.orgId,
      ]);
      const lead = leadRes.rows[0];
      if (!lead) throw Object.assign(new Error("Lead not found."), { status: 404 });

      const settings = await client.query<{ whatsapp_provider: "wa_me" | "cloud_api" | "fake" }>(
        `SELECT whatsapp_provider FROM org_billing_settings WHERE org_id = $1`,
        [session.orgId]
      );
      const provider = getMessageProvider(settings.rows[0]?.whatsapp_provider ?? "wa_me", session.isDemo);
      const text =
        body.message ||
        `Hi ${lead.name}, thank you for contacting ${session.orgName} regarding ${lead.pest_type || "pest control"}. When is a good time for a quick inspection?`;

      const sendRes = lead.phone
        ? await provider.send({
            orgId: session.orgId,
            toPhone: lead.phone,
            body: text,
            category: "service",
            isDemo: session.isDemo,
          })
        : { channel: provider.channel, status: "opened" as const, estimatedCostInr: 0, waMeUrl: undefined };

      await client.query(
        `UPDATE leads SET first_replied_at = COALESCE(first_replied_at, now()),
         stage = CASE WHEN stage = 'new' THEN 'contacted' ELSE stage END,
         updated_at = now()
         WHERE id = $1 AND org_id = $2`,
        [lead.id, session.orgId]
      );
      await client.query(
        `INSERT INTO messages (org_id, lead_id, entity_type, entity_id, channel, category, direction, status, body_preview, estimated_cost_inr)
         VALUES ($1, $2, 'lead', $2, $3, 'service', 'outbound', $4, $5, $6)`,
        [session.orgId, lead.id, sendRes.channel, sendRes.status, text.slice(0, 240), sendRes.estimatedCostInr]
      );
      return { ok: true, waMeUrl: sendRes.waMeUrl, channel: sendRes.channel, status: sendRes.status };
    });

    // Attach refreshed summary so the UI updates smoothly with real count-down numbers
    const summary = await withOrgContext(session, (client) =>
      loadTodaySummaryFromDb(client, session.orgId)
    );
    return NextResponse.json({
      ...result,
      defaultSnoozeDate: addDays(todayIST(), 3),
      summary,
    });
  } catch (err) {
    return handleApiError(err);
  }
}
