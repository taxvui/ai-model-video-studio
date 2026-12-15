import { NextResponse } from "next/server";
import { apiError, withAuth } from "@/lib/api/http";
import { ssrfSafeFetch } from "@/lib/security/ssrf";

export async function GET(req: Request) {
  const authRes = await withAuth(req);
  if (!authRes.ok) return authRes.response;
  const { ctx, db, storage } = authRes.value;

  const url = new URL(req.url);
  const id = url.searchParams.get("id");
  const variant = url.searchParams.get("variant") === "full" ? "full" : "thumb";
  const angle = url.searchParams.get("angle");

  if (!id) return apiError("Missing atlas asset id", 400);

  const item = await db.getAtlasAssetById(id);
  if (!item) return apiError("Atlas item not found", 404);

  const storageKey = variant === "full" ? item.storageFullKey : item.storageThumbKey;
  if (storageKey && !angle) {
    const obj = await storage.getObject(storageKey);
    if (obj) {
      return new NextResponse(obj.body, {
        status: 200,
        headers: {
          "Content-Type": obj.contentType,
          "Cache-Control": "private, max-age=3600",
        },
      });
    }
  }

  if (!ctx.env.atlasDevRemoteFallback) {
    return apiError(
      "Remote atlas fallback is disabled in this environment. Mirror assets to storage first.",
      404
    );
  }

  let targetUrl = variant === "full" ? item.remoteFullUrl : item.remoteThumbUrl;
  if (angle && item.angles.length > 0) {
    const matched = item.angles.find((a) => a.angle === angle);
    if (matched) {
      targetUrl = variant === "full" ? matched.full : matched.thumb;
    }
  }

  if (!targetUrl) return apiError("No preview URL available", 404);

  const res = await ssrfSafeFetch(
    targetUrl,
    {},
    {
      isDevelopment: ctx.env.appEnv === "development",
      maxBytes: 20 * 1024 * 1024,
      timeoutMs: 30_000,
    }
  );
  if (!res.ok || !res.body) {
    return apiError(`Upstream atlas preview unavailable (${res.status})`, 502);
  }

  return new NextResponse(res.body, {
    status: 200,
    headers: {
      "Content-Type": res.headers.get("content-type") ?? "image/webp",
      "Cache-Control": "private, max-age=86400",
    },
  });
}
