import {
  estimateImageJobCostUsd,
  estimateVideoJobCostUsd,
  getVideoModelCapability,
  validateImageJobCapabilities,
  validateVideoJobCapabilities,
  type ImageAspectRatio,
  type ImageResolution,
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
import type { RuntimeContext } from "@/lib/platform/env";
import { GeminiImageProvider } from "@/lib/providers/image/gemini-image-provider";
import type { ImageProvider, ImageReferencePayload } from "@/lib/providers/image/types";
import { KlingVideoProvider } from "@/lib/providers/video/kling-video-provider";
import type { VideoProvider } from "@/lib/providers/video/types";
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
  lastFrameAssetId?: string;
  aspectRatio: VideoAspectRatio;
  resolution: VideoResolution;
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
    if (input.mode === "image2video") {
      if (!input.firstFrameAssetId) {
        throw new Error("First frame image is required for Image-to-Video mode.");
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

    const capCheck = validateVideoJobCapabilities({
      model: input.model,
      mode: input.mode,
      aspectRatio: input.aspectRatio,
      resolution: input.resolution,
      durationSeconds: input.durationSeconds,
      outputCount: input.outputCount,
      maxVideoCountLimit: this.ctx.env.maxVideoCount,
      nativeAudio: input.nativeAudio,
      multiShot: input.multiShot,
      hasTailFrame: Boolean(input.lastFrameAssetId),
      firstFrameAspectRatio,
    });
    if (!capCheck.ok) {
      throw new Error(capCheck.errors.join("; "));
    }

    const jobId = crypto.randomUUID();
    const estimatedCostUsd = estimateVideoJobCostUsd(
      input.model,
      input.resolution,
      input.durationSeconds,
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
        durationSeconds: input.durationSeconds,
        providerResultUrl: null,
        errorMessage: null,
      }));

    const created = await this.db.createJob(
      {
        id: jobId,
        userId: input.userId,
        jobType: input.mode === "image2video" ? "video_i2v" : "video_t2v",
        provider: this.videoProvider.name,
        model: input.model,
        idempotencyKey: input.idempotencyKey ?? null,
        structuredPrompt: {
          mode: input.mode,
          aspectRatio: input.aspectRatio,
          resolution: input.resolution,
          durationSeconds: input.durationSeconds,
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
          ...(input.lastFrameAssetId
            ? [{ role: "last_frame", assetId: input.lastFrameAssetId }]
            : []),
        ],
        options: {
          mode: input.mode,
          durationSeconds: input.durationSeconds,
          firstFrameAssetId: input.firstFrameAssetId ?? null,
          lastFrameAssetId: input.lastFrameAssetId ?? null,
          nativeAudio: Boolean(input.nativeAudio),
          multiShot: Boolean(input.multiShot),
          cameraControl: input.cameraControl ?? undefined,
          motionSpeed: input.motionSpeed ?? "normal",
          qualityMode: input.qualityMode ?? (input.resolution === "720p" ? "std" : "pro"),
          cfgScale: input.cfgScale,
          ...(input.options ?? {}),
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
      const mode: VideoMode =
        job.jobType === "video_i2v" ? "image2video" : "text2video";
      let firstFrameUrl: string | undefined;
      let lastFrameUrl: string | undefined;

      if (mode === "image2video") {
        const firstId = String(job.options.firstFrameAssetId ?? "");
        const firstAsset = await this.db.getUserAssetById(firstId, job.userId);
        if (!firstAsset) {
          throw new Error("First frame asset missing during validation.");
        }
        firstFrameUrl = await this.resolveFrameInputForKling(
          firstAsset.storageKey,
          firstAsset.mimeType
        );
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

      await this.db.updateJob(jobId, { status: "submitting", progressPct: 18 });

      let callbackUrl: string | undefined;
      if (
        this.ctx.env.appUrl.startsWith("https://") &&
        !this.ctx.env.appUrl.includes("localhost")
      ) {
        const hookToken = await signPayloadToken(
          {
            purpose: "kling_webhook",
            jobId,
            exp: Math.floor(Date.now() / 1000) + 86400,
          },
          this.ctx.env.authSecret
        );
        callbackUrl = `${this.ctx.env.appUrl}/api/webhooks/kling?token=${encodeURIComponent(hookToken)}`;
      }

      const taskIds: string[] = [];
      let submitErrors = 0;
      let lastErrorMessage = "";

      for (const item of items) {
        try {
          const submitted = await this.videoProvider.submitVideoTask({
            model: job.model,
            mode,
            prompt: job.promptText,
            negativePrompt: job.negativePrompt || undefined,
            firstFrameUrl,
            lastFrameUrl,
            aspectRatio: job.aspectRatio as VideoAspectRatio,
            resolution: job.requestedResolution as VideoResolution,
            durationSeconds: Number(
              job.options.durationSeconds ?? item.durationSeconds ?? 5
            ) as VideoDuration,
            nativeAudio: Boolean(job.options.nativeAudio),
            multiShot: Boolean(job.options.multiShot),
            cameraControl: job.options.cameraControl
              ? String(job.options.cameraControl)
              : undefined,
            qualityMode:
              job.options.qualityMode === "std" ? "std" : "pro",
            cfgScale:
              typeof job.options.cfgScale === "number"
                ? job.options.cfgScale
                : undefined,
            callbackUrl,
          });
          taskIds.push(submitted.taskId);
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

      if (taskIds.length === 0) {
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
        progressPct: 35,
        providerTaskIds: taskIds,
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

    const mode: VideoMode =
      job.jobType === "video_i2v" ? "image2video" : "text2video";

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

      try {
        const res = await this.videoProvider.queryVideoTask(mode, item.providerTaskId);
        if (res.status === "completed" && res.videoUrl) {
          await this.db.updateJob(jobId, { status: "downloading", progressPct: 80 });
          await this.downloadAndStoreVideoItem(job, item, res.videoUrl, res.durationSeconds);
          completedItems += 1;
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

    if (activeItems > 0) {
      await this.db.updateJob(jobId, {
        status: "processing",
        progressPct: Math.min(75, 35 + Math.round((completedItems / items.length) * 40)),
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

    const cap = getVideoModelCapability(job.model);
    const dur = Number(job.options.durationSeconds ?? 5);
    await this.db.updateJob(jobId, {
      status: "completed",
      progressPct: 100,
      actualResolution: job.requestedResolution,
      actualCostUsd: estimateVideoJobCostUsd(
        cap.id,
        job.requestedResolution as VideoResolution,
        dur,
        completedItems
      ),
      nextPollAt: null,
      completedAt: new Date().toISOString(),
    });
  }

  private async downloadAndStoreVideoItem(
    job: GenerationJobRecord,
    item: GenerationJobItemRecord,
    videoUrl: string,
    durationSeconds?: number
  ): Promise<void> {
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
    const bytes = new Uint8Array(await res.arrayBuffer());
    let mimeType = "video/mp4";
    try {
      mimeType = parseVideoMagicBytes(bytes).mimeType;
    } catch {
      // fallback if header variant differs
      const headerCt = res.headers.get("content-type");
      if (headerCt?.includes("webm")) mimeType = "video/webm";
    }

    const ext = mimeType === "video/webm" ? "webm" : "mp4";
    const assetId = crypto.randomUUID();
    const storageKey = `generated/${job.userId}/videos/${job.id}/${item.itemIndex + 1}.${ext}`;

    await this.storage.putObject({
      key: storageKey,
      body: bytes,
      contentType: mimeType,
    });

    await this.db.createUserAsset({
      id: assetId,
      userId: job.userId,
      assetKind: "generated_video",
      label: `${job.model} Video #${item.itemIndex + 1}`,
      mimeType,
      storageKey,
      width: null,
      height: null,
      sizeBytes: bytes.byteLength,
      sha256: null,
      metadata: {
        jobId: job.id,
        model: job.model,
        aspectRatio: job.aspectRatio,
        resolution: job.requestedResolution,
        durationSeconds: durationSeconds ?? item.durationSeconds ?? 5,
      },
    });

    await this.db.updateJobItem(item.id, {
      status: "completed",
      outputAssetId: assetId,
      mimeType,
      durationSeconds: durationSeconds ?? item.durationSeconds ?? 5,
      providerResultUrl: videoUrl,
    });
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
