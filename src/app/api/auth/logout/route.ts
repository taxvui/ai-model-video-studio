import { NextResponse } from "next/server";
import { getDatabaseProvider } from "@/lib/db";
import { getRuntimeContext } from "@/lib/platform/env";
import {
  authenticateRequest,
  buildClearSessionCookieHeader,
} from "@/lib/security/auth";

export async function POST(req: Request) {
  const ctx = await getRuntimeContext();
  const db = await getDatabaseProvider(ctx);
  const auth = await authenticateRequest(req, ctx, db);
  if (auth) {
    await db.deleteSession(auth.sessionId);
  }
  return NextResponse.json(
    { ok: true },
    {
      headers: {
        "Set-Cookie": buildClearSessionCookieHeader(ctx),
      },
    }
  );
}
