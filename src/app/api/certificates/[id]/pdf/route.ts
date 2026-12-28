import { NextRequest, NextResponse } from "next/server";
import { withServiceContext } from "@/lib/db";
import { requireSession, handleApiError } from "@/lib/auth/session";
import { generateRandomToken, hashToken } from "@/lib/auth/crypto";
import { buildCertificateHtml } from "@/lib/pdf/certificate-html";
import { renderHtmlToPdf } from "@/lib/pdf/render-pdf";
import type { LabelColourClass } from "@/lib/config/app";

export async function GET(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const session = await requireSession();
    const { id } = await context.params;
    const rawLang = req.nextUrl.searchParams.get("lang") || "bilingual";
    const lang = rawLang === "en" || rawLang === "hi" ? rawLang : "bilingual";

    const data = await withServiceContext(async (client) => {
      const certRes = await client.query<{
        id: string;
        org_id: string;
        visit_id: string;
        certificate_number: string;
        issued_date: string;
        next_service_date: string | null;
        treatment_summary: string;
        treatment_summary_hi: string | null;
        areas_treated: string[];
        revoked_at: string | null;
        org_name: string;
        licence_number: string | null;
        org_address: string | null;
        customer_name: string;
        customer_name_hi: string | null;
        site_name: string;
        site_address: string;
        site_type: string;
        technician_member_id: string | null;
        technician_name: string | null;
        signature_data_url: string | null;
        customer_signer_name: string | null;
      }>(
        `SELECT c.id, c.org_id, c.visit_id, c.certificate_number, c.issued_date::text,
                c.next_service_date::text, c.treatment_summary, c.treatment_summary_hi,
                c.areas_treated, c.revoked_at::text,
                o.name AS org_name, o.licence_number, o.address AS org_address,
                cu.name AS customer_name, cu.name_hi AS customer_name_hi,
                s.name AS site_name, s.address AS site_address, s.site_type,
                c.technician_member_id, m.name AS technician_name,
                v.signature_data_url, v.customer_signer_name
         FROM certificates c
         JOIN orgs o ON o.id = c.org_id
         JOIN customers cu ON cu.id = c.customer_id
         JOIN sites s ON s.id = c.site_id
         JOIN visits v ON v.id = c.visit_id
         LEFT JOIN members m ON m.id = c.technician_member_id
         WHERE c.id = $1 AND c.org_id = $2`,
        [id, session.orgId]
      );
      const cert = certRes.rows[0];
      if (!cert) return null;
      if (session.role === "technician" && cert.technician_member_id !== session.memberId) {
        return "forbidden" as const;
      }

      const [prodRes, mediaRes] = await Promise.all([
        client.query<{
          name: string;
          active_ingredient: string | null;
          registration_number: string;
          label_colour_class: LabelColourClass;
          batch_number: string | null;
          quantity_used: string;
          unit: string;
          label_safety_notes: string;
        }>(
          `SELECT p.name, p.active_ingredient, p.registration_number, p.label_colour_class,
                  b.batch_number, vp.quantity_used::text, vp.unit, p.label_safety_notes
           FROM visit_products vp
           JOIN products p ON p.id = vp.product_id
           LEFT JOIN product_batches b ON b.id = vp.batch_id
           WHERE vp.visit_id = $1`,
          [cert.visit_id]
        ),
        client.query<{ kind: string; data_url: string }>(
          `SELECT kind, data_url FROM visit_media WHERE visit_id = $1 AND kind IN ('before_photo', 'after_photo')`,
          [cert.visit_id]
        ),
      ]);

      // Mint a fresh non-expiring verification QR link (stored hashed only)
      const verifyToken = generateRandomToken(24);
      await client.query(
        `INSERT INTO public_links (org_id, kind, entity_id, token_hash, expires_at, created_by_member_id)
         VALUES ($1, 'certificate_verify', $2, $3, NULL, $4)`,
        [session.orgId, cert.id, hashToken(verifyToken), session.memberId]
      );

      return { cert, products: prodRes.rows, media: mediaRes.rows, verifyToken };
    });

    if (!data) return NextResponse.json({ error: "Certificate not found." }, { status: 404 });
    if (data === "forbidden") return NextResponse.json({ error: "Forbidden." }, { status: 403 });

    const baseUrl = process.env.APP_BASE_URL || `${req.nextUrl.protocol}//${req.nextUrl.host}`;
    const html = await buildCertificateHtml(
      {
        orgName: data.cert.org_name,
        licenceNumber: data.cert.licence_number,
        orgAddress: data.cert.org_address,
        certificateNumber: data.cert.certificate_number,
        issuedDate: data.cert.issued_date,
        nextServiceDate: data.cert.next_service_date,
        siteName: data.cert.site_name,
        siteAddress: data.cert.site_address,
        siteType: data.cert.site_type,
        customerName: data.cert.customer_name,
        customerNameHi: data.cert.customer_name_hi,
        treatmentSummary: data.cert.treatment_summary,
        treatmentSummaryHi: data.cert.treatment_summary_hi,
        areasTreated: data.cert.areas_treated ?? [],
        technicianName: data.cert.technician_name || "Technician",
        products: data.products.map((p) => ({
          name: p.name,
          activeIngredient: p.active_ingredient,
          registrationNumber: p.registration_number,
          labelColourClass: p.label_colour_class,
          batchNumber: p.batch_number,
          quantityUsed: Number(p.quantity_used),
          unit: p.unit,
          labelSafetyNotes: p.label_safety_notes,
        })),
        beforePhotoUrl: data.media.find((m) => m.kind === "before_photo")?.data_url ?? null,
        afterPhotoUrl: data.media.find((m) => m.kind === "after_photo")?.data_url ?? null,
        signatureUrl: data.cert.signature_data_url,
        signerName: data.cert.customer_signer_name,
        verifyUrl: `${baseUrl}/verify/${encodeURIComponent(data.verifyToken)}`,
        revokedAt: data.cert.revoked_at,
      },
      lang
    );

    const pdf = await renderHtmlToPdf(html);
    return new NextResponse(new Uint8Array(pdf), {
      status: 200,
      headers: {
        "Content-Type": "application/pdf",
        "Content-Disposition": `inline; filename="${data.cert.certificate_number}.pdf"`,
        "Cache-Control": "no-store",
      },
    });
  } catch (err) {
    return handleApiError(err);
  }
}
