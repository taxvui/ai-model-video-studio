import { z } from "zod";
import type {
  DatabaseProvider,
  UserAssetKind,
  UserAssetRecord,
} from "@/lib/db/types";
import { parseImageMetadata } from "@/lib/media/image-metadata";
import {
  isEphemeralServerlessEnvironment,
  type RuntimeContext,
} from "@/lib/platform/env";
import { base64ToBytes, bytesToBase64, sha256Hex } from "@/lib/security/crypto";
import { isAllowedKlingCdnUrl } from "@/lib/security/ssrf";
import type { StorageProvider } from "@/lib/storage/types";

export type ParsedGeminiVideoLocator =
  | { kind: "file"; fileId: string }
  | { kind: "interaction"; interactionId: string; outputIndex: number };

export function parseGeminiProviderVideoLocator(
  rawUrl: string | null | undefined
): ParsedGeminiVideoLocator | null {
  if (!rawUrl) return null;
  const trimmed = rawUrl.trim();
  if (trimmed.startsWith("gemini://file/")) {
    const fileId = trimmed.slice("gemini://file/".length).trim();
    if (/^[a-zA-Z0-9][a-zA-Z0-9._-]{0,127}$/.test(fileId)) {
      return { kind: "file", fileId };
    }
    return null;
  }
  if (trimmed.startsWith("gemini://interaction/")) {
    const rest = trimmed.slice("gemini://interaction/".length).trim();
    const lastColon = rest.lastIndexOf(":");
    const interactionId =
      lastColon > 0 ? rest.slice(0, lastColon) : rest;
    const rawIdx =
      lastColon > 0 ? Number.parseInt(rest.slice(lastColon + 1), 10) : 0;
    const outputIndex =
      Number.isFinite(rawIdx) && rawIdx >= 0 && rawIdx <= 50 ? rawIdx : 0;
    if (/^[a-zA-Z0-9][a-zA-Z0-9._:-]{1,200}$/.test(interactionId)) {
      return { kind: "interaction", interactionId, outputIndex };
    }
    return null;
  }
  return null;
}

/**
 * Resolves a provider video result locator (Kling CDN URL, `gemini://file/<id>`,
 * `gemini://interaction/<id>:<idx>`, or inline `data:video/...`) into an authenticated
 * same-origin browser streaming URL so video playback works across isolated serverless Lambdas.
 */
export function resolveProviderVideoProxyUrl(
  rawUrl: string | null | undefined
): string | null {
  if (!rawUrl) return null;
  const trimmed = rawUrl.trim();
  if (!trimmed) return null;

  if (trimmed.startsWith("data:video/")) {
    return trimmed;
  }

  const geminiLoc = parseGeminiProviderVideoLocator(trimmed);
  if (geminiLoc?.kind === "file") {
    return `/api/gemini/media-proxy?source=file&fileId=${encodeURIComponent(
      geminiLoc.fileId
    )}`;
  }
  if (geminiLoc?.kind === "interaction") {
    return `/api/gemini/media-proxy?source=interaction&interactionId=${encodeURIComponent(
      geminiLoc.interactionId
    )}&index=${geminiLoc.outputIndex}`;
  }

  if (isAllowedKlingCdnUrl(trimmed)) {
    return `/api/kling/media-proxy?url=${encodeURIComponent(trimmed)}`;
  }

  return null;
}

/**
 * Maximum image binary size (15 MB) embedded as base64 fallback inside
 * `user_assets.metadata.inlineBase64` when running on serverless platforms
 * with per-Lambda ephemeral `local-fs` (`/tmp`) storage — sized to preserve full 4K PNGs.
 */
export const MAX_INLINE_SERVERLESS_IMAGE_BYTES = 15 * 1024 * 1024;

export function shouldEmbedInlineServerlessMedia(
  storageName: string,
  sizeBytes: number,
  isWorkersWithoutR2 = false
): boolean {
  if (sizeBytes <= 0 || sizeBytes > MAX_INLINE_SERVERLESS_IMAGE_BYTES) {
    return false;
  }
  if (storageName !== "local-fs") {
    return false;
  }
  return isWorkersWithoutR2 || isEphemeralServerlessEnvironment();
}

export function isZeroDbEphemeralServerless(ctx: RuntimeContext): boolean {
  if (ctx.bindings.DB || ctx.env.databaseUrl) {
    return false;
  }
  if (ctx.runtime === "cloudflare-workers") {
    return true;
  }
  return isEphemeralServerlessEnvironment();
}

/**
 * Converts an absolute `${appUrl}/api/media/...` URL into a same-origin relative
 * `/api/media/...` URL for browser `<img>`, `<video>`, and `<a download>` tags,
 * preventing broken images if `APP_URL` differs from the active browser host.
 */
export function toRelativeBrowserMediaUrl(
  rawUrl: string | null | undefined
): string | null {
  if (!rawUrl) return null;
  const trimmed = rawUrl.trim();
  if (!trimmed) return null;
  if (trimmed.startsWith("data:") || trimmed.startsWith("/")) {
    return trimmed;
  }
  try {
    const parsed = new URL(trimmed);
    if (parsed.pathname.startsWith("/api/media/")) {
      return `${parsed.pathname}${parsed.search}${parsed.hash}`;
    }
  } catch {
    // keep original
  }
  return trimmed;
}

export function extractInlineAssetBytes(
  asset: Pick<UserAssetRecord, "metadata"> | null | undefined
): Uint8Array | null {
  const b64 = asset?.metadata?.inlineBase64;
  if (typeof b64 !== "string" || b64.length < 16) {
    return null;
  }
  try {
    const bytes = base64ToBytes(b64);
    return bytes.byteLength > 0 ? bytes : null;
  } catch {
    return null;
  }
}

