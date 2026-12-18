import {
  clampTotalVideoDuration,
  estimateImageJobCostUsd,
  estimateVideoJobCostUsd,
  getImageModelCapability,
  getVideoModelCapability,
  validateImageJobCapabilities,
  validateVideoJobCapabilities,
  type ImageAspectRatio,
  type ImageResolution,
  type PlannedVideoSegment,
  type VideoAspectRatio,
  type VideoDuration,
  type VideoMode,
  type VideoResolution,
} from "@/lib/capabilities/matrix";
import type {
  DatabaseProvider,
  GenerationJobItemRecord,
  GenerationJobRecord,
} from "@/lib/db/types";
import {
  parseAtlasReference,
  resolveAtlasHighResInput,
} from "@/lib/media/atlas-urls";
import { parseImageMetadata, parseVideoMagicBytes } from "@/lib/media/image-metadata";
import {
  concatCompatibleMp4Segments,
  faststartMp4,
  inspectMp4Buffer,
} from "@/lib/media/mp4-concat";
import {
  extractInlineAssetBytes,
  parseGeminiProviderVideoLocator,
  shouldEmbedInlineServerlessMedia,
} from "@/lib/media/serverless-inline";
import type { RuntimeContext } from "@/lib/platform/env";
import {
  extractGeminiFileId,
  GeminiMediaHistoryService,
} from "@/lib/providers/image/gemini-history";
import { GeminiImageProvider } from "@/lib/providers/image/gemini-image-provider";
import { KlingImageProvider } from "@/lib/providers/image/kling-image-provider";
import type { ImageProvider, ImageReferencePayload } from "@/lib/providers/image/types";
import {
  GeminiVideoProvider,
  isGeminiVideoTaskId,
} from "@/lib/providers/video/gemini-video-provider";
import { KlingVideoProvider } from "@/lib/providers/video/kling-video-provider";
import type {
  OmniReferenceImageInput,
  VideoProvider,
} from "@/lib/providers/video/types";
import { base64ToBytes, bytesToBase64, signPayloadToken } from "@/lib/security/crypto";
import { logEvent } from "@/lib/security/logger";
import {
  isAllowedGeminiDownloadUrl,
  isAllowedSocialMediaUrl,
  SOCIAL_MEDIA_HOST_SUFFIXES,
  ssrfSafeFetch,
} from "@/lib/security/ssrf";
import { readStreamToBytes, type StorageProvider } from "@/lib/storage/types";

export interface JobReferenceInput {
  ref: string; // e.g. "atlas:pose:full_sexy_P001@diagonal" or "asset:<uuid>"
  role: string;
  inlineInstruction?: string;
}

export interface CreateImageJobInput {
  userId: string;
  jobType: "image" | "image_series";
  model: string;
  idempotencyKey?: string;
  structuredPrompt: Record<string, unknown>;
  promptText: string;
  seriesPrompts?: Array<{
    promptText: string;
    structuredPrompt: Record<string, unknown>;
    references?: Array<{ ref: string; role: string; inlineInstruction?: string }>;
  }>;
  negativePrompt?: string;
  references: JobReferenceInput[];
  aspectRatio: ImageAspectRatio;
  resolution: ImageResolution;
  outputCount: number;
  options?: Record<string, unknown>;
}

export interface CreateVideoJobInput {
  userId: string;
  mode: VideoMode;
  model: string;
  idempotencyKey?: string;
  prompt: string;
  negativePrompt?: string;
  firstFrameAssetId?: string;
  /** Optional character reference (`atlas:...` or `asset:...`) for Motion Control / I2V without re-uploading */
  characterReferenceRef?: string;
  middleFrameAssetIds?: string[];
  lastFrameAssetId?: string;
  secondImageAssetId?: string;
  allowSelfPairDualEffect?: boolean;
  /** Scanned social video ID (`socvid:tiktok:...`) from `social_videos` for Motion Control */
  motionSocialVideoId?: string;
  /** Direct social/CDN video URL for Motion Control */
  motionVideoUrl?: string;
  characterOrientation?: "video" | "image";
  keepOriginalSound?: boolean;
  omniReferRefs?: Array<{ ref: string; roleLabel?: string }>;
  effectScenes?: string[];
  combineEffectsWithModel?: boolean;
  aspectRatio: VideoAspectRatio;
  resolution: VideoResolution;
  dynamicRange?: "sdr" | "hdr";
  durationSeconds: VideoDuration;
  outputCount: number;
  nativeAudio?: boolean;
  multiShot?: boolean;
  cameraControl?: string;
  motionSpeed?: "slow" | "normal" | "dynamic";
  qualityMode?: "std" | "pro";
  cfgScale?: number;
  options?: Record<string, unknown>;
}

export class JobService {
  private readonly geminiImageProvider: ImageProvider;
  private readonly klingImageProvider: ImageProvider;
  private readonly klingVideoProvider: VideoProvider;
  private readonly geminiVideoProvider: VideoProvider;
  private readonly fetchImpl?: typeof fetch;

  constructor(
    private readonly ctx: RuntimeContext,
    private readonly db: DatabaseProvider,
    private readonly storage: StorageProvider,
    deps?: {
      imageProvider?: ImageProvider;
      klingImageProvider?: ImageProvider;
      videoProvider?: VideoProvider;
      geminiVideoProvider?: VideoProvider;
      fetchImpl?: typeof fetch;
    }
  ) {
    this.fetchImpl = deps?.fetchImpl;
    this.geminiImageProvider =
      deps?.imageProvider && deps.imageProvider.name !== "kling"
        ? deps.imageProvider
        : new GeminiImageProvider(ctx.env.geminiApiKey, ctx.env.geminiApiBaseUrl);
    this.klingImageProvider =
      deps?.klingImageProvider ??
      (deps?.imageProvider?.name === "kling"
        ? deps.imageProvider
        : new KlingImageProvider(
            ctx.env.klingApiBaseUrl,
            { apiKey: ctx.env.klingApiKey },
            deps?.fetchImpl
          ));
    this.klingVideoProvider =
      deps?.videoProvider && deps.videoProvider.name !== "gemini"
        ? deps.videoProvider
        : new KlingVideoProvider(
            ctx.env.klingApiBaseUrl,
            { apiKey: ctx.env.klingApiKey },
            deps?.fetchImpl
          );
    this.geminiVideoProvider =
      deps?.geminiVideoProvider ??
      (deps?.videoProvider?.name === "gemini"
        ? deps.videoProvider
        : new GeminiVideoProvider(
            ctx.env.geminiApiKey,
            ctx.env.geminiApiBaseUrl,
            deps?.fetchImpl
          ));
  }

  private resolveImageProvider(model: string): ImageProvider {
    const cap = getImageModelCapability(model);
    return cap.provider === "kling"
      ? this.klingImageProvider
      : this.geminiImageProvider;
  }

  private resolveVideoProvider(
    model: string,
    providerTaskId?: string | null
  ): VideoProvider {
    if (isGeminiVideoTaskId(providerTaskId)) {
      return this.geminiVideoProvider;
    }
    const cap = getVideoModelCapability(model);
    return cap.provider === "gemini"
      ? this.geminiVideoProvider
      : this.klingVideoProvider;
  }

  private async fetchProviderVideoBytes(videoUrl: string): Promise<{
    bytes: Uint8Array;
    headerContentType: string | null;
  }> {
    const trimmed = videoUrl.trim();
    if (trimmed.startsWith("data:")) {
      const match = /^data:([^;,]+);base64,([\s\S]+)$/i.exec(trimmed);
      if (!match) {
        throw new Error("Malformed inline video data URI.");
      }
      return {
        bytes: base64ToBytes(match[2].replace(/\s+/g, "")),
        headerContentType: match[1].trim().toLowerCase(),
      };
    }

    const geminiLocator = parseGeminiProviderVideoLocator(trimmed);
    if (geminiLocator) {
      const historySvc = new GeminiMediaHistoryService(
        this.ctx.env.geminiApiKey,
        this.ctx.env.geminiApiBaseUrl,
        this.fetchImpl
      );
      const downloaded = await historySvc.downloadMediaBytes(geminiLocator);
      return {
        bytes: downloaded.bytes,
        headerContentType: downloaded.mimeType,
      };
    }

    if (isAllowedGeminiDownloadUrl(trimmed, this.ctx.env.geminiApiBaseUrl)) {
      const fileId = extractGeminiFileId(trimmed);
      if (fileId) {
        const historySvc = new GeminiMediaHistoryService(
          this.ctx.env.geminiApiKey,
          this.ctx.env.geminiApiBaseUrl,
          this.fetchImpl
        );
        const downloaded = await historySvc.downloadMediaBytes({
          kind: "file",
          fileId,
        });
        return {
          bytes: downloaded.bytes,
          headerContentType: downloaded.mimeType,
        };
      }
    }

    const res = this.fetchImpl
      ? await this.fetchImpl(trimmed, { method: "GET" })
      : await ssrfSafeFetch(
          trimmed,
          {},
          {
            extraAllowedHosts: this.getAllowedExtraHosts(),
            isDevelopment: this.ctx.env.appEnv === "development",
            allowHttpInDev: true,
            maxBytes: 250 * 1024 * 1024,
            timeoutMs: 120_000,
          }
        );
    if (!res.ok) {
      throw new Error(`Failed to download provider video (${res.status})`);
    }
    return {
      bytes: new Uint8Array(await res.arrayBuffer()),
      headerContentType: res.headers.get("content-type"),
    };
  }

  private getAllowedExtraHosts(): string[] {
    const hosts: string[] = [];
    for (const raw of [this.ctx.env.storagePublicBaseUrl, this.ctx.env.storageEndpoint]) {
      if (!raw) continue;
      try {
        hosts.push(new URL(raw).hostname);
      } catch {
        // ignore invalid url
      }
    }
    return hosts;
  }

