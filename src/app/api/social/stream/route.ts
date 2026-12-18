import { NextResponse } from "next/server";
import { apiError } from "@/lib/api/http";
import { getDatabaseProvider } from "@/lib/db";
import type { SocialPlatform } from "@/lib/db/types";
import { getRuntimeContext } from "@/lib/platform/env";
import { authenticateRequest } from "@/lib/security/auth";
import { verifyPayloadToken } from "@/lib/security/crypto";
import { SOCIAL_MEDIA_HOST_SUFFIXES, ssrfSafeFetch } from "@/lib/security/ssrf";

const STREAM_USER_AGENT =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";

interface SocialStreamTokenPayload extends Record<string, unknown> {
  purpose?: string;
  videoId?: string;
  atlasId?: string;
  userId?: string;
  kind?: "video" | "thumb" | "atlas";
}

function refererForPlatform(platform: string): string {
  const lower = platform.trim().toLowerCase();
  if (lower === "tiktok") return "https://www.tiktok.com/";
  if (lower === "instagram") return "https://www.instagram.com/";
  return "https://www.facebook.com/";
}

async function handleStreamRequest(req: Request, headOnly: boolean) {
  const ctx = await getRuntimeContext();
  const db = await getDatabaseProvider(ctx);

  const url = new URL(req.url);
  const token = url.searchParams.get("token");
  let id = url.searchParams.get("id") ?? "";
  let kind = (url.searchParams.get("kind") ?? "video") as
    | "video"
    | "thumb"
    | "atlas";
  let userId: string | undefined;

  if (token) {
    const verified = await verifyPayloadToken<SocialStreamTokenPayload>(
      token,
      ctx.env.authSecret
    );
    if (!verified || verified.purpose !== "social_media_stream") {
      return apiError("Invalid or expired social stream token", 401);
    }
    id = String(verified.videoId ?? verified.atlasId ?? id);
    if (verified.kind) kind = verified.kind;
    if (verified.userId) userId = String(verified.userId);
  } else {
    const auth = await authenticateRequest(req, ctx, db);
    if (!auth) {
      return apiError("Authentication required", 401);
    }
    userId = auth.user.id;
  }

  if (!id) {
    return apiError("Missing social media id", 400);
  }

  let targetUrl: string | null = null;
  let platform: SocialPlatform | string = "tiktok";
  let fallbackContentType = "video/mp4";

  if (kind === "atlas") {
    const atlas = await db.getAtlasAssetById(id);
    if (
      !atlas ||
      !["tiktok", "facebook", "instagram"].includes(
        (atlas.sourceName || "").trim().toLowerCase()
      )
    ) {
      return apiError("Social model image not found", 404);
    }
    targetUrl = atlas.remoteFullUrl;
    platform = atlas.sourceName;
    fallbackContentType = "image/jpeg";
  } else {
    const video = await db.getSocialVideoById(id, userId);
    if (!video) {
      return apiError("Social reference video not found", 404);
    }
    platform = video.platform;
    if (kind === "thumb") {
      targetUrl = video.remoteThumbUrl;
      fallbackContentType = "image/jpeg";
    } else {
      targetUrl = video.remoteVideoUrl;
      fallbackContentType = video.mimeType || "video/mp4";
    }
  }

  if (!targetUrl) {
    return apiError("Remote social media URL unavailable", 404);
  }

  const upstreamHeaders: Record<string, string> = {
    "User-Agent": STREAM_USER_AGENT,
    Referer: refererForPlatform(platform),
    Accept:
      kind === "video"
        ? "video/mp4,video/*;q=0.9,*/*;q=0.8"
        : "image/avif,image/webp,image/apng,image/*,*/*;q=0.8",
  };
  const rangeHeader = req.headers.get("range");
  if (rangeHeader && /^bytes=\d*-\d*$/i.test(rangeHeader.trim())) {
    upstreamHeaders.Range = rangeHeader.trim();
  }

  const upstream = await ssrfSafeFetch(
    targetUrl,
    {
      method: headOnly ? "HEAD" : "GET",
      headers: upstreamHeaders,
    },
    {
      extraAllowedHosts: [...SOCIAL_MEDIA_HOST_SUFFIXES],
      isDevelopment: ctx.env.appEnv === "development",
      allowHttpInDev: ctx.env.appEnv === "development",
      maxBytes: 150 * 1024 * 1024,
      timeoutMs: 45_000,
    }
  );

  if (!upstream.ok && upstream.status !== 206) {
    return apiError(
      `Upstream social CDN returned HTTP ${upstream.status}`,
      502
    );
  }

  const outHeaders = new Headers();
  outHeaders.set(
    "Content-Type",
    upstream.headers.get("content-type") ?? fallbackContentType
  );
  const contentLength = upstream.headers.get("content-length");
  if (contentLength) outHeaders.set("Content-Length", contentLength);
  const contentRange = upstream.headers.get("content-range");
  if (contentRange) outHeaders.set("Content-Range", contentRange);
  outHeaders.set(
    "Accept-Ranges",
    upstream.headers.get("accept-ranges") ?? "bytes"
  );
  outHeaders.set(
    "Cache-Control",
    token ? "public, max-age=900" : "private, max-age=3600"
  );

  return new NextResponse(headOnly ? null : upstream.body, {
    status: upstream.status === 206 ? 206 : 200,
    headers: outHeaders,
  });
}

export async function GET(req: Request) {
  return handleStreamRequest(req, false);
}

export async function HEAD(req: Request) {
  return handleStreamRequest(req, true);
}
