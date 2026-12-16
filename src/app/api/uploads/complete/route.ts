import { NextResponse } from "next/server";
import { z } from "zod";
import { apiError, parseJsonBody, withAuth } from "@/lib/api/http";
import {
  buildUploadChunkStorageKey,
  persistValidatedImageUpload,
  UploadKindEnum,
} from "@/lib/media/persist-upload";
import { checkRateLimit } from "@/lib/security/rate-limit";
import { readStreamToBytes } from "@/lib/storage/types";

const CompleteChunksSchema = z.object({
  mode: z.literal("chunks").default("chunks"),
  uploadId: z.string().uuid(),
  totalChunks: z.number().int().min(1).max(32),
  kind: UploadKindEnum,
  label: z.string().max(120).optional(),
  originalName: z.string().max(160).optional(),
  expectedSha256: z
    .string()
    .regex(/^[0-9a-f]{64}$/i)
    .optional(),
  expectedSizeBytes: z.number().int().positive().optional(),
});

const CompletePresignedSchema = z.object({
  mode: z.literal("presigned"),
  assetId: z.string().uuid(),
  storageKey: z.string().min(10).max(300),
  kind: UploadKindEnum,
  label: z.string().max(120).optional(),
  originalName: z.string().max(160).optional(),
  expectedSha256: z
    .string()
    .regex(/^[0-9a-f]{64}$/i)
    .optional(),
});

const CompleteUploadSchema = z.union([
  CompletePresignedSchema,
  CompleteChunksSchema,
]);

export async function POST(req: Request) {
  const authRes = await withAuth(req, { requireStorage: true });
  if (!authRes.ok) return authRes.response;
  const { ctx, db, storage, user } = authRes.value;

  const rl = await checkRateLimit(db, "upload", user.id, 40, 60_000);
  if (!rl.allowed) {
    return apiError("Upload rate limit exceeded", 429);
  }

  const parsed = await parseJsonBody(req, CompleteUploadSchema);
  if (!parsed.ok) return parsed.response;

  // 1. Presigned direct-to-storage upload verification & registration
  if (parsed.data.mode === "presigned") {
    const {
      assetId,
      storageKey,
      kind,
      label,
      originalName,
      expectedSha256,
    } = parsed.data;

    const expectedPrefix = `uploads/${user.id}/${kind}/${assetId}.`;
    if (
      !storageKey.startsWith(expectedPrefix) ||
      storageKey.includes("..")
    ) {
      return apiError("Unauthorized or malformed presigned storageKey", 403);
    }

    const existing = await db.getUserAssetById(assetId, user.id);
    if (existing) {
      const signedUrl = await storage.getSignedReadUrl(existing.storageKey, 3600);
      return NextResponse.json(
        { asset: { ...existing, signedUrl }, deduplicated: true },
        { status: 200 }
      );
    }

    const obj = await storage.getObject(storageKey);
    if (!obj) {
      return apiError("Presigned upload object not found in storage", 400);
    }
    const bytes = await readStreamToBytes(obj.body);

    return persistValidatedImageUpload({
      bytes,
      kind,
      label,
      originalName,
      maxUploadSizeMb: ctx.env.maxUploadSizeMb,
      userId: user.id,
      db,
      storage,
      deterministicAssetId: assetId,
      expectedSha256,
      preUploadedStorageKey: storageKey,
    });
  }

  // 2. Chunked upload assembly, checksum verification & idempotent persistence
  const {
    uploadId,
    totalChunks,
    kind,
    label,
    originalName,
    expectedSha256,
    expectedSizeBytes,
  } = parsed.data;

  // Check retry idempotency BEFORE looking up temporary chunks (since first completion deletes chunks)
  const existing = await db.getUserAssetById(uploadId, user.id);
  if (existing) {
    const signedUrl = await storage.getSignedReadUrl(existing.storageKey, 3600);
    return NextResponse.json(
      { asset: { ...existing, signedUrl }, deduplicated: true },
      { status: 200 }
    );
  }

  const maxBytes = ctx.env.maxUploadSizeMb * 1024 * 1024;
  const chunkKeys = Array.from({ length: totalChunks }, (_, idx) =>
    buildUploadChunkStorageKey(user.id, uploadId, idx)
  );

  let shouldDeleteChunks = false;
  try {
    const partBuffers: Uint8Array[] = [];
    let totalBytes = 0;

    for (let idx = 0; idx < totalChunks; idx += 1) {
      const obj = await storage.getObject(chunkKeys[idx]);
      if (!obj) {
        return apiError(
          `Missing uploaded chunk ${idx + 1}/${totalChunks}. Please retry upload.`,
          400
        );
      }
      const chunkBytes = await readStreamToBytes(obj.body);
      totalBytes += chunkBytes.byteLength;
      if (totalBytes > maxBytes) {
        shouldDeleteChunks = true;
        return apiError(
          `File size must be between 1 byte and ${ctx.env.maxUploadSizeMb} MB`,
          413
        );
      }
      partBuffers.push(chunkBytes);
    }

    // All chunks read; ensure temporary parts are always cleaned up from this point on
    shouldDeleteChunks = true;

    if (
      expectedSizeBytes !== undefined &&
      totalBytes !== expectedSizeBytes
    ) {
      return apiError(
        `Assembled chunk size (${totalBytes} B) does not match expected file size (${expectedSizeBytes} B).`,
        400
      );
    }

    const merged = new Uint8Array(totalBytes);
    let offset = 0;
    for (const part of partBuffers) {
      merged.set(part, offset);
      offset += part.byteLength;
    }

    return await persistValidatedImageUpload({
      bytes: merged,
      kind,
      label,
      originalName,
      maxUploadSizeMb: ctx.env.maxUploadSizeMb,
      userId: user.id,
      db,
      storage,
      deterministicAssetId: uploadId,
      expectedSha256,
    });
  } finally {
    if (shouldDeleteChunks) {
      await Promise.allSettled(
        chunkKeys.map((key) => storage.deleteObject(key))
      );
    }
  }
}
