import { NextResponse } from "next/server";
import { apiError, withAuth } from "@/lib/api/http";
import { JobService } from "@/lib/jobs/job-service";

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
  }

  const latest = await db.getJobById(id, user.id);
  if (!latest) return apiError("Job not found", 404);

  const items = await Promise.all(
    latest.items.map(async (item) => {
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

  return NextResponse.json({ job: latest.job, items });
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
