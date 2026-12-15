import { NextResponse } from "next/server";
import { z } from "zod";
import { parseJsonBody, withAuth } from "@/lib/api/http";

const AddItemSchema = z.object({
  itemType: z.enum(["asset", "idea", "job"]),
  itemId: z.string().min(1),
});

export async function GET(
  req: Request,
  context: { params: Promise<{ id: string }> }
) {
  const authRes = await withAuth(req);
  if (!authRes.ok) return authRes.response;
  const { db, user } = authRes.value;
  const { id } = await context.params;
  const items = await db.listCollectionItems(id, user.id);
  return NextResponse.json({ items });
}

export async function POST(
  req: Request,
  context: { params: Promise<{ id: string }> }
) {
  const authRes = await withAuth(req);
  if (!authRes.ok) return authRes.response;
  const { db, user } = authRes.value;
  const { id } = await context.params;

  const parsed = await parseJsonBody(req, AddItemSchema);
  if (!parsed.ok) return parsed.response;

  const item = await db.addCollectionItem({
    id: crypto.randomUUID(),
    collectionId: id,
    userId: user.id,
    itemType: parsed.data.itemType,
    itemId: parsed.data.itemId,
  });
  return NextResponse.json({ item }, { status: 201 });
}
