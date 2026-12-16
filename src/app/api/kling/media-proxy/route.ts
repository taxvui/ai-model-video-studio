import { NextResponse } from "next/server";
import { apiError, withAuth } from "@/lib/api/http";
import { isAllowedKlingCdnUrl, ssrfSafeFetch } from "@/lib/security/ssrf";

const MAX_PROXY_RANGE_WINDOW_BYTES = 4 * 1024 * 1024; // 4 MB window for instant serverless Range playback

function normalizeOutboundRange(rangeHeader: string | null): string | undefined {
  if (!rangeHeader) return undefined;
  const match = /^bytes=(\d+)-(\d*)$/i.exec(rangeHeader.trim());
  if (!match) return rangeHeader;
  const start = Number.parseInt(match[1], 10);
  if (!Number.isFinite(start) || start < 0) return undefined;
  if (!match[2]) {
    return `bytes=${start}-${start + MAX_PROXY_RANGE_WINDOW_BYTES - 1}`;
  }
  const end = Number.parseInt(match[2], 10);
  if (!Number.isFinite(end) || end < start) return undefined;
  const clampedEnd = Math.min(end, start + MAX_PROXY_RANGE_WINDOW_BYTES * 2 - 1);
  return `bytes=${start}-${clampedEnd}`;
}

function sanitizeDownloadFilename(rawName: string | null, fallbackUrl: string, contentType: string): string {
  if (rawName && rawName.trim()) {
    const cleaned = rawName.trim().replace(/[^a-zA-Z0-9._-]+/g, "-");
    if (cleaned) return cleaned;
  }
  try {
    const pathname = new URL(fallbackUrl).pathname;
    const base = pathname.split("/").pop() ?? "";
    const cleaned = base.replace(/[^a-zA-Z0-9._-]+/g, "-");
    if (cleaned && /\.[a-z0-9]{2,5}$/i.test(cleaned)) {
      return cleaned;
    }
  } catch {
    // fallback below
  }
  const ext = contentType.includes("video/webm")
    ? "webm"
    : contentType.includes("video/")
      ? "mp4"
      : contentType.includes("png")
        ? "png"
        : contentType.includes("webp")
          ? "webp"
          : "jpg";
  return `kling-media.${ext}`;
}

async function handleKlingProxy(req: Request, headOnly: boolean) {
  const authRes = await withAuth(req);
  if (!authRes.ok) return authRes.response;

  const reqUrl = new URL(req.url);
  const targetUrl = reqUrl.searchParams.get("url")?.trim() ?? "";
  if (!targetUrl) {
    return apiError("Missing url parameter", 400);
  }
  if (!isAllowedKlingCdnUrl(targetUrl)) {
    return apiError("URL is not an allowed Kling media CDN host", 403);
  }

  const download = reqUrl.searchParams.get("download") === "1";
  const filenameParam = reqUrl.searchParams.get("filename");
  const incomingRange = download ? null : req.headers.get("range");
  const outboundRange = normalizeOutboundRange(incomingRange);

  const outboundHeaders: Record<string, string> = {};
  if (outboundRange && !headOnly) {
    outboundHeaders.Range = outboundRange;
  }

  try {
    const upstream = await ssrfSafeFetch(
      targetUrl,
      {
        method: headOnly ? "HEAD" : "GET",
        headers: outboundHeaders,
        referrerPolicy: "no-referrer",
      },
      {
        maxBytes: 150 * 1024 * 1024,
        timeoutMs: 45_000,
      }
    );

    if (!upstream.ok && upstream.status !== 206) {
      return apiError(
        `Kling CDN returned HTTP ${upstream.status} (media link may have expired after 30 days)`,
        upstream.status === 404 || upstream.status === 410 ? 404 : 502
      );
    }

    const rawCt =
      upstream.headers.get("content-type")?.split(";")[0]?.trim().toLowerCase() ||
      "";
    const urlPath = targetUrl.split("?")[0]?.toLowerCase() ?? "";
    const contentType =
      rawCt &&
      rawCt !== "application/octet-stream" &&
      rawCt !== "binary/octet-stream"
        ? rawCt
        : urlPath.endsWith(".webm")
          ? "video/webm"
          : urlPath.endsWith(".png")
            ? "image/png"
            : urlPath.endsWith(".webp")
              ? "image/webp"
              : urlPath.endsWith(".jpg") || urlPath.endsWith(".jpeg")
                ? "image/jpeg"
                : "video/mp4";
    const filename = sanitizeDownloadFilename(
      filenameParam,
      targetUrl,
      contentType
    );

    const headers: Record<string, string> = {
      "Content-Type": contentType,
      "Accept-Ranges": "bytes",
      "Cache-Control": "private, max-age=3600",
      "X-Content-Type-Options": "nosniff",
      ...(download
        ? { "Content-Disposition": `attachment; filename="${filename}"` }
        : {}),
    };

    const contentRange = upstream.headers.get("content-range");
    if (contentRange) {
      headers["Content-Range"] = contentRange;
    }

    if (headOnly) {
      const len = upstream.headers.get("content-length");
      if (len) headers["Content-Length"] = len;
      return new NextResponse(null, { status: 200, headers });
    }

    const buf = await upstream.arrayBuffer();
    headers["Content-Length"] = String(buf.byteLength);

    return new NextResponse(buf, {
      status: upstream.status === 206 ? 206 : 200,
      headers,
    });
  } catch (err) {
    return apiError(
      err instanceof Error
        ? err.message
        : "Failed to fetch media from Kling CDN",
      502
    );
  }
}

export async function GET(req: Request) {
  return handleKlingProxy(req, false);
}

export async function HEAD(req: Request) {
  return handleKlingProxy(req, true);
}
