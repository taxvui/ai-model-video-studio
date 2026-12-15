import type { DatabaseProvider } from "@/lib/db/types";

export interface RateLimitResult {
  allowed: boolean;
  remaining: number;
  limit: number;
}

export async function checkRateLimit(
  db: DatabaseProvider,
  scope: string,
  subjectKey: string,
  limit: number,
  windowMs = 60_000
): Promise<RateLimitResult> {
  const bucketKey = `${scope}:${subjectKey}`;
  const count = await db.incrementRateLimit(bucketKey, windowMs);
  return {
    allowed: count <= limit,
    remaining: Math.max(0, limit - count),
    limit,
  };
}

export function getClientIp(req: Request): string {
  const cfIp = req.headers.get("cf-connecting-ip");
  if (cfIp) return cfIp.trim();
  const forwarded = req.headers.get("x-forwarded-for");
  if (forwarded) return forwarded.split(",")[0]?.trim() || "unknown";
  return "127.0.0.1";
}