  async resolveReferenceBytes(
    userId: string,
    ref: string,
    fallbackPoseAngle?: string
  ): Promise<{
    bytes: Uint8Array;
    mimeType: string;
    label: string;
    resolvedSource: string;
  }> {
    if (ref.startsWith("asset:")) {
      const assetId = ref.slice("asset:".length);
      const asset = await this.db.getUserAssetById(assetId, userId);
      if (!asset) {
        throw new Error(`Referenced user asset not found or unauthorized: ${assetId}`);
      }
      const obj = await this.storage.getObject(asset.storageKey);
      let bytes: Uint8Array | null = obj ? await readStreamToBytes(obj.body) : null;
      if (!bytes) {
        bytes = extractInlineAssetBytes(asset);
        if (bytes) {
          await this.storage
            .putObject({
              key: asset.storageKey,
              body: bytes,
              contentType: asset.mimeType,
            })
            .catch(() => undefined);
        }
      }
      if (!bytes) {
        throw new Error(`Storage object missing for asset ${assetId}`);
      }
      return {
        bytes,
        mimeType: asset.mimeType,
        label: asset.label,
        resolvedSource: asset.storageKey,
      };
    }

    const { atlasId, angle } = parseAtlasReference(ref);
    const atlas = await this.db.getAtlasAssetById(atlasId);
    if (!atlas) {
      throw new Error(`Referenced atlas item not found: ${ref}`);
    }

    // Strict high-resolution input resolution: NEVER fall back to storageThumbKey or remoteThumbUrl
    const highRes = resolveAtlasHighResInput(atlas, angle ?? fallbackPoseAngle);

    if (highRes.storageFullKey) {
      const obj = await this.storage.getObject(highRes.storageFullKey);
      if (obj) {
        const bytes = await readStreamToBytes(obj.body);
        return {
          bytes,
          mimeType: obj.contentType,
          label: highRes.resolvedAngle
            ? `${atlas.title} (${highRes.resolvedAngle})`
            : atlas.title,
          resolvedSource: highRes.storageFullKey,
        };
      }
    }

    const srcLower = (atlas.sourceName || "").trim().toLowerCase();
    const isRemoteSocial = ["tiktok", "facebook", "instagram"].includes(srcLower);

    if (
      highRes.remoteFullUrl &&
      (isRemoteSocial ||
        this.ctx.env.atlasDevRemoteFallback ||
        this.ctx.env.appEnv !== "production")
    ) {
      const socialHeaders: Record<string, string> = isRemoteSocial
        ? {
            "User-Agent":
              "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36",
            Accept: "image/avif,image/webp,image/apng,image/*,*/*;q=0.8",
            Referer:
              srcLower === "tiktok"
                ? "https://www.tiktok.com/"
                : srcLower === "instagram"
                  ? "https://www.instagram.com/"
                  : "https://www.facebook.com/",
          }
        : {};

      const res = this.fetchImpl
        ? await this.fetchImpl(highRes.remoteFullUrl, {
            method: "GET",
            headers: socialHeaders,
          })
        : await ssrfSafeFetch(
            highRes.remoteFullUrl,
            { headers: socialHeaders },
            {
              extraAllowedHosts: [
                ...this.getAllowedExtraHosts(),
                ...SOCIAL_MEDIA_HOST_SUFFIXES,
              ],
              isDevelopment: this.ctx.env.appEnv === "development",
              maxBytes: 25 * 1024 * 1024,
            }
          );
      if (!res.ok) {
        throw new Error(
          `Failed to fetch high-resolution atlas reference (${res.status}) from ${highRes.remoteFullUrl}`
        );
      }
      const bytes = new Uint8Array(await res.arrayBuffer());
      const meta = parseImageMetadata(bytes);
      return {
        bytes,
        mimeType: meta.mimeType,
        label: highRes.resolvedAngle
          ? `${atlas.title} (${highRes.resolvedAngle})`
          : atlas.title,
        resolvedSource: highRes.remoteFullUrl,
      };
    }

    throw new Error(
      `High-resolution asset for ${atlas.externalCode} is not available in storage or remote fallback is disabled.`
    );
  }

  private async assertUserOwnsAssetRefs(
    userId: string,
    refs: Array<string | undefined | null>
  ): Promise<void> {
    const checked = new Set<string>();
    for (const raw of refs) {
      const val = (raw ?? "").trim();
      if (!val || val.startsWith("atlas:")) continue;
      const assetId = val.startsWith("asset:") ? val.slice("asset:".length).trim() : val;
      if (!assetId || checked.has(assetId)) continue;
      checked.add(assetId);
      const owned = await this.db.getUserAssetById(assetId, userId);
      if (!owned) {
        throw new Error(`Referenced user asset not found or unauthorized: ${assetId}`);
      }
    }
  }

  async createImageJob(
    input: CreateImageJobInput
  ): Promise<{ job: GenerationJobRecord; items: GenerationJobItemRecord[]; deduplicated: boolean }> {
    if (input.idempotencyKey) {
      const existing = await this.db.getJobByIdempotencyKey(
        input.userId,
        input.idempotencyKey
      );
      if (existing) {
        return { ...existing, deduplicated: true };
      }
    }

    const activeImageJobs = await this.db.countActiveJobs(input.userId, [
      "image",
      "image_series",
    ]);
    if (activeImageJobs >= this.ctx.env.maxConcurrentImageJobs) {
      throw new Error(
        `Concurrent image job limit reached (${activeImageJobs}/${this.ctx.env.maxConcurrentImageJobs}). Please wait for running jobs to finish.`
      );
    }

    const capValidation = validateImageJobCapabilities({
      model: input.model,
      aspectRatio: input.aspectRatio,
      resolution: input.resolution,
      outputCount: input.outputCount,
      referenceImageCount: input.references.length,
      maxImageCountLimit: this.ctx.env.maxImageCount,
    });
    if (!capValidation.ok) {
      throw new Error(capValidation.errors.join("; "));
    }

    // Synchronously verify ownership of all user asset:* references before creating the job
    const allImageRefs: string[] = input.references.map((r) => r.ref);
    if (input.seriesPrompts) {
      for (const sp of input.seriesPrompts) {
        for (const r of sp.references ?? []) {
          allImageRefs.push(r.ref);
        }
      }
    }
    await this.assertUserOwnsAssetRefs(input.userId, allImageRefs);

    const jobId = crypto.randomUUID();
    const estimatedCostUsd = estimateImageJobCostUsd(
      input.model,
      input.resolution,
      input.outputCount
    );

    const items: Array<Omit<GenerationJobItemRecord, "createdAt" | "updatedAt">> =
      Array.from({ length: input.outputCount }, (_, idx) => ({
        id: crypto.randomUUID(),
        jobId,
        userId: input.userId,
        itemIndex: idx,
        providerTaskId: null,
        status: "queued",
        outputAssetId: null,
        mimeType: null,
        actualWidth: null,
        actualHeight: null,
        durationSeconds: null,
        providerResultUrl: null,
        errorMessage: null,
      }));

    const activeImageProvider = this.resolveImageProvider(input.model);
    const created = await this.db.createJob(
      {
        id: jobId,
        userId: input.userId,
        jobType: input.jobType,
        provider: activeImageProvider.name,
        model: input.model,
        idempotencyKey: input.idempotencyKey ?? null,
        structuredPrompt: input.structuredPrompt,
        promptText: input.promptText,
        negativePrompt: input.negativePrompt ?? "",
        referenceAssets: input.references as unknown as Array<Record<string, unknown>>,
        options: {
          ...(input.options ?? {}),
          ...(input.seriesPrompts ? { seriesPrompts: input.seriesPrompts } : {}),
        },
        aspectRatio: input.aspectRatio,
        requestedResolution: input.resolution,
        actualResolution: null,
        outputCount: input.outputCount,
        status: "queued",
        progressPct: 5,
        providerTaskIds: [],
        estimatedCostUsd,
        actualCostUsd: null,
        errorCode: null,
        errorMessage: null,
        errorDetail: null,
        retryCount: 0,
        nextPollAt: null,
      },
      items
    );

    return { ...created, deduplicated: false };
  }

  async processImageJob(
    jobId: string,
    opts?: { alreadyClaimed?: boolean; maxItemsThisPass?: number }
  ): Promise<void> {
    if (!opts?.alreadyClaimed) {
      const claimed = await this.db.claimJobForProcessing(
        jobId,
        ["queued"],
        "validating"
      );
      if (!claimed) return;
    }

    const record = await this.db.getJobById(jobId);
    if (!record) return;
    const { job, items } = record;
    if (job.status === "cancelled" || job.status === "completed") return;

    try {
      const fallbackPoseAngle =
        typeof job.options.poseAngle === "string" ? job.options.poseAngle : undefined;
      const resolvedCache = new Map<
        string,
        { mimeType: string; base64Data: string; resolvedSource: string }
      >();

      const resolveRefList = async (
        refs: Array<{ ref?: unknown; role?: unknown; inlineInstruction?: unknown }>
      ): Promise<{
        payloads: ImageReferencePayload[];
        audit: Array<{
          ref: string;
          role: string;
          highResSource: string;
          inlineInstruction?: string;
        }>;
      }> => {
        const payloads: ImageReferencePayload[] = [];
        const audit: Array<{
          ref: string;
          role: string;
          highResSource: string;
          inlineInstruction?: string;
        }> = [];
        for (const rawRef of refs) {
          const refStr = String(rawRef.ref ?? "");
          if (!refStr) continue;
          const role = String(rawRef.role ?? "reference");
          const inlineInstruction =
            typeof rawRef.inlineInstruction === "string" && rawRef.inlineInstruction
              ? rawRef.inlineInstruction
              : undefined;
          let cached = resolvedCache.get(refStr);
          if (!cached) {
            const resolved = await this.resolveReferenceBytes(
              job.userId,
              refStr,
              role === "pose" ? fallbackPoseAngle : undefined
            );
            cached = {
              mimeType: resolved.mimeType,
              base64Data: bytesToBase64(resolved.bytes),
              resolvedSource: resolved.resolvedSource,
            };
            resolvedCache.set(refStr, cached);
          }
          payloads.push({
            mimeType: cached.mimeType,
            base64Data: cached.base64Data,
            role,
            inlineInstruction,
          });
          audit.push({
            ref: refStr,
            role,
            highResSource: cached.resolvedSource,
            ...(inlineInstruction ? { inlineInstruction } : {}),
          });
        }
        return { payloads, audit };
      };

      const baseResolved = await resolveRefList(job.referenceAssets);
      const refPayloads = baseResolved.payloads;

      await this.db.updateJob(jobId, {
        status: "processing",
        progressPct: 20,
        referenceAssets: baseResolved.audit,
      });

      const seriesPrompts = Array.isArray(job.options.seriesPrompts)
        ? (job.options.seriesPrompts as Array<{
            promptText: string;
            references?: Array<{
              ref: string;
              role: string;
              inlineInstruction?: string;
            }>;
          }>)
        : [];

      const alreadyCompletedItems = items.filter(
        (i) => i.status === "completed" && Boolean(i.outputAssetId)
      );
      const pendingItems = items.filter(
        (i) => !(i.status === "completed" && Boolean(i.outputAssetId))
      );
      const itemsToRun =
        opts?.maxItemsThisPass && opts.maxItemsThisPass > 0
          ? pendingItems.slice(0, opts.maxItemsThisPass)
          : pendingItems;
      const deferredCount = pendingItems.length - itemsToRun.length;

      const concurrency = Math.max(
        1,
        Math.min(3, this.ctx.env.maxConcurrentImageJobs, itemsToRun.length || 1)
      );
      let cursor = 0;
      let completedCount = alreadyCompletedItems.length;
      let failedCount = 0;
      const interactionIds: string[] = [
        ...job.providerTaskIds,
      ];
      const resolutionStrings: string[] = job.actualResolution
        ? [job.actualResolution]
        : [];

      const runWorker = async () => {
        while (cursor < itemsToRun.length) {
          const item = itemsToRun[cursor];
          cursor += 1;

          // Check cancellation before each item
          const fresh = await this.db.getJobById(jobId);
          if (!fresh || fresh.job.status === "cancelled") {
            await this.db.updateJobItem(item.id, { status: "cancelled" });
            return;
          }

          await this.db.updateJobItem(item.id, { status: "processing" });
          const seriesEntry = seriesPrompts[item.itemIndex];
          const itemPrompt = seriesEntry?.promptText || job.promptText;
          const itemRefs =
            seriesEntry?.references && seriesEntry.references.length > 0
              ? (await resolveRefList(seriesEntry.references)).payloads
              : refPayloads;

          let lastErr: Error | null = null;
          let success = false;
          const activeImageProvider = this.resolveImageProvider(job.model);
          for (let attempt = 0; attempt <= this.ctx.env.jobMaxRetries; attempt += 1) {
            try {
              const result = await activeImageProvider.generateSingleImage({
                model: job.model,
                prompt: itemPrompt,
                references: itemRefs,
                aspectRatio: job.aspectRatio as ImageAspectRatio,
                resolution: job.requestedResolution as ImageResolution,
              });

              const ext = result.mimeType === "image/jpeg" ? "jpg" : "png";
              const assetId = crypto.randomUUID();
              const storageKey = `generated/${job.userId}/images/${jobId}/${item.itemIndex + 1}.${ext}`;
              await this.storage.putObject({
                key: storageKey,
                body: result.bytes,
                contentType: result.mimeType,
              });

              const embedInline = shouldEmbedInlineServerlessMedia(
                this.storage.name,
                result.bytes.byteLength,
                this.ctx.runtime === "cloudflare-workers" &&
                  !this.ctx.bindings.STORAGE_BUCKET
              );

              await this.db.createUserAsset({
                id: assetId,
                userId: job.userId,
                assetKind: "generated_image",
                label: `${job.model} #${item.itemIndex + 1}`,
                mimeType: result.mimeType,
                storageKey,
                width: result.width ?? null,
                height: result.height ?? null,
                sizeBytes: result.bytes.byteLength,
                sha256: null,
                metadata: {
                  jobId,
                  model: job.model,
                  requestedResolution: job.requestedResolution,
                  interactionId: result.interactionId ?? null,
                  ...(embedInline
                    ? { inlineBase64: bytesToBase64(result.bytes) }
                    : {}),
                },
              });

              await this.db.updateJobItem(item.id, {
                status: "completed",
                providerTaskId: result.interactionId ?? null,
                outputAssetId: assetId,
                mimeType: result.mimeType,
                actualWidth: result.width ?? null,
                actualHeight: result.height ?? null,
              });

              if (result.interactionId) interactionIds.push(result.interactionId);
              if (result.width && result.height) {
                resolutionStrings.push(`${result.width}x${result.height}`);
              }
              completedCount += 1;
              success = true;
              break;
            } catch (err) {
              lastErr = err instanceof Error ? err : new Error(String(err));
              logEvent("warn", "job.image_item_retry", {
                jobId,
                itemIndex: item.itemIndex,
                attempt,
                error: lastErr.message,
              });
            }
          }

          if (!success) {
            failedCount += 1;
            await this.db.updateJobItem(item.id, {
              status: "failed",
              errorMessage: lastErr?.message ?? "Image generation failed",
            });
          }

          const pct = Math.min(
            95,
            20 + Math.round(((completedCount + failedCount) / items.length) * 75)
          );
          await this.db.updateJob(jobId, { progressPct: pct });
        }
      };

      await Promise.all(Array.from({ length: concurrency }, () => runWorker()));

      const latest = await this.db.getJobById(jobId);
      if (latest?.job.status === "cancelled") return;

      const finalItems = latest?.items ?? items;
      const totalRequired = finalItems.length;
      const succeededCount = finalItems.filter(
        (i) => i.status === "completed" && Boolean(i.outputAssetId)
      ).length;
      const failedItemsCount = totalRequired - succeededCount;

      if (deferredCount > 0) {
        const pct = Math.min(
          92,
          20 + Math.round(((succeededCount + failedCount) / totalRequired) * 75)
        );
        await this.db.updateJob(jobId, {
          status: "queued",
          progressPct: pct,
          providerTaskIds: interactionIds,
          actualResolution: resolutionStrings[0] ?? null,
        });
        return;
      }

      if (succeededCount === 0) {
        await this.db.updateJob(jobId, {
          status: "failed",
          progressPct: 100,
          errorCode: "IMAGE_GENERATION_FAILED",
          errorMessage:
            finalItems.find((i) => i.errorMessage)?.errorMessage ??
            "All image generation requests failed.",
          options: {
            ...(latest?.job.options ?? job.options),
            completionState: "failed",
            completedItemCount: 0,
            failedItemCount: totalRequired,
          },
          completedAt: new Date().toISOString(),
        });
      } else if (succeededCount < totalRequired) {
        const firstErr =
          finalItems.find((i) => i.status === "failed" && i.errorMessage)
            ?.errorMessage ?? "One or more image variations failed.";
        await this.db.updateJob(jobId, {
          status: "failed",
          progressPct: 100,
          providerTaskIds: interactionIds,
          actualResolution: resolutionStrings[0] ?? null,
          actualCostUsd: estimateImageJobCostUsd(
            job.model,
            job.requestedResolution as ImageResolution,
            succeededCount
          ),
          errorCode: "PARTIAL_RESULT",
          errorMessage: `Partial result: ${succeededCount}/${totalRequired} images completed; ${failedItemsCount} failed (${firstErr}). Completed images are preserved for download.`,
          options: {
            ...(latest?.job.options ?? job.options),
            completionState: "partial",
            completedItemCount: succeededCount,
            failedItemCount: failedItemsCount,
          },
          completedAt: new Date().toISOString(),
        });
      } else {
        await this.db.updateJob(jobId, {
          status: "completed",
          progressPct: 100,
          providerTaskIds: interactionIds,
          actualResolution: resolutionStrings[0] ?? null,
          actualCostUsd: estimateImageJobCostUsd(
            job.model,
            job.requestedResolution as ImageResolution,
            succeededCount
          ),
          errorCode: null,
          errorMessage: null,
          options: {
            ...(latest?.job.options ?? job.options),
            completionState: "complete",
            completedItemCount: succeededCount,
            failedItemCount: 0,
          },
          completedAt: new Date().toISOString(),
        });
      }
    } catch (err) {
      const message = err instanceof Error ? err.message : "Image job processing error";
      logEvent("error", "job.image_failed", { jobId, error: message });
      await this.db.updateJob(jobId, {
        status: "failed",
        progressPct: 100,
        errorCode: "JOB_EXECUTION_ERROR",
        errorMessage: message,
        completedAt: new Date().toISOString(),
      });
    }
  }

