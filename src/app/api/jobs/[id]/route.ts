import { NextResponse } from "next/server";
import { apiError, withAuth } from "@/lib/api/http";
import { JobService } from "@/lib/jobs/job-service";
import {
  extractInlineAssetDataUrl,
  isZeroDbEphemeralServerless,
  toRelativeBrowserMediaUrl,
} from "@/lib/media/serverless-inline";
import { isEphemeralServerlessEnvironment } from "@/lib/platform/env";

export const maxDuration = 60;

export async function GET(
  req: Request,
  context: { params: Promise<{ id: string }> }
) {
  const authRes = await withAuth(req);
  if (!authRes.ok) return authRes.response;
  const { ctx, db, storage, user } = authRes.value;
  const { id } = await context.params;

  const initial = await db.getJobById(id, user.id);
  if (!initial) return apiError("Job not found", 404);

  if (
    (initial.job.jobType === "image" || initial.job.jobType === "image_series") &&
    !["completed", "failed", "cancelled"].includes(initial.job.status)
  ) {
    const svc = new JobService(ctx, db, storage);
    await svc.advanceImageJobIfStale(id, 12_000);
  } else if (
    (initial.job.jobType === "video_i2v" || initial.job.jobType === "video_t2v") &&
    ["queued", "validating", "submitting", "processing", "downloading"].includes(
      initial.job.status
    )
  ) {
    const svc = new JobService(ctx, db, storage);
    await svc.advanceVideoJobIfDue(id, false);
  } else if (
    (initial.job.jobType === "video_i2v" || initial.job.jobType === "video_t2v") &&
    initial.job.status === "completed" &&
    initial.items.length >= 2 &&
    initial.job.options?.mergeAttempted !== true
  ) {
    const svc = new JobService(ctx, db, storage);
    await svc.ensureMergedVariationsOnce(id, user.id);
  }

  const latest = await db.getJobById(id, user.id);
  if (!latest) return apiError("Job not found", 404);

  const ephemeralLocalStorage =
    storage.name === "local-fs" && isEphemeralServerlessEnvironment();
  const preferInlineDataUrl = isZeroDbEphemeralServerless(ctx);

  const items = await Promise.all(
    latest.items.map(async (item) => {
      let signedUrl: string | null = null;
      if (item.outputAssetId) {
        const asset = await db.getUserAssetById(item.outputAssetId, user.id);
        if (asset) {
          const inlineDataUrl = extractInlineAssetDataUrl(asset);
          if (preferInlineDataUrl && inlineDataUrl) {
            signedUrl = inlineDataUrl;
          } else if (
            ephemeralLocalStorage &&
            item.providerResultUrl?.startsWith("https://")
          ) {
            const existsLocally = await storage.getObject(asset.storageKey);
            signedUrl = existsLocally
              ? toRelativeBrowserMediaUrl(
                  await storage.getSignedReadUrl(asset.storageKey, 3600)
                )
              : `/api/kling/media-proxy?url=${encodeURIComponent(item.providerResultUrl)}`;
          } else {
            signedUrl = toRelativeBrowserMediaUrl(
              await storage.getSignedReadUrl(asset.storageKey, 3600)
            );
          }
        }
      }
      if (!signedUrl && item.providerResultUrl?.startsWith("https://")) {
        signedUrl = `/api/kling/media-proxy?url=${encodeURIComponent(item.providerResultUrl)}`;
      }
      return { ...item, signedUrl };
    })
  );

  const rawMerged = Array.isArray(latest.job.options?.mergedVariations)
    ? (latest.job.options.mergedVariations as Array<{
        variationIndex: number;
        assetId: string;
        storageKey: string;
        durationSeconds: number;
        width: number | null;
        height: number | null;
      }>)
    : [];
  const mergedVideos = await Promise.all(
    rawMerged.map(async (mv) => ({
      variationIndex: mv.variationIndex,
      assetId: mv.assetId,
      durationSeconds: mv.durationSeconds,
      width: mv.width,
      height: mv.height,
      signedUrl:
        toRelativeBrowserMediaUrl(
          await storage.getSignedReadUrl(mv.storageKey, 3600)
        ) ?? "",
    }))
  );

  return NextResponse.json({ job: latest.job, items, mergedVideos });
}

export async function DELETE(
  req: Request,
  context: { params: Promise<{ id: string }> }
) {
  const authRes = await withAuth(req);
  if (!authRes.ok) return authRes.response;
  const { db, user } = authRes.value;
  const { id } = await context.params;

  const deleted = await db.deleteJobs([id], user.id);
  if (deleted === 0) return apiError("Job not found", 404);
  return NextResponse.json({ ok: true });
}
