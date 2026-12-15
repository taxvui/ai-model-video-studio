import { NextResponse } from "next/server";
import { z } from "zod";
import { apiError, parseJsonBody, withAuth } from "@/lib/api/http";

const IdeaPatchSchema = z.object({
  title: z.string().min(1).max(200).optional(),
  promptVi: z.string().min(1).optional(),
  promptEn: z.string().min(1).optional(),
  negativePrompt: z.string().optional(),
  durationSeconds: z.number().int().min(5).max(30).optional(),
  recommendedAspectRatio: z.string().optional(),
  voiceoverScript: z.string().optional(),
  cta: z.string().optional(),
  isSaved: z.boolean().optional(),
});

export async function PATCH(
  req: Request,
  context: { params: Promise<{ id: string }> }
) {
  const authRes = await withAuth(req);
  if (!authRes.ok) return authRes.response;
  const { db, user } = authRes.value;
  const { id } = await context.params;

  const parsed = await parseJsonBody(req, IdeaPatchSchema);
  if (!parsed.ok) return parsed.response;

  const updated = await db.updateVideoIdea(id, user.id, parsed.data);
  if (!updated) return apiError("Video idea not found", 404);
  return NextResponse.json({ idea: updated });
}

export async function DELETE(
  req: Request,
  context: { params: Promise<{ id: string }> }
) {
  const authRes = await withAuth(req);
  if (!authRes.ok) return authRes.response;
  const { db, user } = authRes.value;
  const { id } = await context.params;

  const deleted = await db.deleteVideoIdea(id, user.id);
  if (!deleted) return apiError("Video idea not found", 404);
  return NextResponse.json({ ok: true });
}