  async advanceImageJobIfStale(
    jobId: string,
    staleMs = 15_000
  ): Promise<boolean> {
    const found = await this.db.getJobById(jobId);
    if (!found) return false;
    const { job, items } = found;
    if (job.jobType !== "image" && job.jobType !== "image_series") return false;
    if (["completed", "failed", "cancelled"].includes(job.status)) return false;

    const maxImageRuntimeMs =
      typeof job.options.maxRuntimeMs === "number" && job.options.maxRuntimeMs > 0
        ? job.options.maxRuntimeMs
        : 15 * 60 * 1000;
    const jobCreatedMs = Date.parse(job.createdAt);
    if (Number.isFinite(jobCreatedMs) && Date.now() - jobCreatedMs > maxImageRuntimeMs) {
      const doneItems = items.filter(
        (i) => i.status === "completed" && Boolean(i.outputAssetId)
      );
      for (const item of items) {
        if (!(item.status === "completed" && Boolean(item.outputAssetId))) {
          await this.db.updateJobItem(item.id, {
            status: "failed",
            errorMessage: "Image job exceeded maximum runtime timeout.",
          });
        }
      }
      await this.db.updateJob(jobId, {
        status: "failed",
        progressPct: 100,
        errorCode: doneItems.length > 0 ? "PARTIAL_RESULT" : "JOB_TIMEOUT",
        errorMessage:
          doneItems.length > 0
            ? `Partial result: ${doneItems.length}/${items.length} images completed before timeout.`
            : "Image job timed out.",
        options: {
          ...job.options,
          completionState: doneItems.length > 0 ? "partial" : "failed",
          completedItemCount: doneItems.length,
          failedItemCount: items.length - doneItems.length,
        },
        completedAt: new Date().toISOString(),
      });
      return true;
    }

    const updatedMs = Date.parse(job.updatedAt);
    const ageMs = Number.isFinite(updatedMs) ? Date.now() - updatedMs : staleMs + 1;
    const effectiveThreshold = job.status === "queued" ? 3_500 : staleMs;
    if (ageMs < effectiveThreshold) {
      return false;
    }

    const staleBeforeIso = new Date(Date.now() - effectiveThreshold + 500).toISOString();
    const claimed = await this.db.reclaimStaleJobForProcessing(
      jobId,
      staleBeforeIso,
      "validating"
    );
    if (!claimed) return false;

    // Reset any unfinished items that were interrupted mid-flight back to queued
    for (const item of items) {
      if (!(item.status === "completed" && Boolean(item.outputAssetId))) {
        await this.db.updateJobItem(item.id, {
          status: "queued",
          errorMessage: null,
        });
      }
    }

    // Run up to 2 items synchronously within this active HTTP request so serverless never freezes mid-call
    await this.processImageJob(jobId, {
      alreadyClaimed: true,
      maxItemsThisPass: 2,
    });
    return true;
  }

