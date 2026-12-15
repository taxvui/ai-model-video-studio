import { NextResponse } from "next/server";
import { z } from "zod";
import { apiError, withAuth } from "@/lib/api/http";
import type { JobStatus, JobType } from "@/lib/db/types";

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
  const { db, storage, user } = authRes.value;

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

  const enriched = await Promise.all(
    pageResult.items.map(async (job) => {
      const full = await db.getJobById(job.id, user.id);
      const items = await Promise.all(
        (full?.items ?? []).map(async (item) => {
          let signedUrl: string | null = null;
          if (item.outputAssetId) {
            const asset = await db.getUserAssetById(item.outputAssetId, user.id);
            if (asset) {
              signedUrl = await storage.getSignedReadUrl(asset.storageKey, 3600);
            }
          }
          return { ...item, signedUrl };
        })
      );
      return { ...job, items };
    })
  );

  return NextResponse.json({
    ...pageResult,
    items: enriched,
  });
}
