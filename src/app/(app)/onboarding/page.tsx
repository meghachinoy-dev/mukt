import { requireOwner } from "@/lib/auth/session";
import { OnboardingClient } from "@/components/OnboardingClient";

export const dynamic = "force-dynamic";

export default async function OnboardingPage() {
  const session = await requireOwner();
  return <OnboardingClient initialName={session.orgName} />;
}
