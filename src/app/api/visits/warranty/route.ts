import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { withOrgContext } from "@/lib/db";
import { requireStaff, handleApiError } from "@/lib/auth/session";
import { todayIST } from "@/lib/domain/dates";

const warrantySchema = z.object({
  originalVisitId: z.string().uuid(),
  scheduledDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).default(todayIST()),
  reason: z.string().min(1).max(300),
  technicianMemberId: z.string().uuid().optional().nullable(),
});

export async function POST(req: NextRequest) {
  try {
    const session = await requireStaff();
    const body = warrantySchema.parse(await req.json());

    const created = await withOrgContext(session, async (client) => {
      const origRes = await client.query<{
        id: string;
        contract_id: string | null;
        customer_id: string;
        site_id: string;
        technician_member_id: string | null;
        treatment_type: string | null;
      }>(
        `SELECT v.id, v.contract_id, v.customer_id, v.site_id, v.technician_member_id, p.treatment_type
         FROM visits v
         LEFT JOIN pest_visit_details p ON p.visit_id = v.id
         WHERE v.id = $1 AND v.org_id = $2`,
        [body.originalVisitId, session.orgId]
      );
      const orig = origRes.rows[0];
      if (!orig) throw Object.assign(new Error("Original visit not found."), { status: 404 });

      const vRes = await client.query<{ id: string }>(
        `INSERT INTO visits (
           org_id, contract_id, customer_id, site_id, technician_member_id,
           sequence_number, sequence_total, scheduled_date, status,
           is_warranty_complaint, original_visit_id, notes
         ) VALUES ($1,$2,$3,$4,$5,1,1,$6,'scheduled',true,$7,$8) RETURNING id`,
        [
          session.orgId, orig.contract_id, orig.customer_id, orig.site_id,
          body.technicianMemberId ?? orig.technician_member_id, body.scheduledDate,
          orig.id, `Free warranty complaint: ${body.reason}`,
        ]
      );
      await client.query(
        `INSERT INTO pest_visit_details (visit_id, org_id, treatment_type, complaint_reason)
         VALUES ($1,$2,$3,$4)`,
        [vRes.rows[0].id, session.orgId, orig.treatment_type ?? "General Pest", body.reason]
      );
      return { id: vRes.rows[0].id };
    });

    return NextResponse.json({ ok: true, ...created }, { status: 201 });
  } catch (err) {
    return handleApiError(err);
  }
}
