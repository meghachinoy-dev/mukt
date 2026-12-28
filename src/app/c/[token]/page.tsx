import { notFound } from "next/navigation";
import { withServiceContext } from "@/lib/db";
import { hashToken } from "@/lib/auth/crypto";
import { formatDisplayDate } from "@/lib/domain/dates";
import { LABEL_COLOUR_CLASSES, type LabelColourClass } from "@/lib/config/app";

export const dynamic = "force-dynamic";

export default async function CertificateViewPage({
  params,
}: {
  params: Promise<{ token: string }>;
}) {
  const { token } = await params;
  const tokenHash = hashToken(decodeURIComponent(token));

  const record = await withServiceContext(async (client) => {
    const linkRes = await client.query<{
      entity_id: string;
      expires_at: string | null;
      revoked_at: string | null;
    }>(
      `SELECT entity_id, expires_at::text, revoked_at::text FROM public_links
       WHERE token_hash = $1 AND kind = 'certificate_view'`,
      [tokenHash]
    );
    const link = linkRes.rows[0];
    if (!link) return null;
    if (link.revoked_at) return { state: "revoked" as const };
    if (link.expires_at && new Date(link.expires_at).getTime() < Date.now()) {
      return { state: "expired" as const };
    }
    const certRes = await client.query<{
      id: string;
      visit_id: string;
      certificate_number: string;
      issued_date: string;
      next_service_date: string | null;
      treatment_summary: string;
      treatment_summary_hi: string | null;
      areas_treated: string[];
      org_name: string;
      licence_number: string | null;
      customer_name: string;
      site_name: string;
      site_address: string;
      technician_name: string | null;
      signature_data_url: string | null;
    }>(
      `SELECT c.id, c.visit_id, c.certificate_number, c.issued_date::text,
              c.next_service_date::text, c.treatment_summary, c.treatment_summary_hi,
              c.areas_treated, o.name AS org_name, o.licence_number,
              cu.name AS customer_name, s.name AS site_name, s.address AS site_address,
              m.name AS technician_name, v.signature_data_url
       FROM certificates c
       JOIN orgs o ON o.id = c.org_id
       JOIN customers cu ON cu.id = c.customer_id
       JOIN sites s ON s.id = c.site_id
       JOIN visits v ON v.id = c.visit_id
       LEFT JOIN members m ON m.id = c.technician_member_id
       WHERE c.id = $1`,
      [link.entity_id]
    );
    const cert = certRes.rows[0];
    if (!cert) return null;
    const [media, prods] = await Promise.all([
      client.query<{ kind: string; data_url: string }>(
        `SELECT kind, data_url FROM visit_media WHERE visit_id = $1 AND kind IN ('before_photo','after_photo')`,
        [cert.visit_id]
      ),
      client.query<{ name: string; label_colour_class: LabelColourClass; quantity_used: string; unit: string }>(
        `SELECT p.name, p.label_colour_class, vp.quantity_used::text, vp.unit
         FROM visit_products vp JOIN products p ON p.id = vp.product_id WHERE vp.visit_id = $1`,
        [cert.visit_id]
      ),
    ]);
    return { state: "ok" as const, cert, media: media.rows, prods: prods.rows };
  });

  if (!record) notFound();
  if (record.state !== "ok") {
    return (
      <main className="min-h-screen bg-[var(--bg)] flex items-center justify-center px-4">
        <div className="max-w-sm bg-white border border-[var(--rule)] rounded-md p-6 text-center">
          <h1 className="text-[20px] font-semibold">
            {record.state === "expired" ? "This certificate link has expired" : "This certificate was revoked"}
          </h1>
          <p className="mt-2 text-[14px] text-[var(--ink-muted)]">
            Ask your pest control provider to share a fresh link.
          </p>
        </div>
      </main>
    );
  }

  const { cert, media, prods } = record;
  return (
    <main className="min-h-screen bg-[var(--bg)] py-8 px-4">
      <div className="max-w-xl mx-auto bg-white border border-[var(--rule)] rounded-md p-5 space-y-4">
        <div className="border-b border-[var(--rule)] pb-3">
          <h1 className="text-[20px] font-semibold text-[var(--brand)]">{cert.org_name}</h1>
          <div className="text-[14px] text-[var(--ink-muted)] tabular-nums">
            {cert.certificate_number} · {formatDisplayDate(cert.issued_date)}
          </div>
        </div>
        <div className="text-[15px] space-y-1">
          <div><strong>{cert.customer_name}</strong> — {cert.site_name}</div>
          <div className="text-[var(--ink-muted)]">{cert.site_address}</div>
          <div>Treatment: {cert.treatment_summary}{cert.treatment_summary_hi ? ` / ${cert.treatment_summary_hi}` : ""}</div>
          <div>Areas: {(cert.areas_treated ?? []).join(", ")}</div>
          <div>Next service: {formatDisplayDate(cert.next_service_date)}</div>
        </div>
        {prods.length > 0 && (
          <div className="border-t border-[var(--rule)] pt-3 space-y-1">
            <h2 className="text-[14px] font-semibold">Products used</h2>
            {prods.map((p, i) => (
              <div key={i} className="text-[14px] flex justify-between">
                <span>{p.name} ({LABEL_COLOUR_CLASSES[p.label_colour_class].labelEn})</span>
                <span className="tabular-nums">{p.quantity_used} {p.unit}</span>
              </div>
            ))}
          </div>
        )}
        {media.length > 0 && (
          <div className="grid grid-cols-2 gap-2 pt-2">
            {media.map((m, i) => (
              <div key={i} className="border border-[var(--rule)] rounded p-1.5">
                <div className="text-[12px] text-[var(--ink-muted)] mb-1 capitalize">{m.kind.replace("_", " ")}</div>
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={m.data_url} alt={m.kind} className="w-full h-36 object-cover rounded" />
              </div>
            ))}
          </div>
        )}
        {cert.signature_data_url && (
          <div className="pt-2 border-t border-[var(--rule)]">
            <div className="text-[12px] text-[var(--ink-muted)]">Customer signature</div>
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={cert.signature_data_url} alt="Signature" className="h-14 mt-1" />
          </div>
        )}
      </div>
    </main>
  );
}
