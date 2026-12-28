import { Suspense } from "react";
import { CustomersClient } from "@/components/CustomersClient";

export const dynamic = "force-dynamic";

export default function CustomersPage() {
  return (
    <Suspense fallback={<div className="py-10 text-center text-[var(--ink-muted)]">Loading…</div>}>
      <CustomersClient />
    </Suspense>
  );
}
