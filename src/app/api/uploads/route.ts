import { NextResponse } from "next/server";
import { z } from "zod";
import { apiError, withAuth } from "@/lib/api/http";
import type { UserAssetKind } from "@/lib/db/types";
import { parseImageMetadata } from "@/lib/media/image-metadata";
import { sha256Hex } from "@/lib/security/crypto";
import { checkRateLimit } from "@/lib/security/rate-limit";

const UploadKindEnum = z.enum([
  "face",
  "model",
  "outfit",
  "accessory",
  "pose",
  "product",
  "cropped_frame",
]);

export async function GET(req: Request) {
  const authRes = await withAuth(req);
  if (!authRes.ok) return authRes.response;
  const { db, storage, user } = authRes.value;

  const url = new URL(req.url);
  const kind = url.searchParams.get("kind") as UserAssetKind | null;
  const assets = await db.listUserAssets(user.id, kind ?? undefined, 80);

  const enriched = await Promise.all(
    assets.map(async (a) => ({
      ...a,
      signedUrl: await storage.getSignedReadUrl(a.storageKey, 3600),
    }))
  );

  return NextResponse.json({ items: enriched });
}

export async function POST(req: Request) {
  const authRes = await withAuth(req);
  if (!authRes.ok) return authRes.response;
  const { ctx, db, storage, user } = authRes.value;

  const rl = await checkRateLimit(db, "upload", user.id, 40, 60_000);
  if (!rl.allowed) {
    return apiError("Upload rate limit exceeded", 429);
  }

  let form: FormData;
  try {
    form = await req.formData();
  } catch {
    return apiError("Expected multipart/form-data upload", 400);
  }

  const file = form.get("file");
  const rawKind = String(form.get("kind") ?? "model");
  const rawLabel = String(form.get("label") ?? "").trim();

  const kindParsed = UploadKindEnum.safeParse(rawKind);
  if (!kindParsed.success) {
    return apiError("Invalid asset kind", 400);
  }

  if (!(file instanceof File)) {
    return apiError("Missing file field", 400);
  }

  const maxBytes = ctx.env.maxUploadSizeMb * 1024 * 1024;
  if (file.size <= 0 || file.size > maxBytes) {
    return apiError(
      `File size must be between 1 byte and ${ctx.env.maxUploadSizeMb} MB`,
      413
    );
  }

  const bytes = new Uint8Array(await file.arrayBuffer());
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
  const storageKey = `uploads/${user.id}/${kindParsed.data}/${assetId}.${ext}`;
  const digest = await sha256Hex(bytes);

  await storage.putObject({
    key: storageKey,
    body: bytes,
    contentType: meta.mimeType,
  });

  const record = await db.createUserAsset({
    id: assetId,
    userId: user.id,
    assetKind: kindParsed.data,
    label: rawLabel || file.name.slice(0, 80) || `${kindParsed.data}-${assetId.slice(0, 6)}`,
    mimeType: meta.mimeType,
    storageKey,
    width: meta.width ?? null,
    height: meta.height ?? null,
    sizeBytes: bytes.byteLength,
    sha256: digest,
    metadata: {
      originalName: file.name.slice(0, 120),
      aspectRatioLabel: meta.aspectRatioLabel ?? null,
    },
  });

  const signedUrl = await storage.getSignedReadUrl(storageKey, 3600);
  return NextResponse.json({ asset: { ...record, signedUrl } }, { status: 201 });
}
