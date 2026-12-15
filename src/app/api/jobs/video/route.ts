import { NextResponse } from "next/server";
import { z } from "zod";
import { apiError, parseJsonBody, withAuth } from "@/lib/api/http";
import type { VideoDuration } from "@/lib/capabilities/matrix";
import { JobService } from "@/lib/jobs/job-service";
import { scheduleBackground } from "@/lib/platform/env";
import { checkRateLimit } from "@/lib/security/rate-limit";

const CreateVideoJobSchema = z.object({
  idempotencyKey: z.string().min(4).max(120).optional(),
  mode: z.enum(["image2video", "text2video"]).default("image2video"),
  model: z.string().min(1).optional(),
  prompt: z.string().min(3).max(2500),
  negativePrompt: z.string().max(1000).optional(),
  firstFrameAssetId: z.string().optional(),
  lastFrameAssetId: z.string().optional(),
  aspectRatio: z
    .enum(["9:16", "16:9", "1:1", "4:3", "3:4", "21:9"])
    .default("9:16"),
  resolution: z.enum(["720p", "1080p", "4k"]).default("1080p"),
  durationSeconds: z
    .union([
      z.literal(5),
      z.literal(10),
      z.literal(15),
      z.literal(20),
      z.literal(30),
    ])
    .default(5),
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
});

export async function POST(req: Request) {
  const authRes = await withAuth(req);
  if (!authRes.ok) return authRes.response;
  const { ctx, db, storage, user } = authRes.value;

  const rl = await checkRateLimit(db, "jobs_video", user.id, 10, 60_000);
  if (!rl.allowed) {
    return apiError("Video generation rate limit exceeded. Please wait a minute.", 429);
  }

  const hasKling = Boolean(
    ctx.env.klingApiKey || (ctx.env.klingAccessKey && ctx.env.klingSecretKey)
  );
  if (!hasKling) {
    return apiError(
      "KLING_API_KEY (or KLING_ACCESS_KEY + KLING_SECRET_KEY) is not configured in server ENV.",
      503
    );
  }

  const parsed = await parseJsonBody(req, CreateVideoJobSchema);
  if (!parsed.ok) return parsed.response;

  const data = parsed.data;
  const model = data.model || ctx.env.klingVideoModel;

  const enrichedPrompt = [
    data.prompt.trim(),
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
      lastFrameAssetId: data.lastFrameAssetId,
      aspectRatio: data.aspectRatio,
      resolution: data.resolution,
      durationSeconds: data.durationSeconds as VideoDuration,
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

    if (!created.deduplicated) {
      await scheduleBackground(service.submitVideoJob(created.job.id));
    }

    return NextResponse.json(
      {
        job: created.job,
        items: created.items,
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
