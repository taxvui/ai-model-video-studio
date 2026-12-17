import { NextResponse } from "next/server";
import { apiError } from "@/lib/api/http";
import type { PlannedVideoSegment } from "@/lib/capabilities/matrix";
import { getDatabaseProvider } from "@/lib/db";
import type { DatabaseProvider, UserAssetRecord } from "@/lib/db/types";
import { concatCompatibleMp4Segments } from "@/lib/media/mp4-concat";
import {
  extractInlineAssetBytes,
  parseGeminiProviderVideoLocator,
} from "@/lib/media/serverless-inline";
import { getRuntimeContext, type RuntimeContext } from "@/lib/platform/env";
import { GeminiMediaHistoryService } from "@/lib/providers/image/gemini-history";
import {
  GeminiVideoProvider,
  isGeminiVideoTaskId,
} from "@/lib/providers/video/gemini-video-provider";
import { KlingVideoProvider } from "@/lib/providers/video/kling-video-provider";
import { authenticateRequest } from "@/lib/security/auth";
import { verifyPayloadToken } from "@/lib/security/crypto";
import { isAllowedKlingCdnUrl, ssrfSafeFetch } from "@/lib/security/ssrf";
import { getStorageProvider } from "@/lib/storage";
import {
  readStreamToBytes,
  sanitizeStorageKey,
  type StorageObjectResult,
  type StorageProvider,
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

function normalizeMediaMimeType(
  rawContentType: string | null | undefined,
  keyOrUrl: string
): string {
  const ct = (rawContentType ?? "").split(";")[0]?.trim().toLowerCase() ?? "";
  if (
    ct &&
    ct !== "application/octet-stream" &&
    ct !== "binary/octet-stream"
  ) {
    return ct;
  }
  const cleanPath = keyOrUrl.split("?")[0]?.toLowerCase() ?? "";
  if (cleanPath.endsWith(".mp4")) return "video/mp4";
  if (cleanPath.endsWith(".webm")) return "video/webm";
  if (cleanPath.endsWith(".mov")) return "video/quicktime";
  if (cleanPath.endsWith(".png")) return "image/png";
  if (cleanPath.endsWith(".webp")) return "image/webp";
  if (cleanPath.endsWith(".jpg") || cleanPath.endsWith(".jpeg")) {
    return "image/jpeg";
  }
  return ct || "application/octet-stream";
}

function normalizeOutboundProxyRange(
  rangeHeader: string | null
): string | undefined {
  if (!rangeHeader) return undefined;
  const match = /^bytes=(\d+)-(\d*)$/i.exec(rangeHeader.trim());
  if (!match) return rangeHeader;
  const start = Number.parseInt(match[1], 10);
  if (!Number.isFinite(start) || start < 0) return undefined;
  if (!match[2]) {
    return `bytes=${start}-${start + MAX_VIDEO_RANGE_WINDOW_BYTES - 1}`;
  }
  const end = Number.parseInt(match[2], 10);
  if (!Number.isFinite(end) || end < start) return undefined;
  const clampedEnd = Math.min(end, start + MAX_VIDEO_RANGE_WINDOW_BYTES * 2 - 1);
  return `bytes=${start}-${clampedEnd}`;
}

async function fetchSingleVideoSegmentFallbackBytes(
  ctx: RuntimeContext,
  providerResultUrl: string
): Promise<{ bytes: Uint8Array; contentType: string } | null> {
  const geminiLoc = parseGeminiProviderVideoLocator(providerResultUrl);
  if (geminiLoc && ctx.env.geminiApiKey) {
    const svc = new GeminiMediaHistoryService(
      ctx.env.geminiApiKey,
      ctx.env.geminiApiBaseUrl
    );
    const downloaded = await svc.downloadMediaBytes(geminiLoc);
    return {
      bytes: downloaded.bytes,
      contentType: normalizeMediaMimeType(downloaded.mimeType, "1.mp4"),
    };
  }
  if (isAllowedKlingCdnUrl(providerResultUrl)) {
    const resp = await ssrfSafeFetch(
      providerResultUrl,
      { method: "GET", referrerPolicy: "no-referrer" },
      { maxBytes: 120 * 1024 * 1024, timeoutMs: 45_000 }
    );
    if (!resp.ok) return null;
    return {
      bytes: new Uint8Array(await resp.arrayBuffer()),
      contentType: normalizeMediaMimeType(
        resp.headers.get("content-type"),
        "1.mp4"
      ),
    };
  }
  return null;
}

async function resolveUpstreamVideoFallback(params: {
  ctx: RuntimeContext;
  db: DatabaseProvider;
  storage: StorageProvider;
  storageKey: string;
  fallbackAsset: UserAssetRecord | null;
}): Promise<
  | { kind: "remote_url"; url: string }
  | { kind: "merged_bytes"; bytes: Uint8Array; contentType: string }
  | null
> {
  const { ctx, db, storage, storageKey, fallbackAsset } = params;
  const meta = fallbackAsset?.metadata ?? {};

  for (const candidate of [meta.providerResultUrl, meta.klingOutputUrl]) {
    if (typeof candidate === "string") {
      if (isAllowedKlingCdnUrl(candidate)) {
        return { kind: "remote_url", url: candidate };
      }
      if (parseGeminiProviderVideoLocator(candidate)) {
        const fetched = await fetchSingleVideoSegmentFallbackBytes(ctx, candidate);
        if (fetched) {
          return {
            kind: "merged_bytes",
            bytes: fetched.bytes,
            contentType: fetched.contentType,
          };
        }
      }
    }
  }

  const keyMatch =
    /^generated\/[^/]+\/videos\/([^/]+)\/(?:full-(\d+)|(\d+))\.(mp4|webm)$/i.exec(
      storageKey
    );
  const jobId =
    (typeof meta.jobId === "string" && meta.jobId) || keyMatch?.[1] || null;
  if (!jobId) return null;

  const jobRecord = await db.getJobById(jobId);
  if (!jobRecord) return null;

  // Case A: Merged multi-segment Storyreel full-<variation>.mp4
  if (keyMatch?.[2] || meta.isMergedFullVideo === true) {
    const variationIdx = keyMatch?.[2]
      ? Math.max(0, Number.parseInt(keyMatch[2], 10) - 1)
      : 0;
    const itemPlans = Array.isArray(jobRecord.job.options?.itemPlans)
      ? (jobRecord.job.options.itemPlans as Array<
          PlannedVideoSegment & { variationIndex?: number }
        >)
      : [];
    const segItems = jobRecord.items
      .filter((it) => {
        const vIdx = itemPlans[it.itemIndex]?.variationIndex ?? 0;
        return vIdx === variationIdx && Boolean(it.providerResultUrl);
      })
      .sort((a, b) => a.itemIndex - b.itemIndex);

    if (segItems.length >= 2) {
      const buffers: Uint8Array[] = [];
      for (const seg of segItems) {
        if (!seg.providerResultUrl) return null;
        const fetched = await fetchSingleVideoSegmentFallbackBytes(
          ctx,
          seg.providerResultUrl
        );
        if (!fetched) return null;
        buffers.push(fetched.bytes);
      }
      const merged = concatCompatibleMp4Segments(buffers);
      if (merged) {
        await storage
          .putObject({
            key: storageKey,
            body: merged,
            contentType: "video/mp4",
          })
          .catch(() => undefined);
        return { kind: "merged_bytes", bytes: merged, contentType: "video/mp4" };
      }
    }
    return null;
  }

  // Case B: Single generated video clip (<index>.mp4)
  const itemIdxFromKey = keyMatch?.[3]
    ? Math.max(0, Number.parseInt(keyMatch[3], 10) - 1)
    : null;
  const matchedItem =
    jobRecord.items.find(
      (it) => fallbackAsset?.id && it.outputAssetId === fallbackAsset.id
    ) ??
    (itemIdxFromKey !== null
      ? jobRecord.items.find((it) => it.itemIndex === itemIdxFromKey)
      : undefined);

  if (!matchedItem) return null;

  if (matchedItem.providerResultUrl) {
    if (isAllowedKlingCdnUrl(matchedItem.providerResultUrl)) {
      return { kind: "remote_url", url: matchedItem.providerResultUrl };
    }
    if (parseGeminiProviderVideoLocator(matchedItem.providerResultUrl)) {
      const fetched = await fetchSingleVideoSegmentFallbackBytes(
        ctx,
        matchedItem.providerResultUrl
      );
      if (fetched) {
        return {
          kind: "merged_bytes",
          bytes: fetched.bytes,
          contentType: fetched.contentType,
        };
      }
    }
  }

  if (
    matchedItem.providerTaskId &&
    isGeminiVideoTaskId(matchedItem.providerTaskId) &&
    ctx.env.geminiApiKey
  ) {
    try {
      const gemProvider = new GeminiVideoProvider(
        ctx.env.geminiApiKey,
        ctx.env.geminiApiBaseUrl
      );
      const queried = await gemProvider.queryVideoTask(
        "image2video",
        matchedItem.providerTaskId
      );
      if (queried.videoUrl) {
        await db
          .updateJobItem(matchedItem.id, { providerResultUrl: queried.videoUrl })
          .catch(() => undefined);
        const fetched = await fetchSingleVideoSegmentFallbackBytes(
          ctx,
          queried.videoUrl
        );
        if (fetched) {
          return {
            kind: "merged_bytes",
            bytes: fetched.bytes,
            contentType: fetched.contentType,
          };
        }
      }
    } catch {
      // ignore provider lookup failure
    }
  } else if (matchedItem.providerTaskId && ctx.env.klingApiKey) {
    try {
      const provider = new KlingVideoProvider(ctx.env.klingApiBaseUrl, {
        apiKey: ctx.env.klingApiKey,
      });
      const queried = await provider.queryVideoTask(
        "image2video",
        matchedItem.providerTaskId
      );
      if (queried.videoUrl && isAllowedKlingCdnUrl(queried.videoUrl)) {
        await db
          .updateJobItem(matchedItem.id, { providerResultUrl: queried.videoUrl })
          .catch(() => undefined);
        return { kind: "remote_url", url: queried.videoUrl };
      }
    } catch {
      // ignore provider lookup failure
    }
  }

  return null;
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

  const download = url.searchParams.get("download") === "1";
  const filename = storageKey.split("/").pop() ?? "asset";
  const rangeHeader = req.headers.get("range");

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
    } else if (
      storageKey.endsWith(".mp4") ||
      storageKey.endsWith(".webm") ||
      fallbackAsset?.mimeType.startsWith("video/")
    ) {
      // Self-healing serverless video recovery: stream directly from upstream Kling CDN
      // when /api/media runs in a separate Lambda container without /api/jobs/[id]'s /tmp file.
      try {
        const videoFallback = await resolveUpstreamVideoFallback({
          ctx,
          db,
          storage,
          storageKey,
          fallbackAsset,
        });
        if (videoFallback?.kind === "merged_bytes") {
          const stream = new ReadableStream<Uint8Array>({
            start(controller) {
              controller.enqueue(videoFallback.bytes);
              controller.close();
            },
          });
          obj = {
            body: stream,
            contentType: videoFallback.contentType,
            size: videoFallback.bytes.byteLength,
          };
        } else if (videoFallback?.kind === "remote_url") {
          const outboundRange = download
            ? undefined
            : normalizeOutboundProxyRange(rangeHeader);
          const outboundHeaders: Record<string, string> = {};
          if (outboundRange && !headOnly) {
            outboundHeaders.Range = outboundRange;
          }
          const upstream = await ssrfSafeFetch(
            videoFallback.url,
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
          if (upstream.ok || upstream.status === 206) {
            const resolvedCt = normalizeMediaMimeType(
              upstream.headers.get("content-type"),
              storageKey
            );
            const headers: Record<string, string> = {
              "Content-Type": resolvedCt,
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
            if (!outboundRange && buf.byteLength > 0 && buf.byteLength <= 40 * 1024 * 1024) {
              await storage
                .putObject({
                  key: storageKey,
                  body: new Uint8Array(buf),
                  contentType: resolvedCt,
                })
                .catch(() => undefined);
            }
            return new NextResponse(buf, {
              status: upstream.status === 206 ? 206 : 200,
              headers,
            });
          }
        }
      } catch {
        // fall through to 404 below
      }
    }
  }
  if (!obj) {
    return apiError("Media object not found", 404);
  }

  const normalizedContentType = normalizeMediaMimeType(
    obj.contentType,
    storageKey
  );
  const isVideo = normalizedContentType.startsWith("video/");

  const baseHeaders: Record<string, string> = {
    "Content-Type": normalizedContentType,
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
