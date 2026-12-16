import { NextResponse } from "next/server";
import { z } from "zod";
import { apiError, parseJsonBody, withAuth } from "@/lib/api/http";
import { verifyUserOwnedReferences } from "@/lib/security/ownership";

const CharacterPatchSchema = z.object({
  name: z.string().min(1).max(100).optional(),
  primaryFaceRef: z.string().min(1).optional(),
  fullBodyRef: z.string().nullable().optional(),
  identityDescription: z.string().max(800).optional(),
  hairStyle: z.string().max(120).optional(),
  hairColor: z.string().max(80).optional(),
  distinguishingFeatures: z.string().max(400).optional(),
  defaultOutfitRef: z.string().nullable().optional(),
  stylePreset: z.string().max(60).optional(),
  attributeLocks: z
    .object({
      face: z.boolean(),
      hair: z.boolean(),
      outfit: z.boolean(),
      style: z.boolean(),
    })
    .optional(),
  referenceRefs: z.array(z.string()).max(14).optional(),
  approvedOutputAssetIds: z.array(z.string()).max(30).optional(),
  approveAssetId: z.string().optional(),
  useApprovedOutputsAsRef: z.boolean().optional(),
});

export async function GET(
  req: Request,
  context: { params: Promise<{ id: string }> }
) {
  const authRes = await withAuth(req);
  if (!authRes.ok) return authRes.response;
  const { db, user } = authRes.value;
  const { id } = await context.params;
  const profile = await db.getCharacterProfileById(id, user.id);
  if (!profile) return apiError("Character profile not found", 404);
  return NextResponse.json({ profile });
}

export async function PATCH(
  req: Request,
  context: { params: Promise<{ id: string }> }
) {
  const authRes = await withAuth(req);
  if (!authRes.ok) return authRes.response;
  const { db, user } = authRes.value;
  const { id } = await context.params;

  const parsed = await parseJsonBody(req, CharacterPatchSchema);
  if (!parsed.ok) return parsed.response;

  const existing = await db.getCharacterProfileById(id, user.id);
  if (!existing) return apiError("Character profile not found", 404);

  const { approveAssetId, ...rest } = parsed.data;
  const ownershipErr = await verifyUserOwnedReferences(db, user.id, [
    rest.primaryFaceRef,
    rest.fullBodyRef,
    rest.defaultOutfitRef,
    ...(rest.referenceRefs ?? []),
    ...(rest.approvedOutputAssetIds ?? []),
    approveAssetId,
  ]);
  if (ownershipErr) {
    return apiError(ownershipErr, 403);
  }

  let nextApproved = rest.approvedOutputAssetIds ?? existing.approvedOutputAssetIds;
  if (approveAssetId && !nextApproved.includes(approveAssetId)) {
    nextApproved = [approveAssetId, ...nextApproved].slice(0, 30);
  }

  const updated = await db.updateCharacterProfile(id, user.id, {
    ...rest,
    approvedOutputAssetIds: nextApproved,
  });

  return NextResponse.json({ profile: updated });
}

export async function DELETE(
  req: Request,
  context: { params: Promise<{ id: string }> }
) {
  const authRes = await withAuth(req);
  if (!authRes.ok) return authRes.response;
  const { db, user } = authRes.value;
  const { id } = await context.params;
  const deleted = await db.deleteCharacterProfile(id, user.id);
  if (!deleted) return apiError("Character profile not found", 404);
  return NextResponse.json({ ok: true });
}
