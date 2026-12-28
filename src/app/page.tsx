import { redirect } from "next/navigation";
import { getSession } from "@/lib/auth/session";
import { LandingClient } from "@/components/LandingClient";

export const dynamic = "force-dynamic";

export default async function HomePage({
  searchParams,
}: {
  searchParams: Promise<{ error?: string }>;
}) {
  const session = await getSession();
  const params = await searchParams;
  if (session && !params.error) {
    redirect(session.role === "technician" ? "/tech" : "/today");
  }
  const googleEnabled = Boolean(
    process.env.GOOGLE_CLIENT_ID && process.env.GOOGLE_CLIENT_SECRET
  );
  return <LandingClient googleEnabled={googleEnabled} initialError={params.error} />;
}
