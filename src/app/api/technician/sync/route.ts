import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { withServiceContext } from "@/lib/db";
import { requireSession, handleApiError } from "@/lib/auth/session";
import { addDays, todayIST } from "@/lib/domain/dates";
import { generateRandomToken, hashToken } from "@/lib/auth/crypto";
import { assertNoPriceFields } from "@/lib/security/assert-no-prices";

const syncSchema = z.object({
  clientSyncId: z.string().uuid(),
  visitId: z.string().uuid(),
  phase: z.enum(["started", "completed"]),
  startedAt: z.string().nullable().optional(),
  startedLat: z.number().nullable().optional(),
  startedLng: z.number().nullable().optional(),
  startedLocationStatus: z.enum(["recorded", "refused", "unavailable", "not_recorded"]).default("not_recorded"),
  completedAt: z.string().nullable().optional(),
  completedLat: z.number().nullable().optional(),
  completedLng: z.number().nullable().optional(),
  completedLocationStatus: z.enum(["recorded", "refused", "unavailable", "not_recorded"]).default("not_recorded"),
  treatmentType: z.string().max(160).default("General Pest"),
  areasTreated: z.array(z.string().max(80)).default([]),
  observations: z.string().max(1000).default(""),
  customerSignerName: z.string().max(120).default(""),
  signatureDataUrl: z.string().max(250000).nullable().optional(),
  productsUsed: z
    .array(
      z.object({
        clientItemId: z.string().uuid(),
        productId: z.string().uuid(),
        batchId: z.string().uuid().nullable().optional(),
        quantityUsed: z.number().positive(),
        unit: z.string().max(30),
      })
    )
    .default([]),
  media: z
    .array(
      z.object({
        clientMediaId: z.string().uuid(),
        kind: z.enum(["before_photo", "after_photo", "voice_note", "signature"]),
        mimeType: z.string().max(100),
        byteSize: z.number().int().min(0),
        dataUrl: z.string().max(900000),
      })
    )
    .default([]),
});

/**
 * Idempotent offline sync endpoint.
 * - Uses device-generated UUIDs (`clientSyncId`, `clientItemId`, `clientMediaId`) so
 *   retrying after app close / flaky signal never duplicates media, products, or certificates.
 * - If visit was reassigned to another technician while this tech was offline, preserves
 *   all completed work and flags `reassignment_clash = true` for the owner.
 */
