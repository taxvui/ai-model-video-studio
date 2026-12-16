import { NextResponse } from "next/server";
import { z } from "zod";
import { apiError, parseJsonBody, withAuth } from "@/lib/api/http";
import { verifyUserOwnedReferences } from "@/lib/security/ownership";

const ProductPatchSchema = z.object({
  name: z.string().min(1).max(120).optional(),
  brandName: z.string().max(100).optional(),
  description: z.string().max(1000).optional(),
  highlights: z.array(z.string().max(200)).max(12).optional(),
  exactColors: z.string().max(240).optional(),
  exactMaterials: z.string().max(240).optional(),
  brandColors: z.array(z.string().max(40)).max(8).optional(),
  preservePackaging: z.boolean().optional(),
  preserveLogoText: z.boolean().optional(),
  referenceAssetIds: z.array(z.string()).max(6).optional(),
});

export async function PATCH(
  req: Request,
  context: { params: Promise<{ id: string }> }
) {
  const authRes = await withAuth(req);
  if (!authRes.ok) return authRes.response;
  const { db, user } = authRes.value;
  const { id } = await context.params;

  const parsed = await parseJsonBody(req, ProductPatchSchema);
  if (!parsed.ok) return parsed.response;

  if (parsed.data.referenceAssetIds) {
    const ownershipErr = await verifyUserOwnedReferences(
      db,
      user.id,
      parsed.data.referenceAssetIds
    );
    if (ownershipErr) {
      return apiError(ownershipErr, 403);
    }
  }

  const updated = await db.updateProduct(id, user.id, parsed.data);
  if (!updated) return apiError("Product not found", 404);
  return NextResponse.json({ product: updated });
}

export async function DELETE(
  req: Request,
  context: { params: Promise<{ id: string }> }
) {
  const authRes = await withAuth(req);
  if (!authRes.ok) return authRes.response;
  const { db, user } = authRes.value;
  const { id } = await context.params;
  const deleted = await db.deleteProduct(id, user.id);
  if (!deleted) return apiError("Product not found", 404);
  return NextResponse.json({ ok: true });
}
