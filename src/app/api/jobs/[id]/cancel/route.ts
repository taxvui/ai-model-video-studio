import { NextResponse } from "next/server";
import { apiError, withAuth } from "@/lib/api/http";
import { JobService } from "@/lib/jobs/job-service";

export async function POST(
  req: Request,
  context: { params: Promise<{ id: string }> }
) {
  const authRes = await withAuth(req);
  if (!authRes.ok) return authRes.response;
  const { ctx, db, storage, user } = authRes.value;
  const { id } = await context.params;

  const svc = new JobService(ctx, db, storage);
  const cancelled = await svc.cancelJob(id, user.id);
  if (!cancelled) {
    return apiError("Job cannot be cancelled (not found or already finished)", 400);
  }
  return NextResponse.json({ ok: true });
}