  async createVideoJob(
    input: CreateVideoJobInput
  ): Promise<{ job: GenerationJobRecord; items: GenerationJobItemRecord[]; deduplicated: boolean; warnings: string[] }> {
    if (input.idempotencyKey) {
      const existing = await this.db.getJobByIdempotencyKey(
        input.userId,
        input.idempotencyKey
      );
      if (existing) {
        return { ...existing, deduplicated: true, warnings: [] };
      }
    }

    const activeVideoJobs = await this.db.countActiveJobs(input.userId, [
      "video_i2v",
      "video_t2v",
    ]);
    if (activeVideoJobs >= this.ctx.env.maxConcurrentVideoJobs) {
      throw new Error(
        `Concurrent video job limit reached (${activeVideoJobs}/${this.ctx.env.maxConcurrentVideoJobs}). Please wait for running video tasks.`
      );
    }

    let firstFrameAspectRatio: string | null = null;
    const hasCharacterRef = Boolean(input.characterReferenceRef?.trim());
    const requiresFirstFrame =
      input.mode === "image2video" ||
      input.mode === "effects" ||
      input.mode === "motion_control" ||
      (input.mode === "omni" &&
        !input.firstFrameAssetId &&
        !hasCharacterRef &&
        !(input.omniReferRefs && input.omniReferRefs.length > 0));

    if ((requiresFirstFrame && !hasCharacterRef) || input.firstFrameAssetId) {
      if (!input.firstFrameAssetId) {
        throw new Error(
          input.mode === "motion_control"
            ? "Vui lòng chọn 1 ảnh Nhân vật / Người mẫu tham chiếu để tạo chuyển động."
            : input.mode === "effects"
              ? "An input image (First Frame) is required for Kling Video Effects."
              : "First frame image is required for this video mode."
        );
      }
      const frame = await this.db.getUserAssetById(input.firstFrameAssetId, input.userId);
      if (!frame) {
        throw new Error("Selected first frame asset not found.");
      }
      if (!["image/png", "image/jpeg", "image/webp"].includes(frame.mimeType)) {
        throw new Error(`Unsupported first frame MIME type: ${frame.mimeType}`);
      }
      if (frame.width && frame.height) {
        const { formatClosestAspectRatio } = await import("@/lib/media/image-metadata");
        firstFrameAspectRatio = formatClosestAspectRatio(frame.width, frame.height) ?? null;
      }
    } else if (hasCharacterRef && input.characterReferenceRef) {
      const charRef = input.characterReferenceRef.trim();
      if (charRef.startsWith("atlas:")) {
        const { atlasId } = parseAtlasReference(charRef);
        const atlasItem = await this.db.getAtlasAssetById(atlasId);
        if (!atlasItem) {
          throw new Error(`Character reference not found in library: ${charRef}`);
        }
        if (atlasItem.width && atlasItem.height) {
          const { formatClosestAspectRatio } = await import("@/lib/media/image-metadata");
          firstFrameAspectRatio =
            formatClosestAspectRatio(atlasItem.width, atlasItem.height) ?? null;
        }
      } else {
        await this.assertUserOwnsAssetRefs(input.userId, [charRef]);
      }
    }

    let resolvedMotionSocialVideoPlatform: string | null = null;
    let hasMotionVideo = false;
    if (input.mode === "motion_control") {
      if (input.motionSocialVideoId?.trim()) {
        const socialVid = await this.db.getSocialVideoById(
          input.motionSocialVideoId.trim(),
          input.userId
        );
        if (!socialVid) {
          throw new Error("Selected reference motion video was not found in Social Video Library.");
        }
        resolvedMotionSocialVideoPlatform = socialVid.platform;
        hasMotionVideo = true;
      } else if (input.motionVideoUrl?.trim()) {
        const rawMotionUrl = input.motionVideoUrl.trim();
        if (!isAllowedSocialMediaUrl(rawMotionUrl)) {
          // Also check general media allowlist (e.g. Kling/R2/Vercel Blob URLs)
          const { validateSafeOutboundUrl } = await import("@/lib/security/ssrf");
          validateSafeOutboundUrl(rawMotionUrl, {
            extraAllowedHosts: [
              ...this.getAllowedExtraHosts(),
              ...SOCIAL_MEDIA_HOST_SUFFIXES,
            ],
            isDevelopment: this.ctx.env.appEnv === "development",
            allowHttpInDev: this.ctx.env.appEnv === "development",
          });
        }
        hasMotionVideo = true;
      }
    }

    if (input.lastFrameAssetId) {
      const tail = await this.db.getUserAssetById(input.lastFrameAssetId, input.userId);
      if (!tail) {
        throw new Error("Selected last frame asset not found.");
      }
    }

    if (input.secondImageAssetId) {
      const sec = await this.db.getUserAssetById(input.secondImageAssetId, input.userId);
      if (!sec) {
        throw new Error("Selected second composite image asset not found.");
      }
    }

    // Verify ownership of middle keyframes and Omni asset:* references synchronously
    await this.assertUserOwnsAssetRefs(input.userId, [
      ...(input.middleFrameAssetIds ?? []),
      ...((input.omniReferRefs ?? []).map((r) => r.ref)),
    ]);

    const totalRequestedDuration = clampTotalVideoDuration(
      input.durationSeconds,
      input.model,
      input.mode,
      input.effectScenes?.length || 1
    );

    const capCheck = validateVideoJobCapabilities({
      model: input.model,
      mode: input.mode,
      aspectRatio: input.aspectRatio,
      resolution: input.resolution,
      durationSeconds: totalRequestedDuration,
      outputCount: input.outputCount,
      maxVideoCountLimit: this.ctx.env.maxVideoCount,
      nativeAudio: input.nativeAudio,
      multiShot: input.multiShot,
      hasTailFrame: Boolean(input.lastFrameAssetId),
      firstFrameAspectRatio,
      effectScenes: input.effectScenes,
      combineEffectsWithModel: input.combineEffectsWithModel,
      hasSecondImage: Boolean(input.secondImageAssetId || input.lastFrameAssetId),
      allowSelfPairDualEffect: Boolean(input.allowSelfPairDualEffect),
      hasMotionVideo: input.mode === "motion_control" ? hasMotionVideo : undefined,
      characterOrientation: input.characterOrientation,
    });
    if (!capCheck.ok) {
      throw new Error(capCheck.errors.join("; "));
    }

    const verifiedPlan = capCheck.plan;
    const baseSegments = verifiedPlan.segmentsPerVariation;
    const itemPlans = verifiedPlan.itemPlans;
    const plannedTotalSecondsPerVideo = verifiedPlan.plannedDurationPerVariationSeconds;

    const jobId = crypto.randomUUID();
    const estimatedCostUsd = verifiedPlan.cost.estimatedCostUsd;

    const items: Array<Omit<GenerationJobItemRecord, "createdAt" | "updatedAt">> =
      itemPlans.map((plan, idx) => ({
        id: crypto.randomUUID(),
        jobId,
        userId: input.userId,
        itemIndex: idx,
        providerTaskId: null,
        status: "queued",
        outputAssetId: null,
        mimeType: null,
        actualWidth: null,
        actualHeight: null,
        durationSeconds: plan.durationSeconds,
        providerResultUrl: null,
        errorMessage: null,
      }));

    const activeVideoProvider = this.resolveVideoProvider(input.model);
    const created = await this.db.createJob(
      {
        id: jobId,
        userId: input.userId,
        jobType: input.mode === "text2video" ? "video_t2v" : "video_i2v",
        provider: activeVideoProvider.name,
        model: input.model,
        idempotencyKey: input.idempotencyKey ?? null,
        structuredPrompt: {
          mode: input.mode,
          aspectRatio: input.aspectRatio,
          resolution: input.resolution,
          dynamicRange: input.dynamicRange ?? "sdr",
          durationSeconds: plannedTotalSecondsPerVideo,
          segmentCount: baseSegments.length,
          effectScenes: input.effectScenes ?? [],
          combineEffectsWithModel: Boolean(input.combineEffectsWithModel),
          nativeAudio: Boolean(input.nativeAudio),
          multiShot: Boolean(input.multiShot),
          cameraControl: input.cameraControl ?? "",
        },
        promptText: input.prompt,
        negativePrompt: input.negativePrompt ?? "",
        referenceAssets: [
          ...(input.firstFrameAssetId
            ? [{ role: "first_frame", assetId: input.firstFrameAssetId }]
            : []),
          ...(input.characterReferenceRef
            ? [{ role: "character_reference", ref: input.characterReferenceRef }]
            : []),
          ...(input.motionSocialVideoId
            ? [
                {
                  role: "motion_video",
                  socialVideoId: input.motionSocialVideoId,
                  platform: resolvedMotionSocialVideoPlatform,
                },
              ]
            : input.motionVideoUrl
              ? [{ role: "motion_video", url: input.motionVideoUrl }]
              : []),
          ...((input.middleFrameAssetIds ?? []).map((id) => ({
            role: "middle_frame",
            assetId: id,
          }))),
          ...(input.lastFrameAssetId
            ? [{ role: "last_frame", assetId: input.lastFrameAssetId }]
            : []),
          ...(input.secondImageAssetId
            ? [{ role: "second_effect_image", assetId: input.secondImageAssetId }]
            : []),
          ...((input.omniReferRefs ?? []).map((r) => ({
            role: r.roleLabel || "omni_ref",
            ref: r.ref,
          }))),
        ],
        options: {
          mode: input.mode,
          durationSeconds: plannedTotalSecondsPerVideo,
          firstFrameAssetId: input.firstFrameAssetId ?? null,
          characterReferenceRef: input.characterReferenceRef ?? null,
          motionSocialVideoId: input.motionSocialVideoId ?? null,
          motionVideoUrl: input.motionVideoUrl ?? null,
          characterOrientation: input.characterOrientation ?? "video",
          keepOriginalSound: input.keepOriginalSound !== false,
          middleFrameAssetIds: input.middleFrameAssetIds ?? [],
          lastFrameAssetId: input.lastFrameAssetId ?? null,
          secondImageAssetId: input.secondImageAssetId ?? null,
          omniReferRefs: input.omniReferRefs ?? [],
          effectScenes: input.effectScenes ?? [],
          combineEffectsWithModel: Boolean(input.combineEffectsWithModel),
          allowSelfPairDualEffect: Boolean(input.allowSelfPairDualEffect),
          requestedVariations: input.outputCount,
          segmentsPerVariation: baseSegments.length,
          costEstimate: verifiedPlan.cost,
          itemPlans,
          dynamicRange: input.dynamicRange ?? "sdr",
          nativeAudio: Boolean(input.nativeAudio),
          multiShot: Boolean(input.multiShot),
          cameraControl: input.cameraControl ?? undefined,
          motionSpeed: input.motionSpeed ?? "normal",
          qualityMode:
            input.qualityMode ??
            (input.resolution === "720p" || input.resolution === "480p" ? "std" : "pro"),
          cfgScale: input.cfgScale,
          ...(input.options ?? {}),
        },
        aspectRatio: input.aspectRatio,
        requestedResolution: input.resolution,
        actualResolution: null,
        outputCount: items.length,
        status: "queued",
        progressPct: 5,
        providerTaskIds: [],
        estimatedCostUsd,
        actualCostUsd: null,
        errorCode: null,
        errorMessage: null,
        errorDetail: null,
        retryCount: 0,
        nextPollAt: new Date().toISOString(),
      },
      items
    );

    return { ...created, deduplicated: false, warnings: capCheck.warnings };
  }

  private async resolveFrameInputForKling(
    storageKey: string,
    mimeType: string,
    forGeminiProvider = false
  ): Promise<string> {
    // Passing raw Base64 (for Kling) or data:<mime>;base64,... (for Gemini/Veo)
    // works even when the hosting site is gated behind Netlify Team SSO, Vercel Protection, or localhost.
    const supportedInlineMimes = forGeminiProvider
      ? ["image/png", "image/jpeg", "image/webp"]
      : ["image/png", "image/jpeg"];

    if (supportedInlineMimes.includes(mimeType)) {
      const obj = await this.storage.getObject(storageKey);
      if (obj) {
        const bytes = await readStreamToBytes(obj.body);
        if (bytes.byteLength > 0 && bytes.byteLength <= 10 * 1024 * 1024) {
          const b64 = bytesToBase64(bytes);
          return forGeminiProvider ? `data:${mimeType};base64,${b64}` : b64;
        }
      }
      const fallbackAsset = await this.db.getUserAssetByStorageKey(storageKey);
      if (
        typeof fallbackAsset?.metadata?.inlineBase64 === "string" &&
        fallbackAsset.metadata.inlineBase64.length > 16
      ) {
        return forGeminiProvider
          ? `data:${mimeType};base64,${fallbackAsset.metadata.inlineBase64}`
          : fallbackAsset.metadata.inlineBase64;
      }
    }
    return this.storage.getExternalProviderReadUrl(storageKey, 1800);
  }

  private async resolveRefOrAssetForKling(
    userId: string,
    refOrAssetId: string,
    forGeminiProvider = false
  ): Promise<string | undefined> {
    if (!refOrAssetId) return undefined;
    if (refOrAssetId.startsWith("atlas:") || refOrAssetId.startsWith("asset:")) {
      const loaded = await this.resolveReferenceBytes(userId, refOrAssetId);
      const supportedMimes = ["image/png", "image/jpeg", "image/webp"];
      if (supportedMimes.includes(loaded.mimeType)) {
        if (
          !forGeminiProvider &&
          loaded.mimeType === "image/webp" &&
          refOrAssetId.startsWith("atlas:") &&
          /^https:\/\//i.test(loaded.resolvedSource)
        ) {
          const { atlasId } = parseAtlasReference(refOrAssetId);
          const atlasItem = await this.db.getAtlasAssetById(atlasId);
          const isSocial = ["tiktok", "facebook", "instagram"].includes(
            (atlasItem?.sourceName ?? "").trim().toLowerCase()
          );
          if (
            isSocial &&
            this.ctx.env.appUrl.startsWith("https://") &&
            !this.ctx.env.appUrl.includes("localhost")
          ) {
            const streamToken = await signPayloadToken(
              {
                purpose: "social_media_stream",
                atlasId,
                kind: "atlas",
                userId,
                exp: Math.floor(Date.now() / 1000) + 3600,
              },
              this.ctx.env.authSecret
            );
            return `${this.ctx.env.appUrl}/api/social/stream?token=${encodeURIComponent(streamToken)}`;
          }
          return loaded.resolvedSource;
        }
        const b64 = bytesToBase64(loaded.bytes);
        return forGeminiProvider
          ? `data:${loaded.mimeType};base64,${b64}`
          : b64;
      }
      return undefined;
    }

    const asset = await this.db.getUserAssetById(refOrAssetId, userId);
    if (!asset) return undefined;
    return this.resolveFrameInputForKling(
      asset.storageKey,
      asset.mimeType,
      forGeminiProvider
    );
  }

