import { redirect } from "next/navigation";
import { getSession } from "@/lib/auth/session";
import { AppShell } from "@/components/AppShell";

export const dynamic = "force-dynamic";

export default async function AuthenticatedAppLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  const session = await getSession();
  if (!session) {
    redirect("/");
  }
  if (session.role === "technician") {
    redirect("/tech");
  }
  return (
    <AppShell
      user={{
        memberId: session.memberId,
        memberName: session.memberName,
        orgName: session.orgName,
        role: session.role,
        isDemo: session.isDemo,
      }}
    >
      {children}
    </AppShell>
  );
}
