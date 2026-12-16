import { NextResponse } from "next/server";
import { z } from "zod";
import { apiError, formatInfrastructureError, parseJsonBody } from "@/lib/api/http";
import { getDatabaseProvider } from "@/lib/db";
import { getRuntimeContext } from "@/lib/platform/env";
import {
  createSessionCookieHeader,
  ensureAdminBootstrapped,
  registerUser,
  toPublicUser,
  verifyCredentials,
} from "@/lib/security/auth";
import { logEvent } from "@/lib/security/logger";
import { checkRateLimit, getClientIp } from "@/lib/security/rate-limit";

const LoginSchema = z.object({
  mode: z.enum(["login", "setup"]).default("login"),
  email: z.string().email(),
  password: z.string().min(8).max(128),
  name: z.string().min(1).max(80).optional(),
});

export async function POST(req: Request) {
  const parsed = await parseJsonBody(req, LoginSchema);
  if (!parsed.ok) return parsed.response;

  try {
    const ctx = await getRuntimeContext();
    const db = await getDatabaseProvider(ctx);

    const ip = getClientIp(req);
    const rl = await checkRateLimit(db, "auth_login", ip, 20, 60_000);
    if (!rl.allowed) {
      return apiError("Too many login attempts. Please wait 1 minute.", 429);
    }

    const bootstrap = await ensureAdminBootstrapped(ctx, db);

    // If no users exist yet in a fresh zero-config deployment (when ADMIN_INITIAL_PASSWORD was not set),
    // automatically initialize the first sign-in attempt as the Studio Admin account regardless of mode.
    if (!bootstrap.hasUsers) {
      const created = await registerUser(db, {
        email: parsed.data.email,
        name: parsed.data.name || "Studio Admin",
        password: parsed.data.password,
        role: "admin",
      });
      const session = await createSessionCookieHeader(ctx, db, created);
      return NextResponse.json(
        { user: toPublicUser(created), bootstrappedFirstAdmin: true },
        {
          status: 201,
          headers: { "Set-Cookie": session.setCookieHeader },
        }
      );
    }

    if (parsed.data.mode === "setup") {
      return apiError(
        "Initial admin setup is already completed. Please sign in.",
        403
      );
    }

    const user = await verifyCredentials(
      db,
      parsed.data.email,
      parsed.data.password
    );
    if (!user) {
      return apiError("Invalid email or password", 401);
    }

    const session = await createSessionCookieHeader(ctx, db, user);
    return NextResponse.json(
      { user: toPublicUser(user) },
      {
        status: 200,
        headers: { "Set-Cookie": session.setCookieHeader },
      }
    );
  } catch (err) {
    const formatted = formatInfrastructureError(err);
    logEvent("error", "auth.login_error", {
      code: formatted.code,
      message: formatted.message,
    });
    return apiError(formatted.message, formatted.status, {
      code: formatted.code,
    });
  }
}
