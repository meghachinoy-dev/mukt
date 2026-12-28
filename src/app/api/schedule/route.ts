import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { withOrgContext } from "@/lib/db";
import { requireStaff, handleApiError } from "@/lib/auth/session";
import { addDays, todayIST } from "@/lib/domain/dates";

export async function GET(req: NextRequest) {
  try {
    const session = await requireStaff();
    const dateParam = req.nextUrl.searchParams.get("date") || todayIST();
    const view = req.nextUrl.searchParams.get("view") === "week" ? "week" : "day";
    const techId = req.nextUrl.searchParams.get("techId") || "";
    const endDate = view === "week" ? addDays(dateParam, 6) : dateParam;

    const data = await withOrgContext(session, async (client) => {
      const params: unknown[] = [session.orgId, dateParam, endDate];
      let techFilter = "";
      if (techId === "unassigned") {
        techFilter = "AND v.technician_member_id IS NULL";
      } else if (techId) {
        params.push(techId);
        techFilter = `AND v.technician_member_id = $4`;
      }

      const [visitsRes, clashesRes, techsRes, customersRes] = await Promise.all([
        client.query(
          `SELECT v.id, v.customer_id, cu.name AS customer_name, cu.phone AS customer_phone,
                  s.id AS site_id, s.name AS site_name, s.area,
                  v.technician_member_id, m.name AS technician_name,
                  v.completed_by_member_id, cm.name AS completed_by_name,
                  v.scheduled_date::text, v.scheduled_slot, v.sequence_number, v.sequence_total,
                  v.status, v.is_warranty_complaint, v.reassignment_clash, v.clash_note,
                  p.treatment_type
           FROM visits v
           JOIN customers cu ON cu.id = v.customer_id
           JOIN sites s ON s.id = v.site_id
           LEFT JOIN members m ON m.id = v.technician_member_id
           LEFT JOIN members cm ON cm.id = v.completed_by_member_id
           LEFT JOIN pest_visit_details p ON p.visit_id = v.id
           WHERE v.org_id = $1
             AND v.status <> 'cancelled'
             AND v.scheduled_date BETWEEN $2::date AND $3::date
             ${techFilter}
           ORDER BY v.scheduled_date ASC, v.scheduled_slot ASC, cu.name ASC`,
          params
        ),
        client.query(
          `SELECT v.id, cu.name AS customer_name, s.name AS site_name,
                  v.scheduled_date::text, v.clash_note,
                  m.name AS assigned_name, cm.name AS completed_by_name
           FROM visits v
           JOIN customers cu ON cu.id = v.customer_id
           JOIN sites s ON s.id = v.site_id
           LEFT JOIN members m ON m.id = v.technician_member_id
           LEFT JOIN members cm ON cm.id = v.completed_by_member_id
           WHERE v.org_id = $1 AND v.reassignment_clash = true AND v.clash_resolved_at IS NULL`,
          [session.orgId]
        ),
        client.query(
          `SELECT id, name, preferred_locale FROM members WHERE org_id = $1 AND role = 'technician' AND is_active = true ORDER BY name`,
          [session.orgId]
        ),
        client.query(
          `SELECT c.id, c.name, (SELECT s.id FROM sites s WHERE s.customer_id = c.id ORDER BY s.created_at LIMIT 1) AS site_id
           FROM customers c WHERE c.org_id = $1 AND c.anonymised_at IS NULL ORDER BY c.name ASC LIMIT 120`,
          [session.orgId]
        ),
      ]);

      return {
        startDate: dateParam,
        endDate,
        view,
        visits: visitsRes.rows,
        clashes: clashesRes.rows,
        technicians: techsRes.rows,
        customers: customersRes.rows.filter((r) => Boolean(r.site_id)),
      };
    });

    return NextResponse.json(data);
  } catch (err) {
    return handleApiError(err);
  }
}

const patchSchema = z.discriminatedUnion("action", [
  z.object({
    action: z.literal("assign"),
    visitId: z.string().uuid(),
    technicianMemberId: z.string().uuid().nullable(),
  }),
  z.object({
    action: z.literal("reschedule"),
    visitId: z.string().uuid(),
    scheduledDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
    scheduledSlot: z.string().max(40).optional(),
  }),
  z.object({
    action: z.literal("resolve_clash"),
    visitId: z.string().uuid(),
    keepCompletedByTech: z.boolean().default(true),
  }),
  z.object({
    action: z.literal("create"),
    customerId: z.string().uuid(),
    siteId: z.string().uuid(),
    scheduledDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
    scheduledSlot: z.string().default("morning"),
    technicianMemberId: z.string().uuid().nullable().optional(),
    treatmentType: z.string().min(1).max(120).default("General Pest (Quarterly)"),
  }),
]);

export async function POST(req: NextRequest) {
  try {
    const session = await requireStaff();
    const body = patchSchema.parse(await req.json());

    const res = await withOrgContext(session, async (client) => {
      if (body.action === "assign") {
        await client.query(
          `UPDATE visits SET technician_member_id = $1, updated_at = now() WHERE id = $2 AND org_id = $3`,
          [body.technicianMemberId, body.visitId, session.orgId]
        );
        return { ok: true };
      }
      if (body.action === "reschedule") {
        await client.query(
          `UPDATE visits SET scheduled_date = $1, scheduled_slot = COALESCE($2, scheduled_slot),
           status = CASE WHEN status = 'missed' THEN 'scheduled' ELSE status END,
           updated_at = now()
           WHERE id = $3 AND org_id = $4`,
          [body.scheduledDate, body.scheduledSlot ?? null, body.visitId, session.orgId]
        );
        return { ok: true };
      }
      if (body.action === "resolve_clash") {
        if (body.keepCompletedByTech) {
          await client.query(
            `UPDATE visits SET technician_member_id = COALESCE(completed_by_member_id, technician_member_id),
             reassignment_clash = false, clash_resolved_at = now(), updated_at = now()
             WHERE id = $1 AND org_id = $2`,
            [body.visitId, session.orgId]
          );
        } else {
          await client.query(
            `UPDATE visits SET reassignment_clash = false, clash_resolved_at = now(), updated_at = now()
             WHERE id = $1 AND org_id = $2`,
            [body.visitId, session.orgId]
          );
        }
        return { ok: true };
      }
      // create
      const ins = await client.query<{ id: string }>(
        `INSERT INTO visits (org_id, customer_id, site_id, technician_member_id, scheduled_date, scheduled_slot, status)
         VALUES ($1,$2,$3,$4,$5,$6,'scheduled') RETURNING id`,
        [session.orgId, body.customerId, body.siteId, body.technicianMemberId ?? null, body.scheduledDate, body.scheduledSlot]
      );
      await client.query(
        `INSERT INTO pest_visit_details (visit_id, org_id, treatment_type, areas_treated)
         VALUES ($1,$2,$3,$4)`,
        [ins.rows[0].id, session.orgId, body.treatmentType, ["Kitchen", "Bathrooms"]]
      );
      return { ok: true, id: ins.rows[0].id };
    });
    return NextResponse.json(res);
  } catch (err) {
    return handleApiError(err);
  }
}
