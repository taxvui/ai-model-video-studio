import { NextResponse } from "next/server";
import { z } from "zod";
import { apiError, parseJsonBody, withAuth } from "@/lib/api/http";
import type { UserAssetKind } from "@/lib/db/types";
import {
  parseImageMetadata,
  parseVideoMagicBytes,
} from "@/lib/media/image-metadata";
import { faststartMp4, inspectMp4Buffer } from "@/lib/media/mp4-concat";
import {
  extractInlineAssetDataUrl,
  isZeroDbEphemeralServerless,
  shouldEmbedInlineServerlessMedia,
  toRelativeBrowserMediaUrl,
} from "@/lib/media/serverless-inline";
import { bytesToBase64, sha256Hex } from "@/lib/security/crypto";
import { isAllowedKlingCdnUrl, ssrfSafeFetch } from "@/lib/security/ssrf";

const ImportKlingMediaSchema = z.object({
  taskId: z.string().min(1).max(120),
  outputId: z.string().max(160).optional(),
  outputIndex: z.number().int().min(0).max(50).default(0),
  mediaType: z.enum(["video", "image"]),
  url: z.string().url().max(2048),
  targetKind: z
    .enum(["generated_video", "generated_image", "face", "outfit", "model"])
    .optional(),
  label: z.string().max(180).optional(),
  durationSeconds: z.number().min(0).max(600).optional(),
  modelName: z.string().max(100).optional(),
  prompt: z.string().max(4000).optional(),
});

function stripQuery(rawUrl: string): string {
  const idx = rawUrl.indexOf("?");
  return idx === -1 ? rawUrl : rawUrl.slice(0, idx);
}

