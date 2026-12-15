import { NextResponse } from "next/server";
import { getDatabaseProvider } from "@/lib/db";
import { getRuntimeContext } from "@/lib/platform/env";
import {
  authenticateRequest,
  ensureAdminBootstrapped,
} from "@/lib/security/auth";

export async function GET(req: Request) {
  const ctx = await getRuntimeContext();
  const db = await getDatabaseProvider(ctx);
  const bootstrap = await ensureAdminBootstrapped(ctx, db);
  const auth = await authenticateRequest(req, ctx, db);

  return NextResponse.json({
    authenticated: Boolean(auth),
    user: auth?.user ?? null,
    requiresInitialSetup: !bootstrap.hasUsers,
    defaultAdminEmail: ctx.env.adminEmail,
    authSecretConfigured: ctx.env.authSecretConfigured,
  });
}
