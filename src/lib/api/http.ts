import { NextResponse } from "next/server";
import type { z } from "zod";
import { getDatabaseProvider } from "@/lib/db";
import type { DatabaseProvider } from "@/lib/db/types";
import { getRuntimeContext, type RuntimeContext } from "@/lib/platform/env";
import { authenticateRequest, type AuthUser } from "@/lib/security/auth";
import { logEvent, redactString } from "@/lib/security/logger";
import { getStorageProvider } from "@/lib/storage";
import type { StorageProvider } from "@/lib/storage/types";

export interface ApiContext {
  ctx: RuntimeContext;
  db: DatabaseProvider;
  storage: StorageProvider;
  user: AuthUser;
}

export interface FormattedInfrastructureError {
  message: string;
  code:
    | "DATABASE_NOT_CONFIGURED"
    | "STORAGE_NOT_CONFIGURED"
    | "DATABASE_CONNECTION_ERROR"
    | "INTERNAL_SERVER_ERROR";
  status: number;
}

export function formatInfrastructureError(err: unknown): FormattedInfrastructureError {
  const raw = err instanceof Error ? err.message : String(err ?? "Unknown error");
  const safeDetail = redactString(raw);

  if (
    /sqlite-local database cannot be used|No D1 binding \(DB\)/i.test(raw)
  ) {
    return {
      code: "DATABASE_NOT_CONFIGURED",
      status: 503,
      message:
        "Chưa cấu hình cơ sở dữ liệu PostgreSQL cho môi trường Serverless Production. Trên Vercel, hãy vào tab Storage -> kết nối Neon / Postgres (hoặc thêm biến DATABASE_URL / POSTGRES_URL) rồi Redeploy.",
    };
  }

  if (
    /local-fs storage cannot be used|local-fs storage is not available|BLOB_READ_WRITE_TOKEN is missing|S3 storage selected|Netlify Blobs selected/i.test(
      raw
    )
  ) {
    return {
      code: "STORAGE_NOT_CONFIGURED",
      status: 503,
      message:
        "Chưa cấu hình bộ nhớ lưu trữ đám mây (Cloud Storage). Trên Vercel, hãy vào tab Storage -> kết nối Vercel Blob (BLOB_READ_WRITE_TOKEN) hoặc cấu hình Cloudflare R2 / S3 trong Environment Variables rồi Redeploy.",
    };
  }

  if (
    /ECONNREFUSED|ENOTFOUND|ETIMEDOUT|EAI_AGAIN|password authentication failed|SELF_SIGNED_CERT|certificate|Connection terminated|timeout expired|NeonDbError|database .* does not exist|role .* does not exist|no pg_hba\.conf/i.test(
      raw
    )
  ) {
    return {
      code: "DATABASE_CONNECTION_ERROR",
      status: 503,
      message: `Không thể kết nối tới cơ sở dữ liệu PostgreSQL (${safeDetail}). Vui lòng kiểm tra lại DATABASE_URL / POSTGRES_URL trên hệ thống deploy.`,
    };
  }

  return {
    code: "INTERNAL_SERVER_ERROR",
    status: 500,
    message: `Lỗi máy chủ khi xử lý yêu cầu (${safeDetail}).`,
  };
}

function createUnavailableStorageProvider(
  providerName: StorageProvider["name"],
  reasonMessage: string
): StorageProvider {
  const fail = async (): Promise<never> => {
    throw new Error(reasonMessage);
  };
  return {
    name: providerName,
    putObject: fail,
    getObject: async () => null,
    deleteObject: fail,
    getSignedReadUrl: async () => "",
    getExternalProviderReadUrl: fail,
    healthCheck: async () => ({
      ok: false,
      latencyMs: 0,
      message: reasonMessage,
    }),
  };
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
  options?: { adminOnly?: boolean; requireStorage?: boolean }
): Promise<{ ok: true; value: ApiContext } | { ok: false; response: NextResponse }> {
  let ctx: RuntimeContext;
  let db: DatabaseProvider;
  let auth: { user: AuthUser; sessionId: string } | null;

  try {
    ctx = await getRuntimeContext();
    db = await getDatabaseProvider(ctx);
    auth = await authenticateRequest(req, ctx, db);
  } catch (err) {
    const formatted = formatInfrastructureError(err);
    logEvent("error", "api.with_auth_failed", {
      code: formatted.code,
      message: formatted.message,
    });
    return {
      ok: false,
      response: apiError(formatted.message, formatted.status, {
        code: formatted.code,
      }),
    };
  }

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

  let storage: StorageProvider;
  try {
    storage = await getStorageProvider(ctx);
  } catch (err) {
    const formatted = formatInfrastructureError(err);
    if (options?.requireStorage) {
      logEvent("warn", "api.storage_not_configured", {
        code: formatted.code,
        message: formatted.message,
      });
      return {
        ok: false,
        response: apiError(formatted.message, formatted.status, {
          code: formatted.code,
        }),
      };
    }
    storage = createUnavailableStorageProvider(
      ctx.env.storageProvider,
      formatted.message
    );
  }

  return {
    ok: true,
    value: { ctx, db, storage, user: auth.user },
  };
}
