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
import {
  extractGeminiFileId,
  GeminiMediaHistoryService,
  isValidGeminiInteractionId,
} from "@/lib/providers/image/gemini-history";
import { bytesToBase64, sha256Hex } from "@/lib/security/crypto";

const ImportGeminiMediaSchema = z.object({
  source: z.enum(["file", "interaction"]),
  fileId: z.string().max(160).optional(),
  interactionId: z.string().max(220).optional(),
  outputIndex: z.number().int().min(0).max(50).default(0),
  mediaType: z.enum(["video", "image"]),
  targetKind: z
    .enum(["generated_video", "generated_image", "face", "outfit", "model"])
    .optional(),
  label: z.string().max(180).optional(),
  durationSeconds: z.number().min(0).max(600).optional(),
  modelName: z.string().max(100).optional(),
  prompt: z.string().max(4000).optional(),
});

export async function POST(req: Request) {
  const authRes = await withAuth(req);
  if (!authRes.ok) return authRes.response;
  const { ctx, db, storage, user } = authRes.value;

  if (!ctx.env.geminiApiKey) {
    return apiError(
      "Chưa cấu hình GEMINI_API_KEY trên server environment.",
      503
    );
  }

  const parsed = await parseJsonBody(req, ImportGeminiMediaSchema);
  if (!parsed.ok) return parsed.response;
  const input = parsed.data;

  let cleanFileId: string | null = null;
  let cleanInteractionId: string | null = null;

  if (input.source === "file") {
    cleanFileId = extractGeminiFileId(input.fileId);
    if (!cleanFileId) {
      return apiError("Invalid or missing Gemini fileId", 400);
    }
  } else {
    if (!isValidGeminiInteractionId(input.interactionId)) {
      return apiError("Invalid or missing Gemini interactionId", 400);
    }
    cleanInteractionId = input.interactionId!.trim();
  }

  const desiredKind: UserAssetKind =
    input.mediaType === "video"
      ? "generated_video"
      : input.targetKind && input.targetKind !== "generated_video"
        ? input.targetKind
        : "generated_image";

  // Idempotency check: reuse existing permanent Studio asset if already imported with same kind
  const existingAssets = await db.listUserAssets(user.id, desiredKind, 400);
  const alreadySaved = existingAssets.find((asset) => {
    const meta = asset.metadata ?? {};
    if (
      cleanFileId &&
      typeof meta.geminiFileId === "string" &&
      meta.geminiFileId === cleanFileId
    ) {
      return true;
    }
    if (cleanInteractionId) {
      const savedIntId =
        typeof meta.geminiInteractionId === "string"
          ? meta.geminiInteractionId
          : typeof meta.interactionId === "string"
            ? meta.interactionId
            : null;
      if (
        savedIntId === cleanInteractionId &&
        Number(meta.geminiOutputIndex ?? 0) === input.outputIndex
      ) {
        return true;
      }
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

  const service = new GeminiMediaHistoryService(
    ctx.env.geminiApiKey,
    ctx.env.geminiApiBaseUrl
  );

  let downloaded: Awaited<ReturnType<typeof service.downloadMediaBytes>>;
  try {
    downloaded = await service.downloadMediaBytes(
      cleanFileId
        ? { kind: "file", fileId: cleanFileId }
        : {
            kind: "interaction",
            interactionId: cleanInteractionId!,
            outputIndex: input.outputIndex,
          }
    );
  } catch (err) {
    return apiError(
      err instanceof Error
        ? err.message
        : "Failed to download media from Gemini API",
      502
    );
  }

  const rawBytes = downloaded.bytes;
  if (rawBytes.byteLength < 16) {
    return apiError("Downloaded Gemini media payload is empty or invalid", 502);
  }

  const assetId = crypto.randomUUID();
  const baseRefId = cleanFileId ?? cleanInteractionId ?? "gemini";
  const safeSlug =
    baseRefId.replace(/[^a-zA-Z0-9_-]/g, "").slice(0, 48) || "gemini";

  if (input.mediaType === "video") {
    let mimeType: "video/mp4" | "video/webm" = "video/mp4";
    try {
      const meta = parseVideoMagicBytes(rawBytes);
      if (meta.mimeType === "video/webm") mimeType = "video/webm";
    } catch {
      if (downloaded.mimeType.includes("webm")) mimeType = "video/webm";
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
    const storageKey = `generated/${user.id}/gemini-sync/${safeSlug}-${input.outputIndex + 1}-${assetId.slice(0, 8)}.${ext}`;

    await storage.putObject({
      key: storageKey,
      body: finalBytes,
      contentType: mimeType,
    });

    const sha256 = await sha256Hex(finalBytes);
    const label =
      input.label?.trim() ||
      `Gemini Video ${baseRefId.slice(-8)}${measuredDuration ? ` (${measuredDuration}s)` : ""}`;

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
        importedFromGeminiHistory: true,
        provider: "gemini",
        geminiFileId: cleanFileId,
        geminiInteractionId: cleanInteractionId,
        geminiOutputIndex: input.outputIndex,
        durationSeconds: measuredDuration,
        exactDurationSeconds: mp4Info?.durationSeconds ?? measuredDuration,
        model: input.modelName ?? downloaded.modelName ?? null,
        prompt: input.prompt ?? downloaded.prompt ?? null,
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
      err instanceof Error ? err.message : "Invalid Gemini image format",
      422
    );
  }

  const ext =
    imgMeta.mimeType === "image/png"
      ? "png"
      : imgMeta.mimeType === "image/webp"
        ? "webp"
        : "jpg";
  const storageKey = `generated/${user.id}/gemini-sync/${safeSlug}-${input.outputIndex + 1}-${assetId.slice(0, 8)}.${ext}`;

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
    `Gemini Image ${baseRefId.slice(-8)} #${input.outputIndex + 1}`;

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
      importedFromGeminiHistory: true,
      provider: "gemini",
      geminiFileId: cleanFileId,
      geminiInteractionId: cleanInteractionId,
      geminiOutputIndex: input.outputIndex,
      aspectRatioLabel: imgMeta.aspectRatioLabel ?? null,
      model: input.modelName ?? downloaded.modelName ?? null,
      prompt: input.prompt ?? downloaded.prompt ?? null,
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