export function extractInlineAssetDataUrl(
  asset: Pick<UserAssetRecord, "mimeType" | "metadata"> | null | undefined
): string | null {
  const b64 = asset?.metadata?.inlineBase64;
  if (typeof b64 !== "string" || b64.length < 16) {
    return null;
  }
  const mime = asset?.mimeType || "image/png";
  return `data:${mime};base64,${b64}`;
}

export const InlineAssetPayloadSchema = z.object({
  dataUrl: z.string().min(24).max(24 * 1024 * 1024),
  label: z.string().max(160).optional(),
  kind: z
    .enum([
      "face",
      "model",
      "outfit",
      "accessory",
      "pose",
      "product",
      "cropped_frame",
      "generated_image",
    ])
    .optional(),
});

export type InlineAssetPayloadMap = Record<
  string,
  z.infer<typeof InlineAssetPayloadSchema>
>;

function parseDataUrlBytes(dataUrl: string): Uint8Array | null {
  const match = /^data:image\/[a-zA-Z0-9.+-]+;base64,([A-Za-z0-9+/=\s]+)$/.exec(
    dataUrl.trim()
  );
  if (!match?.[1]) return null;
  try {
    return base64ToBytes(match[1].replace(/\s+/g, ""));
  } catch {
    return null;
  }
}

const SAFE_ASSET_ID_RE = /^[a-zA-Z0-9][a-zA-Z0-9_-]{3,127}$/;

/**
 * On zero-DB serverless deployments (e.g. Vercel Free Tier using per-Lambda `/tmp` SQLite),
 * an asset uploaded on `/api/uploads` (Lambda A) or generated on `/api/jobs/image` (Lambda B)
 * may not exist yet in `/api/jobs/image` or `/api/jobs/video` (Lambda C).
 * This helper safely validates and rehydrates missing user-owned assets into the current
 * Lambda's DB & storage before job validation runs.
 */
export async function rehydrateInlineAssetsIfMissing(params: {
  db: DatabaseProvider;
  storage: StorageProvider;
  userId: string;
  inlineAssets?: InlineAssetPayloadMap;
  maxUploadSizeMb: number;
}): Promise<void> {
  const { db, storage, userId, inlineAssets, maxUploadSizeMb } = params;
  if (!inlineAssets) return;

  const entries = Object.entries(inlineAssets).slice(0, 14);
  const maxBytes = Math.min(
    maxUploadSizeMb * 1024 * 1024,
    MAX_INLINE_SERVERLESS_IMAGE_BYTES
  );

  for (const [rawKey, payload] of entries) {
    const cleanId = rawKey.startsWith("asset:")
      ? rawKey.slice("asset:".length).trim()
      : rawKey.trim();
    if (!SAFE_ASSET_ID_RE.test(cleanId)) continue;

    const existingForUser = await db.getUserAssetById(cleanId, userId);
    if (existingForUser) {
      const existingObj = await storage.getObject(existingForUser.storageKey);
      if (!existingObj) {
        const inlineBytes =
          extractInlineAssetBytes(existingForUser) ??
          parseDataUrlBytes(payload.dataUrl);
        if (inlineBytes && inlineBytes.byteLength <= maxBytes) {
          await storage
            .putObject({
              key: existingForUser.storageKey,
              body: inlineBytes,
              contentType: existingForUser.mimeType,
            })
            .catch(() => undefined);
        }
      }
      continue;
    }

    const bytes = parseDataUrlBytes(payload.dataUrl);
    if (!bytes || bytes.byteLength < 16 || bytes.byteLength > maxBytes) {
      continue;
    }

    let imgMeta: ReturnType<typeof parseImageMetadata>;
    try {
      imgMeta = parseImageMetadata(bytes);
    } catch {
      continue;
    }

    const ext =
      imgMeta.mimeType === "image/png"
        ? "png"
        : imgMeta.mimeType === "image/webp"
          ? "webp"
          : "jpg";
    const kind: UserAssetKind = payload.kind ?? "generated_image";
    const storageKey = `rehydrated/${userId}/${kind}/${cleanId}.${ext}`;

    // Ensure storageKey doesn't collide with another user
    const existingByKey = await db.getUserAssetByStorageKey(storageKey);
    if (existingByKey && existingByKey.userId !== userId) {
      continue;
    }

    await storage.putObject({
      key: storageKey,
      body: bytes,
      contentType: imgMeta.mimeType,
    });

    const sha256 = await sha256Hex(bytes);
    const embedInline = shouldEmbedInlineServerlessMedia(
      storage.name,
      bytes.byteLength
    );

    try {
      await db.createUserAsset({
        id: cleanId,
        userId,
        assetKind: kind,
        label: (payload.label?.trim() || `${kind}-${cleanId.slice(0, 6)}`).slice(
          0,
          120
        ),
        mimeType: imgMeta.mimeType,
        storageKey,
        width: imgMeta.width ?? null,
        height: imgMeta.height ?? null,
        sizeBytes: bytes.byteLength,
        sha256,
        metadata: {
          rehydratedCrossLambda: true,
          aspectRatioLabel: imgMeta.aspectRatioLabel ?? null,
          ...(embedInline ? { inlineBase64: bytesToBase64(bytes) } : {}),
        },
      });
    } catch {
      // Ignore if concurrently created or ID collision
    }
  }
}
