import { NextResponse } from "next/server";
import { apiError, withAuth } from "@/lib/api/http";
import {
  extractGeminiFileId,
  GeminiMediaHistoryService,
  isValidGeminiInteractionId,
} from "@/lib/providers/image/gemini-history";

const MAX_PROXY_RANGE_WINDOW_BYTES = 4 * 1024 * 1024; // 4 MB window for smooth serverless Range playback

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

function sanitizeDownloadFilename(
  rawName: string | null,
  fallbackBase: string,
  contentType: string
): string {
  if (rawName && rawName.trim()) {
    const cleaned = rawName.trim().replace(/[^a-zA-Z0-9._-]+/g, "-");
    if (cleaned) return cleaned;
  }
  const ext = contentType.includes("video/webm")
    ? "webm"
    : contentType.includes("video/quicktime")
      ? "mov"
      : contentType.includes("video/")
        ? "mp4"
        : contentType.includes("png")
          ? "png"
          : contentType.includes("webp")
            ? "webp"
            : "jpg";
  return `${fallbackBase}.${ext}`;
}

function sliceBytesForRange(
  bytes: Uint8Array,
  rangeHeader: string | null
): {
  slice: Uint8Array;
  status: 200 | 206;
  contentRange?: string;
} {
  if (!rangeHeader) {
    return { slice: bytes, status: 200 };
  }
  const match = /^bytes=(\d+)-(\d*)$/i.exec(rangeHeader.trim());
  if (!match) {
    return { slice: bytes, status: 200 };
  }
  const total = bytes.byteLength;
  const start = Number.parseInt(match[1], 10);
  if (!Number.isFinite(start) || start < 0 || start >= total) {
    return { slice: bytes, status: 200 };
  }
  const requestedEnd = match[2]
    ? Number.parseInt(match[2], 10)
    : start + MAX_PROXY_RANGE_WINDOW_BYTES - 1;
  const end = Math.min(
    total - 1,
    Number.isFinite(requestedEnd) && requestedEnd >= start
      ? requestedEnd
      : total - 1
  );
  return {
    slice: bytes.subarray(start, end + 1),
    status: 206,
    contentRange: `bytes ${start}-${end}/${total}`,
  };
}

async function handleGeminiProxy(req: Request, headOnly: boolean) {
  const authRes = await withAuth(req);
  if (!authRes.ok) return authRes.response;
  const { ctx } = authRes.value;

  if (!ctx.env.geminiApiKey) {
    return apiError(
      "Chưa cấu hình GEMINI_API_KEY trên server environment.",
      503
    );
  }

  const reqUrl = new URL(req.url);
  const source = (reqUrl.searchParams.get("source") ?? "file").trim();
  const download = reqUrl.searchParams.get("download") === "1";
  const filenameParam = reqUrl.searchParams.get("filename");
  const incomingRange = download ? null : req.headers.get("range");

  const service = new GeminiMediaHistoryService(
    ctx.env.geminiApiKey,
    ctx.env.geminiApiBaseUrl
  );

  try {
    if (source === "file") {
      const rawFile =
        reqUrl.searchParams.get("fileId") ??
        reqUrl.searchParams.get("file") ??
        "";
      const fileId = extractGeminiFileId(rawFile);
      if (!fileId) {
        return apiError("Invalid or missing Gemini fileId parameter", 400);
      }

      const outboundRange = headOnly
        ? "bytes=0-0"
        : normalizeOutboundRange(incomingRange);

      const upstream = await service.fetchFileMediaResponse(fileId, {
        rangeHeader: outboundRange,
        timeoutMs: 60_000,
      });

      if (!upstream.ok && upstream.status !== 206) {
        return apiError(
          `Gemini Files API returned HTTP ${upstream.status} (file may have expired after 48 hours)`,
          upstream.status === 404 || upstream.status === 410 ? 404 : 502
        );
      }

      const rawCt =
        upstream.headers.get("content-type")?.split(";")[0]?.trim().toLowerCase() ||
        "";
      const fnameLower = (filenameParam ?? "").toLowerCase();
      const contentType =
        rawCt &&
        rawCt !== "application/octet-stream" &&
        rawCt !== "binary/octet-stream"
          ? rawCt
          : fnameLower.endsWith(".webm")
            ? "video/webm"
            : fnameLower.endsWith(".png")
              ? "image/png"
              : fnameLower.endsWith(".webp")
                ? "image/webp"
                : fnameLower.endsWith(".jpg") || fnameLower.endsWith(".jpeg")
                  ? "image/jpeg"
                  : "video/mp4";
      const filename = sanitizeDownloadFilename(
        filenameParam,
        `gemini-${fileId}`,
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
      if (contentRange && !headOnly) {
        headers["Content-Range"] = contentRange;
      }

      if (headOnly) {
        const crMatch = /\/(\d+)$/.exec(contentRange ?? "");
        if (crMatch?.[1]) {
          headers["Content-Length"] = crMatch[1];
        } else {
          const len = upstream.headers.get("content-length");
          if (len) headers["Content-Length"] = len;
        }
        return new NextResponse(null, { status: 200, headers });
      }

      const buf = await upstream.arrayBuffer();
      headers["Content-Length"] = String(buf.byteLength);
      return new NextResponse(buf, {
        status: upstream.status === 206 ? 206 : 200,
        headers,
      });
    }

    if (source === "interaction") {
      const interactionId =
        reqUrl.searchParams.get("interactionId")?.trim() ?? "";
      const indexRaw = Number.parseInt(
        reqUrl.searchParams.get("index") ?? "0",
        10
      );
      const outputIndex =
        Number.isFinite(indexRaw) && indexRaw >= 0 && indexRaw <= 50
          ? indexRaw
          : 0;

      if (!isValidGeminiInteractionId(interactionId)) {
        return apiError("Invalid Gemini interactionId parameter", 400);
      }

      const downloaded = await service.downloadMediaBytes({
        kind: "interaction",
        interactionId,
        outputIndex,
      });

      const filename = sanitizeDownloadFilename(
        filenameParam,
        `gemini-${interactionId.slice(-10)}-${outputIndex + 1}`,
        downloaded.mimeType
      );

      const headers: Record<string, string> = {
        "Content-Type": downloaded.mimeType,
        "Accept-Ranges": "bytes",
        "Cache-Control": "private, max-age=3600",
        "X-Content-Type-Options": "nosniff",
        ...(download
          ? { "Content-Disposition": `attachment; filename="${filename}"` }
          : {}),
      };

      if (headOnly) {
        headers["Content-Length"] = String(downloaded.bytes.byteLength);
        return new NextResponse(null, { status: 200, headers });
      }

      const ranged = sliceBytesForRange(downloaded.bytes, incomingRange);
      if (ranged.contentRange) {
        headers["Content-Range"] = ranged.contentRange;
      }
      headers["Content-Length"] = String(ranged.slice.byteLength);

      const bodyBuffer = ranged.slice.buffer.slice(
        ranged.slice.byteOffset,
        ranged.slice.byteOffset + ranged.slice.byteLength
      ) as ArrayBuffer;

      return new NextResponse(bodyBuffer, {
        status: ranged.status,
        headers,
      });
    }

    return apiError("Unsupported Gemini media proxy source", 400);
  } catch (err) {
    return apiError(
      err instanceof Error
        ? err.message
        : "Failed to fetch media from Gemini API",
      502
    );
  }
}

export async function GET(req: Request) {
  return handleGeminiProxy(req, false);
}

export async function HEAD(req: Request) {
  return handleGeminiProxy(req, true);
}
