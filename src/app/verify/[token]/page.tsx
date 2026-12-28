import { notFound } from "next/navigation";
import { withServiceContext } from "@/lib/db";
import { hashToken } from "@/lib/auth/crypto";
import { formatDisplayDate } from "@/lib/domain/dates";
import { LABEL_COLOUR_CLASSES, type LabelColourClass } from "@/lib/config/app";
import { ShieldCheck, ShieldX } from "lucide-react";

export const dynamic = "force-dynamic";

export default async function VerifyCertificatePage({
  params,
}: {
  params: Promise<{ token: string }>;
}) {
  const { token } = await params;
  const tokenHash = hashToken(decodeURIComponent(token));

  const record = await withServiceContext(async (client) => {
    const linkRes = await client.query<{
      entity_id: string;
      revoked_at: string | null;
    }>(
      `SELECT entity_id, revoked_at::text FROM public_links
       WHERE token_hash = $1 AND kind = 'certificate_verify'`,
      [tokenHash]
    );
    const link = linkRes.rows[0];
    if (!link) return null;

    const certRes = await client.query<{
      id: string;
      visit_id: string;
      certificate_number: string;
      issued_date: string;
      next_service_date: string | null;
      treatment_summary: string;
      treatment_summary_hi: string | null;
      areas_treated: string[];
      revoked_at: string | null;
      revoke_reason: string | null;
      org_name: string;
      licence_number: string | null;
      site_name: string;
      site_area: string | null;
      site_city: string;
      technician_name: string | null;
    }>(
      `SELECT c.id, c.visit_id, c.certificate_number, c.issued_date::text,
              c.next_service_date::text, c.treatment_summary, c.treatment_summary_hi,
              c.areas_treated, c.revoked_at::text, c.revoke_reason,
              o.name AS org_name, o.licence_number,
              s.name AS site_name, s.area AS site_area, s.city AS site_city,
              m.name AS technician_name
       FROM certificates c
       JOIN orgs o ON o.id = c.org_id
       JOIN sites s ON s.id = c.site_id
       LEFT JOIN members m ON m.id = c.technician_member_id
       WHERE c.id = $1`,
      [link.entity_id]
    );
    const cert = certRes.rows[0];
    if (!cert) return null;

    const prods = await client.query<{
      name: string;
      label_colour_class: LabelColourClass;
      registration_number: string;
      quantity_used: string;
      unit: string;
    }>(
      `SELECT p.name, p.label_colour_class, p.registration_number,
              vp.quantity_used::text, vp.unit
       FROM visit_products vp
       JOIN products p ON p.id = vp.product_id
       WHERE vp.visit_id = $1`,
      [cert.visit_id]
    );

    return {
      cert,
      isRevoked: Boolean(link.revoked_at || cert.revoked_at),
      products: prods.rows,
    };
  });

  if (!record) notFound();
  const { cert, isRevoked, products } = record;

  return (
    <main className="min-h-screen bg-[var(--bg)] py-8 px-4">
      <div className="max-w-lg mx-auto bg-[var(--surface)] border border-[var(--rule)] rounded-md overflow-hidden">
        <div className="px-5 py-4 border-b border-[var(--rule)] flex items-center justify-between gap-3">
          <div>
            <h1 className="text-[19px] font-semibold text-[var(--ink)]">{cert.org_name}</h1>
            {cert.licence_number && (
              <p className="text-[13px] text-[var(--ink-muted)]">Licence: {cert.licence_number}</p>
            )}
          </div>
          {isRevoked ? (
            <span className="inline-flex items-center gap-1.5 text-[14px] font-semibold text-[var(--risk)]">
              <ShieldX className="w-5 h-5" /> Revoked
            </span>
          ) : (
            <span className="inline-flex items-center gap-1.5 text-[14px] font-semibold text-[var(--brand)]">
              <ShieldCheck className="w-5 h-5" /> Verified
            </span>
          )}
        </div>

        <div className="p-5 space-y-4">
          {isRevoked && (
            <div className="px-4 py-3 bg-[var(--risk-tint)] border border-[#EABAB2] text-[var(--risk)] rounded-md text-[14px]">
              This certificate was revoked{cert.revoke_reason ? `: ${cert.revoke_reason}` : "."}
            </div>
          )}

          <dl className="divide-y divide-[var(--rule)] text-[15px]">
            <div className="py-2.5 flex justify-between gap-3">
              <dt className="text-[var(--ink-muted)]">Certificate No.</dt>
              <dd className="font-semibold tabular-nums">{cert.certificate_number}</dd>
            </div>
            <div className="py-2.5 flex justify-between gap-3">
              <dt className="text-[var(--ink-muted)]">Premises</dt>
              <dd className="font-medium text-right">{cert.site_name}</dd>
            </div>
            <div className="py-2.5 flex justify-between gap-3">
              <dt className="text-[var(--ink-muted)]">Area</dt>
              <dd className="text-right">{[cert.site_area, cert.site_city].filter(Boolean).join(", ")}</dd>
            </div>
            <div className="py-2.5 flex justify-between gap-3">
              <dt className="text-[var(--ink-muted)]">Service date</dt>
              <dd className="tabular-nums">{formatDisplayDate(cert.issued_date)}</dd>
            </div>
            <div className="py-2.5 flex justify-between gap-3">
              <dt className="text-[var(--ink-muted)]">Treatment</dt>
              <dd className="text-right">
                {cert.treatment_summary}
                {cert.treatment_summary_hi ? ` / ${cert.treatment_summary_hi}` : ""}
              </dd>
            </div>
            <div className="py-2.5 flex justify-between gap-3">
              <dt className="text-[var(--ink-muted)]">Areas covered</dt>
              <dd className="text-right">{(cert.areas_treated ?? []).join(", ") || "—"}</dd>
            </div>
            <div className="py-2.5 flex justify-between gap-3">
              <dt className="text-[var(--ink-muted)]">Technician</dt>
              <dd className="text-right">{cert.technician_name || "—"}</dd>
            </div>
            <div className="py-2.5 flex justify-between gap-3">
              <dt className="text-[var(--ink-muted)]">Next service date</dt>
              <dd className="tabular-nums">{formatDisplayDate(cert.next_service_date)}</dd>
            </div>
          </dl>

          {products.length > 0 && (
            <div className="pt-2">
              <h2 className="text-[14px] font-semibold text-[var(--ink-muted)] mb-2">Products recorded</h2>
              <div className="border-t border-[var(--rule)] divide-y divide-[var(--rule)]">
                {products.map((p, idx) => {
                  const cls = LABEL_COLOUR_CLASSES[p.label_colour_class];
                  return (
                    <div key={idx} className="py-2.5 flex justify-between gap-2 text-[14px]">
                      <div>
                        <div className="font-medium">{p.name}</div>
                        <div className="flex items-center gap-1.5 text-[12px] text-[var(--ink-muted)]">
                          <span className="inline-block w-2.5 h-2.5 rounded-xs" style={{ backgroundColor: cls.hex }} />
                          <span>{cls.labelEn}</span>
                        </div>
                      </div>
                      <span className="tabular-nums shrink-0">{p.quantity_used} {p.unit}</span>
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          <p className="text-[12px] text-[var(--ink-subtle)] pt-3 border-t border-[var(--rule)]">
            This verification page never expires and intentionally hides phone numbers and billing amounts.
          </p>
        </div>
      </div>
    </main>
  );
}
