import { NextResponse } from "next/server";
import { apiError } from "@/lib/api/http";
import { getDatabaseProvider } from "@/lib/db";
import { extractInlineAssetBytes } from "@/lib/media/serverless-inline";
import { getRuntimeContext } from "@/lib/platform/env";
import { verifyPayloadToken } from "@/lib/security/crypto";
import { getStorageProvider } from "@/lib/storage";
import type { StorageObjectResult } from "@/lib/storage/types";

export async function GET(
  _req: Request,
  context: { params: Promise<{ token: string }> }
) {
  const { token } = await context.params;
  const ctx = await getRuntimeContext();
  const payload = await verifyPayloadToken<{ k: string; exp: number; scope: string }>(
    token,
    ctx.env.authSecret
  );

  if (!payload || payload.scope !== "kling-input" || !payload.k) {
    return apiError("Invalid or expired media capability token", 403);
  }

  const storage = await getStorageProvider(ctx);
  let obj: StorageObjectResult | null = await storage.getObject(payload.k);
  if (!obj) {
    const db = await getDatabaseProvider(ctx);
    const fallbackAsset = await db.getUserAssetByStorageKey(payload.k);
    const inlineBytes = extractInlineAssetBytes(fallbackAsset);
    if (fallbackAsset && inlineBytes) {
      await storage
        .putObject({
          key: payload.k,
          body: inlineBytes,
          contentType: fallbackAsset.mimeType,
        })
        .catch(() => undefined);
      const stream = new ReadableStream<Uint8Array>({
        start(controller) {
          controller.enqueue(inlineBytes);
          controller.close();
        },
      });
      obj = {
        body: stream,
        contentType: fallbackAsset.mimeType,
        size: inlineBytes.byteLength,
      };
    }
  }
  if (!obj) {
    return apiError("Input frame not found", 404);
  }

  return new NextResponse(obj.body, {
    status: 200,
    headers: {
      "Content-Type": obj.contentType,
      "Cache-Control": "no-store",
      "X-Content-Type-Options": "nosniff",
    },
  });
}
