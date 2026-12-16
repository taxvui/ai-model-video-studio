import { NextResponse } from "next/server";
import { apiError } from "@/lib/api/http";
import { getDatabaseProvider } from "@/lib/db";
import { JobService } from "@/lib/jobs/job-service";
import { getRuntimeContext } from "@/lib/platform/env";
import { verifyPayloadToken } from "@/lib/security/crypto";
import { getStorageProvider } from "@/lib/storage";

export async function POST(req: Request) {
  const ctx = await getRuntimeContext();
  const url = new URL(req.url);
  const token = url.searchParams.get("token");

  if (!token) {
    return apiError("Missing webhook verification token", 401);
  }

  const verified = await verifyPayloadToken<{
    purpose?: string;
    jobId: string;
    exp: number;
  }>(token, ctx.env.authSecret);
  if (
    !verified ||
    !verified.jobId ||
    (verified.purpose && verified.purpose !== "kling_webhook")
  ) {
    return apiError("Invalid or expired webhook token", 403);
  }

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return apiError("Invalid JSON webhook payload", 400);
  }

  const db = await getDatabaseProvider(ctx);
  const storage = await getStorageProvider(ctx);
  const svc = new JobService(ctx, db, storage);
  const result = await svc.handleKlingWebhook(body, verified.jobId);
  if (result.forbidden) {
    return apiError("Webhook token jobId does not match provider task owner", 403);
  }

  return NextResponse.json(result);
}
