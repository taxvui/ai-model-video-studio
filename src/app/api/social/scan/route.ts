import { NextResponse } from "next/server";
import { z } from "zod";
import { apiError, parseJsonBody, withAuth } from "@/lib/api/http";
import { checkRateLimit } from "@/lib/security/rate-limit";
import {
  buildRemoteOnlyAtlasModelRecords,
  buildRemoteOnlySocialVideoRecords,
  MAX_SOCIAL_BATCH_URLS,
  MAX_TIKTOK_CHANNEL_POSTS,
  parseSocialBatchInput,
  scanSocialBatchUrls,
} from "@/lib/social/scanner";

const ScanBatchSchema = z.object({
  urlsText: z.string().max(40_000).optional(),
  urls: z.array(z.string().min(3).max(2048)).max(MAX_SOCIAL_BATCH_URLS).optional(),
  platformHint: z.enum(["tiktok", "facebook", "instagram"]).optional(),
  alsoSaveVideoCoversAsModels: z.boolean().default(false),
  channelMaxPosts: z.number().int().min(5).max(MAX_TIKTOK_CHANNEL_POSTS).optional(),
  mediaFilter: z.enum(["all", "images_only", "videos_only"]).default("all"),
  saveToLibrary: z.boolean().default(true),
});

export const maxDuration = 60;

export async function POST(req: Request) {
  const authRes = await withAuth(req);
  if (!authRes.ok) return authRes.response;
  const { ctx, db, user } = authRes.value;

  const rl = await checkRateLimit(db, "social_scan", user.id, 15, 60_000);
  if (!rl.allowed) {
    return apiError(
      "Quá giới hạn tốc độ quét link mạng xã hội. Vui lòng đợi ít giây rồi thử lại.",
      429
    );
  }

  const parsed = await parseJsonBody(req, ScanBatchSchema);
  if (!parsed.ok) return parsed.response;

  const rawUrls = parsed.data.urls?.length
    ? parsed.data.urls
    : parseSocialBatchInput(parsed.data.urlsText ?? "", MAX_SOCIAL_BATCH_URLS);

  if (rawUrls.length === 0) {
    return apiError(
      "Vui lòng nhập ít nhất 1 đường dẫn hợp lệ từ TikTok, Facebook hoặc Instagram.",
      400
    );
  }

  const scan = await scanSocialBatchUrls(rawUrls, {
    platformHint: parsed.data.platformHint,
    alsoSaveVideoCoversAsModels: parsed.data.alsoSaveVideoCoversAsModels,
    channelMaxPosts: parsed.data.channelMaxPosts,
    mediaFilter: parsed.data.mediaFilter,
    isDevelopment: ctx.env.appEnv === "development",
  });

  const atlasModelRecords = buildRemoteOnlyAtlasModelRecords(scan.images);
  const socialVideoRecords = buildRemoteOnlySocialVideoRecords(user.id, scan.videos);

  let savedImagesCount = 0;
  let savedVideosCount = 0;

  if (parsed.data.saveToLibrary) {
    if (atlasModelRecords.length > 0) {
      savedImagesCount = await db.upsertAtlasAssets(atlasModelRecords);
    }
    if (socialVideoRecords.length > 0) {
      savedVideosCount = await db.upsertSocialVideos(socialVideoRecords);
    }
  }

  return NextResponse.json({
    ok: true,
    savedToLibrary: parsed.data.saveToLibrary,
    savedImagesCount,
    savedVideosCount,
    summary: scan.summary,
    reports: scan.reports,
    savedImages: atlasModelRecords.map((item) => ({
      ...item,
      thumbUrl: `/api/atlas/preview?id=${encodeURIComponent(item.id)}&variant=thumb`,
      fullUrl: `/api/atlas/preview?id=${encodeURIComponent(item.id)}&variant=full`,
    })),
    savedVideos: socialVideoRecords.map((vid) => ({
      ...vid,
      streamUrl: `/api/social/stream?id=${encodeURIComponent(vid.id)}&kind=video`,
      thumbStreamUrl: vid.remoteThumbUrl
        ? `/api/social/stream?id=${encodeURIComponent(vid.id)}&kind=thumb`
        : null,
    })),
  });
}
