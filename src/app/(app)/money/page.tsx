import { Suspense } from "react";
import { MoneyClient } from "@/components/MoneyClient";

export const dynamic = "force-dynamic";

export default function MoneyPage() {
  return (
    <Suspense fallback={<div className="py-10 text-center text-[var(--ink-muted)]">Loading invoices…</div>}>
      <MoneyClient />
    </Suspense>
  );
}