export async function POST(req: Request) {
  const authRes = await withAuth(req);
  if (!authRes.ok) return authRes.response;
  const { ctx, db, storage, user } = authRes.value;

  const parsed = await parseJsonBody(req, ImportKlingMediaSchema);
  if (!parsed.ok) return parsed.response;
  const input = parsed.data;

  if (!isAllowedKlingCdnUrl(input.url)) {
    return apiError("URL is not an allowed Kling media CDN host", 403);
  }

  const desiredKind: UserAssetKind =
    input.mediaType === "video"
      ? "generated_video"
      : input.targetKind && input.targetKind !== "generated_video"
        ? input.targetKind
        : "generated_image";

  const canonicalUrlPath = stripQuery(input.url);
  const cleanTaskId = input.taskId.replace(/^(v4:|fx:|v1:)/, "").trim();

  // Idempotency check: reuse existing permanent Studio asset if already imported with same kind
  const existingAssets = await db.listUserAssets(user.id, desiredKind, 400);
  const alreadySaved = existingAssets.find((asset) => {
    const meta = asset.metadata ?? {};
    if (
      typeof meta.klingOutputUrlPath === "string" &&
      meta.klingOutputUrlPath === canonicalUrlPath
    ) {
      return true;
    }
    if (
      typeof meta.klingTaskId === "string" &&
      meta.klingTaskId === cleanTaskId &&
      Number(meta.klingOutputIndex ?? 0) === input.outputIndex
    ) {
      return true;
    }
    return false;
  });

  if (alreadySaved) {
    const inlineUrl = isZeroDbEphemeralServerless(ctx)
      ? extractInlineAssetDataUrl(alreadySaved)
      : null;
    const rawSigned = await storage.getSignedReadUrl(
      alreadySaved.storageKey,
      3600
    );
    const signedUrl =
      inlineUrl ?? toRelativeBrowserMediaUrl(rawSigned) ?? rawSigned;
    return NextResponse.json({
      asset: alreadySaved,
      signedUrl,
      reused: true,
    });
  }

  let upstream: Response;
  try {
    upstream = await ssrfSafeFetch(
      input.url,
      {
        method: "GET",
        referrerPolicy: "no-referrer",
      },
      {
        maxBytes: 150 * 1024 * 1024,
        timeoutMs: 60_000,
      }
    );
  } catch (err) {
    return apiError(
      err instanceof Error
        ? err.message
        : "Failed to download media from Kling CDN",
      502
    );
  }

  if (!upstream.ok) {
    return apiError(
      `Kling CDN returned HTTP ${upstream.status} (files older than 30 days may have expired on Kling servers)`,
      upstream.status === 404 || upstream.status === 410 ? 404 : 502
    );
  }

  const rawBytes = new Uint8Array(await upstream.arrayBuffer());
  if (rawBytes.byteLength < 16) {
    return apiError("Downloaded Kling media payload is empty or invalid", 502);
  }

  const assetId = crypto.randomUUID();
  const safeTaskSlug = cleanTaskId.replace(/[^a-zA-Z0-9_-]/g, "").slice(0, 48) || "task";

  if (input.mediaType === "video") {
    let mimeType: "video/mp4" | "video/webm" = "video/mp4";
    try {
      const meta = parseVideoMagicBytes(rawBytes);
      if (meta.mimeType === "video/webm") mimeType = "video/webm";
    } catch {
      const ct = upstream.headers.get("content-type") ?? "";
      if (ct.includes("webm")) mimeType = "video/webm";
    }

    const finalBytes =
      mimeType === "video/mp4" ? faststartMp4(rawBytes) : rawBytes;
    const mp4Info =
      mimeType === "video/mp4" ? inspectMp4Buffer(finalBytes) : null;
    const measuredDuration =
      mp4Info && mp4Info.durationSeconds > 0
        ? Math.round(mp4Info.durationSeconds)
        : input.durationSeconds ?? null;

    const ext = mimeType === "video/webm" ? "webm" : "mp4";
    const storageKey = `generated/${user.id}/kling-sync/${safeTaskSlug}-${input.outputIndex + 1}-${assetId.slice(0, 8)}.${ext}`;

    await storage.putObject({
      key: storageKey,
      body: finalBytes,
      contentType: mimeType,
    });

    const sha256 = await sha256Hex(finalBytes);
    const label =
      input.label?.trim() ||
      `Kling Video ${cleanTaskId.slice(-8)}${measuredDuration ? ` (${measuredDuration}s)` : ""}`;

    const created = await db.createUserAsset({
      id: assetId,
      userId: user.id,
      assetKind: "generated_video",
      label,
      mimeType,
      storageKey,
      width: mp4Info?.width ?? null,
      height: mp4Info?.height ?? null,
      sizeBytes: finalBytes.byteLength,
      sha256,
      metadata: {
        importedFromKlingHistory: true,
        klingTaskId: cleanTaskId,
        klingOutputId: input.outputId ?? null,
        klingOutputIndex: input.outputIndex,
        klingOutputUrl: input.url,
        klingOutputUrlPath: canonicalUrlPath,
        durationSeconds: measuredDuration,
        exactDurationSeconds: mp4Info?.durationSeconds ?? measuredDuration,
        model: input.modelName ?? null,
        prompt: input.prompt ?? null,
      },
    });

    const rawSigned = await storage.getSignedReadUrl(storageKey, 3600);
    const signedUrl = toRelativeBrowserMediaUrl(rawSigned) ?? rawSigned;
    return NextResponse.json(
      {
        asset: created,
        signedUrl,
        reused: false,
      },
      { status: 201 }
    );
  }

  // Image import branch
  let imgMeta: ReturnType<typeof parseImageMetadata>;
  try {
    imgMeta = parseImageMetadata(rawBytes);
  } catch (err) {
    return apiError(
      err instanceof Error ? err.message : "Invalid Kling image format",
      422
    );
  }

  const ext =
    imgMeta.mimeType === "image/png"
      ? "png"
      : imgMeta.mimeType === "image/webp"
        ? "webp"
        : "jpg";
  const storageKey = `generated/${user.id}/kling-sync/${safeTaskSlug}-${input.outputIndex + 1}-${assetId.slice(0, 8)}.${ext}`;

  await storage.putObject({
    key: storageKey,
    body: rawBytes,
    contentType: imgMeta.mimeType,
  });

  const sha256 = await sha256Hex(rawBytes);
  const embedInline = shouldEmbedInlineServerlessMedia(
    storage.name,
    rawBytes.byteLength
  );
  const inlineBase64 = embedInline ? bytesToBase64(rawBytes) : undefined;
  const label =
    input.label?.trim() ||
    `Kling Image ${cleanTaskId.slice(-8)} #${input.outputIndex + 1}`;

  const created = await db.createUserAsset({
    id: assetId,
    userId: user.id,
    assetKind: desiredKind,
    label,
    mimeType: imgMeta.mimeType,
    storageKey,
    width: imgMeta.width ?? null,
    height: imgMeta.height ?? null,
    sizeBytes: rawBytes.byteLength,
    sha256,
    metadata: {
      importedFromKlingHistory: true,
      klingTaskId: cleanTaskId,
      klingOutputId: input.outputId ?? null,
      klingOutputIndex: input.outputIndex,
      klingOutputUrl: input.url,
      klingOutputUrlPath: canonicalUrlPath,
      aspectRatioLabel: imgMeta.aspectRatioLabel ?? null,
      model: input.modelName ?? null,
      prompt: input.prompt ?? null,
      ...(inlineBase64 ? { inlineBase64 } : {}),
    },
  });

  const inlineUrl =
    isZeroDbEphemeralServerless(ctx) && inlineBase64
      ? `data:${imgMeta.mimeType};base64,${inlineBase64}`
      : null;

  const rawSigned = await storage.getSignedReadUrl(storageKey, 3600);
  const signedUrl =
    inlineUrl ?? toRelativeBrowserMediaUrl(rawSigned) ?? rawSigned;
  return NextResponse.json(
    {
      asset: created,
      signedUrl,
      reused: false,
    },
    { status: 201 }
  );
}
