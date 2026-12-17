import { NextResponse } from "next/server";
import { apiError, withAuth } from "@/lib/api/http";
import {
  getImageModelCapability,
  getVideoModelCapability,
  type VideoMode,
} from "@/lib/capabilities/matrix";
import { JobService } from "@/lib/jobs/job-service";
import {
  extractInlineAssetDataUrl,
  isZeroDbEphemeralServerless,
  toRelativeBrowserMediaUrl,
} from "@/lib/media/serverless-inline";
import { scheduleBackground } from "@/lib/platform/env";

export const maxDuration = 60;

export async function POST(
  req: Request,
  context: { params: Promise<{ id: string }> }
) {
  const authRes = await withAuth(req);
  if (!authRes.ok) return authRes.response;
  const { ctx, db, storage, user } = authRes.value;
  const { id } = await context.params;
  const url = new URL(req.url);
  const forceClone = url.searchParams.get("clone") === "1";

  const found = await db.getJobById(id, user.id);
  if (!found) return apiError("Job not found", 404);

  const isImage = found.job.jobType === "image" || found.job.jobType === "image_series";
  const effectiveProvider = isImage
    ? getImageModelCapability(found.job.model).provider
    : getVideoModelCapability(found.job.model).provider;

  if (effectiveProvider === "gemini" && !ctx.env.geminiApiKey) {
    return apiError("GEMINI_API_KEY is not configured on the server.", 503);
  }
  if (effectiveProvider === "kling" && !ctx.env.klingApiKey) {
    return apiError("KLING_API_KEY is not configured on the server.", 503);
  }

  const svc = new JobService(ctx, db, storage);

  // Explicit clone mode (only when ?clone=1 is requested on a completed job)
  if (forceClone && found.job.status === "completed") {
    if (isImage) {
      const created = await svc.createImageJob({
        userId: user.id,
        jobType: found.job.jobType as "image" | "image_series",
        model: found.job.model,
        structuredPrompt: found.job.structuredPrompt,
        promptText: found.job.promptText,
        negativePrompt: found.job.negativePrompt,
        references: found.job.referenceAssets.map((r) => ({
          ref: String(r.ref ?? ""),
          role: String(r.role ?? "reference"),
          inlineInstruction:
            typeof r.inlineInstruction === "string" ? r.inlineInstruction : undefined,
        })),
        aspectRatio: found.job.aspectRatio as "9:16",
        resolution: found.job.requestedResolution as "2K",
        outputCount: found.job.outputCount,
        options: found.job.options,
      });
      const runSync = isZeroDbEphemeralServerless(ctx);
      if (runSync) {
        await svc.processImageJob(created.job.id);
        const latest = (await db.getJobById(created.job.id, user.id)) ?? created;
        const enrichedItems = await Promise.all(
          latest.items.map(async (it) => {
            let signedUrl: string | null = null;
            if (it.outputAssetId) {
              const asset = await db.getUserAssetById(it.outputAssetId, user.id);
              if (asset) {
                signedUrl =
                  extractInlineAssetDataUrl(asset) ??
                  toRelativeBrowserMediaUrl(
                    await storage.getSignedReadUrl(asset.storageKey, 3600)
                  );
              }
            }
            return { ...it, signedUrl };
          })
        );
        return NextResponse.json(
          { job: latest.job, items: enrichedItems, deduplicated: false, cloned: true },
          { status: 200 }
        );
      }
      await scheduleBackground(() => svc.processImageJob(created.job.id));
      return NextResponse.json(
        { job: created.job, items: created.items, deduplicated: false, cloned: true },
        { status: 202 }
      );
    }

    const opts = found.job.options ?? {};
    const savedMode = (opts.mode as VideoMode | undefined) ??
      (found.job.jobType === "video_t2v" ? "text2video" : "image2video");
    const requestedVariations =
      typeof opts.requestedVariations === "number" && opts.requestedVariations >= 1
        ? opts.requestedVariations
        : 1;

    const created = await svc.createVideoJob({
      userId: user.id,
      mode: savedMode,
      model: found.job.model,
      prompt: found.job.promptText,
      negativePrompt: found.job.negativePrompt,
      firstFrameAssetId: opts.firstFrameAssetId ? String(opts.firstFrameAssetId) : undefined,
      middleFrameAssetIds: Array.isArray(opts.middleFrameAssetIds)
        ? opts.middleFrameAssetIds.map(String)
        : undefined,
      lastFrameAssetId: opts.lastFrameAssetId ? String(opts.lastFrameAssetId) : undefined,
      secondImageAssetId: opts.secondImageAssetId
        ? String(opts.secondImageAssetId)
        : undefined,
      allowSelfPairDualEffect: Boolean(opts.allowSelfPairDualEffect),
      omniReferRefs: Array.isArray(opts.omniReferRefs)
        ? (opts.omniReferRefs as Array<{ ref: string; roleLabel?: string }>)
        : undefined,
      effectScenes: Array.isArray(opts.effectScenes)
        ? opts.effectScenes.map(String)
        : undefined,
      combineEffectsWithModel: Boolean(opts.combineEffectsWithModel),
      aspectRatio: found.job.aspectRatio as "9:16",
      resolution: found.job.requestedResolution as "1080p",
      dynamicRange: opts.dynamicRange === "hdr" ? "hdr" : "sdr",
      durationSeconds: Number(opts.durationSeconds ?? 5),
      outputCount: requestedVariations,
      nativeAudio: Boolean(opts.nativeAudio),
      multiShot: Boolean(opts.multiShot),
      cameraControl: opts.cameraControl ? String(opts.cameraControl) : undefined,
      options: opts,
    });
    await scheduleBackground(() => svc.submitVideoJob(created.job.id));
    return NextResponse.json(
      { job: created.job, items: created.items, deduplicated: false, cloned: true },
      { status: 202 }
    );
  }

  // Default: Idempotent in-place retry of ONLY failed/incomplete items (never creates duplicate tasks)
  try {
    const retried = await svc.retryJob(id, user.id);
    if (!retried.deduplicated) {
      if (isImage) {
        await scheduleBackground(() => svc.processImageJob(retried.job.id));
      } else if (retried.job.status === "processing") {
        await scheduleBackground(() => svc.advanceVideoJobIfDue(retried.job.id, true));
      } else {
        await scheduleBackground(() => svc.submitVideoJob(retried.job.id));
      }
    }
    return NextResponse.json(retried, { status: 202 });
  } catch (err) {
    return apiError(err instanceof Error ? err.message : "Retry failed", 400);
  }
}
