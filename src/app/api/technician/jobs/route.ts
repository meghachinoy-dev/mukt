import { NextResponse } from "next/server";
import { withOrgContext } from "@/lib/db";
import { requireSession, handleApiError } from "@/lib/auth/session";
import { todayIST } from "@/lib/domain/dates";
import { assertNoPriceFields } from "@/lib/security/assert-no-prices";

/**
 * Technician job list endpoint. Strictly zero prices or balances.
 * Runtime-guarded with assertNoPriceFields before returning JSON.
 */
export async function GET() {
  try {
    const session = await requireSession();
    const today = todayIST();

    const payload = await withOrgContext(session, async (client) => {
      const techCond =
        session.role === "technician"
          ? "AND (v.technician_member_id = $2 OR v.completed_by_member_id = $2)"
          : "";
      const params: unknown[] =
        session.role === "technician" ? [session.orgId, session.memberId, today] : [session.orgId, today];
      const dateParam = session.role === "technician" ? "$3" : "$2";

      const [jobsRes, productsRes] = await Promise.all([
        client.query<{
          id: string;
          customer_name: string;
          customer_name_hi: string | null;
          customer_phone: string | null;
          site_name: string;
          site_address: string;
          site_area: string | null;
          site_type: string;
          scheduled_date: string;
          scheduled_slot: string | null;
          sequence_number: number;
          sequence_total: number;
          status: string;
          is_warranty_complaint: boolean;
          treatment_type: string | null;
          treatment_type_hi: string | null;
          areas_treated: string[] | null;
          certificate_id: string | null;
          updated_at: string;
        }>(
          `SELECT v.id, cu.name AS customer_name, cu.name_hi AS customer_name_hi,
                  cu.phone AS customer_phone, s.name AS site_name, s.address AS site_address,
                  s.area AS site_area, s.site_type, v.scheduled_date::text, v.scheduled_slot,
                  v.sequence_number, v.sequence_total, v.status, v.is_warranty_complaint,
                  p.treatment_type, p.treatment_type_hi, p.areas_treated,
                  c.id AS certificate_id, v.updated_at::text
           FROM visits v
           JOIN customers cu ON cu.id = v.customer_id
           JOIN sites s ON s.id = v.site_id
           LEFT JOIN pest_visit_details p ON p.visit_id = v.id
           LEFT JOIN certificates c ON c.visit_id = v.id
           WHERE v.org_id = $1
             ${techCond}
             AND v.status IN ('scheduled', 'in_progress', 'completed')
             AND v.scheduled_date = ${dateParam}::date
           ORDER BY
             CASE v.status WHEN 'in_progress' THEN 1 WHEN 'scheduled' THEN 2 ELSE 3 END,
             v.scheduled_slot ASC, cu.name ASC`,
          params
        ),
        client.query<{
          id: string;
          name: string;
          active_ingredient: string | null;
          label_colour_class: "red" | "yellow" | "blue" | "green";
          unit: string;
          low_stock_threshold: string;
          label_safety_notes: string;
          batch_id: string | null;
          batch_number: string | null;
          expiry_date: string | null;
          quantity_on_hand: string | null;
        }>(
          `SELECT pr.id, pr.name, pr.active_ingredient, pr.label_colour_class, pr.unit,
                  pr.low_stock_threshold::text, pr.label_safety_notes,
                  b.id AS batch_id, b.batch_number, b.expiry_date::text, b.quantity_on_hand::text
           FROM products pr
           LEFT JOIN product_batches b ON b.product_id = pr.id AND b.org_id = pr.org_id
           WHERE pr.org_id = $1 AND pr.is_active = true
           ORDER BY pr.name ASC`,
          [session.orgId]
        ),
      ]);

      return {
        today,
        memberName: session.memberName,
        orgName: session.orgName,
        preferredLocale: session.preferredLocale,
        jobs: jobsRes.rows.map((r) => ({
          id: r.id,
          customerName: r.customer_name,
          customerNameHi: r.customer_name_hi,
          customerPhone: r.customer_phone,
          siteName: r.site_name,
          siteAddress: r.site_address,
          siteArea: r.site_area,
          siteType: r.site_type,
          scheduledDate: r.scheduled_date,
          scheduledSlot: r.scheduled_slot,
          sequenceNumber: r.sequence_number,
          sequenceTotal: r.sequence_total,
          status: r.status,
          isWarrantyComplaint: r.is_warranty_complaint,
          treatmentType: r.treatment_type || "General Pest (Quarterly)",
          treatmentTypeHi: r.treatment_type_hi,
          areasTreated: r.areas_treated ?? ["Kitchen", "Bathrooms"],
          certificateId: r.certificate_id,
          updatedAt: r.updated_at,
        })),
        vanProducts: productsRes.rows.map((p) => {
          const qty = Number(p.quantity_on_hand ?? 0);
          const threshold = Number(p.low_stock_threshold ?? 0);
          const isExpired = Boolean(p.expiry_date && p.expiry_date < today);
          return {
            id: p.id,
            name: p.name,
            activeIngredient: p.active_ingredient,
            labelColourClass: p.label_colour_class,
            unit: p.unit,
            lowStockThreshold: threshold,
            labelSafetyNotes: p.label_safety_notes,
            batchId: p.batch_id,
            batchNumber: p.batch_number,
            expiryDate: p.expiry_date,
            quantityOnHand: qty,
            isExpired,
            isLowStock: qty <= threshold,
          };
        }),
      };
    });

    // Enforce zero-price invariant before sending to client
    assertNoPriceFields(payload);
    return NextResponse.json(payload);
  } catch (err) {
    return handleApiError(err);
  }
}
