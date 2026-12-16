import { NextResponse } from "next/server";
import { formatInfrastructureError } from "@/lib/api/http";
import { getDatabaseProvider } from "@/lib/db";
import { getRuntimeContext } from "@/lib/platform/env";
import {
  authenticateRequest,
  ensureAdminBootstrapped,
} from "@/lib/security/auth";
import { logEvent } from "@/lib/security/logger";

export async function GET(req: Request) {
  let defaultAdminEmail = "admin@studio.local";
  let authSecretConfigured = false;

  try {
    const ctx = await getRuntimeContext();
    defaultAdminEmail = ctx.env.adminEmail;
    authSecretConfigured = ctx.env.authSecretConfigured;

    const db = await getDatabaseProvider(ctx);
    const bootstrap = await ensureAdminBootstrapped(ctx, db);
    const auth = await authenticateRequest(req, ctx, db);

    return NextResponse.json({
      authenticated: Boolean(auth),
      user: auth?.user ?? null,
      requiresInitialSetup: !bootstrap.hasUsers,
      defaultAdminEmail,
      authSecretConfigured,
      databaseConfigured: true,
      setupError: null,
      setupErrorCode: null,
    });
  } catch (err) {
    const formatted = formatInfrastructureError(err);
    logEvent("error", "auth.me_error", {
      code: formatted.code,
      message: formatted.message,
    });
    return NextResponse.json({
      authenticated: false,
      user: null,
      requiresInitialSetup: false,
      defaultAdminEmail,
      authSecretConfigured,
      databaseConfigured: false,
      setupError: formatted.message,
      setupErrorCode: formatted.code,
    });
  }
}
