import { NextResponse } from "next/server";
import { getDatabaseProvider } from "@/lib/db";
import { getRuntimeContext, type RuntimeContext } from "@/lib/platform/env";
import {
  authenticateRequest,
  buildClearSessionCookieHeader,
  SESSION_COOKIE_NAME,
} from "@/lib/security/auth";

export async function POST(req: Request) {
  let ctx: RuntimeContext | null = null;
  try {
    ctx = await getRuntimeContext();
    const db = await getDatabaseProvider(ctx);
    const auth = await authenticateRequest(req, ctx, db);
    if (auth) {
      await db.deleteSession(auth.sessionId);
    }
  } catch {
    // Always allow clearing session cookie even if DB is temporarily unavailable
  }

  const clearHeader = ctx
    ? buildClearSessionCookieHeader(ctx)
    : `${SESSION_COOKIE_NAME}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0`;

  return NextResponse.json(
    { ok: true },
    {
      headers: {
        "Set-Cookie": clearHeader,
      },
    }
  );
}
