import { notFound } from "next/navigation";
import { withServiceContext } from "@/lib/db";
import { hashToken } from "@/lib/auth/crypto";
import { formatInr } from "@/lib/domain/money";
import { formatDisplayDate } from "@/lib/domain/dates";
import { PublicRenewClient } from "@/components/PublicRenewClient";

export const dynamic = "force-dynamic";

export default async function PublicRenewPage({
  params,
}: {
  params: Promise<{ token: string }>;
}) {
  const { token } = await params;
  const decoded = decodeURIComponent(token);
  const tokenHash = hashToken(decoded);

  const record = await withServiceContext(async (client) => {
    const linkRes = await client.query<{
      org_id: string;
      entity_id: string;
      expires_at: string | null;
      revoked_at: string | null;
    }>(
      `SELECT org_id, entity_id, expires_at::text, revoked_at::text FROM public_links
       WHERE token_hash = $1 AND kind = 'renewal_quote'`,
      [tokenHash]
    );
    const link = linkRes.rows[0];
    if (!link) return null;
    if (link.revoked_at) return { state: "revoked" as const };
    if (link.expires_at && new Date(link.expires_at).getTime() < Date.now()) {
      return { state: "expired" as const };
    }

    const qRes = await client.query<{
      id: string;
      contract_id: string;
      customer_id: string;
      site_id: string;
      price_ex_gst_paise: string;
      gst_rate_bps: number;
      cgst_paise: string;
      sgst_paise: string;
      igst_paise: string;
      round_off_paise: string;
      total_paise: string;
      proposed_start_date: string;
      proposed_end_date: string;
      status: string;
      org_name: string;
      customer_name: string;
      site_name: string;
      site_address: string;
      contract_title: string;
    }>(
      `SELECT q.id, q.contract_id, q.customer_id, q.site_id, q.price_ex_gst_paise, q.gst_rate_bps,
              q.cgst_paise, q.sgst_paise, q.igst_paise, q.round_off_paise, q.total_paise,
              q.proposed_start_date::text AS proposed_start_date,
              q.proposed_end_date::text AS proposed_end_date,
              q.status, o.name AS org_name, cu.name AS customer_name,
              s.name AS site_name, s.address AS site_address,
              c.title AS contract_title
       FROM quotes q
       JOIN orgs o ON o.id = q.org_id
       JOIN customers cu ON cu.id = q.customer_id
       JOIN sites s ON s.id = q.site_id
       JOIN contracts c ON c.id = q.contract_id
       WHERE q.id = $1 AND q.org_id = $2`,
      [link.entity_id, link.org_id]
    );
    const quote = qRes.rows[0];
    if (!quote) return null;

    const [visits, photos, certs] = await Promise.all([
      client.query<{ id: string; scheduled_date: string; treatment_type: string | null }>(
        `SELECT v.id, v.scheduled_date::text, p.treatment_type
         FROM visits v LEFT JOIN pest_visit_details p ON p.visit_id = v.id
         WHERE v.site_id = $1 AND v.status = 'completed'
         ORDER BY v.scheduled_date DESC LIMIT 8`,
        [quote.site_id]
      ),
      client.query<{ kind: string; data_url: string }>(
        `SELECT m.kind, m.data_url FROM visit_media m
         JOIN visits v ON v.id = m.visit_id
         WHERE v.site_id = $1 AND m.kind IN ('before_photo','after_photo')
         ORDER BY m.created_at DESC LIMIT 4`,
        [quote.site_id]
      ),
      client.query<{ certificate_number: string; issued_date: string }>(
        `SELECT certificate_number, issued_date::text FROM certificates
         WHERE site_id = $1 AND revoked_at IS NULL
         ORDER BY issued_date DESC LIMIT 6`,
        [quote.site_id]
      ),
    ]);

    return {
      state: "ok" as const,
      quote,
      visits: visits.rows,
      photos: photos.rows,
      certs: certs.rows,
    };
  });

  if (!record) notFound();
  if (record.state !== "ok") {
    return (
      <main className="min-h-screen bg-[var(--bg)] flex items-center justify-center px-4">
        <div className="max-w-sm bg-white border border-[var(--rule)] rounded-md p-6 text-center">
          <h1 className="text-[20px] font-semibold">
            {record.state === "expired" ? "This renewal link has expired" : "This renewal link is inactive"}
          </h1>
          <p className="mt-2 text-[14px] text-[var(--ink-muted)]">
            Ask your provider to share a fresh renewal quote.
          </p>
        </div>
      </main>
    );
  }

  const { quote, visits, photos, certs } = record;
  const gstApplied = quote.gst_rate_bps > 0;

  return (
    <main className="min-h-screen bg-[var(--bg)] py-8 px-4">
      <div className="max-w-lg mx-auto bg-white border border-[var(--rule)] rounded-md p-5 space-y-6">
        <div className="border-b border-[var(--rule)] pb-4">
          <div className="text-[14px] font-medium text-[var(--brand)]">{quote.org_name}</div>
          <h1 className="text-[22px] font-semibold mt-0.5">{quote.customer_name}</h1>
          <p className="text-[14px] text-[var(--ink-muted)]">
            {quote.site_name} · {quote.contract_title}
          </p>
        </div>

        {/* New Term & Price */}
        <div className="space-y-2 text-[15px]">
          <div className="flex justify-between">
            <span className="text-[var(--ink-muted)]">New term</span>
            <span className="tabular-nums font-medium">
              {formatDisplayDate(quote.proposed_start_date)} – {formatDisplayDate(quote.proposed_end_date)}
            </span>
          </div>
          <div className="flex justify-between">
            <span className="text-[var(--ink-muted)]">Subtotal</span>
            <span className="tabular-nums">{formatInr(Number(quote.price_ex_gst_paise))}</span>
          </div>
          {gstApplied && Number(quote.cgst_paise) > 0 && (
            <>
              <div className="flex justify-between">
                <span className="text-[var(--ink-muted)]">CGST + SGST</span>
                <span className="tabular-nums">
                  {formatInr(Number(quote.cgst_paise) + Number(quote.sgst_paise))}
                </span>
              </div>
            </>
          )}
          {gstApplied && Number(quote.igst_paise) > 0 && (
            <div className="flex justify-between">
              <span className="text-[var(--ink-muted)]">IGST</span>
              <span className="tabular-nums">{formatInr(Number(quote.igst_paise))}</span>
            </div>
          )}
          {Number(quote.round_off_paise) !== 0 && (
            <div className="flex justify-between">
              <span className="text-[var(--ink-muted)]">Round off</span>
              <span className="tabular-nums">
                {Number(quote.round_off_paise) < 0 ? "-" : "+"}
                {formatInr(Math.abs(Number(quote.round_off_paise)))}
              </span>
            </div>
          )}
          <div className="flex justify-between items-baseline pt-2 border-t border-[var(--rule)]">
            <span className="font-semibold text-[16px]">Total{gstApplied ? " (incl. GST)" : ""}</span>
            <span className="text-[26px] font-semibold tabular-nums text-[var(--ink)]">
              {formatInr(Number(quote.total_paise))}
            </span>
          </div>
        </div>

        <PublicRenewClient token={decoded} initialStatus={quote.status} />

        {/* Past Year Proof */}
        {(visits.length > 0 || certs.length > 0 || photos.length > 0) && (
          <section className="pt-4 border-t border-[var(--rule)] space-y-4">
            <h2 className="text-[16px] font-semibold">Last year&apos;s service record</h2>

            {photos.length > 0 && (
              <div className="grid grid-cols-2 gap-2">
                {photos.map((p, i) => (
                  <div key={i} className="border border-[var(--rule)] rounded p-1">
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img src={p.data_url} alt={p.kind} className="w-full h-24 object-cover rounded" />
                  </div>
                ))}
              </div>
            )}

            {visits.length > 0 && (
              <ul className="divide-y divide-[var(--rule)] text-[14px]">
                {visits.map((v) => (
                  <li key={v.id} className="py-2 flex justify-between">
                    <span>{v.treatment_type || "Pest control visit"}</span>
                    <span className="text-[var(--ink-muted)] tabular-nums">{formatDisplayDate(v.scheduled_date)}</span>
                  </li>
                ))}
              </ul>
            )}

            {certs.length > 0 && (
              <div className="text-[13px] text-[var(--ink-muted)]">
                Certificates issued: {certs.map((c) => c.certificate_number).join(", ")}
              </div>
            )}
          </section>
        )}
      </div>
    </main>
  );
}
