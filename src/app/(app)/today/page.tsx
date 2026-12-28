import { withOrgContext } from "@/lib/db";
import { requireStaff } from "@/lib/auth/session";
import { loadTodaySummaryFromDb } from "@/lib/server/today-service";
import { TodayClient } from "@/components/TodayClient";

export const dynamic = "force-dynamic";

export default async function TodayPage() {
  const session = await requireStaff();
  const initialData = await withOrgContext(session, (client) =>
    loadTodaySummaryFromDb(client, session.orgId)
  );
  return <TodayClient initialData={initialData} />;
}
