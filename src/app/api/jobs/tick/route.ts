import { NextResponse } from "next/server";
import { apiError } from "@/lib/api/http";
import { getDatabaseProvider } from "@/lib/db";
import { JobService } from "@/lib/jobs/job-service";
import { getRuntimeContext } from "@/lib/platform/env";
import { authenticateRequest } from "@/lib/security/auth";
import { timingSafeEqualStrings } from "@/lib/security/crypto";
import { getStorageProvider } from "@/lib/storage";

export const maxDuration = 60;

async function runTick(req: Request) {
  const ctx = await getRuntimeContext();
  const db = await getDatabaseProvider(ctx);

  // Authorize either via CRON_SECRET bearer header or authenticated admin/creator session
  const authHeader = req.headers.get("authorization");
  let authorized = false;
  if (ctx.env.cronSecret && authHeader?.startsWith("Bearer ")) {
    const token = authHeader.slice("Bearer ".length).trim();
    authorized = await timingSafeEqualStrings(token, ctx.env.cronSecret);
  }
  if (!authorized) {
    const session = await authenticateRequest(req, ctx, db);
    if (session) authorized = true;
  }
  if (!authorized && ctx.env.appEnv !== "development") {
    return apiError("Unauthorized cron tick", 401);
  }

  const storage = await getStorageProvider(ctx);
  const svc = new JobService(ctx, db, storage);
  const res = await svc.tickDueJobs();
  return NextResponse.json(res);
}

export async function POST(req: Request) {
  return runTick(req);
}

export async function GET(req: Request) {
  return runTick(req);
}
