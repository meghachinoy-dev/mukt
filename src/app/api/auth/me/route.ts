import { NextResponse } from "next/server";
import { getSession } from "@/lib/auth/session";

export async function GET() {
  const session = await getSession();
  if (!session) {
    return NextResponse.json({ user: null }, { status: 401 });
  }
  return NextResponse.json({
    user: {
      orgId: session.orgId,
      memberId: session.memberId,
      role: session.role,
      memberName: session.memberName,
      orgName: session.orgName,
      isDemo: session.isDemo,
      preferredLocale: session.preferredLocale,
    },
  });
}
