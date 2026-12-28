import { NextRequest, NextResponse } from "next/server";
import fs from "node:fs";
import path from "node:path";
import { requireStaff, handleApiError } from "@/lib/auth/session";

export async function GET(req: NextRequest) {
  try {
    await requireStaff();
    const kind = req.nextUrl.searchParams.get("kind") === "clean" ? "clean-import.xlsx" : "messy-200-import.xlsx";
    const filePath = path.resolve(process.cwd(), "samples", kind);
    if (!fs.existsSync(filePath)) {
      return NextResponse.json({ error: "Sample file not found. Run npm run db:seed." }, { status: 404 });
    }
    const buf = fs.readFileSync(filePath);
    return new NextResponse(buf, {
      status: 200,
      headers: {
        "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        "Content-Disposition": `attachment; filename="${kind}"`,
      },
    });
  } catch (err) {
    return handleApiError(err);
  }
}
