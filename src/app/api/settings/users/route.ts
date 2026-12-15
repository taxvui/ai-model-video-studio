import { NextResponse } from "next/server";
import { z } from "zod";
import { apiError, parseJsonBody, withAuth } from "@/lib/api/http";
import { registerUser, toPublicUser } from "@/lib/security/auth";

const CreateUserSchema = z.object({
  email: z.string().email(),
  name: z.string().min(1).max(80),
  password: z.string().min(8).max(128),
  role: z.enum(["admin", "creator"]).default("creator"),
});

const PatchUserSchema = z.object({
  id: z.string().min(1),
  role: z.enum(["admin", "creator"]),
});

export async function GET(req: Request) {
  const authRes = await withAuth(req, { adminOnly: true });
  if (!authRes.ok) return authRes.response;
  const { db } = authRes.value;
  const users = await db.listUsers();
  return NextResponse.json({ items: users.map(toPublicUser) });
}

export async function POST(req: Request) {
  const authRes = await withAuth(req, { adminOnly: true });
  if (!authRes.ok) return authRes.response;
  const { db } = authRes.value;

  const parsed = await parseJsonBody(req, CreateUserSchema);
  if (!parsed.ok) return parsed.response;

  const existing = await db.getUserByEmail(parsed.data.email);
  if (existing) {
    return apiError("A user with this email already exists", 409);
  }

  const user = await registerUser(db, parsed.data);
  return NextResponse.json({ user: toPublicUser(user) }, { status: 201 });
}

export async function PATCH(req: Request) {
  const authRes = await withAuth(req, { adminOnly: true });
  if (!authRes.ok) return authRes.response;
  const { db } = authRes.value;

  const parsed = await parseJsonBody(req, PatchUserSchema);
  if (!parsed.ok) return parsed.response;

  await db.updateUserRole(parsed.data.id, parsed.data.role);
  return NextResponse.json({ ok: true });
}
