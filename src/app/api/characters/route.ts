import { NextResponse } from "next/server";
import { z } from "zod";
import { apiError, parseJsonBody, withAuth } from "@/lib/api/http";
import { verifyUserOwnedReferences } from "@/lib/security/ownership";

const CharacterCreateSchema = z.object({
  characterCode: z.string().min(1).max(40).optional(),
  name: z.string().min(1).max(100),
  primaryFaceRef: z.string().min(1),
  fullBodyRef: z.string().nullable().optional(),
  identityDescription: z.string().max(800).default(""),
  hairStyle: z.string().max(120).default(""),
  hairColor: z.string().max(80).default(""),
  distinguishingFeatures: z.string().max(400).default(""),
  defaultOutfitRef: z.string().nullable().optional(),
  stylePreset: z.string().max(60).default("commercial"),
  attributeLocks: z
    .object({
      face: z.boolean().default(true),
      hair: z.boolean().default(true),
      outfit: z.boolean().default(true),
      style: z.boolean().default(false),
    })
    .default({ face: true, hair: true, outfit: true, style: false }),
  referenceRefs: z.array(z.string()).max(14).default([]),
  useApprovedOutputsAsRef: z.boolean().default(true),
});

export async function GET(req: Request) {
  const authRes = await withAuth(req);
  if (!authRes.ok) return authRes.response;
  const { db, user } = authRes.value;
  const profiles = await db.listCharacterProfiles(user.id);
  return NextResponse.json({ items: profiles });
}

export async function POST(req: Request) {
  const authRes = await withAuth(req);
  if (!authRes.ok) return authRes.response;
  const { db, user } = authRes.value;

  const parsed = await parseJsonBody(req, CharacterCreateSchema);
  if (!parsed.ok) return parsed.response;

  const ownershipErr = await verifyUserOwnedReferences(db, user.id, [
    parsed.data.primaryFaceRef,
    parsed.data.fullBodyRef,
    parsed.data.defaultOutfitRef,
    ...parsed.data.referenceRefs,
  ]);
  if (ownershipErr) {
    return apiError(ownershipErr, 403);
  }

  const id = crypto.randomUUID();
  const code =
    parsed.data.characterCode?.trim() ||
    `CHAR-${id.slice(0, 6).toUpperCase()}`;

  const profile = await db.createCharacterProfile({
    id,
    userId: user.id,
    characterCode: code,
    name: parsed.data.name.trim(),
    primaryFaceRef: parsed.data.primaryFaceRef,
    fullBodyRef: parsed.data.fullBodyRef ?? null,
    identityDescription: parsed.data.identityDescription,
    hairStyle: parsed.data.hairStyle,
    hairColor: parsed.data.hairColor,
    distinguishingFeatures: parsed.data.distinguishingFeatures,
    defaultOutfitRef: parsed.data.defaultOutfitRef ?? null,
    stylePreset: parsed.data.stylePreset,
    attributeLocks: parsed.data.attributeLocks,
    referenceRefs: parsed.data.referenceRefs,
    approvedOutputAssetIds: [],
    useApprovedOutputsAsRef: parsed.data.useApprovedOutputsAsRef,
  });

  return NextResponse.json({ profile }, { status: 201 });
}
