import { NextResponse } from "next/server";
import { z } from "zod";
import { apiError, parseJsonBody, withAuth } from "@/lib/api/http";
import {
  clampTotalVideoDuration,
  getVideoModelCapability,
  type VideoAspectRatio,
  type VideoResolution,
} from "@/lib/capabilities/matrix";
import { JobService } from "@/lib/jobs/job-service";
import {
  InlineAssetPayloadSchema,
  isZeroDbEphemeralServerless,
  rehydrateInlineAssetsIfMissing,
} from "@/lib/media/serverless-inline";
import { scheduleBackground } from "@/lib/platform/env";
import { describeKlingCameraMovement } from "@/lib/providers/video/kling-video-provider";
import { checkRateLimit } from "@/lib/security/rate-limit";

const CreateVideoJobSchema = z.object({
  idempotencyKey: z.string().min(4).max(120).optional(),
  mode: z
    .enum(["image2video", "omni", "motion_control", "text2video", "effects"])
    .default("image2video"),
  model: z.string().min(1).optional(),
  prompt: z.string().max(12000).default(""),
  negativePrompt: z.string().max(1500).optional(),
  firstFrameAssetId: z.string().optional(),
  characterReferenceRef: z.string().max(240).optional(),
  middleFrameAssetIds: z.array(z.string()).max(8).optional(),
  lastFrameAssetId: z.string().optional(),
  secondImageAssetId: z.string().optional(),
  allowSelfPairDualEffect: z.boolean().default(false),
  motionSocialVideoId: z.string().max(240).optional(),
  motionVideoUrl: z.string().url().max(4096).optional(),
  characterOrientation: z.enum(["video", "image"]).default("video"),
  keepOriginalSound: z.boolean().default(true),
  omniReferRefs: z
    .array(
      z.object({
        ref: z.string().min(1).max(200),
        roleLabel: z.string().max(160).optional(),
      })
    )
    .max(8)
    .optional(),
  effectScenes: z.array(z.string().min(1).max(120)).max(12).optional(),
  combineEffectsWithModel: z.boolean().default(false),
  aspectRatio: z
    .enum(["9:16", "16:9", "1:1", "4:3", "3:4", "21:9"])
    .default("9:16"),
  resolution: z.enum(["480p", "720p", "1080p", "4k"]).default("1080p"),
  dynamicRange: z.enum(["sdr", "hdr"]).default("sdr"),
  durationSeconds: z.number().int().min(3).max(60).default(10),
  outputCount: z.number().int().min(1).max(4).default(1),
  nativeAudio: z.boolean().default(false),
  multiShot: z.boolean().default(false),
  cameraControl: z.string().max(120).optional(),
  motionSpeed: z.enum(["slow", "normal", "dynamic"]).default("normal"),
  qualityMode: z.enum(["std", "pro"]).optional(),
  audioPrompt: z.string().max(500).optional(),
  modelMotion: z.string().max(300).optional(),
  expression: z.string().max(200).optional(),
  productInteraction: z.string().max(300).optional(),
  filmingStyle: z.string().max(200).optional(),
  inlineAssets: z.record(z.string(), InlineAssetPayloadSchema).optional(),
});

export const maxDuration = 60;

