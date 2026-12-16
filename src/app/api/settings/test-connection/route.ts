import { NextResponse } from "next/server";
import { z } from "zod";
import { parseJsonBody, withAuth } from "@/lib/api/http";
import { GeminiImageProvider } from "@/lib/providers/image/gemini-image-provider";
import { KlingVideoProvider } from "@/lib/providers/video/kling-video-provider";

const TestSchema = z.object({
  target: z.enum(["gemini", "kling", "database", "storage", "all"]).default("all"),
});

export async function POST(req: Request) {
  const authRes = await withAuth(req);
  if (!authRes.ok) return authRes.response;
  const { ctx, db, storage } = authRes.value;

  const parsed = await parseJsonBody(req, TestSchema);
  if (!parsed.ok) return parsed.response;
  const target = parsed.data.target;

  const results: Record<string, unknown> = {};

  if (target === "all" || target === "database") {
    const dbHealth = await db.healthCheck();
    results.database = {
      configured: true,
      adapter: db.adapterName,
      ...dbHealth,
      message: dbHealth.message ?? `Database (${db.adapterName}) healthy.`,
    };
  }

  if (target === "all" || target === "storage") {
    const storageHealth = await storage.healthCheck();
    results.storage = {
      configured: true,
      adapter: storage.name,
      ...storageHealth,
      message: storageHealth.message ?? `Storage (${storage.name}) healthy.`,
    };
  }

  if (target === "all" || target === "gemini") {
    const gemini = new GeminiImageProvider(
      ctx.env.geminiApiKey,
      ctx.env.geminiApiBaseUrl
    );
    results.gemini = await gemini.testConnection({
      imageModel: ctx.env.geminiImageModel,
      textModel: ctx.env.geminiTextModel,
    });
  }

  if (target === "all" || target === "kling") {
    const kling = new KlingVideoProvider(ctx.env.klingApiBaseUrl, {
      apiKey: ctx.env.klingApiKey,
    });
    results.kling = await kling.testConnection();
  }

  return NextResponse.json({ results });
}