  private async prepareKlingSubmissionContext(job: GenerationJobRecord) {
    const isGeminiVideo = getVideoModelCapability(job.model).provider === "gemini";
    const fallbackMode: VideoMode =
      (job.options.mode as VideoMode | undefined) ??
      (job.jobType === "video_t2v" ? "text2video" : "image2video");

    let firstFrameUrl: string | undefined;
    let lastFrameUrl: string | undefined;
    let secondImageUrl: string | undefined;
    const middleFrameUrls: string[] = [];
    const referImageUrls: OmniReferenceImageInput[] = [];

    if (job.options.firstFrameAssetId) {
      const firstId = String(job.options.firstFrameAssetId);
      const firstAsset = await this.db.getUserAssetById(firstId, job.userId);
      if (
        !firstAsset &&
        !job.options.characterReferenceRef &&
        fallbackMode !== "text2video" &&
        fallbackMode !== "omni"
      ) {
        throw new Error("First frame asset missing during validation.");
      }
      if (firstAsset) {
        firstFrameUrl = await this.resolveFrameInputForKling(
          firstAsset.storageKey,
          firstAsset.mimeType,
          isGeminiVideo
        );
      }
    }
    if (!firstFrameUrl && job.options.characterReferenceRef) {
      firstFrameUrl = await this.resolveRefOrAssetForKling(
        job.userId,
        String(job.options.characterReferenceRef),
        isGeminiVideo
      );
      if (!firstFrameUrl && fallbackMode === "motion_control") {
        throw new Error("Failed to resolve selected character reference image.");
      }
    }

    let motionVideoUrl: string | undefined;
    let motionVideoPlatform: "tiktok" | "facebook" | "instagram" | undefined;

    if (fallbackMode === "motion_control") {
      if (job.options.motionSocialVideoId) {
        const vidId = String(job.options.motionSocialVideoId);
        const socialVid = await this.db.getSocialVideoById(vidId, job.userId);
        if (!socialVid) {
          throw new Error("Selected social motion video was not found.");
        }
        motionVideoPlatform = socialVid.platform;
        if (
          !isGeminiVideo &&
          this.ctx.env.appUrl.startsWith("https://") &&
          !this.ctx.env.appUrl.includes("localhost")
        ) {
          const streamToken = await signPayloadToken(
            {
              purpose: "social_media_stream",
              videoId: socialVid.id,
              userId: job.userId,
              kind: "video",
              exp: Math.floor(Date.now() / 1000) + 3600,
            },
            this.ctx.env.authSecret
          );
          motionVideoUrl = `${this.ctx.env.appUrl}/api/social/stream?token=${encodeURIComponent(streamToken)}`;
        } else {
          motionVideoUrl = socialVid.remoteVideoUrl;
        }
      } else if (job.options.motionVideoUrl) {
        motionVideoUrl = String(job.options.motionVideoUrl).trim();
      }
    }

    if (Array.isArray(job.options.middleFrameAssetIds)) {
      for (const midRaw of job.options.middleFrameAssetIds.slice(0, 6)) {
        const resolved = await this.resolveRefOrAssetForKling(
          job.userId,
          String(midRaw),
          isGeminiVideo
        );
        if (resolved) middleFrameUrls.push(resolved);
      }
    }

    if (job.options.lastFrameAssetId) {
      const lastId = String(job.options.lastFrameAssetId);
      const lastAsset = await this.db.getUserAssetById(lastId, job.userId);
      if (lastAsset) {
        lastFrameUrl = await this.resolveFrameInputForKling(
          lastAsset.storageKey,
          lastAsset.mimeType,
          isGeminiVideo
        );
      }
    }

    if (job.options.secondImageAssetId) {
      const secId = String(job.options.secondImageAssetId);
      const secAsset = await this.db.getUserAssetById(secId, job.userId);
      if (secAsset) {
        secondImageUrl = await this.resolveFrameInputForKling(
          secAsset.storageKey,
          secAsset.mimeType,
          isGeminiVideo
        );
      }
    }

    if (Array.isArray(job.options.omniReferRefs)) {
      const rawRefs = job.options.omniReferRefs as Array<{
        ref?: string;
        roleLabel?: string;
      }>;
      for (let i = 0; i < Math.min(8, rawRefs.length); i += 1) {
        const r = rawRefs[i];
        if (!r?.ref) continue;
        try {
          const urlOrB64 = await this.resolveRefOrAssetForKling(
            job.userId,
            r.ref,
            isGeminiVideo
          );
          if (urlOrB64) {
            referImageUrls.push({
              url: urlOrB64,
              id: `ref_${i + 1}`,
              roleLabel: r.roleLabel,
            });
          }
        } catch {
          // Skip non-PNG/JPEG or unreachable optional reference without failing job
        }
      }
    }

    let callbackUrl: string | undefined;
    if (
      !isGeminiVideo &&
      this.ctx.env.klingEnableWebhook &&
      this.ctx.env.appUrl.startsWith("https://") &&
      !this.ctx.env.appUrl.includes("localhost")
    ) {
      const hookToken = await signPayloadToken(
        {
          purpose: "kling_webhook",
          jobId: job.id,
          exp: Math.floor(Date.now() / 1000) + 86400,
        },
        this.ctx.env.authSecret
      );
      callbackUrl = `${this.ctx.env.appUrl}/api/webhooks/kling?token=${encodeURIComponent(hookToken)}`;
    }

    return {
      fallbackMode,
      firstFrameUrl,
      motionVideoUrl,
      motionVideoPlatform,
      middleFrameUrls,
      lastFrameUrl,
      secondImageUrl,
      referImageUrls,
      callbackUrl,
    };
  }

  private getPlannedSegmentForItem(
    job: GenerationJobRecord,
    item: GenerationJobItemRecord
  ): PlannedVideoSegment {
    const plans = Array.isArray(job.options.itemPlans)
      ? (job.options.itemPlans as PlannedVideoSegment[])
      : [];
    const found = plans[item.itemIndex];
    if (found) return found;

    const fallbackMode: VideoMode =
      (job.options.mode as VideoMode | undefined) ??
      (job.jobType === "video_t2v" ? "text2video" : "image2video");
    return {
      segmentIndex: item.itemIndex,
      totalSegments: 1,
      segmentKind: fallbackMode === "effects" ? "effect_template" : "model_generation",
      mode: fallbackMode,
      durationSeconds: Number(item.durationSeconds ?? job.options.durationSeconds ?? 5),
      promptSuffix: "",
      label: `Segment ${item.itemIndex + 1}`,
    };
  }

  private async submitNextQueuedVideoItems(
    job: GenerationJobRecord,
    items: GenerationJobItemRecord[],
    maxInFlight = 2
  ): Promise<{ newlySubmittedIds: string[]; submitErrors: number; lastErrorMessage: string }> {
    const cap = getVideoModelCapability(job.model);
    // Unary Gemini Omni Interactions generates 1 clip per HTTP call (~15-35s), so submit 1 clip per serverless pass
    // to stay safely within Vercel Hobby's 60s maxDuration window, pipelining subsequent Storyreel acts on poll ticks.
    const effectiveMaxInFlight =
      cap.apiProtocol === "gemini_interactions" ? 1 : maxInFlight;
    const activeInFlight = items.filter(
      (i) => i.status === "processing" || i.status === "downloading"
    ).length;
    const availableSlots = Math.max(0, effectiveMaxInFlight - activeInFlight);
    const queuedItems = items
      .filter((i) => i.status === "queued" && !i.providerTaskId)
      .slice(0, availableSlots);

    if (queuedItems.length === 0) {
      return { newlySubmittedIds: [], submitErrors: 0, lastErrorMessage: "" };
    }

    const ctxMedia = await this.prepareKlingSubmissionContext(job);
    const newlySubmittedIds: string[] = [];
    let submitErrors = 0;
    let lastErrorMessage = "";

    for (const item of queuedItems) {
      const seg = this.getPlannedSegmentForItem(job, item);
      const segPrompt = seg.promptSuffix
        ? `${job.promptText.trim()} ${seg.promptSuffix}`
        : job.promptText.trim();

      // Distribute keyframes naturally across multi-act sequences
      const isFirstModelAct =
        seg.segmentIndex === 0 ||
        (seg.segmentKind === "model_generation" && seg.segmentIndex <= 1);
      const isFinalAct = seg.segmentIndex === seg.totalSegments - 1;
      const segFirstFrame =
        !isFirstModelAct && ctxMedia.middleFrameUrls.length > 0
          ? ctxMedia.middleFrameUrls[
              Math.min(ctxMedia.middleFrameUrls.length - 1, seg.segmentIndex - 1)
            ]
          : ctxMedia.firstFrameUrl;
      const segMiddleFrames =
        seg.totalSegments === 1 ? ctxMedia.middleFrameUrls : undefined;
      const segLastFrame = isFinalAct ? ctxMedia.lastFrameUrl : undefined;

      const activeVideoProvider = this.resolveVideoProvider(job.model);
      try {
        const submitted = await activeVideoProvider.submitVideoTask({
          model: job.model,
          mode: seg.mode,
          prompt: segPrompt,
          negativePrompt: job.negativePrompt || undefined,
          firstFrameUrl: segFirstFrame,
          middleFrameUrls: segMiddleFrames,
          lastFrameUrl: segLastFrame,
          secondImageUrl: ctxMedia.secondImageUrl || ctxMedia.lastFrameUrl,
          allowSelfPairDualEffect: Boolean(job.options.allowSelfPairDualEffect),
          referImageUrls: ctxMedia.referImageUrls,
          effectScene: seg.effectScene,
          motionVideoUrl: ctxMedia.motionVideoUrl,
          motionVideoPlatform: ctxMedia.motionVideoPlatform,
          characterOrientation:
            job.options.characterOrientation === "image" ? "image" : "video",
          keepOriginalSound: job.options.keepOriginalSound !== false,
          aspectRatio: job.aspectRatio as VideoAspectRatio,
          resolution: job.requestedResolution as VideoResolution,
          dynamicRange: job.options.dynamicRange === "hdr" ? "hdr" : "sdr",
          durationSeconds: seg.durationSeconds,
          nativeAudio: Boolean(job.options.nativeAudio),
          multiShot: Boolean(job.options.multiShot),
          cameraControl: job.options.cameraControl
            ? String(job.options.cameraControl)
            : undefined,
          qualityMode: job.options.qualityMode === "std" ? "std" : "pro",
          cfgScale:
            typeof job.options.cfgScale === "number"
              ? job.options.cfgScale
              : undefined,
          callbackUrl: ctxMedia.callbackUrl,
        });
        newlySubmittedIds.push(submitted.taskId);
        await this.db.updateJobItem(item.id, {
          providerTaskId: submitted.taskId,
          status: "processing",
        });
      } catch (err) {
        submitErrors += 1;
        lastErrorMessage = err instanceof Error ? err.message : String(err);
        logEvent("error", "job.video_item_submit_failed", {
          jobId: job.id,
          itemId: item.id,
          itemIndex: item.itemIndex,
          provider: activeVideoProvider.name,
          model: job.model,
          mode: seg.mode,
          error: lastErrorMessage,
        });
        await this.db.updateJobItem(item.id, {
          status: "failed",
          errorMessage: lastErrorMessage,
        });
      }
    }

    return { newlySubmittedIds, submitErrors, lastErrorMessage };
  }

