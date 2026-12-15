import { NextResponse } from "next/server";
import { withAuth } from "@/lib/api/http";

export async function GET(req: Request) {
  const authRes = await withAuth(req);
  if (!authRes.ok) return authRes.response;
  const { db, user } = authRes.value;
  const url = new URL(req.url);
  const savedOnly = url.searchParams.get("saved") === "1";
  const items = await db.listVideoIdeas(user.id, savedOnly);
  return NextResponse.json({ items });
}
