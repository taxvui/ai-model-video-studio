import { NextResponse } from "next/server";
import { withAuth } from "@/lib/api/http";
import { listAllCapabilities } from "@/lib/capabilities/matrix";
import { JobService } from "@/lib/jobs/job-service";
import { getSafeDiagnosticStatus, scheduleBackground } from "@/lib/platform/env";

export async function GET(req: Request) {
  const authRes = await withAuth(req);
  if (!authRes.ok) return authRes.response;
  const { ctx, db, storage, user } = authRes.value;

  const [atlasSummary, jobsPage, characters, products, ideas] = await Promise.all([
    db.getAtlasSummary(),
    db.listJobs({ userId: user.id, page: 1, pageSize: 6 }),
    db.listCharacterProfiles(user.id),
    db.listProducts(user.id),
    db.listVideoIdeas(user.id, false),
  ]);

  const hasActiveRecentJob = jobsPage.items.some(
    (j) => !["completed", "failed", "cancelled"].includes(j.status)
  );
  if (hasActiveRecentJob) {
    await scheduleBackground(() =>
      new JobService(ctx, db, storage).tickDueJobs()
    );
  }

  return NextResponse.json({
    diagnostics: getSafeDiagnosticStatus(ctx),
    capabilities: listAllCapabilities(),
    atlasSummary,
    stats: {
      totalJobs: jobsPage.total,
      characterCount: characters.length,
      productCount: products.length,
      ideaCount: ideas.length,
    },
    recentJobs: jobsPage.items,
  });
}
