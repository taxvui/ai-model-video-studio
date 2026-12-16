import { z } from "zod";
import { apiError, parseJsonBody, withAuth } from "@/lib/api/http";
import {
  persistValidatedImageUpload,
  UploadKindEnum,
} from "@/lib/media/persist-upload";
import { checkRateLimit } from "@/lib/security/rate-limit";
import { readStreamToBytes } from "@/lib/storage/types";
import { buildUploadChunkStorageKey } from "../chunk/route";

const CompleteUploadSchema = z.object({
  uploadId: z.string().uuid(),
  totalChunks: z.number().int().min(1).max(32),
  kind: UploadKindEnum,
  label: z.string().max(120).optional(),
  originalName: z.string().max(160).optional(),
});

export async function POST(req: Request) {
  const authRes = await withAuth(req);
  if (!authRes.ok) return authRes.response;
  const { ctx, db, storage, user } = authRes.value;

  const rl = await checkRateLimit(db, "upload", user.id, 40, 60_000);
  if (!rl.allowed) {
    return apiError("Upload rate limit exceeded", 429);
  }

  const parsed = await parseJsonBody(req, CompleteUploadSchema);
  if (!parsed.ok) return parsed.response;

  const { uploadId, totalChunks, kind, label, originalName } = parsed.data;
  const maxBytes = ctx.env.maxUploadSizeMb * 1024 * 1024;
  const chunkKeys = Array.from({ length: totalChunks }, (_, idx) =>
    buildUploadChunkStorageKey(user.id, uploadId, idx)
  );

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
        return apiError(
          `File size must be between 1 byte and ${ctx.env.maxUploadSizeMb} MB`,
          413
        );
      }
      partBuffers.push(chunkBytes);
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
    });
  } finally {
    await Promise.allSettled(
      chunkKeys.map((key) => storage.deleteObject(key))
    );
  }
}
