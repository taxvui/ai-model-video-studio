import { NextResponse } from "next/server";
import { apiError, withAuth } from "@/lib/api/http";
import {
  parseAtlasReference,
  resolveAtlasHighResInput,
  resolveAtlasThumbPreview,
} from "@/lib/media/atlas-urls";
import { ssrfSafeFetch } from "@/lib/security/ssrf";

export async function GET(req: Request) {
  const authRes = await withAuth(req);
  if (!authRes.ok) return authRes.response;
  const { ctx, db, storage } = authRes.value;

  const url = new URL(req.url);
  const rawId = url.searchParams.get("id");
  const variant = url.searchParams.get("variant") === "full" ? "full" : "thumb";
  const queryAngle = url.searchParams.get("angle");

  if (!rawId) return apiError("Missing atlas asset id", 400);

  const parsedRef = parseAtlasReference(rawId);
  const effectiveAngle = queryAngle || parsedRef.angle;

  const item = await db.getAtlasAssetById(parsedRef.atlasId);
  if (!item) return apiError("Atlas item not found", 404);

  const resolved =
    variant === "full"
      ? resolveAtlasHighResInput(item, effectiveAngle)
      : resolveAtlasThumbPreview(item, effectiveAngle);

  const storageKey =
    variant === "full"
      ? "storageFullKey" in resolved
        ? resolved.storageFullKey
        : null
      : "storageThumbKey" in resolved
        ? resolved.storageThumbKey
        : null;

  if (storageKey) {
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

  const isRemoteSocial = ["tiktok", "facebook", "instagram"].includes(
    (item.sourceName || "").trim().toLowerCase()
  );

  if (!isRemoteSocial && !ctx.env.atlasDevRemoteFallback) {
    return apiError(
      "Remote atlas fallback is disabled in this environment. Mirror assets to storage first.",
      404
    );
  }

  const targetUrl =
    variant === "full"
      ? "remoteFullUrl" in resolved
        ? resolved.remoteFullUrl
        : null
      : "remoteThumbUrl" in resolved
        ? resolved.remoteThumbUrl
        : null;

  if (!targetUrl) return apiError("No preview URL available", 404);

  const srcLower = (item.sourceName || "").trim().toLowerCase();
  const upstreamHeaders: Record<string, string> = isRemoteSocial
    ? {
        "User-Agent":
          "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36",
        Accept: "image/avif,image/webp,image/apng,image/*,*/*;q=0.8",
        ...(srcLower === "tiktok"
          ? { Referer: "https://www.tiktok.com/" }
          : srcLower === "instagram"
            ? { Referer: "https://www.instagram.com/" }
            : srcLower === "facebook"
              ? { Referer: "https://www.facebook.com/" }
              : {}),
      }
    : {};

  const res = await ssrfSafeFetch(
    targetUrl,
    { headers: upstreamHeaders },
    {
      isDevelopment: ctx.env.appEnv === "development",
      maxBytes: 25 * 1024 * 1024,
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
