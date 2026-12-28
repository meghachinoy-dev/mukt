import { redirect } from "next/navigation";
import { getSession } from "@/lib/auth/session";
import { TechJobCardClient } from "@/components/TechJobCardClient";

export const dynamic = "force-dynamic";

export default async function TechPage() {
  const session = await getSession();
  if (!session) redirect("/");
  return <TechJobCardClient initialLocale={session.preferredLocale} />;
}
