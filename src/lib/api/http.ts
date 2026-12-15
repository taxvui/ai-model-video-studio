import { NextResponse } from "next/server";
import type { z } from "zod";
import { getDatabaseProvider } from "@/lib/db";
import type { DatabaseProvider } from "@/lib/db/types";
import { getRuntimeContext, type RuntimeContext } from "@/lib/platform/env";
import { authenticateRequest, type AuthUser } from "@/lib/security/auth";
import { redactString } from "@/lib/security/logger";
import { getStorageProvider } from "@/lib/storage";
import type { StorageProvider } from "@/lib/storage/types";

export interface ApiContext {
  ctx: RuntimeContext;
  db: DatabaseProvider;
  storage: StorageProvider;
  user: AuthUser;
}

export function apiError(message: string, status = 400, details?: unknown) {
  return NextResponse.json(
    {
      error: redactString(message),
      ...(details ? { details } : {}),
    },
    { status }
  );
}

export async function parseJsonBody<T>(
  req: Request,
  schema: z.ZodType<T>
): Promise<{ ok: true; data: T } | { ok: false; response: NextResponse }> {
  let raw: unknown;
  try {
    raw = await req.json();
  } catch {
    return {
      ok: false,
      response: apiError("Invalid JSON request body", 400),
    };
  }
  const parsed = schema.safeParse(raw);
  if (!parsed.success) {
    return {
      ok: false,
      response: apiError(
        "Validation failed",
        400,
        parsed.error.issues.map((i) => ({
          path: i.path.join("."),
          message: i.message,
        }))
      ),
    };
  }
  return { ok: true, data: parsed.data };
}

export async function withAuth(
  req: Request,
  options?: { adminOnly?: boolean }
): Promise<{ ok: true; value: ApiContext } | { ok: false; response: NextResponse }> {
  const ctx = await getRuntimeContext();
  const db = await getDatabaseProvider(ctx);
  const auth = await authenticateRequest(req, ctx, db);

  if (!auth) {
    return {
      ok: false,
      response: apiError("Authentication required", 401),
    };
  }
  if (options?.adminOnly && auth.user.role !== "admin") {
    return {
      ok: false,
      response: apiError("Admin permission required", 403),
    };
  }
  const storage = await getStorageProvider(ctx);
  return {
    ok: true,
    value: { ctx, db, storage, user: auth.user },
  };
}
