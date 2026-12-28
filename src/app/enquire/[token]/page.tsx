import { notFound } from "next/navigation";
import { withServiceContext } from "@/lib/db";
import { hashToken } from "@/lib/auth/crypto";
import { PublicEnquireClient } from "@/components/PublicEnquireClient";

export const dynamic = "force-dynamic";

export default async function PublicEnquirePage({
  params,
}: {
  params: Promise<{ token: string }>;
}) {
  const { token } = await params;
  const decoded = decodeURIComponent(token);
  const tokenHash = hashToken(decoded);

  const row = await withServiceContext(async (client) => {
    const r = await client.query<{ org_name: string; expires_at: string | null }>(
      `SELECT o.name AS org_name, l.expires_at::text
       FROM public_links l JOIN orgs o ON o.id = l.org_id
       WHERE l.token_hash = $1 AND l.kind = 'enquiry_form' AND l.revoked_at IS NULL`,
      [tokenHash]
    );
    return r.rows[0] ?? null;
  });

  if (!row) notFound();
  if (row.expires_at && new Date(row.expires_at).getTime() < Date.now()) {
    return (
      <main className="min-h-screen bg-[var(--bg)] flex items-center justify-center px-4">
        <div className="max-w-sm bg-white border border-[var(--rule)] rounded-md p-6 text-center">
          <h1 className="text-[20px] font-semibold">This enquiry form has expired</h1>
        </div>
      </main>
    );
  }

  return (
    <main className="min-h-screen bg-[var(--bg)] py-10 px-4">
      <div className="max-w-md mx-auto bg-white border border-[var(--rule)] rounded-md p-6 space-y-4">
        <div>
          <h1 className="text-[22px] font-semibold text-[var(--ink)]">{row.org_name}</h1>
          <p className="text-[14px] text-[var(--ink-muted)]">Request a pest control quote or inspection</p>
        </div>
        <PublicEnquireClient token={decoded} orgName={row.org_name} />
      </div>
    </main>
  );
}
