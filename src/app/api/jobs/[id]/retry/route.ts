import { NextResponse } from "next/server";
import { apiError, withAuth } from "@/lib/api/http";
import { JobService } from "@/lib/jobs/job-service";
import { scheduleBackground } from "@/lib/platform/env";

export async function POST(
  req: Request,
  context: { params: Promise<{ id: string }> }
) {
  const authRes = await withAuth(req);
  if (!authRes.ok) return authRes.response;
  const { ctx, db, storage, user } = authRes.value;
  const { id } = await context.params;

  const found = await db.getJobById(id, user.id);
  if (!found) return apiError("Job not found", 404);

  const svc = new JobService(ctx, db, storage);
  if (found.job.jobType === "image" || found.job.jobType === "image_series") {
    if (!ctx.env.geminiApiKey) {
      return apiError("GEMINI_API_KEY is not configured on the server.", 503);
    }
    const created = await svc.createImageJob({
      userId: user.id,
      jobType: found.job.jobType,
      model: found.job.model,
      structuredPrompt: found.job.structuredPrompt,
      promptText: found.job.promptText,
      negativePrompt: found.job.negativePrompt,
      references: found.job.referenceAssets.map((r) => ({
        ref: String(r.ref ?? ""),
        role: String(r.role ?? "reference"),
      })),
      aspectRatio: found.job.aspectRatio as "9:16",
      resolution: found.job.requestedResolution as "2K",
      outputCount: found.job.outputCount,
      options: found.job.options,
    });
    await scheduleBackground(svc.processImageJob(created.job.id));
    return NextResponse.json({ job: created.job, items: created.items }, { status: 202 });
  }

  const hasKling = Boolean(
    ctx.env.klingApiKey || (ctx.env.klingAccessKey && ctx.env.klingSecretKey)
  );
  if (!hasKling) {
    return apiError("KLING_API_KEY is not configured on the server.", 503);
  }

  const created = await svc.createVideoJob({
    userId: user.id,
    mode: found.job.jobType === "video_i2v" ? "image2video" : "text2video",
    model: found.job.model,
    prompt: found.job.promptText,
    negativePrompt: found.job.negativePrompt,
    firstFrameAssetId: found.job.options.firstFrameAssetId
      ? String(found.job.options.firstFrameAssetId)
      : undefined,
    lastFrameAssetId: found.job.options.lastFrameAssetId
      ? String(found.job.options.lastFrameAssetId)
      : undefined,
    aspectRatio: found.job.aspectRatio as "9:16",
    resolution: found.job.requestedResolution as "1080p",
    durationSeconds: Number(found.job.options.durationSeconds ?? 5) as 5,
    outputCount: found.job.outputCount,
    nativeAudio: Boolean(found.job.options.nativeAudio),
    multiShot: Boolean(found.job.options.multiShot),
    cameraControl: found.job.options.cameraControl
      ? String(found.job.options.cameraControl)
      : undefined,
    options: found.job.options,
  });
  await scheduleBackground(svc.submitVideoJob(created.job.id));
  return NextResponse.json({ job: created.job, items: created.items }, { status: 202 });
}
