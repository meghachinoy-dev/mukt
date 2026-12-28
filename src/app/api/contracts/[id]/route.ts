import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { withOrgContext } from "@/lib/db";
import { requireStaff, handleApiError } from "@/lib/auth/session";
import { regenerateFutureVisits, todayIST } from "@/lib/domain/dates";

const patchSchema = z.object({
  title: z.string().min(1).max(160).optional(),
  visitsTotal: z.number().int().min(1).max(52).optional(),
  cadence: z.enum(["fortnightly", "monthly", "quarterly", "half_yearly", "annual", "one_time", "custom"]).optional(),
  intervalDays: z.number().int().positive().nullable().optional(),
  endDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
});

/**
 * Editing a contract regenerates ONLY future uncompleted visits. Historical
 * completed/in-progress visits are never altered.
 */
export async function PATCH(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const session = await requireStaff();
    const { id } = await context.params;
    const body = patchSchema.parse(await req.json());
    const today = todayIST();

    const result = await withOrgContext(session, async (client) => {
      const [cRes, orgRes, holRes, vRes] = await Promise.all([
        client.query<{
          id: string;
          customer_id: string;
          site_id: string;
          title: string;
          start_date: string;
          end_date: string;
          visits_total: number;
          cadence: "fortnightly" | "monthly" | "quarterly" | "half_yearly" | "annual" | "one_time" | "custom";
          interval_days: number | null;
        }>(`SELECT id, customer_id, site_id, title, start_date::text, end_date::text, visits_total, cadence, interval_days FROM contracts WHERE id = $1 AND org_id = $2`, [id, session.orgId]),
        client.query<{ sunday_rule: "keep" | "next_working_day" | "previous_working_day"; holiday_rule: "keep" | "next_working_day" | "previous_working_day" }>(`SELECT sunday_rule, holiday_rule FROM orgs WHERE id = $1`, [session.orgId]),
        client.query<{ holiday_date: string }>(`SELECT holiday_date::text FROM holidays WHERE org_id = $1`, [session.orgId]),
        client.query<{ id: string; status: string; scheduled_date: string; sequence_number: number }>(`SELECT id, status, scheduled_date::text, sequence_number FROM visits WHERE contract_id = $1 AND org_id = $2 ORDER BY sequence_number ASC`, [id, session.orgId]),
      ]);
      const c = cRes.rows[0];
      if (!c) throw Object.assign(new Error("Contract not found."), { status: 404 });

      const newTitle = body.title ?? c.title;
      const newVisitsTotal = body.visitsTotal ?? c.visits_total;
      const newCadence = body.cadence ?? c.cadence;
      const newInterval = body.intervalDays === undefined ? c.interval_days : body.intervalDays;
      const newEndDate = body.endDate ?? c.end_date;

      await client.query(
        `UPDATE contracts SET title = $1, visits_total = $2, cadence = $3, interval_days = $4, end_date = $5, touched_after_import = true, updated_at = now()
         WHERE id = $6 AND org_id = $7`,
        [newTitle, newVisitsTotal, newCadence, newInterval, newEndDate, id, session.orgId]
      );

      const plan = regenerateFutureVisits(
        vRes.rows.map((v) => ({
          id: v.id,
          status: v.status,
          scheduledDate: v.scheduled_date,
          sequenceNumber: v.sequence_number,
        })),
        {
          startDate: c.start_date,
          endDate: newEndDate,
          visitsTotal: newVisitsTotal,
          cadence: newCadence,
          intervalDays: newInterval,
          sundayRule: orgRes.rows[0].sunday_rule,
          holidayRule: orgRes.rows[0].holiday_rule,
          holidays: holRes.rows.map((h) => h.holiday_date),
        },
        today
      );

      if (plan.cancelFutureIds.length > 0) {
        await client.query(
          `UPDATE visits SET status = 'cancelled', updated_at = now()
           WHERE id = ANY($1::uuid[]) AND org_id = $2 AND status IN ('scheduled', 'missed')`,
          [plan.cancelFutureIds, session.orgId]
        );
      }

      for (const nv of plan.createVisits) {
        const ins = await client.query<{ id: string }>(
          `INSERT INTO visits (org_id, contract_id, customer_id, site_id, sequence_number, sequence_total, scheduled_date, status)
           VALUES ($1,$2,$3,$4,$5,$6,$7,'scheduled') RETURNING id`,
          [session.orgId, id, c.customer_id, c.site_id, nv.sequenceNumber, nv.sequenceTotal, nv.scheduledDate]
        );
        await client.query(
          `INSERT INTO pest_visit_details (visit_id, org_id, treatment_type, areas_treated)
           VALUES ($1,$2,$3,$4)`,
          [ins.rows[0].id, session.orgId, newTitle, ["Kitchen", "Bathrooms"]]
        );
      }

      return {
        ok: true,
        keptHistorical: plan.keepHistoricalIds.length,
        cancelledFuture: plan.cancelFutureIds.length,
        createdFuture: plan.createVisits.length,
      };
    });

    return NextResponse.json(result);
  } catch (err) {
    return handleApiError(err);
  }
}
