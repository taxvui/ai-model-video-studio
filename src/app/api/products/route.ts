import { NextResponse } from "next/server";
import { z } from "zod";
import { apiError, parseJsonBody, withAuth } from "@/lib/api/http";
import { verifyUserOwnedReferences } from "@/lib/security/ownership";

const ProductCreateSchema = z.object({
  name: z.string().min(1).max(120),
  brandName: z.string().max(100).default(""),
  description: z.string().max(1000).default(""),
  highlights: z.array(z.string().max(200)).max(12).default([]),
  exactColors: z.string().max(240).default(""),
  exactMaterials: z.string().max(240).default(""),
  brandColors: z.array(z.string().max(40)).max(8).default([]),
  preservePackaging: z.boolean().default(true),
  preserveLogoText: z.boolean().default(true),
  referenceAssetIds: z.array(z.string()).max(6).default([]),
});

export async function GET(req: Request) {
  const authRes = await withAuth(req);
  if (!authRes.ok) return authRes.response;
  const { db, storage, user } = authRes.value;
  const products = await db.listProducts(user.id);

  const enriched = await Promise.all(
    products.map(async (p) => {
      const firstAssetId = p.referenceAssetIds[0];
      let previewUrl: string | null = null;
      if (firstAssetId) {
        const asset = await db.getUserAssetById(firstAssetId, user.id);
        if (asset) {
          previewUrl = await storage.getSignedReadUrl(asset.storageKey, 3600);
        }
      }
      return { ...p, previewUrl };
    })
  );

  return NextResponse.json({ items: enriched });
}

export async function POST(req: Request) {
  const authRes = await withAuth(req);
  if (!authRes.ok) return authRes.response;
  const { db, user } = authRes.value;

  const parsed = await parseJsonBody(req, ProductCreateSchema);
  if (!parsed.ok) return parsed.response;

  const ownershipErr = await verifyUserOwnedReferences(
    db,
    user.id,
    parsed.data.referenceAssetIds
  );
  if (ownershipErr) {
    return apiError(ownershipErr, 403);
  }

  const product = await db.createProduct({
    id: crypto.randomUUID(),
    userId: user.id,
    ...parsed.data,
  });

  return NextResponse.json({ product }, { status: 201 });
}
