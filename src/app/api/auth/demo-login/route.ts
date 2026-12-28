import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { serviceQuery } from "@/lib/db";
import { attachSessionCookie, createSession, handleApiError } from "@/lib/auth/session";
import { DEMO_IDS } from "@/lib/seed/seed";

const schema = z.object({
  role: z.enum(["owner", "office", "technician"]),
  locale: z.enum(["en", "hi"]).optional(),
});

export async function POST(req: NextRequest) {
  try {
    const body = schema.parse(await req.json());
    const orgRes = await serviceQuery<{ id: string; is_demo: boolean }>(
      `SELECT id, is_demo FROM orgs WHERE id = $1 AND is_demo = true`,
      [DEMO_IDS.orgA]
    );
    if (!orgRes.rows[0]) {
      return NextResponse.json(
        { error: "Demo company is not seeded yet. Run npm run db:seed first." },
        { status: 404 }
      );
    }

    let memberId = DEMO_IDS.ownerA;
    let role: "owner" | "office" | "technician" = "owner";
    let deviceId: string | null = null;

    if (body.role === "office") {
      memberId = DEMO_IDS.officeA;
      role = "office";
    } else if (body.role === "technician") {
      // Pick Hindi technician if locale=hi, otherwise default technician
      memberId = body.locale === "hi" ? DEMO_IDS.techsA[2] : DEMO_IDS.techsA[0];
      role = "technician";
      const devRes = await serviceQuery<{ id: string }>(
        `SELECT id FROM devices WHERE org_id = $1 AND member_id = $2 AND revoked_at IS NULL LIMIT 1`,
        [DEMO_IDS.orgA, memberId]
      );
      deviceId = devRes.rows[0]?.id ?? null;
    }

    const { token, expiresAt } = await createSession({
      orgId: DEMO_IDS.orgA,
      memberId,
      role,
      deviceId,
    });

    const redirectTo = role === "technician" ? "/tech" : "/today";
    const res = NextResponse.json({ ok: true, role, redirectTo });
    attachSessionCookie(res, token, expiresAt);
    return res;
  } catch (err) {
    return handleApiError(err);
  }
}
