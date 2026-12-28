import { notFound } from "next/navigation";
import QRCode from "qrcode";
import { withServiceContext } from "@/lib/db";
import { hashToken } from "@/lib/auth/crypto";
import { formatInr } from "@/lib/domain/money";
import { formatDisplayDate } from "@/lib/domain/dates";
import { PublicPayClient } from "@/components/PublicPayClient";

export const dynamic = "force-dynamic";

export default async function PublicPayPage({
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
       WHERE token_hash = $1 AND kind = 'pay'`,
      [tokenHash]
    );
    const link = linkRes.rows[0];
    if (!link) return null;
    if (link.revoked_at) return { state: "revoked" as const };
    if (link.expires_at && new Date(link.expires_at).getTime() < Date.now()) {
      return { state: "expired" as const };
    }

    const invRes = await client.query<{
      invoice_number: string | null;
      kind: string;
      due_date: string;
      total_paise: string;
      paid_paise: string;
      tds_paise: string;
      balance_paise: string;
      customer_name: string;
      org_name: string;
      upi_id: string | null;
      upi_payee_name: string | null;
    }>(
      `SELECT i.invoice_number, i.kind, i.due_date::text,
              i.total_paise::text, i.paid_paise::text, i.tds_paise::text, i.balance_paise::text,
              cu.name AS customer_name, o.name AS org_name,
              b.upi_id, b.upi_payee_name
       FROM invoices i
       JOIN customers cu ON cu.id = i.customer_id
       JOIN orgs o ON o.id = i.org_id
       JOIN org_billing_settings b ON b.org_id = i.org_id
       WHERE i.id = $1 AND i.org_id = $2`,
      [link.entity_id, link.org_id]
    );
    const inv = invRes.rows[0];
    if (!inv) return null;
    return { state: "ok" as const, inv };
  });

  if (!record) notFound();
  if (record.state !== "ok") {
    return (
      <main className="min-h-screen bg-[var(--bg)] flex items-center justify-center px-4">
        <div className="max-w-sm bg-white border border-[var(--rule)] rounded-md p-6 text-center">
          <h1 className="text-[20px] font-semibold">
            {record.state === "expired" ? "This payment link has expired" : "This payment link is inactive"}
          </h1>
          <p className="mt-2 text-[14px] text-[var(--ink-muted)]">
            Ask the company to send a new payment link on WhatsApp.
          </p>
        </div>
      </main>
    );
  }

  const { inv } = record;
  const balancePaise = Number(inv.balance_paise);
  const upiUri =
    inv.upi_id && balancePaise > 0
      ? `upi://pay?pa=${encodeURIComponent(inv.upi_id)}&pn=${encodeURIComponent(inv.upi_payee_name || inv.org_name)}&am=${(balancePaise / 100).toFixed(2)}&cu=INR&tn=${encodeURIComponent(inv.invoice_number || "Pest control payment")}`
      : null;
  const qrSvg = upiUri ? await QRCode.toString(upiUri, { type: "svg", margin: 1 }) : null;

  return (
    <main className="min-h-screen bg-[var(--bg)] py-8 px-4">
      <div className="max-w-md mx-auto bg-white border border-[var(--rule)] rounded-md p-5 space-y-5">
        <div>
          <div className="text-[14px] font-medium text-[var(--brand)]">{inv.org_name}</div>
          <h1 className="text-[22px] font-semibold mt-0.5">{inv.customer_name}</h1>
          <p className="text-[14px] text-[var(--ink-muted)] tabular-nums">
            {inv.kind === "opening_balance" ? "Opening balance" : inv.invoice_number || "Invoice"} · Due {formatDisplayDate(inv.due_date)}
          </p>
        </div>

        <div className="flex items-baseline justify-between">
          <span className="text-[15px] text-[var(--ink-muted)]">Balance due</span>
          <span className="text-[32px] font-semibold tabular-nums text-[var(--ink)]">
            {formatInr(balancePaise)}
          </span>
        </div>

        <PublicPayClient
          token={decoded}
          upiId={inv.upi_id}
          upiUri={upiUri}
          balancePaise={balancePaise}
          qrSvg={qrSvg}
        />
      </div>
    </main>
  );
}
