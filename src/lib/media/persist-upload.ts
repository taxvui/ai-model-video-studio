import { NextResponse } from "next/server";
import { z } from "zod";
import { apiError } from "@/lib/api/http";
import type { DatabaseProvider, UserAssetRecord } from "@/lib/db/types";
import { parseImageMetadata } from "@/lib/media/image-metadata";
import { sha256Hex } from "@/lib/security/crypto";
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

export interface PersistValidatedUploadParams {
  bytes: Uint8Array;
  kind: UploadAssetKind;
  label?: string;
  originalName?: string;
  maxUploadSizeMb: number;
  userId: string;
  db: DatabaseProvider;
  storage: StorageProvider;
}

export interface PersistedUploadAsset extends UserAssetRecord {
  signedUrl: string;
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
  } = params;

  const maxBytes = maxUploadSizeMb * 1024 * 1024;
  if (bytes.byteLength <= 0 || bytes.byteLength > maxBytes) {
    return apiError(
      `File size must be between 1 byte and ${maxUploadSizeMb} MB`,
      413
    );
  }

  let meta;
  try {
    meta = parseImageMetadata(bytes);
  } catch (err) {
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
  const assetId = crypto.randomUUID();
  const storageKey = `uploads/${userId}/${kind}/${assetId}.${ext}`;
  const digest = await sha256Hex(bytes);

  await storage.putObject({
    key: storageKey,
    body: bytes,
    contentType: meta.mimeType,
  });

  const safeLabel =
    (label ?? "").trim().slice(0, 80) ||
    (originalName ?? "").trim().slice(0, 80) ||
    `${kind}-${assetId.slice(0, 6)}`;

  const record = await db.createUserAsset({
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
    },
  });

  const signedUrl = await storage.getSignedReadUrl(storageKey, 3600);
  const asset: PersistedUploadAsset = { ...record, signedUrl };
  return NextResponse.json({ asset }, { status: 201 });
}
