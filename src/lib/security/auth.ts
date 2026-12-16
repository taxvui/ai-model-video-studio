import type { DatabaseProvider, UserRecord, UserRole } from "@/lib/db/types";
import type { RuntimeContext } from "@/lib/platform/env";
import {
  pbkdf2HashPassword,
  pbkdf2VerifyPassword,
  randomTokenHex,
  signPayloadToken,
  verifyPayloadToken,
} from "./crypto";
import { logEvent } from "./logger";

export const SESSION_COOKIE_NAME = "studio_session";
const SESSION_TTL_SECONDS = 60 * 60 * 24 * 7; // 7 days

export interface AuthUser {
  id: string;
  email: string;
  name: string;
  role: UserRole;
}

export function toPublicUser(user: UserRecord): AuthUser {
  return {
    id: user.id,
    email: user.email,
    name: user.name,
    role: user.role,
  };
}

export async function ensureAdminBootstrapped(
  ctx: RuntimeContext,
  db: DatabaseProvider
): Promise<{ hasUsers: boolean }> {
  const targetEmail = ctx.env.adminEmail.trim().toLowerCase();
  const initialPw = ctx.env.adminInitialPassword;

  if (initialPw && initialPw.length >= 8 && targetEmail) {
    const existingAdmin = await db.getUserByEmail(targetEmail);
    if (!existingAdmin) {
      const hash = await pbkdf2HashPassword(initialPw);
      await db.createUser({
        id: crypto.randomUUID(),
        email: targetEmail,
        name: "Studio Admin",
        role: "admin",
        passwordHash: hash,
      });
      logEvent("info", "auth.admin_bootstrapped", { email: targetEmail });
      return { hasUsers: true };
    }

    const matches = await pbkdf2VerifyPassword(initialPw, existingAdmin.passwordHash);
    if (!matches || existingAdmin.role !== "admin") {
      const newHash = await pbkdf2HashPassword(initialPw);
      await db.updateUserPassword(existingAdmin.id, newHash, "admin");
      logEvent("info", "auth.admin_synced_from_env", { email: targetEmail });
    }
    return { hasUsers: true };
  }

  const existingUsers = await db.listUsers();
  return { hasUsers: existingUsers.length > 0 };
}

export async function createSessionCookieHeader(
  ctx: RuntimeContext,
  db: DatabaseProvider,
  user: UserRecord
): Promise<{ cookieValue: string; setCookieHeader: string; expiresAt: string }> {
  const sessionId = crypto.randomUUID();
  const expUnix = Math.floor(Date.now() / 1000) + SESSION_TTL_SECONDS;
  const expiresAt = new Date(expUnix * 1000).toISOString();

  await db.createSession({
    id: sessionId,
    userId: user.id,
    expiresAt,
  });

  const cookieValue = await signPayloadToken(
    {
      sid: sessionId,
      uid: user.id,
      email: user.email,
      name: user.name,
      role: user.role,
      exp: expUnix,
    },
    ctx.env.authSecret
  );

  const isHttps = ctx.env.appUrl.startsWith("https://") || ctx.env.appEnv === "production";
  const parts = [
    `${SESSION_COOKIE_NAME}=${encodeURIComponent(cookieValue)}`,
    "Path=/",
    "HttpOnly",
    "SameSite=Lax",
    `Max-Age=${SESSION_TTL_SECONDS}`,
  ];
  if (isHttps) parts.push("Secure");

  return {
    cookieValue,
    setCookieHeader: parts.join("; "),
    expiresAt,
  };
}

export function buildClearSessionCookieHeader(ctx: RuntimeContext): string {
  const isHttps = ctx.env.appUrl.startsWith("https://") || ctx.env.appEnv === "production";
  const parts = [
    `${SESSION_COOKIE_NAME}=`,
    "Path=/",
    "HttpOnly",
    "SameSite=Lax",
    "Max-Age=0",
  ];
  if (isHttps) parts.push("Secure");
  return parts.join("; ");
}

export function parseCookieFromHeader(
  cookieHeader: string | null | undefined,
  name: string
): string | null {
  if (!cookieHeader) return null;
  const pairs = cookieHeader.split(";");
  for (const pair of pairs) {
    const eq = pair.indexOf("=");
    if (eq <= 0) continue;
    const k = pair.slice(0, eq).trim();
    if (k === name) {
      try {
        return decodeURIComponent(pair.slice(eq + 1).trim());
      } catch {
        return pair.slice(eq + 1).trim();
      }
    }
  }
  return null;
}

export async function authenticateRequest(
  req: Request,
  ctx: RuntimeContext,
  db: DatabaseProvider
): Promise<{ user: AuthUser; sessionId: string } | null> {
  const rawToken = parseCookieFromHeader(
    req.headers.get("cookie"),
    SESSION_COOKIE_NAME
  );
  if (!rawToken) return null;

  const payload = await verifyPayloadToken<{
    sid: string;
    uid: string;
    email?: string;
    name?: string;
    role: UserRole;
    exp: number;
  }>(rawToken, ctx.env.authSecret);
  if (!payload || !payload.sid || !payload.uid) return null;

  const session = await db.getSessionById(payload.sid);
  if (session && session.userId === payload.uid) {
    if (Date.parse(session.expiresAt) <= Date.now()) {
      await db.deleteSession(session.id);
      return null;
    }
    const user = await db.getUserById(session.userId);
    if (user) {
      return { user: toPublicUser(user), sessionId: session.id };
    }
  }

  // In free zero-DB serverless mode (sqlite-local / /tmp across multiple Vercel/Netlify Lambdas),
  // a different Lambda instance may receive a valid HMAC-SHA256 signed session cookie before its
  // local /tmp store has hydrated the user & session row. Auto-hydrate from the verified token.
  if (db.adapterName === "sqlite-local" && payload.email) {
    const expiresAt = new Date(payload.exp * 1000).toISOString();
    if (Date.parse(expiresAt) <= Date.now()) return null;

    let user =
      (await db.getUserById(payload.uid)) ??
      (await db.getUserByEmail(payload.email));
    if (!user) {
      user = await db.createUser({
        id: payload.uid,
        email: payload.email.trim().toLowerCase(),
        name: (payload.name || "Studio Admin").trim(),
        role: payload.role === "admin" ? "admin" : "creator",
        passwordHash: "hmac_session_hydrated",
      });
    }
    await db
      .createSession({
        id: payload.sid,
        userId: user.id,
        expiresAt,
      })
      .catch(() => undefined);
    return { user: toPublicUser(user), sessionId: payload.sid };
  }

  return null;
}

export async function verifyCredentials(
  db: DatabaseProvider,
  email: string,
  password: string
): Promise<UserRecord | null> {
  const user = await db.getUserByEmail(email);
  if (!user) return null;
  const ok = await pbkdf2VerifyPassword(password, user.passwordHash);
  return ok ? user : null;
}

export async function registerUser(
  db: DatabaseProvider,
  input: { email: string; name: string; password: string; role: UserRole }
): Promise<UserRecord> {
  const passwordHash = await pbkdf2HashPassword(input.password);
  return db.createUser({
    id: crypto.randomUUID(),
    email: input.email.trim().toLowerCase(),
    name: input.name.trim(),
    role: input.role,
    passwordHash,
  });
}

export function generateSafeRandomId(): string {
  return randomTokenHex(16);
}
