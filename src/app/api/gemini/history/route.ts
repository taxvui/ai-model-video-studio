import { NextResponse } from "next/server";
import { z } from "zod";
import { apiError, withAuth } from "@/lib/api/http";
import { resolveGeminiModelRouting } from "@/lib/capabilities/matrix";
import type { UserAssetRecord } from "@/lib/db/types";
import {
  extractInlineAssetDataUrl,
  isZeroDbEphemeralServerless,
  toRelativeBrowserMediaUrl,
} from "@/lib/media/serverless-inline";
import { isEphemeralServerlessEnvironment } from "@/lib/platform/env";
import {
  extractGeminiFileId,
  type GeminiCloudHistoryItem,
  type GeminiCloudHistorySummary,
  type GeminiCloudMediaOutput,
  GeminiMediaHistoryService,
  isValidGeminiInteractionId,
} from "@/lib/providers/image/gemini-history";

const QuerySchema = z.object({
  deep: z
    .enum(["0", "1", "true", "false"])
    .optional()
    .transform((v) => v === "1" || v === "true"),
  kind: z.enum(["all", "video", "image"]).default("all"),
  status: z
    .enum(["all", "completed", "processing", "queued", "failed"])
    .default("all"),
  lookupId: z.string().max(220).optional(),
});

function isGeminiModelOrProvider(provider?: string | null, model?: string | null): boolean {
  if ((provider ?? "").toLowerCase() === "gemini") return true;
  const m = (model ?? "").toLowerCase();
  return (
    m.includes("gemini") ||
    m.includes("imagen") ||
    m.includes("veo") ||
    m.includes("nano-banana")
  );
}