  async submitVideoJob(
    jobId: string,
    opts?: { alreadyClaimed?: boolean }
  ): Promise<void> {
    if (!opts?.alreadyClaimed) {
      const claimed = await this.db.claimJobForProcessing(
        jobId,
        ["queued"],
        "validating"
      );
      if (!claimed) return;
    }

    const record = await this.db.getJobById(jobId);
    if (!record) return;
    const { job, items } = record;

    try {
      await this.db.updateJob(jobId, { status: "submitting", progressPct: 18 });

      const { newlySubmittedIds, submitErrors, lastErrorMessage } =
        await this.submitNextQueuedVideoItems(job, items, 2);

      const refreshed = await this.db.getJobById(jobId);
      const stillQueued =
        refreshed?.items.filter((i) => i.status === "queued").length ?? 0;

      const isGem = getVideoModelCapability(job.model).provider === "gemini";
      if (newlySubmittedIds.length === 0 && stillQueued === 0) {
        await this.db.updateJob(jobId, {
          status: "failed",
          progressPct: 100,
          errorCode: isGem ? "GEMINI_VIDEO_SUBMIT_FAILED" : "KLING_SUBMIT_FAILED",
          errorMessage:
            lastErrorMessage ||
            (isGem
              ? "Gemini / Veo rejected video submission."
              : "Kling rejected video submission."),
          errorDetail: {
            provider: job.provider,
            model: job.model,
            lastSubmitError: lastErrorMessage || null,
          },
          completedAt: new Date().toISOString(),
        });
        return;
      }

      // Gemini Omni unary URI tasks return an already-generated Files API URI ready to verify/download immediately
      const nextPollIso = isGem
        ? new Date().toISOString()
        : new Date(Date.now() + this.ctx.env.jobPollIntervalMs).toISOString();

      await this.db.updateJob(jobId, {
        status: "processing",
        progressPct: isGem ? 65 : 30,
        providerTaskIds: [...job.providerTaskIds, ...newlySubmittedIds],
        nextPollAt: nextPollIso,
        errorMessage:
          submitErrors > 0 ? `${submitErrors} sub-task(s) failed to submit.` : null,
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Video job submission error";
      logEvent("error", "job.video_submit_failed", { jobId, error: msg });
      await this.db.updateJob(jobId, {
        status: "failed",
        progressPct: 100,
        errorCode: "VIDEO_VALIDATION_OR_SUBMIT_ERROR",
        errorMessage: msg,
        completedAt: new Date().toISOString(),
      });
    }
  }

  async advanceVideoJobIfDue(jobId: string, forcePoll = false): Promise<void> {
    const record = await this.db.getJobById(jobId);
    if (!record) return;
    const { job, items } = record;

    // Monotonic terminal state guard: never regress completed or cancelled jobs backwards
    if (job.status === "completed" || job.status === "cancelled" || job.status === "failed") {
      return;
    }

    // Wall-clock timeout guard so video jobs can never hang indefinitely
    const maxVideoRuntimeMs =
      typeof job.options.maxRuntimeMs === "number" && job.options.maxRuntimeMs > 0
        ? job.options.maxRuntimeMs
        : 45 * 60 * 1000;
    const lastActiveAnchorMs = Date.parse(
      typeof job.options.lastRetryAt === "string"
        ? job.options.lastRetryAt
        : job.createdAt
    );
    if (
      Number.isFinite(lastActiveAnchorMs) &&
      Date.now() - lastActiveAnchorMs > maxVideoRuntimeMs
    ) {
      for (const item of items) {
        if (
          !(item.status === "completed" && Boolean(item.outputAssetId)) &&
          item.status !== "failed" &&
          item.status !== "cancelled"
        ) {
          await this.db.updateJobItem(item.id, {
            status: "failed",
            errorMessage: "Video task exceeded maximum runtime timeout.",
          });
        }
      }
      await this.finalizeVideoJobTerminalState(jobId, true);
      return;
    }

    if (job.status === "queued" && (job.jobType === "video_i2v" || job.jobType === "video_t2v")) {
      await this.submitVideoJob(jobId);
      return;
    }

    if (
      (job.status === "validating" || job.status === "submitting") &&
      (job.jobType === "video_i2v" || job.jobType === "video_t2v")
    ) {
      const isGemVideo =
        getVideoModelCapability(job.model).provider === "gemini";
      const staleThresholdMs = isGemVideo ? 90_000 : 32_000;
      const updatedMs = Date.parse(job.updatedAt);
      const ageMs = Number.isFinite(updatedMs)
        ? Date.now() - updatedMs
        : staleThresholdMs + 5_000;
      if (ageMs >= staleThresholdMs) {
        const staleBeforeIso = new Date(
          Date.now() - (staleThresholdMs - 1_000)
        ).toISOString();
        const reclaimed = await this.db.reclaimStaleJobForProcessing(
          jobId,
          staleBeforeIso,
          "validating"
        );
        if (reclaimed) {
          if (items.some((i) => Boolean(i.providerTaskId))) {
            await this.db.updateJob(jobId, {
              status: "processing",
              nextPollAt: new Date().toISOString(),
            });
          } else {
            await this.submitVideoJob(jobId, { alreadyClaimed: true });
            return;
          }
        } else {
          return;
        }
      } else {
        return;
      }
    }

    const refreshedStart = await this.db.getJobById(jobId);
    if (!refreshedStart) return;
    const activeJob = refreshedStart.job;
    const activeItemsList = refreshedStart.items;

    if (activeJob.status !== "processing" && activeJob.status !== "downloading") return;
    if (
      !forcePoll &&
      activeJob.nextPollAt &&
      Date.parse(activeJob.nextPollAt) > Date.now()
    ) {
      return;
    }

    let activeItems = 0;

    for (const item of activeItemsList) {
      if (item.status === "completed" && Boolean(item.outputAssetId)) {
        continue;
      }
      if (item.status === "failed" || item.status === "cancelled") {
        continue;
      }

      // Recover stale interrupted downloads (e.g. serverless runtime terminated mid-stream)
      if (item.status === "downloading" && !item.outputAssetId) {
        const itemUpdatedMs = Date.parse(item.updatedAt);
        const itemAgeMs = Number.isFinite(itemUpdatedMs)
          ? Date.now() - itemUpdatedMs
          : 60_000;
        if (itemAgeMs < 45_000) {
          activeItems += 1;
          continue;
        }
        await this.db.updateJobItem(item.id, { status: "processing" });
      }

      if (!item.providerTaskId) {
        continue;
      }

      const segPlan = this.getPlannedSegmentForItem(activeJob, item);
      const activeVideoProvider = this.resolveVideoProvider(
        activeJob.model,
        item.providerTaskId
      );

      try {
        const res = await activeVideoProvider.queryVideoTask(
          segPlan.mode,
          item.providerTaskId
        );
        const downloadUrl = res.videoUrl || item.providerResultUrl || undefined;
        if (res.status === "completed" && downloadUrl) {
          await this.db.updateJob(jobId, { status: "downloading", progressPct: 80 });
          const freshForStore = await this.db.getJobById(jobId);
          const outcome = await this.downloadAndStoreVideoItem(
            freshForStore?.job ?? activeJob,
            item,
            downloadUrl,
            res.durationSeconds
          );
          if (!outcome.completed && !outcome.terminalFailure) {
            activeItems += 1;
          }
        } else if (res.status === "failed") {
          const failMsg =
            res.errorMessage ??
            `${activeVideoProvider.name === "gemini" ? "Gemini/Veo" : "Kling"} video task failed`;
          logEvent("error", "job.video_item_poll_failed", {
            jobId,
            itemId: item.id,
            provider: activeVideoProvider.name,
            model: activeJob.model,
            providerTaskId: item.providerTaskId,
            rawStatus: res.rawStatus,
            error: failMsg,
          });
          await this.db.updateJobItem(item.id, {
            status: "failed",
            errorMessage: failMsg,
          });
        } else {
          activeItems += 1;
        }
      } catch (err) {
        logEvent("warn", "job.video_poll_error", {
          jobId,
          itemId: item.id,
          error: err instanceof Error ? err.message : String(err),
        });
        activeItems += 1;
      }
    }

    // Pipeline remaining queued segments (2 at a time) so up-to-60s multi-segment jobs never hit parallel rate limits
    const afterPoll = await this.db.getJobById(jobId);
    if (!afterPoll || ["completed", "failed", "cancelled"].includes(afterPoll.job.status)) {
      return;
    }

    const remainingQueued = afterPoll.items.filter(
      (i) => i.status === "queued" && !i.providerTaskId
    );
    let allTaskIds = afterPoll.job.providerTaskIds;

    if (remainingQueued.length > 0 && activeItems < 2) {
      const nextBatch = await this.submitNextQueuedVideoItems(
        afterPoll.job,
        afterPoll.items,
        2
      );
      if (nextBatch.newlySubmittedIds.length > 0) {
        activeItems += nextBatch.newlySubmittedIds.length;
        allTaskIds = [...allTaskIds, ...nextBatch.newlySubmittedIds];
        await this.db.updateJob(jobId, { providerTaskIds: allTaskIds });
      }
      const postSub = await this.db.getJobById(jobId);
      const stillWaiting =
        postSub?.items.filter((i) => i.status === "queued" && !i.providerTaskId)
          .length ?? 0;
      if (stillWaiting > 0) {
        activeItems += stillWaiting;
      }
    } else if (remainingQueued.length > 0) {
      activeItems += remainingQueued.length;
    }

    // Re-check true in-flight items after any concurrent webhook or pipelined submission
    const postCheck = await this.db.getJobById(jobId);
    if (!postCheck || ["completed", "failed", "cancelled"].includes(postCheck.job.status)) {
      return;
    }
    const stillActiveCount = postCheck.items.filter(
      (i) =>
        !(i.status === "completed" && Boolean(i.outputAssetId)) &&
        i.status !== "failed" &&
        i.status !== "cancelled"
    ).length;
    const nowCompletedCount = postCheck.items.filter(
      (i) => i.status === "completed" && Boolean(i.outputAssetId)
    ).length;

    if (stillActiveCount > 0) {
      await this.db.updateJob(jobId, {
        status: "processing",
        providerTaskIds: allTaskIds,
        progressPct: Math.min(
          78,
          30 + Math.round((nowCompletedCount / postCheck.items.length) * 48)
        ),
        nextPollAt: new Date(Date.now() + this.ctx.env.jobPollIntervalMs).toISOString(),
      });
      return;
    }

    await this.finalizeVideoJobTerminalState(jobId, false);
  }

  private async finalizeVideoJobTerminalState(
    jobId: string,
    timedOut: boolean
  ): Promise<void> {
    const preComplete = await this.db.getJobById(jobId);
    if (!preComplete) return;
    const currentJob = preComplete.job;
    const currentItems = preComplete.items;

    if (currentJob.status === "completed" || currentJob.status === "cancelled") {
      return;
    }

    const totalRequired = currentItems.length;
    const succeededItems = currentItems.filter(
      (i) => i.status === "completed" && Boolean(i.outputAssetId)
    );
    const failedItems = currentItems.filter(
      (i) => !(i.status === "completed" && Boolean(i.outputAssetId))
    );

    if (succeededItems.length === 0) {
      const isGem = getVideoModelCapability(currentJob.model).provider === "gemini";
      await this.db.updateJob(jobId, {
        status: "failed",
        progressPct: 100,
        errorCode: timedOut
          ? "JOB_TIMEOUT"
          : isGem
            ? "GEMINI_VIDEO_RENDER_FAILED"
            : "KLING_RENDER_FAILED",
        errorMessage:
          currentItems.find((i) => i.errorMessage)?.errorMessage ??
          (timedOut
            ? `All ${isGem ? "Gemini/Veo" : "Kling"} video tasks timed out.`
            : `All ${isGem ? "Gemini/Veo" : "Kling"} video tasks failed.`),
        options: {
          ...currentJob.options,
          completionState: "failed",
          completedItemCount: 0,
          failedItemCount: totalRequired,
        },
        nextPollAt: null,
        completedAt: new Date().toISOString(),
      });
      return;
    }

    // Merge ONLY variations where 100% of planned segments succeeded
    const mergedVariations = await this.mergeCompletedVariationSegments(
      currentJob,
      currentItems
    );

    const cap = getVideoModelCapability(currentJob.model);
    let modelRenderedSeconds = 0;
    let hasModelCompletedItems = false;
    for (const item of succeededItems) {
      const seg = this.getPlannedSegmentForItem(currentJob, item);
      if (seg.segmentKind === "model_generation") {
        hasModelCompletedItems = true;
        modelRenderedSeconds += item.durationSeconds ?? seg.durationSeconds ?? 5;
      }
    }

    const actualCostUsd = hasModelCompletedItems
      ? estimateVideoJobCostUsd(
          cap.id,
          currentJob.requestedResolution as VideoResolution,
          modelRenderedSeconds,
          1,
          "image2video"
        )
      : null;

    if (succeededItems.length < totalRequired) {
      const firstErr =
        failedItems.find((i) => i.errorMessage)?.errorMessage ??
        "One or more video segments failed.";
      await this.db.updateJob(jobId, {
        status: "failed",
        progressPct: 100,
        actualResolution: currentJob.requestedResolution,
        errorCode: "PARTIAL_RESULT",
        errorMessage: `Partial result: ${succeededItems.length}/${totalRequired} video segments completed; ${failedItems.length} failed (${firstErr}). Completed clips remain available for playback and download.`,
        options: {
          ...currentJob.options,
          mergeAttempted: true,
          ...(mergedVariations.length > 0 ? { mergedVariations } : {}),
          completionState: "partial",
          completedItemCount: succeededItems.length,
          failedItemCount: failedItems.length,
        },
        actualCostUsd,
        nextPollAt: null,
        completedAt: new Date().toISOString(),
      });
      return;
    }

    await this.db.updateJob(jobId, {
      status: "completed",
      progressPct: 100,
      actualResolution: currentJob.requestedResolution,
      errorCode: null,
      errorMessage: null,
      options: {
        ...currentJob.options,
        mergeAttempted: true,
        ...(mergedVariations.length > 0 ? { mergedVariations } : {}),
        completionState: "complete",
        completedItemCount: totalRequired,
        failedItemCount: 0,
      },
      actualCostUsd,
      nextPollAt: null,
      completedAt: new Date().toISOString(),
    });
  }

  private async mergeCompletedVariationSegments(
    job: GenerationJobRecord,
    items: GenerationJobItemRecord[]
  ): Promise<
    Array<{
      variationIndex: number;
      assetId: string;
      storageKey: string;
      durationSeconds: number;
      width: number | null;
      height: number | null;
    }>
  > {
    const existing = Array.isArray(job.options.mergedVariations)
      ? (job.options.mergedVariations as Array<{
          variationIndex: number;
          assetId: string;
          storageKey: string;
          durationSeconds: number;
          width: number | null;
          height: number | null;
        }>)
      : [];
    if (existing.length > 0) return existing;

    const itemPlans = Array.isArray(job.options.itemPlans)
      ? (job.options.itemPlans as Array<
          PlannedVideoSegment & { variationIndex?: number }
        >)
      : [];
    if (itemPlans.length <= 1) return [];

    const expectedCountByVariation = new Map<number, number>();
    itemPlans.forEach((p) => {
      const vIdx = p.variationIndex ?? 0;
      expectedCountByVariation.set(vIdx, (expectedCountByVariation.get(vIdx) ?? 0) + 1);
    });

    const byVariation = new Map<number, GenerationJobItemRecord[]>();
    for (const item of items) {
      if (item.status !== "completed" || !item.outputAssetId) continue;
      const vIdx = itemPlans[item.itemIndex]?.variationIndex ?? 0;
      const arr = byVariation.get(vIdx) ?? [];
      arr.push(item);
      byVariation.set(vIdx, arr);
    }

    const mergedResults: Array<{
      variationIndex: number;
      assetId: string;
      storageKey: string;
      durationSeconds: number;
      width: number | null;
      height: number | null;
    }> = [];

    for (const [variationIndex, varItems] of byVariation.entries()) {
      const expectedSegments = expectedCountByVariation.get(variationIndex) ?? 0;
      const sorted = [...varItems].sort((a, b) => a.itemIndex - b.itemIndex);
      // Never stitch an incomplete variation with missing or failed acts!
      if (sorted.length < 2 || sorted.length !== expectedSegments) continue;

      try {
        const segmentBuffers: Uint8Array[] = [];
        let allLoaded = true;
        for (const segItem of sorted) {
          const asset = segItem.outputAssetId
            ? await this.db.getUserAssetById(segItem.outputAssetId, job.userId)
            : null;
          if (!asset || asset.mimeType !== "video/mp4") {
            allLoaded = false;
            break;
          }
          const obj = await this.storage.getObject(asset.storageKey);
          if (obj) {
            segmentBuffers.push(await readStreamToBytes(obj.body));
          } else if (segItem.providerResultUrl) {
            const downloadedSeg = await this.fetchProviderVideoBytes(
              segItem.providerResultUrl
            );
            segmentBuffers.push(downloadedSeg.bytes);
          } else {
            allLoaded = false;
            break;
          }
        }
        if (!allLoaded || segmentBuffers.length < 2) continue;

        const mergedBytes = concatCompatibleMp4Segments(segmentBuffers);
        if (!mergedBytes) {
          logEvent("info", "job.video_variation_merge_skipped_heterogeneous", {
            jobId: job.id,
            variationIndex,
            segmentCount: segmentBuffers.length,
          });
          continue;
        }

        const mergedInfo = inspectMp4Buffer(mergedBytes);
        const fallbackSum = sorted.reduce(
          (sum, it) => sum + (it.durationSeconds ?? 5),
          0
        );
        const mergedDuration =
          mergedInfo && mergedInfo.durationSeconds > 0
            ? Math.round(mergedInfo.durationSeconds)
            : fallbackSum;

        const mergedAssetId = crypto.randomUUID();
        const mergedStorageKey = `generated/${job.userId}/videos/${job.id}/full-${variationIndex + 1}.mp4`;

        await this.storage.putObject({
          key: mergedStorageKey,
          body: mergedBytes,
          contentType: "video/mp4",
        });

        await this.db.createUserAsset({
          id: mergedAssetId,
          userId: job.userId,
          assetKind: "generated_video",
          label: `${job.model} Full Video #${variationIndex + 1} (${mergedDuration}s)`,
          mimeType: "video/mp4",
          storageKey: mergedStorageKey,
          width: mergedInfo?.width ?? null,
          height: mergedInfo?.height ?? null,
          sizeBytes: mergedBytes.byteLength,
          sha256: null,
          metadata: {
            jobId: job.id,
            model: job.model,
            aspectRatio: job.aspectRatio,
            resolution: job.requestedResolution,
            durationSeconds: mergedDuration,
            exactDurationSeconds: mergedInfo?.durationSeconds ?? mergedDuration,
            isMergedFullVideo: true,
            segmentCount: segmentBuffers.length,
          },
        });

        mergedResults.push({
          variationIndex,
          assetId: mergedAssetId,
          storageKey: mergedStorageKey,
          durationSeconds: mergedDuration,
          width: mergedInfo?.width ?? null,
          height: mergedInfo?.height ?? null,
        });

        logEvent("info", "job.video_variation_merged", {
          jobId: job.id,
          variationIndex,
          segmentCount: segmentBuffers.length,
          mergedDurationSeconds: mergedInfo?.durationSeconds ?? mergedDuration,
          sizeBytes: mergedBytes.byteLength,
        });
      } catch (err) {
        logEvent("warn", "job.video_variation_merge_error", {
          jobId: job.id,
          variationIndex,
          error: err instanceof Error ? err.message : String(err),
        });
      }
    }

    return mergedResults;
  }

  async ensureMergedVariationsOnce(jobId: string, userId: string): Promise<void> {
    const found = await this.db.getJobById(jobId, userId);
    if (!found) return;
    const { job, items } = found;
    if (
      (job.jobType !== "video_i2v" && job.jobType !== "video_t2v") ||
      job.status !== "completed" ||
      job.options.mergeAttempted === true ||
      items.length < 2
    ) {
      return;
    }

    const mergedVariations = await this.mergeCompletedVariationSegments(job, items);
    await this.db.updateJob(jobId, {
      options: {
        ...job.options,
        mergeAttempted: true,
        ...(mergedVariations.length > 0 ? { mergedVariations } : {}),
      },
    });
  }

  private async downloadAndStoreVideoItem(
    job: GenerationJobRecord,
    item: GenerationJobItemRecord,
    videoUrl: string,
    durationSeconds?: number
  ): Promise<{ completed: boolean; terminalFailure?: boolean }> {
    // Atomically claim downloading state so concurrent webhook + polling never duplicate downloads or assets
    const claimed = await this.db.claimJobItemForProcessing(
      item.id,
      ["queued", "validating", "submitting", "processing"],
      "downloading"
    );
    if (!claimed) {
      const latestRecord = await this.db.getJobById(job.id);
      const latestItem = latestRecord?.items.find((i) => i.id === item.id);
      if (latestItem?.status === "completed" && latestItem.outputAssetId) {
        return { completed: true };
      }
      return { completed: false };
    }

    // Persist providerResultUrl without overwriting providerTaskId
    await this.db.updateJobItem(item.id, {
      providerResultUrl: videoUrl,
    });

    try {
      const { bytes: rawBytes, headerContentType } =
        await this.fetchProviderVideoBytes(videoUrl);
      let mimeType = "video/mp4";
      try {
        mimeType = parseVideoMagicBytes(rawBytes).mimeType;
      } catch {
        if (headerContentType?.includes("webm")) mimeType = "video/webm";
      }

      const segPlan = this.getPlannedSegmentForItem(job, item);
      let finalBytes = mimeType === "video/mp4" ? faststartMp4(rawBytes) : rawBytes;
      let mp4Info = mimeType === "video/mp4" ? inspectMp4Buffer(finalBytes) : null;

      const part1Map =
        job.options.part1ByItemIndex &&
        typeof job.options.part1ByItemIndex === "object"
          ? ({
              ...(job.options.part1ByItemIndex as Record<
                string,
                { storageKey: string; durationSeconds: number; videoUrl?: string }
              >),
            })
          : {};
      const existingPart1 = part1Map[String(item.itemIndex)];

      // 1. If this item already had a first-pass clip that fell short (e.g. 10s instead of 15s), stitch part1 + part2 into one full MP4!
      if (existingPart1 && mimeType === "video/mp4") {
        try {
          const p1Obj = await this.storage.getObject(existingPart1.storageKey);
          let p1Bytes: Uint8Array | null = p1Obj
            ? await readStreamToBytes(p1Obj.body)
            : null;
          if (!p1Bytes && existingPart1.videoUrl) {
            const p1Fetched = await this.fetchProviderVideoBytes(
              existingPart1.videoUrl
            );
            p1Bytes = p1Fetched.bytes;
          }
          if (p1Bytes) {
            const combined = concatCompatibleMp4Segments([p1Bytes, finalBytes]);
            if (combined) {
              finalBytes = combined;
              mp4Info = inspectMp4Buffer(finalBytes);
              await this.storage.deleteObject(existingPart1.storageKey).catch(() => undefined);
              logEvent("info", "job.video_shortfall_stitched", {
                jobId: job.id,
                itemIndex: item.itemIndex,
                stitchedDurationSeconds: mp4Info?.durationSeconds ?? null,
                sizeBytes: finalBytes.byteLength,
              });
            }
          }
        } catch (err) {
          logEvent("warn", "job.video_shortfall_stitch_failed", {
            jobId: job.id,
            itemIndex: item.itemIndex,
            error: err instanceof Error ? err.message : String(err),
          });
        }
      } else if (
        // 2. Auto Top-Up Guard (Kling-specific): if Kling returned a shorter clip (e.g. 10s when 15s was requested), automatically render & stitch the remaining seconds!
        !existingPart1 &&
        getVideoModelCapability(job.model).provider === "kling" &&
        segPlan.segmentKind === "model_generation" &&
        mimeType === "video/mp4" &&
        mp4Info &&
        mp4Info.durationSeconds > 0 &&
        segPlan.durationSeconds - mp4Info.durationSeconds >= 2.8
      ) {
        const cap = getVideoModelCapability(job.model);
        const shortfall = Math.max(
          cap.minSinglePassDuration,
          Math.min(
            cap.maxSinglePassDuration,
            Math.round(segPlan.durationSeconds - mp4Info.durationSeconds)
          )
        );
        const part1Key = `generated/${job.userId}/videos/${job.id}/part1-${item.itemIndex + 1}.mp4`;

        try {
          await this.storage.putObject({
            key: part1Key,
            body: finalBytes,
            contentType: "video/mp4",
          });

          const ctxMedia = await this.prepareKlingSubmissionContext(job);
          const contPrompt = `${job.promptText.trim()} [Seamless Continuation Finale (${shortfall}s): continue fluidly with identical character identity, outfit, lighting, and camera momentum to complete the full ${segPlan.durationSeconds}-second commercial sequence.]`;

          const followUp = await this.klingVideoProvider.submitVideoTask({
            model: job.model,
            mode: segPlan.mode,
            prompt: contPrompt,
            negativePrompt: job.negativePrompt || undefined,
            firstFrameUrl: ctxMedia.firstFrameUrl,
            lastFrameUrl: ctxMedia.lastFrameUrl,
            referImageUrls: ctxMedia.referImageUrls,
            aspectRatio: job.aspectRatio as VideoAspectRatio,
            resolution: job.requestedResolution as VideoResolution,
            dynamicRange: job.options.dynamicRange === "hdr" ? "hdr" : "sdr",
            durationSeconds: shortfall,
            nativeAudio: Boolean(job.options.nativeAudio),
            multiShot: Boolean(job.options.multiShot),
            cameraControl: job.options.cameraControl
              ? String(job.options.cameraControl)
              : undefined,
            qualityMode: job.options.qualityMode === "std" ? "std" : "pro",
            cfgScale:
              typeof job.options.cfgScale === "number"
                ? job.options.cfgScale
                : undefined,
            callbackUrl: ctxMedia.callbackUrl,
          });

          part1Map[String(item.itemIndex)] = {
            storageKey: part1Key,
            durationSeconds: mp4Info.durationSeconds,
            videoUrl,
          };

          await this.db.updateJob(job.id, {
            status: "processing",
            providerTaskIds: [...job.providerTaskIds, followUp.taskId],
            options: {
              ...job.options,
              part1ByItemIndex: part1Map,
            },
          });

          await this.db.updateJobItem(item.id, {
            providerTaskId: followUp.taskId,
            status: "processing",
          });

          logEvent("warn", "job.video_shortfall_auto_topup", {
            jobId: job.id,
            itemIndex: item.itemIndex,
            requestedSeconds: segPlan.durationSeconds,
            firstPassActualSeconds: mp4Info.durationSeconds,
            topUpSeconds: shortfall,
            followUpTaskId: followUp.taskId,
          });

          return { completed: false };
        } catch (err) {
          logEvent("warn", "job.video_shortfall_topup_submit_failed", {
            jobId: job.id,
            itemIndex: item.itemIndex,
            error: err instanceof Error ? err.message : String(err),
          });
        }
      }

      const measuredSeconds =
        mp4Info && mp4Info.durationSeconds > 0
          ? Math.round(mp4Info.durationSeconds)
          : durationSeconds ?? item.durationSeconds ?? 5;

      const ext = mimeType === "video/webm" ? "webm" : "mp4";
      const assetId = crypto.randomUUID();
      const storageKey = `generated/${job.userId}/videos/${job.id}/${item.itemIndex + 1}.${ext}`;

      await this.storage.putObject({
        key: storageKey,
        body: finalBytes,
        contentType: mimeType,
      });

      await this.db.createUserAsset({
        id: assetId,
        userId: job.userId,
        assetKind: "generated_video",
        label: `${job.model} Video #${item.itemIndex + 1} (${measuredSeconds}s)`,
        mimeType,
        storageKey,
        width: mp4Info?.width ?? null,
        height: mp4Info?.height ?? null,
        sizeBytes: finalBytes.byteLength,
        sha256: null,
        metadata: {
          jobId: job.id,
          model: job.model,
          aspectRatio: job.aspectRatio,
          resolution: job.requestedResolution,
          durationSeconds: measuredSeconds,
          exactDurationSeconds: mp4Info?.durationSeconds ?? measuredSeconds,
          providerResultUrl: videoUrl,
          providerTaskId: item.providerTaskId ?? null,
        },
      });

      await this.db.updateJobItem(item.id, {
        status: "completed",
        outputAssetId: assetId,
        mimeType,
        actualWidth: mp4Info?.width ?? null,
        actualHeight: mp4Info?.height ?? null,
        durationSeconds: measuredSeconds,
        providerResultUrl: videoUrl,
        errorMessage: null,
      });

      logEvent("info", "job.video_item_stored", {
        jobId: job.id,
        itemIndex: item.itemIndex,
        requestedSeconds: segPlan.durationSeconds,
        actualMp4Seconds: mp4Info?.durationSeconds ?? null,
        providerReportedSeconds: durationSeconds ?? null,
        width: mp4Info?.width ?? null,
        height: mp4Info?.height ?? null,
        sizeBytes: finalBytes.byteLength,
      });

      return { completed: true };
    } catch (downloadErr) {
      // Preserve providerTaskId and providerResultUrl on download failure!
      const msg =
        downloadErr instanceof Error ? downloadErr.message : String(downloadErr);
      const freshJobRec = await this.db.getJobById(job.id);
      const currentOpts = freshJobRec?.job.options ?? job.options;
      const failMap =
        currentOpts.downloadFailuresByItemIndex &&
        typeof currentOpts.downloadFailuresByItemIndex === "object"
          ? { ...(currentOpts.downloadFailuresByItemIndex as Record<string, number>) }
          : {};
      const nextCount = (failMap[String(item.itemIndex)] ?? 0) + 1;
      failMap[String(item.itemIndex)] = nextCount;

      await this.db.updateJob(job.id, {
        options: {
          ...currentOpts,
          downloadFailuresByItemIndex: failMap,
        },
      });

      const maxAttempts = Math.max(1, this.ctx.env.jobMaxRetries + 1);
      if (nextCount < maxAttempts) {
        await this.db.updateJobItem(item.id, {
          status: "processing",
          providerResultUrl: videoUrl,
          errorMessage: `Transient download error (attempt ${nextCount}/${maxAttempts}): ${msg}`,
        });
        return { completed: false, terminalFailure: false };
      }

      await this.db.updateJobItem(item.id, {
        status: "failed",
        providerResultUrl: videoUrl,
        errorMessage: `Video download failed after ${nextCount} attempts: ${msg}`,
      });
      return { completed: false, terminalFailure: true };
    }
  }

  async handleKlingWebhook(
    payload: unknown,
    expectedJobId?: string
  ): Promise<{ handled: boolean; forbidden?: boolean; jobId?: string }> {
    const parsed = this.klingVideoProvider.parseWebhookPayload(payload);
    if (!parsed) return { handled: false };
    const found = await this.db.getJobByProviderTaskId(parsed.taskId);
    if (!found) return { handled: false };

    if (expectedJobId && found.job.id !== expectedJobId) {
      logEvent("warn", "security.webhook_job_mismatch", {
        expectedJobId,
        actualJobId: found.job.id,
        taskId: parsed.taskId,
      });
      return { handled: false, forbidden: true };
    }

    const { job, items } = found;
    if (job.status === "completed" || job.status === "cancelled") {
      return { handled: true, jobId: job.id };
    }

    const item = items.find((i) => i.providerTaskId === parsed.taskId);
    if (
      !item ||
      (item.status === "completed" && Boolean(item.outputAssetId)) ||
      item.status === "cancelled"
    ) {
      return { handled: true, jobId: job.id };
    }

    if (parsed.status === "completed" && parsed.videoUrl) {
      await this.downloadAndStoreVideoItem(
        job,
        item,
        parsed.videoUrl,
        parsed.durationSeconds
      );
      await this.advanceVideoJobIfDue(job.id, true);
    } else if (parsed.status === "failed") {
      await this.db.updateJobItem(item.id, {
        status: "failed",
        errorMessage: parsed.errorMessage ?? "Kling webhook reported failure",
      });
      await this.advanceVideoJobIfDue(job.id, true);
    }

    return { handled: true, jobId: job.id };
  }

  async retryJob(
    jobId: string,
    userId: string
  ): Promise<{
    job: GenerationJobRecord;
    items: GenerationJobItemRecord[];
    deduplicated: boolean;
  }> {
    const found = await this.db.getJobById(jobId, userId);
    if (!found) {
      throw new Error("Job not found");
    }
    const { job, items } = found;

    // Idempotent: never duplicate tasks if job is already completed or currently active
    if (job.status !== "failed" && job.status !== "cancelled") {
      return { job, items, deduplicated: true };
    }

    const isImage = job.jobType === "image" || job.jobType === "image_series";
    let hasQueuedReset = false;
    let hasDownloadRetryOnly = false;
    const archivedTaskIds = Array.isArray(job.options.archivedFailedTaskIds)
      ? [...(job.options.archivedFailedTaskIds as string[])]
      : [];

    for (const item of items) {
      if (item.status === "completed" && Boolean(item.outputAssetId)) {
        // Keep completed clips/images untouched so they are never re-rendered or lost
        continue;
      }

      if (!isImage && item.providerTaskId && item.providerResultUrl) {
        // Provider rendering already succeeded; only download failed -> retry download without creating a new Kling task!
        await this.db.updateJobItem(item.id, {
          status: "processing",
          errorMessage: null,
        });
        hasDownloadRetryOnly = true;
      } else {
        if (!isImage && item.providerTaskId) {
          archivedTaskIds.push(item.providerTaskId);
        }
        await this.db.updateJobItem(item.id, {
          providerTaskId: isImage ? item.providerTaskId : null,
          status: "queued",
          errorMessage: null,
        });
        hasQueuedReset = true;
      }
    }

    if (!hasQueuedReset && !hasDownloadRetryOnly) {
      await this.db.updateJob(jobId, {
        status: "completed",
        errorCode: null,
        errorMessage: null,
        options: {
          ...job.options,
          completionState: "complete",
        },
        completedAt: new Date().toISOString(),
      });
      const updated = await this.db.getJobById(jobId, userId);
      return { ...(updated ?? found), deduplicated: true };
    }

    const nextStatus =
      !isImage && !hasQueuedReset && hasDownloadRetryOnly ? "processing" : "queued";

    await this.db.updateJob(jobId, {
      status: nextStatus,
      progressPct: 15,
      errorCode: null,
      errorMessage: null,
      retryCount: job.retryCount + 1,
      nextPollAt: new Date().toISOString(),
      completedAt: null,
      options: {
        ...job.options,
        completionState: "retrying",
        mergeAttempted: false,
        mergedVariations: [],
        downloadFailuresByItemIndex: {},
        archivedFailedTaskIds: archivedTaskIds,
        lastRetryAt: new Date().toISOString(),
      },
    });

    const refreshed = await this.db.getJobById(jobId, userId);
    return { ...(refreshed ?? found), deduplicated: false };
  }

  async cancelJob(jobId: string, userId: string): Promise<boolean> {
    const found = await this.db.getJobById(jobId, userId);
    if (!found) return false;
    if (["completed", "failed", "cancelled"].includes(found.job.status)) {
      return false;
    }
    await this.db.updateJob(jobId, {
      status: "cancelled",
      nextPollAt: null,
      completedAt: new Date().toISOString(),
    });
    for (const item of found.items) {
      if (!["completed", "failed", "cancelled"].includes(item.status)) {
        await this.db.updateJobItem(item.id, { status: "cancelled" });
      }
    }
    return true;
  }

  async tickDueJobs(): Promise<{ processed: number }> {
    const due = await this.db.listDuePollingJobs(new Date().toISOString(), 10);
    let processed = 0;
    for (const job of due) {
      if (job.jobType === "image" || job.jobType === "image_series") {
        const ran = await this.advanceImageJobIfStale(job.id, 12_000);
        if (ran) processed += 1;
      } else {
        await this.advanceVideoJobIfDue(job.id, true);
        processed += 1;
      }
    }
    return { processed };
  }
}