export async function POST(req: Request) {
  const authRes = await withAuth(req, { requireStorage: true });
  if (!authRes.ok) return authRes.response;
  const { ctx, db, storage, user } = authRes.value;

  const rl = await checkRateLimit(db, "jobs_video", user.id, 12, 60_000);
  if (!rl.allowed) {
    return apiError("Video generation rate limit exceeded. Please wait a minute.", 429);
  }

  const parsed = await parseJsonBody(req, CreateVideoJobSchema);
  if (!parsed.ok) return parsed.response;

  const data = parsed.data;
  const model = data.model || ctx.env.klingVideoModel;
  const cap = getVideoModelCapability(model);

  if (cap.provider === "gemini") {
    if (!ctx.env.geminiApiKey) {
      return apiError(
        "GEMINI_API_KEY is not configured in server ENV. Set GEMINI_API_KEY to generate videos with Google Gemini Omni or Veo.",
        503
      );
    }
  } else if (!ctx.env.klingApiKey) {
    return apiError("KLING_API_KEY is not configured in server ENV.", 503);
  }

  if (
    data.mode !== "effects" &&
    data.mode !== "motion_control" &&
    data.prompt.trim().length < 3
  ) {
    return apiError("Prompt must be at least 3 characters.", 400);
  }

  if (data.inlineAssets) {
    await rehydrateInlineAssetsIfMissing({
      db,
      storage,
      userId: user.id,
      inlineAssets: data.inlineAssets,
      maxUploadSizeMb: ctx.env.maxUploadSizeMb,
    });
  }
  const safeDuration = clampTotalVideoDuration(
    data.durationSeconds,
    model,
    data.mode,
    data.effectScenes?.length || 1
  );
  const safeAspectRatio: VideoAspectRatio = cap.supportedAspectRatios.includes(
    data.aspectRatio
  )
    ? data.aspectRatio
    : cap.supportedAspectRatios[0];
  const safeResolution: VideoResolution = cap.supportedResolutions.includes(
    data.resolution
  )
    ? data.resolution
    : cap.supportedResolutions[cap.supportedResolutions.length - 1];

  const cameraCue = describeKlingCameraMovement(data.cameraControl);
  const defaultPromptByMode =
    data.mode === "motion_control"
      ? "The character from the reference image performs the exact motion, choreography, and camera framing of the reference video while maintaining tall realistic adult proportions, facial identity, and exact outfit."
      : "Commercial video effect showcase.";
  const enrichedPrompt = [
    data.prompt.trim() || defaultPromptByMode,
    cameraCue,
    data.modelMotion ? `Subject motion: ${data.modelMotion.trim()}.` : "",
    data.expression ? `Facial expression: ${data.expression.trim()}.` : "",
    data.productInteraction
      ? `Product interaction: ${data.productInteraction.trim()}.`
      : "",
    data.filmingStyle ? `Cinematography style: ${data.filmingStyle.trim()}.` : "",
    data.audioPrompt ? `Audio/soundscape: ${data.audioPrompt.trim()}.` : "",
  ]
    .filter(Boolean)
    .join(" ");

  const service = new JobService(ctx, db, storage);
  try {
    const created = await service.createVideoJob({
      userId: user.id,
      mode: data.mode,
      model,
      idempotencyKey: data.idempotencyKey,
      prompt: enrichedPrompt,
      negativePrompt: data.negativePrompt,
      firstFrameAssetId: data.firstFrameAssetId,
      characterReferenceRef: data.characterReferenceRef,
      middleFrameAssetIds: data.middleFrameAssetIds,
      lastFrameAssetId: data.lastFrameAssetId,
      secondImageAssetId: data.secondImageAssetId,
      allowSelfPairDualEffect: data.allowSelfPairDualEffect,
      motionSocialVideoId: data.motionSocialVideoId,
      motionVideoUrl: data.motionVideoUrl,
      characterOrientation: data.characterOrientation,
      keepOriginalSound: data.keepOriginalSound,
      omniReferRefs: data.omniReferRefs,
      effectScenes: data.effectScenes,
      combineEffectsWithModel: data.combineEffectsWithModel,
      aspectRatio: safeAspectRatio,
      resolution: safeResolution,
      dynamicRange: data.dynamicRange,
      durationSeconds: safeDuration,
      outputCount: data.outputCount,
      nativeAudio: data.nativeAudio,
      multiShot: data.multiShot,
      cameraControl: data.cameraControl,
      motionSpeed: data.motionSpeed,
      qualityMode: data.qualityMode,
      options: {
        audioPrompt: data.audioPrompt ?? "",
        modelMotion: data.modelMotion ?? "",
        expression: data.expression ?? "",
        productInteraction: data.productInteraction ?? "",
        filmingStyle: data.filmingStyle ?? "",
      },
    });

    const submitSync = isZeroDbEphemeralServerless(ctx);
    if (!created.deduplicated) {
      if (submitSync) {
        await service.submitVideoJob(created.job.id);
      } else {
        await scheduleBackground(() => service.submitVideoJob(created.job.id));
      }
    }

    const finalState = submitSync
      ? ((await db.getJobById(created.job.id, user.id)) ?? created)
      : created;

    return NextResponse.json(
      {
        job: finalState.job,
        items: finalState.items,
        deduplicated: created.deduplicated,
        warnings: created.warnings,
      },
      { status: 202 }
    );
  } catch (err) {
    return apiError(
      err instanceof Error ? err.message : "Failed to create video job",
      400
    );
  }
}
