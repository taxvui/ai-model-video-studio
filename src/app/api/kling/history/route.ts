import { NextResponse } from "next/server";
import { z } from "zod";
import { apiError, withAuth } from "@/lib/api/http";
import type { UserAssetRecord } from "@/lib/db/types";
import { toRelativeBrowserMediaUrl } from "@/lib/media/serverless-inline";
import { isEphemeralServerlessEnvironment } from "@/lib/platform/env";
import { KlingVideoProvider } from "@/lib/providers/video/kling-video-provider";

const QuerySchema = z.object({
  deep: z
    .enum(["0", "1", "true", "false"])
    .optional()
    .transform((v) => v === "1" || v === "true"),
  kind: z.enum(["all", "video", "image"]).default("all"),
  status: z.enum(["all", "completed", "processing", "queued", "failed"]).default("all"),
});

function stripQuery(rawUrl: string): string {
  const idx = rawUrl.indexOf("?");
  return idx === -1 ? rawUrl : rawUrl.slice(0, idx);
}

export async function GET(req: Request) {
  const authRes = await withAuth(req);
  if (!authRes.ok) return authRes.response;
  const { ctx, db, storage, user } = authRes.value;

  if (!ctx.env.klingApiKey) {
    return apiError(
      "Chưa cấu hình KLING_API_KEY trên server environment.",
      503
    );
  }

  const reqUrl = new URL(req.url);
  const parsed = QuerySchema.safeParse({
    deep: reqUrl.searchParams.get("deep") ?? undefined,
    kind: reqUrl.searchParams.get("kind") ?? "all",
    status: reqUrl.searchParams.get("status") ?? "all",
  });
  if (!parsed.success) {
    return apiError("Invalid Kling history query parameters", 400);
  }

  const provider = new KlingVideoProvider(ctx.env.klingApiBaseUrl, {
    apiKey: ctx.env.klingApiKey,
  });

  let cloudResult: Awaited<ReturnType<typeof provider.listAccountMediaHistory>>;
  try {
    cloudResult = await provider.listAccountMediaHistory({
      deep: parsed.data.deep,
    });
  } catch (err) {
    return apiError(
      err instanceof Error
        ? err.message
        : "Không thể truy vấn lịch sử từ Kling API.",
      502
    );
  }

  // Cross-reference permanent Studio assets & Studio jobs so already-archived files use Studio storage directly
  const [userAssets, studioJobsPage] = await Promise.all([
    db.listUserAssets(user.id, undefined, 500),
    db.listJobs({ userId: user.id, page: 1, pageSize: 150 }),
  ]);

  const assetByUrlPath = new Map<string, UserAssetRecord>();
  const assetByTaskAndIdx = new Map<string, UserAssetRecord>();
  const singleAssetByJobId = new Map<string, UserAssetRecord>();
  for (const asset of userAssets) {
    const meta = asset.metadata ?? {};
    if (typeof meta.klingOutputUrlPath === "string" && meta.klingOutputUrlPath) {
      assetByUrlPath.set(meta.klingOutputUrlPath, asset);
    } else if (typeof meta.klingOutputUrl === "string" && meta.klingOutputUrl) {
      assetByUrlPath.set(stripQuery(meta.klingOutputUrl), asset);
    }
    if (typeof meta.klingTaskId === "string" && meta.klingTaskId) {
      const idx = Number(meta.klingOutputIndex ?? 0);
      assetByTaskAndIdx.set(`${meta.klingTaskId}:${idx}`, asset);
    }
    if (
      typeof meta.jobId === "string" &&
      meta.jobId &&
      !meta.isMergedFullVideo &&
      !singleAssetByJobId.has(meta.jobId)
    ) {
      singleAssetByJobId.set(meta.jobId, asset);
    }
  }

  const studioJobByRawTaskId = new Map<
    string,
    { jobId: string; promptText: string; model: string; singleTask: boolean }
  >();
  for (const job of studioJobsPage.items) {
    const pids = job.providerTaskIds ?? [];
    for (const pid of pids) {
      const rawId = String(pid).replace(/^(v4:|fx:|v1:)/, "").trim();
      if (rawId) {
        studioJobByRawTaskId.set(rawId, {
          jobId: job.id,
          promptText: job.promptText,
          model: job.model,
          singleTask: pids.length === 1,
        });
      }
    }
  }

  const filteredTasks = cloudResult.items.filter((task) => {
    if (parsed.data.kind === "video") {
      const hasVideo =
        task.mediaKind === "video" ||
        task.mediaKind === "mixed" ||
        task.outputs.some((o) => o.type === "video");
      if (!hasVideo) return false;
    } else if (parsed.data.kind === "image") {
      const hasImage =
        task.mediaKind === "image" ||
        task.mediaKind === "mixed" ||
        task.outputs.some((o) => o.type === "image");
      if (!hasImage) return false;
    }
    if (parsed.data.status !== "all" && task.status !== parsed.data.status) {
      return false;
    }
    return true;
  });

  const ephemeralLocalStorage =
    storage.name === "local-fs" && isEphemeralServerlessEnvironment();
  const signedUrlCache = new Map<string, Promise<string>>();
  const getCachedSignedUrl = (storageKey: string) => {
    let p = signedUrlCache.get(storageKey);
    if (!p) {
      p = storage
        .getSignedReadUrl(storageKey, 3600)
        .then((u) => toRelativeBrowserMediaUrl(u) ?? u);
      signedUrlCache.set(storageKey, p);
    }
    return p;
  };

  const enrichedItems = await Promise.all(
    filteredTasks.map(async (task) => {
      const linkedJob = studioJobByRawTaskId.get(task.taskId);
      const outputs = await Promise.all(
        task.outputs.map(async (out) => {
          const matchedAsset =
            assetByUrlPath.get(stripQuery(out.url)) ??
            assetByTaskAndIdx.get(`${task.taskId}:${out.index}`) ??
            (linkedJob?.singleTask && task.outputs.length === 1
              ? singleAssetByJobId.get(linkedJob.jobId)
              : undefined);
          // When using per-Lambda ephemeral /tmp storage on Vercel/Netlify, keep savedAssetId badge
          // but stream video playback through /api/kling/media-proxy so cold Lambdas never 404.
          const useProxyForEphemeralVideo =
            ephemeralLocalStorage && out.type === "video";
          const savedSignedUrl =
            matchedAsset && !useProxyForEphemeralVideo
              ? await getCachedSignedUrl(matchedAsset.storageKey)
              : null;
          const ext = out.type === "video" ? "mp4" : "png";
          const filename = `kling-${task.taskId.slice(-10)}-${out.index + 1}.${ext}`;
          const proxyUrl = `/api/kling/media-proxy?url=${encodeURIComponent(
            out.url
          )}&filename=${encodeURIComponent(filename)}`;
          const downloadUrl = savedSignedUrl
            ? savedSignedUrl.includes("/api/media/")
              ? `${savedSignedUrl}${savedSignedUrl.includes("?") ? "&" : "?"}download=1`
              : savedSignedUrl
            : `${proxyUrl}&download=1`;

          return {
            ...out,
            proxyUrl,
            downloadUrl,
            savedAssetId: matchedAsset?.id ?? null,
            savedSignedUrl,
          };
        })
      );

      return {
        ...task,
        prompt: task.prompt || linkedJob?.promptText || undefined,
        modelName: task.modelName || linkedJob?.model || undefined,
        studioJobId: linkedJob?.jobId ?? null,
        outputs,
      };
    })
  );

  return NextResponse.json({
    items: enrichedItems,
    summary: cloudResult.summary,
  });
}