export async function GET(req: Request) {
  const authRes = await withAuth(req);
  if (!authRes.ok) return authRes.response;
  const { ctx, db, storage, user } = authRes.value;

  if (!ctx.env.geminiApiKey) {
    return apiError(
      "Chưa cấu hình GEMINI_API_KEY trên server environment.",
      503
    );
  }

  const reqUrl = new URL(req.url);
  const parsed = QuerySchema.safeParse({
    deep: reqUrl.searchParams.get("deep") ?? undefined,
    kind: reqUrl.searchParams.get("kind") ?? "all",
    status: reqUrl.searchParams.get("status") ?? "all",
    lookupId: reqUrl.searchParams.get("lookupId")?.trim() || undefined,
  });
  if (!parsed.success) {
    return apiError("Invalid Gemini history query parameters", 400);
  }

  const service = new GeminiMediaHistoryService(
    ctx.env.geminiApiKey,
    ctx.env.geminiApiBaseUrl
  );

  // 1. Load Studio assets & Gemini jobs in parallel with Google Gemini Files API list
  let filesApiResult: { items: GeminiCloudHistoryItem[]; pagesQueried: number };
  let userAssets: UserAssetRecord[];
  let studioJobsPage: Awaited<ReturnType<typeof db.listJobs>>;

  try {
    [filesApiResult, userAssets, studioJobsPage] = await Promise.all([
      service.listFilesApiMedia({ deep: parsed.data.deep }),
      db.listUserAssets(user.id, undefined, 500),
      db.listJobs({
        userId: user.id,
        page: 1,
        pageSize: parsed.data.deep ? 200 : 100,
      }),
    ]);
  } catch (err) {
    return apiError(
      err instanceof Error
        ? err.message
        : "Không thể truy vấn lịch sử từ Gemini API.",
      502
    );
  }

  // Index existing permanent Studio assets so already-saved files resolve instantaneously
  const assetById = new Map<string, UserAssetRecord>();
  const assetByFileId = new Map<string, UserAssetRecord>();
  const assetByInteractionIdx = new Map<string, UserAssetRecord>();
  const assetsByJobId = new Map<string, UserAssetRecord[]>();
  const orphanGeminiAssets: UserAssetRecord[] = [];

  for (const asset of userAssets) {
    assetById.set(asset.id, asset);
    const meta = asset.metadata ?? {};

    if (typeof meta.geminiFileId === "string" && meta.geminiFileId) {
      assetByFileId.set(meta.geminiFileId, asset);
    }

    const intId =
      typeof meta.geminiInteractionId === "string" && meta.geminiInteractionId
        ? meta.geminiInteractionId
        : typeof meta.interactionId === "string" && meta.interactionId
          ? meta.interactionId
          : null;
    if (intId) {
      const idx = Number(meta.geminiOutputIndex ?? 0);
      assetByInteractionIdx.set(`${intId}:${idx}`, asset);
    }

    if (typeof meta.jobId === "string" && meta.jobId) {
      const arr = assetsByJobId.get(meta.jobId) ?? [];
      arr.push(asset);
      assetsByJobId.set(meta.jobId, arr);
    } else if (
      meta.importedFromGeminiHistory === true ||
      isGeminiModelOrProvider(
        typeof meta.provider === "string" ? meta.provider : null,
        typeof meta.model === "string" ? meta.model : asset.label
      )
    ) {
      if (
        asset.assetKind === "generated_image" ||
        asset.assetKind === "generated_video"
      ) {
        orphanGeminiAssets.push(asset);
      }
    }
  }

  const geminiStudioJobs = studioJobsPage.items.filter((j) =>
    isGeminiModelOrProvider(j.provider, j.model)
  );

  const studioJobByInteractionId = new Map<
    string,
    { jobId: string; promptText: string; model: string; aspectRatio: string }
  >();
  const candidateStoredInteractionIds: string[] = [];

  for (const job of geminiStudioJobs) {
    const usesInteractions =
      resolveGeminiModelRouting(job.model).primaryApi === "interactions";
    for (const rawPid of job.providerTaskIds ?? []) {
      const pid = String(rawPid).trim();
      if (!pid) continue;
      studioJobByInteractionId.set(pid, {
        jobId: job.id,
        promptText: job.promptText,
        model: job.model,
        aspectRatio: job.aspectRatio,
      });
      if (
        (pid.startsWith("v1_") || usesInteractions) &&
        isValidGeminiInteractionId(pid)
      ) {
        const jobAssets = assetsByJobId.get(job.id) ?? [];
        const needsCloudFetch =
          parsed.data.deep ||
          jobAssets.length === 0 ||
          !assetByInteractionIdx.has(`${pid}:0`);
        if (
          needsCloudFetch &&
          !candidateStoredInteractionIds.includes(pid)
        ) {
          candidateStoredInteractionIds.push(pid);
        }
      }
    }
  }

  // 2. Optional direct lookup by File ID (`files/...`) or Interaction ID (`v1_...`)
  let lookupFound = false;
  const directLookupItems: GeminiCloudHistoryItem[] = [];
  if (parsed.data.lookupId) {
    const rawLookup = parsed.data.lookupId.trim();
    const maybeFileId =
      rawLookup.startsWith("files/") || rawLookup.includes("/files/")
        ? extractGeminiFileId(rawLookup)
        : !rawLookup.startsWith("v1_")
          ? extractGeminiFileId(rawLookup)
          : null;

    if (maybeFileId) {
      const fileItem = await service.getFileMediaById(maybeFileId);
      if (fileItem) {
        directLookupItems.push(fileItem);
        lookupFound = true;
      }
    }

    if (!lookupFound && isValidGeminiInteractionId(rawLookup)) {
      const intResult = await service.getInteractionMediaById(rawLookup);
      if (intResult) {
        directLookupItems.push(intResult.item);
        lookupFound = true;
      }
    }
  }

  // 3. Query recent stored Interactions on Google Cloud (bounded concurrency)
  const maxInteractionProbes = parsed.data.deep ? 15 : 5;
  const interactionsToProbe = candidateStoredInteractionIds.slice(
    0,
    maxInteractionProbes
  );
  const probedInteractions: GeminiCloudHistoryItem[] = [];
  let extraQueries = 0;

  for (let i = 0; i < interactionsToProbe.length; i += 3) {
    const chunk = interactionsToProbe.slice(i, i + 3);
    const settled = await Promise.all(
      chunk.map(async (id) => {
        extraQueries += 1;
        try {
          const res = await service.getInteractionMediaById(id);
          return res?.item ?? null;
        } catch {
          return null;
        }
      })
    );
    for (const found of settled) {
      if (found && found.outputs.length > 0) {
        probedInteractions.push(found);
      }
    }
  }

  // 4. Build Studio Gemini Archive items (covers stateless GenerateContent models like gemini-3-pro-image!)
  const coveredStudioJobIds = new Set<string>();
  const coveredAssetIds = new Set<string>();
  const mergedMap = new Map<string, GeminiCloudHistoryItem>();

  const registerCloudItem = (item: GeminiCloudHistoryItem) => {
    if (mergedMap.has(item.itemId)) return;
    const linkedJob = studioJobByInteractionId.get(item.rawId);
    if (linkedJob) {
      coveredStudioJobIds.add(linkedJob.jobId);
    }
    for (const out of item.outputs) {
      if (out.locator.kind === "file") {
        const matched = assetByFileId.get(out.locator.fileId);
        if (matched) coveredAssetIds.add(matched.id);
      } else if (out.locator.kind === "interaction") {
        const matched = assetByInteractionIdx.get(
          `${out.locator.interactionId}:${out.locator.outputIndex}`
        );
        if (matched) coveredAssetIds.add(matched.id);
      }
    }
    mergedMap.set(item.itemId, {
      ...item,
      prompt: item.prompt || linkedJob?.promptText || undefined,
      modelName: item.modelName || linkedJob?.model || undefined,
      aspectRatio: item.aspectRatio || linkedJob?.aspectRatio || undefined,
      studioJobId: item.studioJobId ?? linkedJob?.jobId ?? null,
    });
  };

  for (const item of directLookupItems) {
    registerCloudItem(item);
  }
  for (const item of filesApiResult.items) {
    registerCloudItem(item);
  }
  for (const item of probedInteractions) {
    registerCloudItem(item);
  }

  for (const job of geminiStudioJobs) {
    if (coveredStudioJobIds.has(job.id)) continue;
    const jobAssets = assetsByJobId.get(job.id) ?? [];
    for (const a of jobAssets) {
      coveredAssetIds.add(a.id);
    }

    const outputs: GeminiCloudMediaOutput[] = jobAssets.map((asset, idx) => {
      const isVideo = asset.mimeType.startsWith("video/");
      const dur =
        typeof asset.metadata?.durationSeconds === "number"
          ? asset.metadata.durationSeconds
          : undefined;
      return {
        id: asset.id,
        type: isVideo ? "video" : "image",
        mimeType: asset.mimeType,
        index: idx,
        locator: {
          kind: "studio_asset",
          assetId: asset.id,
        },
        sizeBytes: asset.sizeBytes,
        durationSeconds: dur,
        width: asset.width,
        height: asset.height,
        sha256: asset.sha256 ?? undefined,
      };
    });

    const hasVideo = outputs.some((o) => o.type === "video");
    const hasImage = outputs.some((o) => o.type === "image");
    const mediaKind: GeminiCloudHistoryItem["mediaKind"] =
      hasVideo && hasImage
        ? "mixed"
        : hasVideo || job.jobType.startsWith("video")
          ? "video"
          : "image";

    const mappedStatus: GeminiCloudHistoryItem["status"] =
      job.status === "completed"
        ? "completed"
        : job.status === "failed" || job.status === "cancelled"
          ? "failed"
          : job.status === "queued"
            ? "queued"
            : "processing";

    const createdMs = Date.parse(job.createdAt) || 0;
    mergedMap.set(`studio:${job.id}`, {
      itemId: `studio:${job.id}`,
      rawId: job.providerTaskIds?.[0] ? String(job.providerTaskIds[0]) : job.id,
      source: "studio_archive",
      sourceLabel: "Gemini GenerateContent · Studio Archive",
      mediaKind,
      status: mappedStatus,
      rawStatus: job.status,
      statusMessage: job.errorMessage ?? undefined,
      createdAt: job.createdAt,
      createdAtMs: createdMs,
      updatedAt: job.completedAt ?? job.updatedAt,
      prompt: job.promptText,
      modelName: job.model,
      aspectRatio: job.aspectRatio,
      studioJobId: job.id,
      outputs,
    });
  }

  for (const orphan of orphanGeminiAssets) {
    if (coveredAssetIds.has(orphan.id)) continue;
    const isVideo = orphan.mimeType.startsWith("video/");
    const createdMs = Date.parse(orphan.createdAt) || 0;
    const meta = orphan.metadata ?? {};
    mergedMap.set(`asset:${orphan.id}`, {
      itemId: `asset:${orphan.id}`,
      rawId:
        (typeof meta.geminiFileId === "string" && meta.geminiFileId) ||
        (typeof meta.geminiInteractionId === "string" &&
          meta.geminiInteractionId) ||
        orphan.id,
      source: "studio_archive",
      sourceLabel: "Gemini Saved Media · Studio Archive",
      mediaKind: isVideo ? "video" : "image",
      status: "completed",
      rawStatus: "SAVED",
      createdAt: orphan.createdAt,
      createdAtMs: createdMs,
      displayName: orphan.label,
      prompt: typeof meta.prompt === "string" ? meta.prompt : orphan.label,
      modelName: typeof meta.model === "string" ? meta.model : undefined,
      aspectRatio:
        typeof meta.aspectRatioLabel === "string"
          ? meta.aspectRatioLabel
          : undefined,
      studioJobId: null,
      outputs: [
        {
          id: orphan.id,
          type: isVideo ? "video" : "image",
          mimeType: orphan.mimeType,
          index: 0,
          locator: {
            kind: "studio_asset",
            assetId: orphan.id,
          },
          sizeBytes: orphan.sizeBytes,
          width: orphan.width,
          height: orphan.height,
          durationSeconds:
            typeof meta.durationSeconds === "number"
              ? meta.durationSeconds
              : undefined,
        },
      ],
    });
  }

  const allMerged = Array.from(mergedMap.values()).sort(
    (a, b) => b.createdAtMs - a.createdAtMs
  );

  // Compute summary metrics across all discovered Gemini media before UI filters
  let totalVideos = 0;
  let totalImages = 0;
  let completedItems = 0;
  let processingItems = 0;
  let failedItems = 0;
  let filesApiCount = 0;
  let interactionsCount = 0;
  let studioArchiveCount = 0;

  for (const item of allMerged) {
    if (item.source === "files_api") filesApiCount += 1;
    else if (item.source === "interactions_api") interactionsCount += 1;
    else studioArchiveCount += 1;

    if (item.status === "completed") completedItems += 1;
    else if (item.status === "failed") failedItems += 1;
    else processingItems += 1;

    for (const out of item.outputs) {
      if (out.type === "video") totalVideos += 1;
      else totalImages += 1;
    }
  }

  const summary: GeminiCloudHistorySummary = {
    totalItems: allMerged.length,
    totalVideos,
    totalImages,
    completedItems,
    processingItems,
    failedItems,
    filesApiCount,
    interactionsCount,
    studioArchiveCount,
    pagesQueried: filesApiResult.pagesQueried + extraQueries,
    deepScan: Boolean(parsed.data.deep),
  };

  // Apply optional server-side kind & status filters
  const filteredItems = allMerged.filter((item) => {
    if (parsed.data.kind === "video") {
      const hasVideo =
        item.mediaKind === "video" ||
        item.mediaKind === "mixed" ||
        item.outputs.some((o) => o.type === "video");
      if (!hasVideo) return false;
    } else if (parsed.data.kind === "image") {
      const hasImage =
        item.mediaKind === "image" ||
        item.mediaKind === "mixed" ||
        item.outputs.some((o) => o.type === "image");
      if (!hasImage) return false;
    }
    if (parsed.data.status !== "all" && item.status !== parsed.data.status) {
      return false;
    }
    return true;
  });

  // Enrich each output with authenticated proxyUrl, downloadUrl, savedAssetId, and savedSignedUrl
  const preferInlineDataUrl = isZeroDbEphemeralServerless(ctx);
  const ephemeralLocalStorage =
    storage.name === "local-fs" && isEphemeralServerlessEnvironment();
  const signedUrlCache = new Map<string, Promise<string>>();
  const getCachedSignedUrl = (storageKey: string) => {
    let p = signedUrlCache.get(storageKey);
    if (!p) {
      p = storage
        .getSignedReadUrl(storageKey, 3600)
        .then((u) => toRelativeBrowserMediaUrl(u) ?? u);
      signedUrlCache.set(storageKey, p);
    }
    return p;
  };

  const enrichedItems = await Promise.all(
    filteredItems.map(async (item) => {
      const outputs = await Promise.all(
        item.outputs.map(async (out) => {
          let matchedAsset: UserAssetRecord | undefined;
          let proxyUrl = "";

          const ext =
            out.type === "video"
              ? out.mimeType.includes("webm")
                ? "webm"
                : "mp4"
              : out.mimeType.includes("webp")
                ? "webp"
                : out.mimeType.includes("jpeg") || out.mimeType.includes("jpg")
                  ? "jpg"
                  : "png";

          if (out.locator.kind === "studio_asset") {
            matchedAsset = assetById.get(out.locator.assetId);
          } else if (out.locator.kind === "file") {
            matchedAsset = assetByFileId.get(out.locator.fileId);
            const filename = `gemini-${out.locator.fileId}.${ext}`;
            proxyUrl = `/api/gemini/media-proxy?source=file&fileId=${encodeURIComponent(
              out.locator.fileId
            )}&filename=${encodeURIComponent(filename)}`;
          } else if (out.locator.kind === "interaction") {
            matchedAsset = assetByInteractionIdx.get(
              `${out.locator.interactionId}:${out.locator.outputIndex}`
            );
            const filename = `gemini-${out.locator.interactionId.slice(-10)}-${
              out.locator.outputIndex + 1
            }.${ext}`;
            proxyUrl = `/api/gemini/media-proxy?source=interaction&interactionId=${encodeURIComponent(
              out.locator.interactionId
            )}&index=${out.locator.outputIndex}&filename=${encodeURIComponent(
              filename
            )}`;
          }

          const useProxyForEphemeralVideo =
            ephemeralLocalStorage && out.type === "video" && Boolean(proxyUrl);
          const inlineDataUrl =
            preferInlineDataUrl && matchedAsset
              ? extractInlineAssetDataUrl(matchedAsset)
              : null;
          const savedSignedUrl =
            matchedAsset && !useProxyForEphemeralVideo
              ? inlineDataUrl ?? (await getCachedSignedUrl(matchedAsset.storageKey))
              : null;
          const effectiveProxyUrl = proxyUrl || savedSignedUrl || "";
          const downloadUrl = savedSignedUrl
            ? savedSignedUrl.startsWith("data:")
              ? `${savedSignedUrl}#download=1`
              : savedSignedUrl.includes("/api/media/")
                ? `${savedSignedUrl}${savedSignedUrl.includes("?") ? "&" : "?"}download=1`
                : savedSignedUrl
            : effectiveProxyUrl
              ? `${effectiveProxyUrl}${effectiveProxyUrl.includes("?") ? "&" : "?"}download=1`
              : "";

          return {
            ...out,
            proxyUrl: effectiveProxyUrl,
            downloadUrl,
            savedAssetId: matchedAsset?.id ?? null,
            savedSignedUrl,
          };
        })
      );

      return {
        ...item,
        outputs,
      };
    })
  );

  return NextResponse.json({
    items: enrichedItems,
    summary,
    lookupFound: parsed.data.lookupId ? lookupFound : undefined,
  });
}
