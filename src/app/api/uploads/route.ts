import { NextResponse } from "next/server";
import { z } from "zod";
import { apiError, withAuth } from "@/lib/api/http";
import type { UserAssetKind } from "@/lib/db/types";
import {
  persistValidatedImageUpload,
  UploadKindEnum,
} from "@/lib/media/persist-upload";
import {
  extractInlineAssetDataUrl,
  isZeroDbEphemeralServerless,
  toRelativeBrowserMediaUrl,
} from "@/lib/media/serverless-inline";
import { checkRateLimit } from "@/lib/security/rate-limit";

const OptionalUuidSchema = z.string().uuid();
const OptionalSha256Schema = z.string().regex(/^[0-9a-f]{64}$/i);

export async function GET(req: Request) {
  const authRes = await withAuth(req);
  if (!authRes.ok) return authRes.response;
  const { ctx, db, storage, user } = authRes.value;

  const url = new URL(req.url);
  const kind = url.searchParams.get("kind") as UserAssetKind | null;
  const assets = await db.listUserAssets(user.id, kind ?? undefined, 80);
  const preferInline = isZeroDbEphemeralServerless(ctx);

  const enriched = await Promise.all(
    assets.map(async (a) => {
      const inlineUrl = preferInline ? extractInlineAssetDataUrl(a) : null;
      const rawSigned = await storage.getSignedReadUrl(a.storageKey, 3600);
      return {
        ...a,
        signedUrl:
          inlineUrl ?? toRelativeBrowserMediaUrl(rawSigned) ?? rawSigned,
      };
    })
  );

  return NextResponse.json({ items: enriched });
}

export async function POST(req: Request) {
  const authRes = await withAuth(req, { requireStorage: true });
  if (!authRes.ok) return authRes.response;
  const { ctx, db, storage, user } = authRes.value;

  const rl = await checkRateLimit(db, "upload", user.id, 40, 60_000);
  if (!rl.allowed) {
    return apiError("Upload rate limit exceeded", 429);
  }

  // Fast idempotency check before reading multipart body on retry
  const rawUploadIdHeader = req.headers.get("x-upload-id")?.trim();
  const parsedUploadId = rawUploadIdHeader
    ? OptionalUuidSchema.safeParse(rawUploadIdHeader)
    : null;
  if (parsedUploadId?.success) {
    const existing = await db.getUserAssetById(parsedUploadId.data, user.id);
    if (existing) {
      const rawSigned = await storage.getSignedReadUrl(existing.storageKey, 3600);
      const signedUrl = toRelativeBrowserMediaUrl(rawSigned) ?? rawSigned;
      return NextResponse.json(
        { asset: { ...existing, signedUrl }, deduplicated: true },
        { status: 200 }
      );
    }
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
  const rawSha256 = (
    req.headers.get("x-content-sha256") ??
    String(form.get("sha256") ?? "")
  ).trim();
  if (rawSha256 && !OptionalSha256Schema.safeParse(rawSha256).success) {
    return apiError("Invalid SHA-256 digest format", 400);
  }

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
  return persistValidatedImageUpload({
    bytes,
    kind: kindParsed.data,
    label: rawLabel,
    originalName: file.name,
    maxUploadSizeMb: ctx.env.maxUploadSizeMb,
    userId: user.id,
    db,
    storage,
    deterministicAssetId: parsedUploadId?.success ? parsedUploadId.data : undefined,
    expectedSha256: rawSha256 || undefined,
  });
}
