import { NextResponse } from "next/server";
import { z } from "zod";
import { apiError, withAuth } from "@/lib/api/http";
import type { JobStatus, JobType } from "@/lib/db/types";
import { JobService } from "@/lib/jobs/job-service";
import {
  extractInlineAssetDataUrl,
  isZeroDbEphemeralServerless,
  toRelativeBrowserMediaUrl,
} from "@/lib/media/serverless-inline";
import {
  isEphemeralServerlessEnvironment,
  scheduleBackground,
} from "@/lib/platform/env";

const ListJobsQuerySchema = z.object({
  jobType: z.enum(["image", "image_series", "video_i2v", "video_t2v"]).optional(),
  model: z.string().max(80).optional(),
  status: z
    .enum([
      "queued",
      "validating",
      "submitting",
      "processing",
      "downloading",
      "completed",
      "failed",
      "cancelled",
    ])
    .optional(),
  dateFrom: z.string().max(40).optional(),
  dateTo: z.string().max(40).optional(),
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(50).default(15),
});

export async function GET(req: Request) {
  const authRes = await withAuth(req);
  if (!authRes.ok) return authRes.response;
  const { ctx, db, storage, user } = authRes.value;

  const url = new URL(req.url);
  const parsed = ListJobsQuerySchema.safeParse({
    jobType: url.searchParams.get("jobType") ?? undefined,
    model: url.searchParams.get("model") ?? undefined,
    status: url.searchParams.get("status") ?? undefined,
    dateFrom: url.searchParams.get("dateFrom") ?? undefined,
    dateTo: url.searchParams.get("dateTo") ?? undefined,
    page: url.searchParams.get("page") ?? 1,
    pageSize: url.searchParams.get("pageSize") ?? 15,
  });

  if (!parsed.success) {
    return apiError("Invalid job history query parameters", 400);
  }

  const pageResult = await db.listJobs({
    userId: user.id,
    jobType: parsed.data.jobType as JobType | undefined,
    model: parsed.data.model,
    status: parsed.data.status as JobStatus | undefined,
    dateFrom: parsed.data.dateFrom,
    dateTo: parsed.data.dateTo,
    page: parsed.data.page,
    pageSize: parsed.data.pageSize,
  });

  let lazyMergeBudget = 2;
  const enriched = await Promise.all(
    pageResult.items.map(async (job) => {
      let full = await db.getJobById(job.id, user.id);
      if (
        full &&
        lazyMergeBudget > 0 &&
        (full.job.jobType === "video_i2v" || full.job.jobType === "video_t2v") &&
        full.job.status === "completed" &&
        full.items.length >= 2 &&
        full.job.options?.mergeAttempted !== true
      ) {
        lazyMergeBudget -= 1;
        const svc = new JobService(ctx, db, storage);
        await svc.ensureMergedVariationsOnce(job.id, user.id);
        full = await db.getJobById(job.id, user.id);
      }

      const ephemeralLocalStorage =
        storage.name === "local-fs" && isEphemeralServerlessEnvironment();
      const preferInlineDataUrl = isZeroDbEphemeralServerless(ctx);

      const activeJob = full?.job ?? job;
      const items = await Promise.all(
        (full?.items ?? []).map(async (item) => {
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

      const rawMerged = Array.isArray(activeJob.options?.mergedVariations)
        ? (activeJob.options.mergedVariations as Array<{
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

      return { ...activeJob, items, mergedVideos };
    })
  );

  const hasActiveJobs = enriched.some(
    (j) => !["completed", "failed", "cancelled"].includes(j.status)
  );
  if (hasActiveJobs) {
    await scheduleBackground(() =>
      new JobService(ctx, db, storage).tickDueJobs()
    );
  }

  return NextResponse.json({
    ...pageResult,
    items: enriched,
  });
}
