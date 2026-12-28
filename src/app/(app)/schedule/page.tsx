import { Suspense } from "react";
import { ScheduleClient } from "@/components/ScheduleClient";

export const dynamic = "force-dynamic";

export default function SchedulePage() {
  return (
    <Suspense fallback={<div className="py-10 text-center text-[var(--ink-muted)]">Loading schedule…</div>}>
      <ScheduleClient />
    </Suspense>
  );
}
