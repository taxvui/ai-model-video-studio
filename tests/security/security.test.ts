import { describe, expect, it } from "vitest";
import { createSqliteLocalProvider } from "@/lib/db/sqlite-local-provider";
import { parseImageMetadata } from "@/lib/media/image-metadata";
import { getRuntimeContext, getSafeDiagnosticStatus } from "@/lib/platform/env";
import { sanitizeForLog } from "@/lib/security/logger";
import { checkRateLimit } from "@/lib/security/rate-limit";
import { validateSafeOutboundUrl } from "@/lib/security/ssrf";

describe("Security Controls", () => {
  it("blocks SSRF attempts targeting localhost, metadata IPs, and non-allowlisted hosts", () => {
    expect(() =>
      validateSafeOutboundUrl("http://169.254.169.254/latest/meta-data/")
    ).toThrow();
    expect(() =>
      validateSafeOutboundUrl("https://127.0.0.1/secret")
    ).toThrow();
    expect(() =>
      validateSafeOutboundUrl("https://10.0.0.5/internal")
    ).toThrow();
    expect(() =>
      validateSafeOutboundUrl("https://evil.attacker.example/payload.mp4")
    ).toThrow();
    expect(() =>
      validateSafeOutboundUrl("https://cdn.klingai.com/videos/output.mp4")
    ).not.toThrow();
  });

  it("rejects non-image binary uploads masquerading as images", () => {
    const htmlPayload = new TextEncoder().encode("<script>alert(1)</script>");
    expect(() => parseImageMetadata(htmlPayload)).toThrow();
  });

  it("redacts secrets in logs and diagnostics", async () => {
    const logged = sanitizeForLog({
      geminiApiKey: "AIzaSySecretKey1234567890123456",
      header: "Bearer super-secret-jwt-token",
      note: "url https://example.com/a?token=abc123",
    }) as Record<string, string>;

    expect(logged.geminiApiKey).toBe("[REDACTED]");
    expect(logged.header).not.toContain("super-secret-jwt-token");
    expect(logged.note).not.toContain("abc123");

    const ctx = await getRuntimeContext({
      GEMINI_API_KEY: "AIzaSyRealLookingSecret123456",
      KLING_API_KEY: "kling-secret-token",
      AUTH_SECRET: "auth-secret-val",
    });
    const safe = getSafeDiagnosticStatus(ctx);
    const serialized = JSON.stringify(safe);
    expect(serialized).not.toContain("AIzaSyRealLookingSecret123456");
    expect(serialized).not.toContain("kling-secret-token");
    expect(serialized).not.toContain("auth-secret-val");
    expect(safe.gemini.configured).toBe(true);
    expect(safe.kling.configured).toBe(true);
  });

  it("does not crash with 500 in production when AUTH_SECRET is unset, using 256-bit ephemeral secret", async () => {
    const prevSecret = process.env.AUTH_SECRET;
    delete process.env.AUTH_SECRET;
    try {
      const ctx = await getRuntimeContext({ APP_ENV: "production" });
      expect(ctx.env.authSecret).toHaveLength(64);
      expect(ctx.env.authSecretConfigured).toBe(false);
    } finally {
      if (prevSecret !== undefined) process.env.AUTH_SECRET = prevSecret;
    }
  });

  it("enforces DB-backed rate limits", async () => {
    const db = await createSqliteLocalProvider(":memory:");
    const r1 = await checkRateLimit(db, "test", "u1", 2, 60_000);
    const r2 = await checkRateLimit(db, "test", "u1", 2, 60_000);
    const r3 = await checkRateLimit(db, "test", "u1", 2, 60_000);
    expect(r1.allowed).toBe(true);
    expect(r2.allowed).toBe(true);
    expect(r3.allowed).toBe(false);
  });
});
