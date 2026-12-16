import { NextResponse } from "next/server";
import { z } from "zod";
import { apiError } from "@/lib/api/http";
import type { DatabaseProvider, UserAssetRecord } from "@/lib/db/types";
import { parseImageMetadata } from "@/lib/media/image-metadata";
import {
  extractInlineAssetDataUrl,
  shouldEmbedInlineServerlessMedia,
  toRelativeBrowserMediaUrl,
} from "@/lib/media/serverless-inline";
import { bytesToBase64, sha256Hex } from "@/lib/security/crypto";
import type { StorageProvider } from "@/lib/storage/types";

export const UploadKindEnum = z.enum([
  "face",
  "model",
  "outfit",
  "accessory",
  "pose",
  "product",
  "cropped_frame",
]);

export type UploadAssetKind = z.infer<typeof UploadKindEnum>;

export function buildUploadChunkStorageKey(
  userId: string,
  uploadId: string,
  chunkIndex: number
): string {
  return `upload-chunks/${userId}/${uploadId}/${String(chunkIndex).padStart(3, "0")}.part`;
}

export interface PersistValidatedUploadParams {
  bytes: Uint8Array;
  kind: UploadAssetKind;
  label?: string;
  originalName?: string;
  maxUploadSizeMb: number;
  userId: string;
  db: DatabaseProvider;
  storage: StorageProvider;
  /** Deterministic UUID (e.g. uploadId or presigned assetId) to guarantee retry idempotency */
  deterministicAssetId?: string;
  /** Optional client-computed SHA-256 hex digest for end-to-end integrity verification */
  expectedSha256?: string;
  /** Set when verifying an already-uploaded presigned object in storage */
  preUploadedStorageKey?: string;
}

export interface PersistedUploadAsset extends UserAssetRecord {
  signedUrl: string;
  inlineDataUrl?: string | null;
}

export async function persistValidatedImageUpload(
  params: PersistValidatedUploadParams
): Promise<NextResponse> {
  const {
    bytes,
    kind,
    label,
    originalName,
    maxUploadSizeMb,
    userId,
    db,
    storage,
    deterministicAssetId,
    expectedSha256,
    preUploadedStorageKey,
  } = params;

  if (deterministicAssetId) {
    const existing = await db.getUserAssetById(deterministicAssetId, userId);
    if (existing) {
      const rawSigned = await storage.getSignedReadUrl(existing.storageKey, 3600);
      const signedUrl = toRelativeBrowserMediaUrl(rawSigned) ?? rawSigned;
      const inlineDataUrl = extractInlineAssetDataUrl(existing);
      const asset: PersistedUploadAsset = {
        ...existing,
        signedUrl,
        ...(inlineDataUrl ? { inlineDataUrl } : {}),
      };
      return NextResponse.json({ asset, deduplicated: true }, { status: 200 });
    }
  }

  const cleanupOrphanIfNeeded = async () => {
    if (preUploadedStorageKey) {
      await storage.deleteObject(preUploadedStorageKey).catch(() => undefined);
    }
  };

  const maxBytes = maxUploadSizeMb * 1024 * 1024;
  if (bytes.byteLength <= 0 || bytes.byteLength > maxBytes) {
    await cleanupOrphanIfNeeded();
    return apiError(
      `File size must be between 1 byte and ${maxUploadSizeMb} MB`,
      413
    );
  }

  const digest = await sha256Hex(bytes);
  if (
    expectedSha256 &&
    expectedSha256.trim().toLowerCase() !== digest.toLowerCase()
  ) {
    await cleanupOrphanIfNeeded();
    return apiError(
      "Upload SHA-256 checksum mismatch (corrupted transfer). Please retry upload.",
      400
    );
  }

  let meta;
  try {
    meta = parseImageMetadata(bytes);
  } catch (err) {
    await cleanupOrphanIfNeeded();
    return apiError(
      err instanceof Error ? err.message : "Invalid image file binary",
      415
    );
  }

  const ext =
    meta.mimeType === "image/png"
      ? "png"
      : meta.mimeType === "image/webp"
        ? "webp"
        : "jpg";
  const assetId = deterministicAssetId ?? crypto.randomUUID();
  const storageKey =
    preUploadedStorageKey ?? `uploads/${userId}/${kind}/${assetId}.${ext}`;

  if (!preUploadedStorageKey) {
    await storage.putObject({
      key: storageKey,
      body: bytes,
      contentType: meta.mimeType,
    });
  }

  const safeLabel =
    (label ?? "").trim().slice(0, 80) ||
    (originalName ?? "").trim().slice(0, 80) ||
    `${kind}-${assetId.slice(0, 6)}`;

  const embedInline = shouldEmbedInlineServerlessMedia(
    storage.name,
    bytes.byteLength
  );
  const inlineBase64 = embedInline ? bytesToBase64(bytes) : undefined;

  let record: UserAssetRecord;
  try {
    record = await db.createUserAsset({
      id: assetId,
      userId,
      assetKind: kind,
      label: safeLabel,
      mimeType: meta.mimeType,
      storageKey,
      width: meta.width ?? null,
      height: meta.height ?? null,
      sizeBytes: bytes.byteLength,
      sha256: digest,
      metadata: {
        originalName: (originalName || label || safeLabel).slice(0, 120),
        aspectRatioLabel: meta.aspectRatioLabel ?? null,
        ...(inlineBase64 ? { inlineBase64 } : {}),
      },
    });
  } catch (err) {
    // Handle concurrent duplicate retry race gracefully
    if (deterministicAssetId) {
      const raced = await db.getUserAssetById(deterministicAssetId, userId);
      if (raced) {
        const rawSigned = await storage.getSignedReadUrl(raced.storageKey, 3600);
        const signedUrl = toRelativeBrowserMediaUrl(rawSigned) ?? rawSigned;
        return NextResponse.json(
          { asset: { ...raced, signedUrl }, deduplicated: true },
          { status: 200 }
        );
      }
    }
    if (!preUploadedStorageKey) {
      await storage.deleteObject(storageKey).catch(() => undefined);
    }
    throw err;
  }

  const rawSigned = await storage.getSignedReadUrl(storageKey, 3600);
  const signedUrl = toRelativeBrowserMediaUrl(rawSigned) ?? rawSigned;
  const inlineDataUrl = inlineBase64
    ? `data:${meta.mimeType};base64,${inlineBase64}`
    : null;
  const asset: PersistedUploadAsset = {
    ...record,
    signedUrl,
    ...(inlineDataUrl ? { inlineDataUrl } : {}),
  };
  return NextResponse.json({ asset, deduplicated: false }, { status: 201 });
}
