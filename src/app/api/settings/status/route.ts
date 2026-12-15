import { NextResponse } from "next/server";
import { withAuth } from "@/lib/api/http";
import { listAllCapabilities } from "@/lib/capabilities/matrix";
import { getSafeDiagnosticStatus } from "@/lib/platform/env";

export async function GET(req: Request) {
  const authRes = await withAuth(req);
  if (!authRes.ok) return authRes.response;
  const { ctx, db } = authRes.value;

  const atlasSummary = await db.getAtlasSummary();
  return NextResponse.json({
    diagnostics: getSafeDiagnosticStatus(ctx),
    capabilities: listAllCapabilities(),
    atlasSummary,
  });
}
