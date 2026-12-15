import { NextResponse } from "next/server";
import { z } from "zod";
import { parseJsonBody, withAuth } from "@/lib/api/http";

const CreateCollectionSchema = z.object({
  name: z.string().min(1).max(120),
  description: z.string().max(400).default(""),
});

export async function GET(req: Request) {
  const authRes = await withAuth(req);
  if (!authRes.ok) return authRes.response;
  const { db, user } = authRes.value;
  const items = await db.listCollections(user.id);
  return NextResponse.json({ items });
}

export async function POST(req: Request) {
  const authRes = await withAuth(req);
  if (!authRes.ok) return authRes.response;
  const { db, user } = authRes.value;

  const parsed = await parseJsonBody(req, CreateCollectionSchema);
  if (!parsed.ok) return parsed.response;

  const collection = await db.createCollection({
    id: crypto.randomUUID(),
    userId: user.id,
    name: parsed.data.name,
    description: parsed.data.description,
  });
  return NextResponse.json({ collection }, { status: 201 });
}
