import { NextResponse } from "next/server";
import { z } from "zod";
import { apiError, withAuth } from "@/lib/api/http";
import { buildUploadChunkStorageKey } from "@/lib/media/persist-upload";
import { sha256Hex } from "@/lib/security/crypto";
import { checkRateLimit } from "@/lib/security/rate-limit";

const MAX_SINGLE_CHUNK_BYTES = Math.floor(3.8 * 1024 * 1024);

const ChunkQuerySchema = z.object({
  uploadId: z.string().uuid(),
  chunkIndex: z.coerce.number().int().min(0).max(31),
  totalChunks: z.coerce.number().int().min(1).max(32),
  sha256: z
    .string()
    .regex(/^[0-9a-f]{64}$/i)
    .optional(),
});

export async function POST(req: Request) {
  const authRes = await withAuth(req, { requireStorage: true });
  if (!authRes.ok) return authRes.response;
  const { ctx, db, storage, user } = authRes.value;

  const rl = await checkRateLimit(db, "upload_chunk", user.id, 240, 60_000);
  if (!rl.allowed) {
    return apiError("Upload chunk rate limit exceeded", 429);
  }

  const url = new URL(req.url);
  const rawSha = url.searchParams.get("sha256")?.trim() || undefined;
  const parsed = ChunkQuerySchema.safeParse({
    uploadId: url.searchParams.get("uploadId") ?? "",
    chunkIndex: url.searchParams.get("chunkIndex") ?? "",
    totalChunks: url.searchParams.get("totalChunks") ?? "",
    sha256: rawSha,
  });

  if (!parsed.success || parsed.data.chunkIndex >= parsed.data.totalChunks) {
    return apiError("Invalid chunk upload parameters", 400);
  }

  const bytes = new Uint8Array(await req.arrayBuffer());
  if (bytes.byteLength <= 0) {
    return apiError("Empty chunk body", 400);
  }
  if (bytes.byteLength > MAX_SINGLE_CHUNK_BYTES) {
    return apiError("Chunk exceeds maximum per-request payload size (3.8 MB)", 413);
  }

  const maxTotalBytes = ctx.env.maxUploadSizeMb * 1024 * 1024;
  if (bytes.byteLength > maxTotalBytes) {
    return apiError(`Upload exceeds MAX_UPLOAD_SIZE_MB (${ctx.env.maxUploadSizeMb} MB)`, 413);
  }

  const chunkDigest = await sha256Hex(bytes);
  if (
    parsed.data.sha256 &&
    parsed.data.sha256.toLowerCase() !== chunkDigest.toLowerCase()
  ) {
    return apiError("Chunk SHA-256 checksum mismatch", 400);
  }

  const chunkKey = buildUploadChunkStorageKey(
    user.id,
    parsed.data.uploadId,
    parsed.data.chunkIndex
  );

  await storage.putObject({
    key: chunkKey,
    body: bytes,
    contentType: "application/octet-stream",
  });

  return NextResponse.json({
    ok: true,
    uploadId: parsed.data.uploadId,
    chunkIndex: parsed.data.chunkIndex,
    sizeBytes: bytes.byteLength,
    sha256: chunkDigest,
  });
}
