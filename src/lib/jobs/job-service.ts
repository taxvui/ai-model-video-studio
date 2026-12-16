import {
  clampTotalVideoDuration,
  estimateImageJobCostUsd,
  estimateVideoJobCostUsd,
  getVideoModelCapability,
  planVideoSequenceSegments,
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
import type { RuntimeContext } from "@/lib/platform/env";
import { GeminiImageProvider } from "@/lib/providers/image/gemini-image-provider";
import type { ImageProvider, ImageReferencePayload } from "@/lib/providers/image/types";
import { KlingVideoProvider } from "@/lib/providers/video/kling-video-provider";
import type {
  OmniReferenceImageInput,
  VideoProvider,
} from "@/lib/providers/video/types";
import { bytesToBase64, signPayloadToken } from "@/lib/security/crypto";
import { logEvent } from "@/lib/security/logger";
import { ssrfSafeFetch } from "@/lib/security/ssrf";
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
  middleFrameAssetIds?: string[];
  lastFrameAssetId?: string;
  secondImageAssetId?: string;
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
  private readonly imageProvider: ImageProvider;
  private readonly videoProvider: VideoProvider;

  constructor(
    private readonly ctx: RuntimeContext,
    private readonly db: DatabaseProvider,
    private readonly storage: StorageProvider,
    deps?: {
      imageProvider?: ImageProvider;
      videoProvider?: VideoProvider;
    }
  ) {
    this.imageProvider =
      deps?.imageProvider ??
      new GeminiImageProvider(ctx.env.geminiApiKey, ctx.env.geminiApiBaseUrl);
    this.videoProvider =
      deps?.videoProvider ??
      new KlingVideoProvider(ctx.env.klingApiBaseUrl, {
        apiKey: ctx.env.klingApiKey,
      });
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
      if (!obj) {
        throw new Error(`Storage object missing for asset ${assetId}`);
      }
      const bytes = await readStreamToBytes(obj.body);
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

    if (
      highRes.remoteFullUrl &&
      (this.ctx.env.atlasDevRemoteFallback || this.ctx.env.appEnv !== "production")
    ) {
      const res = await ssrfSafeFetch(
        highRes.remoteFullUrl,
        {},
        {
          extraAllowedHosts: this.getAllowedExtraHosts(),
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

    const created = await this.db.createJob(
      {
        id: jobId,
        userId: input.userId,
        jobType: input.jobType,
        provider: this.imageProvider.name,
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
          for (let attempt = 0; attempt <= this.ctx.env.jobMaxRetries; attempt += 1) {
            try {
              const result = await this.imageProvider.generateSingleImage({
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

      if (deferredCount > 0) {
        const pct = Math.min(
          92,
          20 + Math.round(((completedCount + failedCount) / items.length) * 75)
        );
        await this.db.updateJob(jobId, {
          status: "queued",
          progressPct: pct,
          providerTaskIds: interactionIds,
          actualResolution: resolutionStrings[0] ?? null,
        });
        return;
      }

      if (completedCount === 0) {
        await this.db.updateJob(jobId, {
          status: "failed",
          progressPct: 100,
          errorCode: "IMAGE_GENERATION_FAILED",
          errorMessage:
            latest?.items.find((i) => i.errorMessage)?.errorMessage ??
            "All image generation requests failed.",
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
            completedCount
          ),
          errorMessage:
            failedCount > 0
              ? `${completedCount}/${items.length} images succeeded; ${failedCount} failed.`
              : null,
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
    const requiresFirstFrame =
      input.mode === "image2video" ||
      input.mode === "effects" ||
      (input.mode === "omni" &&
        !input.firstFrameAssetId &&
        !(input.omniReferRefs && input.omniReferRefs.length > 0));

    if (requiresFirstFrame || input.firstFrameAssetId) {
      if (!input.firstFrameAssetId) {
        throw new Error(
          input.mode === "effects"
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

    const totalRequestedDuration =
      input.mode === "effects"
        ? Math.min(60, Math.max(5, (input.effectScenes?.length || 1) * 5))
        : clampTotalVideoDuration(input.durationSeconds, input.model);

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
      hasSecondImage: Boolean(input.secondImageAssetId || input.lastFrameAssetId),
    });
    if (!capCheck.ok) {
      throw new Error(capCheck.errors.join("; "));
    }

    const baseSegments = planVideoSequenceSegments({
      model: input.model,
      mode: input.mode,
      totalDurationSeconds: totalRequestedDuration,
      effectScenes: input.effectScenes,
      combineEffectsWithModel: input.combineEffectsWithModel,
    });

    // Build ordered item plans across requested outputCount variations (bounded safely to 12 sub-tasks max)
    const itemPlans: Array<PlannedVideoSegment & { variationIndex: number }> = [];
    for (let v = 0; v < input.outputCount; v += 1) {
      for (const seg of baseSegments) {
        if (itemPlans.length >= 12) break;
        itemPlans.push({ ...seg, variationIndex: v });
      }
    }

    const plannedTotalSecondsPerVideo = baseSegments.reduce(
      (sum, s) => sum + s.durationSeconds,
      0
    );

    const jobId = crypto.randomUUID();
    const estimatedCostUsd = estimateVideoJobCostUsd(
      input.model,
      input.resolution,
      plannedTotalSecondsPerVideo,
      input.outputCount
    );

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

    const created = await this.db.createJob(
      {
        id: jobId,
        userId: input.userId,
        jobType: input.mode === "text2video" ? "video_t2v" : "video_i2v",
        provider: this.videoProvider.name,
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
          middleFrameAssetIds: input.middleFrameAssetIds ?? [],
          lastFrameAssetId: input.lastFrameAssetId ?? null,
          secondImageAssetId: input.secondImageAssetId ?? null,
          omniReferRefs: input.omniReferRefs ?? [],
          effectScenes: input.effectScenes ?? [],
          combineEffectsWithModel: Boolean(input.combineEffectsWithModel),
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
    mimeType: string
  ): Promise<string> {
    // Passing raw Base64 (without data:image/...;base64, prefix) directly to Kling
    // works even when the hosting site is gated behind Netlify Team SSO, Vercel Protection, or localhost.
    if (mimeType === "image/png" || mimeType === "image/jpeg") {
      const obj = await this.storage.getObject(storageKey);
      if (obj) {
        const bytes = await readStreamToBytes(obj.body);
        if (bytes.byteLength > 0 && bytes.byteLength <= 10 * 1024 * 1024) {
          return bytesToBase64(bytes);
        }
      }
    }
    return this.storage.getExternalProviderReadUrl(storageKey, 1800);
  }

  private async resolveRefOrAssetForKling(
    userId: string,
    refOrAssetId: string
  ): Promise<string | undefined> {
    if (!refOrAssetId) return undefined;
    if (refOrAssetId.startsWith("atlas:") || refOrAssetId.startsWith("asset:")) {
      const loaded = await this.resolveReferenceBytes(userId, refOrAssetId);
      if (loaded.mimeType === "image/png" || loaded.mimeType === "image/jpeg") {
        return bytesToBase64(loaded.bytes);
      }
      return undefined;
    }

    const asset = await this.db.getUserAssetById(refOrAssetId, userId);
    if (!asset) return undefined;
    return this.resolveFrameInputForKling(asset.storageKey, asset.mimeType);
  }

  private async prepareKlingSubmissionContext(job: GenerationJobRecord) {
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
      if (!firstAsset && fallbackMode !== "text2video" && fallbackMode !== "omni") {
        throw new Error("First frame asset missing during validation.");
      }
      if (firstAsset) {
        firstFrameUrl = await this.resolveFrameInputForKling(
          firstAsset.storageKey,
          firstAsset.mimeType
        );
      }
    }

    if (Array.isArray(job.options.middleFrameAssetIds)) {
      for (const midRaw of job.options.middleFrameAssetIds.slice(0, 6)) {
        const resolved = await this.resolveRefOrAssetForKling(
          job.userId,
          String(midRaw)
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
          lastAsset.mimeType
        );
      }
    }

    if (job.options.secondImageAssetId) {
      const secId = String(job.options.secondImageAssetId);
      const secAsset = await this.db.getUserAssetById(secId, job.userId);
      if (secAsset) {
        secondImageUrl = await this.resolveFrameInputForKling(
          secAsset.storageKey,
          secAsset.mimeType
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
          const urlOrB64 = await this.resolveRefOrAssetForKling(job.userId, r.ref);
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
    const activeInFlight = items.filter(
      (i) => i.status === "processing" || i.status === "downloading"
    ).length;
    const availableSlots = Math.max(0, maxInFlight - activeInFlight);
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

      try {
        const submitted = await this.videoProvider.submitVideoTask({
          model: job.model,
          mode: seg.mode,
          prompt: segPrompt,
          negativePrompt: job.negativePrompt || undefined,
          firstFrameUrl: segFirstFrame,
          middleFrameUrls: segMiddleFrames,
          lastFrameUrl: segLastFrame,
          secondImageUrl: ctxMedia.secondImageUrl || ctxMedia.lastFrameUrl,
          referImageUrls: ctxMedia.referImageUrls,
          effectScene: seg.effectScene,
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

      if (newlySubmittedIds.length === 0 && stillQueued === 0) {
        await this.db.updateJob(jobId, {
          status: "failed",
          progressPct: 100,
          errorCode: "KLING_SUBMIT_FAILED",
          errorMessage: lastErrorMessage || "Kling rejected video submission.",
          completedAt: new Date().toISOString(),
        });
        return;
      }

      await this.db.updateJob(jobId, {
        status: "processing",
        progressPct: 30,
        providerTaskIds: [...job.providerTaskIds, ...newlySubmittedIds],
        nextPollAt: new Date(Date.now() + this.ctx.env.jobPollIntervalMs).toISOString(),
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

    if (job.status === "queued" && (job.jobType === "video_i2v" || job.jobType === "video_t2v")) {
      await this.submitVideoJob(jobId);
      return;
    }

    if (
      (job.status === "validating" || job.status === "submitting") &&
      (job.jobType === "video_i2v" || job.jobType === "video_t2v") &&
      job.providerTaskIds.length === 0
    ) {
      const updatedMs = Date.parse(job.updatedAt);
      const ageMs = Number.isFinite(updatedMs) ? Date.now() - updatedMs : 40_000;
      if (ageMs >= 32_000) {
        const staleBeforeIso = new Date(Date.now() - 31_000).toISOString();
        const reclaimed = await this.db.reclaimStaleJobForProcessing(
          jobId,
          staleBeforeIso,
          "validating"
        );
        if (reclaimed) {
          await this.submitVideoJob(jobId, { alreadyClaimed: true });
        }
      }
      return;
    }

    if (job.status !== "processing" && job.status !== "downloading") return;
    if (!forcePoll && job.nextPollAt && Date.parse(job.nextPollAt) > Date.now()) {
      return;
    }

    let completedItems = 0;
    let activeItems = 0;

    for (const item of items) {
      if (item.status === "completed") {
        completedItems += 1;
        continue;
      }
      if (item.status === "failed" || item.status === "cancelled") {
        continue;
      }
      if (!item.providerTaskId) {
        continue;
      }

      const segPlan = this.getPlannedSegmentForItem(job, item);

      try {
        const res = await this.videoProvider.queryVideoTask(
          segPlan.mode,
          item.providerTaskId
        );
        if (res.status === "completed" && res.videoUrl) {
          await this.db.updateJob(jobId, { status: "downloading", progressPct: 80 });
          const freshForStore = await this.db.getJobById(jobId);
          const outcome = await this.downloadAndStoreVideoItem(
            freshForStore?.job ?? job,
            item,
            res.videoUrl,
            res.durationSeconds
          );
          if (outcome.completed) {
            completedItems += 1;
          } else {
            activeItems += 1;
          }
        } else if (res.status === "failed") {
          await this.db.updateJobItem(item.id, {
            status: "failed",
            errorMessage: res.errorMessage ?? "Kling task failed",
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
    const remainingQueued =
      afterPoll?.items.filter((i) => i.status === "queued" && !i.providerTaskId) ?? [];
    let allTaskIds = afterPoll?.job.providerTaskIds ?? job.providerTaskIds;

    if (afterPoll && remainingQueued.length > 0 && activeItems < 2) {
      const nextBatch = await this.submitNextQueuedVideoItems(
        afterPoll.job,
        afterPoll.items,
        2
      );
      if (nextBatch.newlySubmittedIds.length > 0) {
        activeItems += nextBatch.newlySubmittedIds.length;
        allTaskIds = [...allTaskIds, ...nextBatch.newlySubmittedIds];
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

    if (activeItems > 0) {
      await this.db.updateJob(jobId, {
        status: "processing",
        providerTaskIds: allTaskIds,
        progressPct: Math.min(78, 30 + Math.round((completedItems / items.length) * 48)),
        nextPollAt: new Date(Date.now() + this.ctx.env.jobPollIntervalMs).toISOString(),
      });
      return;
    }

    if (completedItems === 0) {
      const fresh = await this.db.getJobById(jobId);
      await this.db.updateJob(jobId, {
        status: "failed",
        progressPct: 100,
        errorCode: "KLING_RENDER_FAILED",
        errorMessage:
          fresh?.items.find((i) => i.errorMessage)?.errorMessage ??
          "All Kling video tasks failed.",
        nextPollAt: null,
        completedAt: new Date().toISOString(),
      });
      return;
    }

    // Stitch multi-segment variations losslessly into single full-duration MP4 files (15s..60s)
    const preComplete = await this.db.getJobById(jobId);
    const currentJob = preComplete?.job ?? job;
    const currentItems = preComplete?.items ?? items;
    const mergedVariations = await this.mergeCompletedVariationSegments(
      currentJob,
      currentItems
    );

    const cap = getVideoModelCapability(currentJob.model);
    const totalRenderedSeconds = currentItems
      .filter((i) => i.status === "completed")
      .reduce((sum, i) => sum + (i.durationSeconds ?? 5), 0);

    await this.db.updateJob(jobId, {
      status: "completed",
      progressPct: 100,
      actualResolution: currentJob.requestedResolution,
      options: {
        ...currentJob.options,
        mergeAttempted: true,
        ...(mergedVariations.length > 0 ? { mergedVariations } : {}),
      },
      actualCostUsd: estimateVideoJobCostUsd(
        cap.id,
        currentJob.requestedResolution as VideoResolution,
        Math.max(5, totalRenderedSeconds),
        1
      ),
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
      const sorted = [...varItems].sort((a, b) => a.itemIndex - b.itemIndex);
      if (sorted.length < 2) continue;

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
          if (!obj) {
            allLoaded = false;
            break;
          }
          segmentBuffers.push(await readStreamToBytes(obj.body));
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
  ): Promise<{ completed: boolean }> {
    await this.db.updateJobItem(item.id, {
      status: "downloading",
      providerResultUrl: videoUrl,
    });

    const res = await ssrfSafeFetch(
      videoUrl,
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
      throw new Error(`Failed to download Kling video (${res.status})`);
    }
    const rawBytes = new Uint8Array(await res.arrayBuffer());
    let mimeType = "video/mp4";
    try {
      mimeType = parseVideoMagicBytes(rawBytes).mimeType;
    } catch {
      // fallback if header variant differs
      const headerCt = res.headers.get("content-type");
      if (headerCt?.includes("webm")) mimeType = "video/webm";
    }

    const segPlan = this.getPlannedSegmentForItem(job, item);
    let finalBytes = mimeType === "video/mp4" ? faststartMp4(rawBytes) : rawBytes;
    let mp4Info = mimeType === "video/mp4" ? inspectMp4Buffer(finalBytes) : null;

    const part1Map =
      job.options.part1ByItemIndex &&
      typeof job.options.part1ByItemIndex === "object"
        ? ({ ...(job.options.part1ByItemIndex as Record<string, { storageKey: string; durationSeconds: number }>) })
        : {};
    const existingPart1 = part1Map[String(item.itemIndex)];

    // 1. If this item already had a first-pass clip that fell short (e.g. 10s instead of 15s), stitch part1 + part2 into one full MP4!
    if (existingPart1 && mimeType === "video/mp4") {
      try {
        const p1Obj = await this.storage.getObject(existingPart1.storageKey);
        if (p1Obj) {
          const p1Bytes = await readStreamToBytes(p1Obj.body);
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
      // 2. Auto Top-Up Guard: if Kling returned a shorter clip (e.g. 10s when 15s was requested), automatically render & stitch the remaining seconds!
      !existingPart1 &&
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

        const followUp = await this.videoProvider.submitVideoTask({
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
  }

  async handleKlingWebhook(payload: unknown): Promise<{ handled: boolean; jobId?: string }> {
    const parsed = this.videoProvider.parseWebhookPayload(payload);
    if (!parsed) return { handled: false };
    const found = await this.db.getJobByProviderTaskId(parsed.taskId);
    if (!found) return { handled: false };

    const { job, items } = found;
    const item = items.find((i) => i.providerTaskId === parsed.taskId);
    if (!item || item.status === "completed" || item.status === "cancelled") {
      return { handled: true, jobId: job.id };
    }

    if (parsed.status === "completed" && parsed.videoUrl) {
      await this.downloadAndStoreVideoItem(job, item, parsed.videoUrl, parsed.durationSeconds);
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
