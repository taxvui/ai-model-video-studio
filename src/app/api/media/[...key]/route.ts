import { NextResponse } from "next/server";
import { apiError } from "@/lib/api/http";
import { getDatabaseProvider } from "@/lib/db";
import { extractInlineAssetBytes } from "@/lib/media/serverless-inline";
import { getRuntimeContext } from "@/lib/platform/env";
import { authenticateRequest } from "@/lib/security/auth";
import { verifyPayloadToken } from "@/lib/security/crypto";
import { getStorageProvider } from "@/lib/storage";
import {
  readStreamToBytes,
  sanitizeStorageKey,
  type StorageObjectResult,
} from "@/lib/storage/types";

const MAX_VIDEO_RANGE_WINDOW_BYTES = 4 * 1024 * 1024; // 4 MB window per 206 response for instant serverless playback

function parseByteRangeHeader(
  rangeHeader: string,
  totalBytes: number
): { start: number; end: number } | "unsatisfiable" | null {
  const match = /^bytes=(\d*)-(\d*)$/i.exec(rangeHeader.trim());
  if (!match) return null;
  if (totalBytes <= 0) return "unsatisfiable";

  const rawStart = match[1];
  const rawEnd = match[2];
  if (!rawStart && !rawEnd) return null;

  // Suffix range: bytes=-65536 (last N bytes)
  if (!rawStart && rawEnd) {
    const suffixLen = Number.parseInt(rawEnd, 10);
    if (!Number.isFinite(suffixLen) || suffixLen <= 0) return "unsatisfiable";
    const start = Math.max(0, totalBytes - suffixLen);
    return { start, end: totalBytes - 1 };
  }

  const start = Number.parseInt(rawStart, 10);
  if (!Number.isFinite(start) || start < 0 || start >= totalBytes) {
    return "unsatisfiable";
  }

  if (!rawEnd) {
    // Open-ended range (bytes=0-): return a bounded 4 MB chunk so serverless functions respond in <150ms
    const end = Math.min(totalBytes - 1, start + MAX_VIDEO_RANGE_WINDOW_BYTES - 1);
    return { start, end };
  }

  const parsedEnd = Number.parseInt(rawEnd, 10);
  if (!Number.isFinite(parsedEnd) || parsedEnd < start) {
    return "unsatisfiable";
  }
  const end = Math.min(
    totalBytes - 1,
    parsedEnd,
    start + MAX_VIDEO_RANGE_WINDOW_BYTES * 2 - 1
  );
  return { start, end };
}

function bytesToResponseBody(slice: Uint8Array): ArrayBuffer {
  const copy = new Uint8Array(slice.byteLength);
  copy.set(slice);
  return copy.buffer;
}

async function handleMediaRequest(
  req: Request,
  context: { params: Promise<{ key: string[] }> },
  headOnly: boolean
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
  let obj: StorageObjectResult | null = await storage.getObject(storageKey);
  if (!obj) {
    const fallbackAsset = await db.getUserAssetByStorageKey(storageKey);
    const inlineBytes = extractInlineAssetBytes(fallbackAsset);
    if (fallbackAsset && inlineBytes) {
      await storage
        .putObject({
          key: storageKey,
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
    return apiError("Media object not found", 404);
  }

  const download = url.searchParams.get("download") === "1";
  const filename = storageKey.split("/").pop() ?? "asset";
  const rangeHeader = req.headers.get("range");
  const isVideo = obj.contentType.startsWith("video/");

  const baseHeaders: Record<string, string> = {
    "Content-Type": obj.contentType,
    "Accept-Ranges": "bytes",
    "Cache-Control": "private, max-age=3600",
    "X-Content-Type-Options": "nosniff",
    ...(download
      ? { "Content-Disposition": `attachment; filename="${filename}"` }
      : {}),
  };

  if (headOnly) {
    const bytes =
      typeof obj.size === "number"
        ? null
        : await readStreamToBytes(obj.body);
    const total = typeof obj.size === "number" ? obj.size : bytes!.byteLength;
    return new NextResponse(null, {
      status: 200,
      headers: {
        ...baseHeaders,
        "Content-Length": String(total),
      },
    });
  }

  // Materialize bytes for Range requests & videos so upstream storage streams are always closed cleanly
  // (prevents 60s serverless stream hangs when browsers abort probe connections).
  if (rangeHeader || isVideo) {
    const fullBytes = await readStreamToBytes(obj.body);
    const total = fullBytes.byteLength;

    if (rangeHeader) {
      const parsedRange = parseByteRangeHeader(rangeHeader, total);
      if (parsedRange === "unsatisfiable") {
        return new NextResponse(null, {
          status: 416,
          headers: {
            ...baseHeaders,
            "Content-Range": `bytes */${total}`,
          },
        });
      }
      if (parsedRange) {
        const { start, end } = parsedRange;
        const slice = fullBytes.subarray(start, end + 1);
        return new NextResponse(bytesToResponseBody(slice), {
          status: 206,
          headers: {
            ...baseHeaders,
            "Content-Range": `bytes ${start}-${end}/${total}`,
            "Content-Length": String(slice.byteLength),
          },
        });
      }
    }

    return new NextResponse(bytesToResponseBody(fullBytes), {
      status: 200,
      headers: {
        ...baseHeaders,
        "Content-Length": String(total),
      },
    });
  }

  return new NextResponse(obj.body, {
    status: 200,
    headers: {
      ...baseHeaders,
      ...(typeof obj.size === "number"
        ? { "Content-Length": String(obj.size) }
        : {}),
    },
  });
}

export async function GET(
  req: Request,
  context: { params: Promise<{ key: string[] }> }
) {
  return handleMediaRequest(req, context, false);
}

export async function HEAD(
  req: Request,
  context: { params: Promise<{ key: string[] }> }
) {
  return handleMediaRequest(req, context, true);
}
