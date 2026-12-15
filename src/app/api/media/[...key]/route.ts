import { NextResponse } from "next/server";
import { apiError } from "@/lib/api/http";
import { getDatabaseProvider } from "@/lib/db";
import { getRuntimeContext } from "@/lib/platform/env";
import { authenticateRequest } from "@/lib/security/auth";
import { verifyPayloadToken } from "@/lib/security/crypto";
import { getStorageProvider } from "@/lib/storage";
import { sanitizeStorageKey } from "@/lib/storage/types";

export async function GET(
  req: Request,
  context: { params: Promise<{ key: string[] }> }
) {
  const { key: segments } = await context.params;
  let storageKey: string;
  try {
    storageKey = sanitizeStorageKey(segments.join("/"));
  } catch {
    return apiError("Invalid media path", 400);
  }

  const ctx = await getRuntimeContext();
  const db = await getDatabaseProvider(ctx);
  const url = new URL(req.url);
  const token = url.searchParams.get("token");

  let authorized = false;
  if (token) {
    const payload = await verifyPayloadToken<{ k: string; exp: number; scope: string }>(
      token,
      ctx.env.authSecret
    );
    if (payload && payload.k === storageKey && payload.scope === "read") {
      authorized = true;
    }
  }

  if (!authorized) {
    const auth = await authenticateRequest(req, ctx, db);
    if (!auth) return apiError("Unauthorized media access", 401);
    if (storageKey.startsWith("atlas/")) {
      authorized = true;
    } else {
      const ownerAsset = await db.getUserAssetByStorageKey(storageKey);
      if (ownerAsset && ownerAsset.userId === auth.user.id) {
        authorized = true;
      }
    }
  }

  if (!authorized) {
    return apiError("Forbidden media access", 403);
  }

  const storage = await getStorageProvider(ctx);
  const obj = await storage.getObject(storageKey);
  if (!obj) {
    return apiError("Media object not found", 404);
  }

  const download = url.searchParams.get("download") === "1";
  const filename = storageKey.split("/").pop() ?? "asset";

  return new NextResponse(obj.body, {
    status: 200,
    headers: {
      "Content-Type": obj.contentType,
      "Cache-Control": "private, max-age=3600",
      "X-Content-Type-Options": "nosniff",
      ...(download
        ? { "Content-Disposition": `attachment; filename="${filename}"` }
        : {}),
    },
  });
}
