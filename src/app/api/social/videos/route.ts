import { NextResponse } from "next/server";
import { z } from "zod";
import { apiError, parseJsonBody, withAuth } from "@/lib/api/http";
import type { SocialPlatform } from "@/lib/db/types";
import { isAllowedSocialMediaUrl } from "@/lib/security/ssrf";

const QueryVideosSchema = z.object({
  platform: z.enum(["tiktok", "facebook", "instagram"]).optional(),
  search: z.string().max(120).optional(),
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(60).default(24),
});

const DirectRegisterVideoSchema = z.object({
  platform: z.enum(["tiktok", "facebook", "instagram"]),
  title: z.string().min(1).max(160),
  authorHandle: z.string().max(80).default(""),
  sourcePostUrl: z.string().url().max(2048).optional(),
  remoteVideoUrl: z.string().url().max(4096),
  remoteThumbUrl: z.string().url().max(4096).optional().nullable(),
  width: z.number().int().positive().max(10000).optional().nullable(),
  height: z.number().int().positive().max(10000).optional().nullable(),
  durationSeconds: z.number().positive().max(600).optional().nullable(),
});

const DeleteVideosSchema = z.object({
  ids: z.array(z.string().min(1).max(200)).min(1).max(100),
});

export async function GET(req: Request) {
  const authRes = await withAuth(req);
  if (!authRes.ok) return authRes.response;
  const { db, user } = authRes.value;

  const url = new URL(req.url);
  const parsed = QueryVideosSchema.safeParse({
    platform: url.searchParams.get("platform") ?? undefined,
    search: url.searchParams.get("search") ?? undefined,
    page: url.searchParams.get("page") ?? 1,
    pageSize: url.searchParams.get("pageSize") ?? 24,
  });

  if (!parsed.success) {
    return apiError("Invalid social video query parameters", 400);
  }

  const [result, summary] = await Promise.all([
    db.querySocialVideos({
      userId: user.id,
      platform: parsed.data.platform as SocialPlatform | undefined,
      search: parsed.data.search,
      page: parsed.data.page,
      pageSize: parsed.data.pageSize,
    }),
    db.getSocialVideoSummary(user.id),
  ]);

  const items = result.items.map((vid) => ({
    ...vid,
    streamUrl: `/api/social/stream?id=${encodeURIComponent(vid.id)}&kind=video`,
    thumbStreamUrl: vid.remoteThumbUrl
      ? `/api/social/stream?id=${encodeURIComponent(vid.id)}&kind=thumb`
      : null,
  }));

  return NextResponse.json({
    ...result,
    items,
    summary,
  });
}

export async function POST(req: Request) {
  const authRes = await withAuth(req);
  if (!authRes.ok) return authRes.response;
  const { db, user } = authRes.value;

  const parsed = await parseJsonBody(req, DirectRegisterVideoSchema);
  if (!parsed.ok) return parsed.response;

  const data = parsed.data;
  if (!isAllowedSocialMediaUrl(data.remoteVideoUrl)) {
    return apiError(
      "URL video phải thuộc domain công khai hợp lệ của TikTok, Facebook hoặc Instagram CDN.",
      400
    );
  }
  if (data.remoteThumbUrl && !isAllowedSocialMediaUrl(data.remoteThumbUrl)) {
    return apiError(
      "URL ảnh bìa không nằm trong danh sách CDN TikTok, Facebook hoặc Instagram hợp lệ.",
      400
    );
  }

  const externalCode = `${data.platform.toUpperCase()}-MANUAL-${crypto.randomUUID().slice(0, 8)}`;
  const id = `socvid:${data.platform}:${externalCode}`;

  await db.upsertSocialVideos([
    {
      id,
      userId: user.id,
      platform: data.platform,
      externalCode,
      title: data.title.trim(),
      authorHandle: data.authorHandle.trim() || data.platform,
      sourcePostUrl: data.sourcePostUrl || data.remoteVideoUrl,
      remoteVideoUrl: data.remoteVideoUrl,
      remoteThumbUrl: data.remoteThumbUrl ?? null,
      mimeType: "video/mp4",
      width: data.width ?? null,
      height: data.height ?? null,
      durationSeconds: data.durationSeconds ?? null,
      tags: [data.platform, "direct_link"],
      rawMetadata: { remoteOnly: true, manualEntry: true },
    },
  ]);

  const saved = await db.getSocialVideoById(id, user.id);
  return NextResponse.json(
    {
      ok: true,
      video: saved
        ? {
            ...saved,
            streamUrl: `/api/social/stream?id=${encodeURIComponent(saved.id)}&kind=video`,
            thumbStreamUrl: saved.remoteThumbUrl
              ? `/api/social/stream?id=${encodeURIComponent(saved.id)}&kind=thumb`
              : null,
          }
        : null,
    },
    { status: 201 }
  );
}

export async function DELETE(req: Request) {
  const authRes = await withAuth(req);
  if (!authRes.ok) return authRes.response;
  const { db, user } = authRes.value;

  const parsed = await parseJsonBody(req, DeleteVideosSchema);
  if (!parsed.ok) return parsed.response;

  const deleted = await db.deleteSocialVideos(parsed.data.ids, user.id);
  return NextResponse.json({ ok: true, deleted });
}
