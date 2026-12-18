import { NextResponse } from "next/server";
import { z } from "zod";
import { apiError, parseJsonBody, withAuth } from "@/lib/api/http";
import type { AtlasKind, AtlasMirrorStatus } from "@/lib/db/types";
import { normalizeAtlasRemoteUrl } from "@/lib/media/atlas-urls";

const SOCIAL_SOURCES = new Set(["tiktok", "facebook", "instagram"]);

const QuerySchema = z.object({
  kind: z.enum(["face", "model", "outfit", "pose"]).optional(),
  sourceName: z.string().max(40).optional(),
  search: z.string().max(120).optional(),
  category: z.string().max(80).optional(),
  hairKey: z.string().max(40).optional(),
  colorKey: z.string().max(40).optional(),
  materialKey: z.string().max(40).optional(),
  seasonKey: z.string().max(40).optional(),
  poseAction: z.string().max(40).optional(),
  genderPresentation: z.string().max(40).optional(),
  mirrorStatus: z
    .enum(["remote_only", "mirrored", "missing_upstream", "error"])
    .optional(),
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(60).default(24),
});

const DeleteSocialAtlasSchema = z.object({
  ids: z.array(z.string().min(1).max(200)).min(1).max(100),
});

export async function GET(req: Request) {
  const authRes = await withAuth(req);
  if (!authRes.ok) return authRes.response;
  const { ctx, db, storage } = authRes.value;

  const url = new URL(req.url);
  const parsed = QuerySchema.safeParse({
    kind: url.searchParams.get("kind") ?? undefined,
    sourceName: url.searchParams.get("sourceName") ?? undefined,
    search: url.searchParams.get("search") ?? undefined,
    category: url.searchParams.get("category") ?? undefined,
    hairKey: url.searchParams.get("hairKey") ?? undefined,
    colorKey: url.searchParams.get("colorKey") ?? undefined,
    materialKey: url.searchParams.get("materialKey") ?? undefined,
    seasonKey: url.searchParams.get("seasonKey") ?? undefined,
    poseAction: url.searchParams.get("poseAction") ?? undefined,
    genderPresentation: url.searchParams.get("genderPresentation") ?? undefined,
    mirrorStatus: url.searchParams.get("mirrorStatus") ?? undefined,
    page: url.searchParams.get("page") ?? 1,
    pageSize: url.searchParams.get("pageSize") ?? 24,
  });

  if (!parsed.success) {
    return apiError("Invalid atlas query parameters", 400);
  }

  const [result, summary] = await Promise.all([
    db.queryAtlasAssets({
      ...parsed.data,
      kind: parsed.data.kind as AtlasKind | undefined,
      mirrorStatus: parsed.data.mirrorStatus as AtlasMirrorStatus | undefined,
    }),
    db.getAtlasSummary(),
  ]);

  const items = await Promise.all(
    result.items.map(async (item) => {
      const normalizedRemoteThumb = normalizeAtlasRemoteUrl(item.remoteThumbUrl);
      const normalizedRemoteFull = normalizeAtlasRemoteUrl(item.remoteFullUrl);
      const isRemoteSocial = SOCIAL_SOURCES.has(
        (item.sourceName || "").trim().toLowerCase()
      );
      const allowRemotePreview = isRemoteSocial || ctx.env.atlasDevRemoteFallback;

      let thumbUrl: string | null = null;
      let fullUrl: string | null = null;

      if (item.storageThumbKey) {
        thumbUrl = await storage.getSignedReadUrl(item.storageThumbKey, 3600);
      } else if (normalizedRemoteThumb && allowRemotePreview) {
        thumbUrl = `/api/atlas/preview?id=${encodeURIComponent(item.id)}&variant=thumb`;
      }

      if (item.storageFullKey) {
        fullUrl = await storage.getSignedReadUrl(item.storageFullKey, 3600);
      } else if (normalizedRemoteFull && allowRemotePreview) {
        fullUrl = `/api/atlas/preview?id=${encodeURIComponent(item.id)}&variant=full`;
      }

      return {
        ...item,
        remoteThumbUrl: normalizedRemoteThumb,
        remoteFullUrl: normalizedRemoteFull,
        highResInputUrl: normalizedRemoteFull,
        thumbUrl,
        fullUrl,
        angles: item.angles.map((a) => {
          const angleThumb = normalizeAtlasRemoteUrl(a.thumb);
          const angleFull = normalizeAtlasRemoteUrl(a.full);
          return {
            angle: a.angle,
            thumb: angleThumb ?? a.thumb,
            full: angleFull ?? a.full,
            highResInputUrl: angleFull,
            previewThumbUrl: allowRemotePreview
              ? `/api/atlas/preview?id=${encodeURIComponent(item.id)}&variant=thumb&angle=${encodeURIComponent(a.angle)}`
              : thumbUrl,
            previewFullUrl: allowRemotePreview
              ? `/api/atlas/preview?id=${encodeURIComponent(item.id)}&variant=full&angle=${encodeURIComponent(a.angle)}`
              : fullUrl,
          };
        }),
      };
    })
  );

  return NextResponse.json({
    ...result,
    items,
    summary,
  });
}

export async function DELETE(req: Request) {
  const authRes = await withAuth(req);
  if (!authRes.ok) return authRes.response;
  const { db } = authRes.value;

  const parsed = await parseJsonBody(req, DeleteSocialAtlasSchema);
  if (!parsed.ok) return parsed.response;

  const deleted = await db.deleteSocialAtlasAssets(parsed.data.ids);
  return NextResponse.json({ ok: true, deleted });
}
