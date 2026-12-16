import { NextResponse } from "next/server";
import { z } from "zod";
import { apiError, parseJsonBody, withAuth } from "@/lib/api/http";

const PresignSchema = z.object({
  kind: z.enum(["face", "model", "outfit", "accessory", "pose", "product", "cropped_frame"]),
  contentType: z.enum(["image/png", "image/jpeg", "image/webp"]),
  sizeBytes: z.number().int().positive(),
  label: z.string().min(1).max(120),
});

export async function POST(req: Request) {
  const authRes = await withAuth(req, { requireStorage: true });
  if (!authRes.ok) return authRes.response;
  const { ctx, storage, user } = authRes.value;

  const parsed = await parseJsonBody(req, PresignSchema);
  if (!parsed.ok) return parsed.response;

  const maxBytes = ctx.env.maxUploadSizeMb * 1024 * 1024;
  if (parsed.data.sizeBytes > maxBytes) {
    return apiError(`File exceeds MAX_UPLOAD_SIZE_MB (${ctx.env.maxUploadSizeMb} MB)`, 413);
  }

  if (!storage.createSignedUploadTarget) {
    return NextResponse.json({
      directUploadSupported: false,
      fallbackEndpoint: "/api/uploads",
    });
  }

  const ext =
    parsed.data.contentType === "image/png"
      ? "png"
      : parsed.data.contentType === "image/webp"
        ? "webp"
        : "jpg";
  const assetId = crypto.randomUUID();
  const storageKey = `uploads/${user.id}/${parsed.data.kind}/${assetId}.${ext}`;
  const target = await storage.createSignedUploadTarget(
    storageKey,
    parsed.data.contentType,
    maxBytes
  );

  return NextResponse.json({
    directUploadSupported: true,
    assetId,
    storageKey,
    ...target,
  });
}
