import { NextResponse } from "next/server";
import { z } from "zod";
import { parseJsonBody, withAuth } from "@/lib/api/http";

const BulkDeleteSchema = z.object({
  ids: z.array(z.string().min(1)).min(1).max(100),
});

export async function POST(req: Request) {
  const authRes = await withAuth(req);
  if (!authRes.ok) return authRes.response;
  const { db, user } = authRes.value;

  const parsed = await parseJsonBody(req, BulkDeleteSchema);
  if (!parsed.ok) return parsed.response;

  const deletedCount = await db.deleteJobs(parsed.data.ids, user.id);
  return NextResponse.json({ deletedCount });
}