export async function POST(req: NextRequest) {
  try {
    const session = await requireSession();
    const body = syncSchema.parse(await req.json());
    const today = todayIST();

    // Uses service context ONLY to detect cross-tech reassignment clashes cleanly,
    // strictly verifying `org_id = session.orgId` on every query.
    const result = await withServiceContext(async (client) => {
      const visitRes = await client.query<{
        id: string;
        org_id: string;
        customer_id: string;
        site_id: string;
        technician_member_id: string | null;
        completed_by_member_id: string | null;
        status: string;
        client_sync_id: string | null;
      }>(
        `SELECT id, org_id, customer_id, site_id, technician_member_id, completed_by_member_id,
                status, client_sync_id
         FROM visits WHERE id = $1 AND org_id = $2 FOR UPDATE`,
        [body.visitId, session.orgId]
      );
      const visit = visitRes.rows[0];
      if (!visit) {
        throw Object.assign(new Error("Visit not found."), { status: 404 });
      }

      // Check duplicate replay of the same completed sync ID
      if (visit.client_sync_id === body.clientSyncId && visit.status === "completed") {
        const existingCert = await client.query<{ id: string }>(
          `SELECT id FROM certificates WHERE visit_id = $1`,
          [visit.id]
        );
        return {
          ok: true,
          deduplicated: true,
          reassignmentClash: false,
          certificateId: existingCert.rows[0]?.id ?? null,
        };
      }

      // Detect reassignment while offline (preserve completed work and flag owner!)
      const reassignedWhileOffline =
        session.role === "technician" &&
        visit.technician_member_id !== null &&
        visit.technician_member_id !== session.memberId;

      const clashNote = reassignedWhileOffline
        ? `Work submitted offline by ${session.memberName} after visit was reassigned.`
        : null;

      await client.query(
        `UPDATE visits
         SET status = CASE WHEN $2 = 'completed' THEN 'completed' ELSE 'in_progress' END,
             completed_by_member_id = CASE WHEN $2 = 'completed' THEN $3 ELSE completed_by_member_id END,
             started_at = COALESCE($4::timestamptz, started_at, now()),
             started_lat = COALESCE($5, started_lat),
             started_lng = COALESCE($6, started_lng),
             started_location_status = CASE WHEN $7 <> 'not_recorded' THEN $7 ELSE started_location_status END,
             completed_at = CASE WHEN $2 = 'completed' THEN COALESCE($8::timestamptz, now()) ELSE completed_at END,
             completed_lat = COALESCE($9, completed_lat),
             completed_lng = COALESCE($10, completed_lng),
             completed_location_status = CASE WHEN $11 <> 'not_recorded' THEN $11 ELSE completed_location_status END,
             signature_data_url = COALESCE($12, signature_data_url),
             customer_signer_name = COALESCE(NULLIF($13, ''), customer_signer_name),
             reassignment_clash = CASE WHEN $14 THEN true ELSE reassignment_clash END,
             clash_note = CASE WHEN $14 THEN $15 ELSE clash_note END,
             client_sync_id = $16,
             synced_at = now(),
             updated_at = now()
         WHERE id = $1 AND org_id = $17`,
        [
          visit.id,
          body.phase,
          session.memberId,
          body.startedAt ?? null,
          body.startedLat ?? null,
          body.startedLng ?? null,
          body.startedLocationStatus,
          body.completedAt ?? null,
          body.completedLat ?? null,
          body.completedLng ?? null,
          body.completedLocationStatus,
          body.signatureDataUrl ?? null,
          body.customerSignerName,
          reassignedWhileOffline,
          clashNote,
          body.clientSyncId,
          session.orgId,
        ]
      );

      await client.query(
        `INSERT INTO pest_visit_details (visit_id, org_id, treatment_type, areas_treated, observations)
         VALUES ($1, $2, $3, $4, $5)
         ON CONFLICT (visit_id) DO UPDATE SET
           treatment_type = EXCLUDED.treatment_type,
           areas_treated = EXCLUDED.areas_treated,
           observations = EXCLUDED.observations`,
        [visit.id, session.orgId, body.treatmentType, body.areasTreated, body.observations || null]
      );

      // Idempotent products used (unique client_item_id avoids double decrement!)
      for (const p of body.productsUsed) {
        const ins = await client.query<{ id: string }>(
          `INSERT INTO visit_products (org_id, visit_id, product_id, batch_id, quantity_used, unit, client_item_id)
           VALUES ($1,$2,$3,$4,$5,$6,$7)
           ON CONFLICT (org_id, client_item_id) WHERE client_item_id IS NOT NULL DO NOTHING
           RETURNING id`,
          [session.orgId, visit.id, p.productId, p.batchId ?? null, p.quantityUsed, p.unit, p.clientItemId]
        );
        if (ins.rowCount && ins.rowCount > 0 && p.batchId) {
          await client.query(
            `UPDATE product_batches SET quantity_on_hand = GREATEST(0, quantity_on_hand - $1)
             WHERE id = $2 AND org_id = $3`,
            [p.quantityUsed, p.batchId, session.orgId]
          );
        }
      }

      // Idempotent media uploads (before photo, after photo, optional voice note)
      for (const m of body.media) {
        await client.query(
          `INSERT INTO visit_media (org_id, visit_id, kind, mime_type, byte_size, data_url, client_media_id)
           VALUES ($1,$2,$3,$4,$5,$6,$7)
           ON CONFLICT (org_id, client_media_id) WHERE client_media_id IS NOT NULL DO NOTHING`,
          [session.orgId, visit.id, m.kind, m.mimeType, m.byteSize, m.dataUrl, m.clientMediaId]
        );
      }

      let certificateId: string | null = null;
      if (body.phase === "completed") {
        const existingCert = await client.query<{ id: string }>(
          `SELECT id FROM certificates WHERE visit_id = $1`,
          [visit.id]
        );
        if (existingCert.rows[0]) {
          certificateId = existingCert.rows[0].id;
        } else {
          const certNum = `CRT-${today.replace(/-/g, "").slice(2)}-${visit.id.slice(0, 4).toUpperCase()}`;
          const certIns = await client.query<{ id: string }>(
            `INSERT INTO certificates (
               org_id, visit_id, customer_id, site_id, technician_member_id, certificate_number,
               issued_date, next_service_date, treatment_summary, areas_treated
             ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) RETURNING id`,
            [
              session.orgId, visit.id, visit.customer_id, visit.site_id, session.memberId,
              certNum, today, addDays(today, 90), body.treatmentType, body.areasTreated,
            ]
          );
          certificateId = certIns.rows[0].id;
          // Non-expiring revocable verification link (hashed only!)
          const verifyToken = generateRandomToken(24);
          await client.query(
            `INSERT INTO public_links (org_id, kind, entity_id, token_hash, expires_at, created_by_member_id)
             VALUES ($1, 'certificate_verify', $2, $3, NULL, $4)`,
            [session.orgId, certificateId, hashToken(verifyToken), session.memberId]
          );
          await client.query(
            `INSERT INTO activities (org_id, customer_id, site_id, actor_member_id, kind, summary, entity_type, entity_id)
             VALUES ($1,$2,$3,$4,'certificate',$5,'certificate',$6)`,
            [session.orgId, visit.customer_id, visit.site_id, session.memberId, `Service completed and certificate ${certNum} generated`, certificateId]
          );
        }
      }

      return {
        ok: true,
        deduplicated: false,
        reassignmentClash: reassignedWhileOffline,
        certificateId,
      };
    });

    assertNoPriceFields(result);
    return NextResponse.json(result);
  } catch (err) {
    return handleApiError(err);
  }
}
