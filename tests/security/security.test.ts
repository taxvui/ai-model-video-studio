import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { getDatabaseProvider } from "@/lib/db";
import { createJsonLocalDatabaseProvider } from "@/lib/db/json-local-provider";
import {
  ensurePostgresSchemaInitialized,
  normalizePostgresPoolConfig,
} from "@/lib/db/postgres-provider";
import { POSTGRES_INITIAL_SCHEMA_STATEMENTS } from "@/lib/db/postgres-schema";
import { createSqliteLocalProvider } from "@/lib/db/sqlite-local-provider";
import { readApiJson } from "@/lib/client/upload-asset";
import { POST as loginPost } from "@/app/api/auth/login/route";
import { GET as authMeGet } from "@/app/api/auth/me/route";
import { parseImageMetadata } from "@/lib/media/image-metadata";
import { persistValidatedImageUpload } from "@/lib/media/persist-upload";
import { getRuntimeContext, getSafeDiagnosticStatus } from "@/lib/platform/env";
import {
  authenticateRequest,
  createSessionCookieHeader,
  ensureAdminBootstrapped,
  SESSION_COOKIE_NAME,
  verifyCredentials,
} from "@/lib/security/auth";
import { sha256Hex } from "@/lib/security/crypto";
import { sanitizeForLog } from "@/lib/security/logger";
import { verifyUserOwnedReferences } from "@/lib/security/ownership";
import { checkRateLimit } from "@/lib/security/rate-limit";
import {
  buildSafeOutboundHref,
  validateSafeOutboundUrl,
} from "@/lib/security/ssrf";
import { decodeHtmlAndJsonEscapes } from "@/lib/social/scanner";
import { getStorageProvider } from "@/lib/storage";
import { createLocalFsStorageProvider } from "@/lib/storage/local-fs-provider";
import { evaluateDeployPreflight } from "../../scripts/deploy-check.mjs";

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

    // Non-standard ports on allowlisted hosts must be blocked to prevent port-scanning SSRF
    expect(() =>
      buildSafeOutboundHref("https://cdn.klingai.com:8443/videos/output.mp4")
    ).toThrow(/port/i);

    // Leading double-slashes on pathname are normalized safely under the trusted origin
    expect(
      buildSafeOutboundHref(
        "https://cdn.klingai.com//videos/output.mp4?sig=abc%2B123&exp=999"
      )
    ).toBe("https://cdn.klingai.com/videos/output.mp4?sig=abc%2B123&exp=999");

    // Localhost HTTP custom port allowed strictly when both isDevelopment and allowHttpInDev are true
    expect(
      buildSafeOutboundHref("http://127.0.0.1:8788/mock/video.mp4", {
        extraAllowedHosts: ["127.0.0.1"],
        isDevelopment: true,
        allowHttpInDev: true,
      })
    ).toBe("http://127.0.0.1:8788/mock/video.mp4");
  });

  it("prevents double-unescaping in decodeHtmlAndJsonEscapes (CodeQL js/double-escaping)", () => {
    expect(
      decodeHtmlAndJsonEscapes(
        "https:\\/\\/video.xx.fbcdn.net\\/clip.mp4?oe=1\\u0026oh=2&amp;hd=1&#38;v=3&#x26;k=4"
      )
    ).toBe("https://video.xx.fbcdn.net/clip.mp4?oe=1&oh=2&hd=1&v=3&k=4");

    // Nested escape sequences MUST NOT be decoded twice
    expect(decodeHtmlAndJsonEscapes("\\u0026quot;hello&amp;quot;")).toBe(
      "&quot;hello&quot;"
    );
    expect(decodeHtmlAndJsonEscapes("\\u0026amp;token\\u0026#38;id")).toBe(
      "&amp;token&#38;id"
    );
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

  it("bootstraps and syncs admin from ADMIN_EMAIL or ADMIN_EMAI and detects NETLIFY_DB_URL", async () => {
    const db = await createSqliteLocalProvider(":memory:");

    // First bootstrap with default admin@studio.local
    const ctx1 = await getRuntimeContext({
      ADMIN_INITIAL_PASSWORD: "oldpassword123",
    });
    await ensureAdminBootstrapped(ctx1, db);

    // Then simulate Netlify ADMIN_EMAI typo + updated password + NETLIFY_DB_URL
    const ctx2 = await getRuntimeContext({
      ADMIN_EMAI: "Owner@MyCompany.com ",
      ADMIN_INITIAL_PASSWORD: "newpassword1984",
      NETLIFY_DB_URL: "postgresql://user:pass@ep-netlify.neon.tech/neondb",
    });
    expect(ctx2.env.adminEmail).toBe("owner@mycompany.com");
    expect(ctx2.env.databaseUrl).toContain("ep-netlify.neon.tech");
    expect(ctx2.env.netlifyDbUrl).toContain("ep-netlify.neon.tech");

    await ensureAdminBootstrapped(ctx2, db);
    const verified = await verifyCredentials(db, "Owner@MyCompany.com", "newpassword1984");
    expect(verified).not.toBeNull();
    expect(verified?.email).toBe("owner@mycompany.com");
    expect(verified?.role).toBe("admin");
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

  it("enforces cross-user asset ownership verification on references", async () => {
    const db = await createSqliteLocalProvider(":memory:");
    await db.createUser({
      id: "owner-1",
      email: "owner1@studio.local",
      name: "Owner 1",
      role: "creator",
      passwordHash: "hash",
    });
    await db.createUser({
      id: "attacker-2",
      email: "attacker2@studio.local",
      name: "Attacker 2",
      role: "creator",
      passwordHash: "hash",
    });

    await db.createUserAsset({
      id: "private-face-1",
      userId: "owner-1",
      assetKind: "face",
      label: "Private Face",
      mimeType: "image/png",
      storageKey: "uploads/owner-1/face/private-face-1.png",
      width: 512,
      height: 512,
      sizeBytes: 24,
      sha256: null,
      metadata: {},
    });

    // Public atlas:* and owned asset:* succeed
    const okErr = await verifyUserOwnedReferences(db, "owner-1", [
      "atlas:pose:full_sexy_P001",
      "asset:private-face-1",
    ]);
    expect(okErr).toBeNull();

    // Cross-user asset:* is rejected
    const forbiddenErr = await verifyUserOwnedReferences(db, "attacker-2", [
      "asset:private-face-1",
    ]);
    expect(forbiddenErr).toContain("unauthorized");
  });

  it("verifies upload SHA-256 checksum, retry idempotency, and presigned invalid-file orphan cleanup", async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "studio-upsec-"));
    try {
      const db = await createSqliteLocalProvider(":memory:");
      const storage = await createLocalFsStorageProvider(
        "http://localhost:3000",
        "test-secret",
        tmpDir
      );
      await db.createUser({
        id: "u-upload",
        email: "up@studio.local",
        name: "Uploader",
        role: "creator",
        passwordHash: "hash",
      });

      const validPng = new Uint8Array(24);
      validPng.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a], 0);
      validPng.set([0x00, 0x00, 0x00, 0x0d, 0x49, 0x48, 0x44, 0x52], 8);
      new DataView(validPng.buffer).setUint32(16, 600, false);
      new DataView(validPng.buffer).setUint32(20, 800, false);

      const digest = await sha256Hex(validPng);
      const detId = "11111111-2222-4333-8444-555555555555";

      // Bad SHA-256 rejected with 400
      const badShaRes = await persistValidatedImageUpload({
        bytes: validPng,
        kind: "outfit",
        label: "Silk Dress",
        maxUploadSizeMb: 20,
        userId: "u-upload",
        db,
        storage,
        deterministicAssetId: detId,
        expectedSha256: "0".repeat(64),
      });
      expect(badShaRes.status).toBe(400);

      // Valid upload creates 1 asset (status 201)
      const firstRes = await persistValidatedImageUpload({
        bytes: validPng,
        kind: "outfit",
        label: "Silk Dress",
        maxUploadSizeMb: 20,
        userId: "u-upload",
        db,
        storage,
        deterministicAssetId: detId,
        expectedSha256: digest,
      });
      expect(firstRes.status).toBe(201);

      // Retry with same deterministicAssetId returns 200 deduplicated without creating a 2nd asset
      const retryRes = await persistValidatedImageUpload({
        bytes: validPng,
        kind: "outfit",
        label: "Silk Dress",
        maxUploadSizeMb: 20,
        userId: "u-upload",
        db,
        storage,
        deterministicAssetId: detId,
        expectedSha256: digest,
      });
      expect(retryRes.status).toBe(200);
      const retryJson = await retryRes.json();
      expect(retryJson.deduplicated).toBe(true);
      expect(await db.listUserAssets("u-upload")).toHaveLength(1);

      // Presigned invalid binary is immediately deleted (zero orphaned files)
      const orphanKey = "uploads/u-upload/outfit/orphan-test.png";
      const badBytes = new TextEncoder().encode("not-an-image");
      await storage.putObject({
        key: orphanKey,
        body: badBytes,
        contentType: "image/png",
      });
      const orphanRes = await persistValidatedImageUpload({
        bytes: badBytes,
        kind: "outfit",
        maxUploadSizeMb: 20,
        userId: "u-upload",
        db,
        storage,
        preUploadedStorageKey: orphanKey,
      });
      expect(orphanRes.status).toBe(415);
      expect(await storage.getObject(orphanKey)).toBeNull();
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it("supports zero-cost free-tier serverless defaults out-of-the-box, blocks only when REQUIRE_EXTERNAL_PERSISTENCE=true, and validates deploy preflight", async () => {
    const prevVercel = process.env.VERCEL;
    process.env.VERCEL = "1";
    try {
      // 1. Default free-tier Vercel Hobby deployment (no paid DB or Storage required!)
      const freeProdCtx = await getRuntimeContext({
        APP_ENV: "production",
        GEMINI_API_KEY: "AIzaSyFreeTierDeploymentSeedKey123",
      });
      const freeStorage = await getStorageProvider(freeProdCtx);
      const freeDb = await getDatabaseProvider(freeProdCtx);
      expect(freeStorage.name).toBe("local-fs");
      expect(freeDb.adapterName).toBe("sqlite-local");

      // Deterministic authSecret across two independent Lambda cold starts + cross-Lambda HMAC session hydration
      const lambdaBCtx = await getRuntimeContext({
        APP_ENV: "production",
        GEMINI_API_KEY: "AIzaSyFreeTierDeploymentSeedKey123",
      });
      expect(lambdaBCtx.env.authSecret).toBe(freeProdCtx.env.authSecret);

      const lambdaADb = await createJsonLocalDatabaseProvider(":memory:");
      const adminUser = await lambdaADb.createUser({
        id: "admin-free-1",
        email: "admin@studio.local",
        name: "Studio Admin",
        role: "admin",
        passwordHash: "hash",
      });
      const minted = await createSessionCookieHeader(freeProdCtx, lambdaADb, adminUser);

      // Brand-new cold-started Lambda B (empty /tmp DB!) still authenticates & hydrates the signed cookie
      const lambdaBDb = await createJsonLocalDatabaseProvider(":memory:");
      const authedOnB = await authenticateRequest(
        new Request("https://studio-free.vercel.app/api/overview", {
          headers: {
            cookie: `${SESSION_COOKIE_NAME}=${encodeURIComponent(minted.cookieValue)}`,
          },
        }),
        lambdaBCtx,
        lambdaBDb
      );
      expect(authedOnB?.user.email).toBe("admin@studio.local");
      expect(authedOnB?.user.role).toBe("admin");

      // 2. Opt-in strict external persistence mode
      const strictProdCtx = await getRuntimeContext({
        APP_ENV: "production",
        AUTH_SECRET: "strong-production-secret-123456",
        STORAGE_PROVIDER: "local-fs",
        REQUIRE_EXTERNAL_PERSISTENCE: "true",
      });
      await expect(getStorageProvider(strictProdCtx)).rejects.toThrow(
        /local-fs storage cannot be used/
      );
      await expect(getDatabaseProvider(strictProdCtx)).rejects.toThrow(
        /sqlite-local database cannot be used/
      );
    } finally {
      if (prevVercel === undefined) delete process.env.VERCEL;
      else process.env.VERCEL = prevVercel;
    }

    // Cloudflare deploy preflight must fail on placeholder 00000000-0000-0000-0000-000000000000
    const cfFail = evaluateDeployPreflight({
      target: "cloudflare",
      deploy: true,
      env: {},
    });
    expect(cfFail.ok).toBe(false);
    expect(cfFail.errors.join(" ")).toContain("placeholder/invalid database_id");

    // Cloudflare deploy preflight succeeds when valid D1 UUID is supplied
    const cfOk = evaluateDeployPreflight({
      target: "cloudflare",
      deploy: true,
      env: { CF_D1_DATABASE_ID: "a1b2c3d4-e5f6-4789-89ab-cdef01234567" },
    });
    expect(cfOk.ok).toBe(true);

    // Production strict preflight rejects local-fs + missing required secrets
    const prodFail = evaluateDeployPreflight({
      target: "vercel",
      strict: true,
      env: { APP_ENV: "production", STORAGE_PROVIDER: "local-fs" },
    });
    expect(prodFail.ok).toBe(false);
    expect(prodFail.errors.join(" ")).toContain("local-fs");
    expect(prodFail.errors.join(" ")).toContain("GEMINI_API_KEY");

    // Vercel preflight rejects sub-daily cron (* * * * *) on Hobby, allows daily (0 3 * * *), and resolves VERCEL_PROJECT_PRODUCTION_URL + auto webhook
    const vercelSubDailyFail = evaluateDeployPreflight({
      target: "vercel",
      env: {},
      vercelOverrideJson: JSON.stringify({
        crons: [{ path: "/api/jobs/tick", schedule: "* * * * *" }],
      }),
    });
    expect(vercelSubDailyFail.ok).toBe(false);
    expect(vercelSubDailyFail.errors.join(" ")).toContain("sub-daily schedule");

    const vercelDailyOk = evaluateDeployPreflight({
      target: "vercel",
      env: {},
    });
    expect(vercelDailyOk.ok).toBe(true);

    const vercelCtx = await getRuntimeContext({
      VERCEL_ENV: "production",
      VERCEL_PROJECT_PRODUCTION_URL: "studio-prod.vercel.app",
      VERCEL_URL: "studio-git-preview-123.vercel.app",
    });
    expect(vercelCtx.env.appUrl).toBe("https://studio-prod.vercel.app");
    expect(vercelCtx.env.klingEnableWebhook).toBe(true);
  });

  it("returns structured JSON 503/200 when REQUIRE_EXTERNAL_PERSISTENCE=true without DB and handles empty responses in readApiJson", async () => {
    const prevVercel = process.env.VERCEL;
    const prevNodeEnv = process.env.NODE_ENV;
    const prevAppEnv = process.env.APP_ENV;
    const prevDbUrl = process.env.DATABASE_URL;
    const prevStrict = process.env.REQUIRE_EXTERNAL_PERSISTENCE;
    process.env.VERCEL = "1";
    process.env.APP_ENV = "production";
    process.env.REQUIRE_EXTERNAL_PERSISTENCE = "true";
    (process.env as Record<string, string | undefined>).NODE_ENV = "production";
    delete process.env.DATABASE_URL;

    try {
      const meRes = await authMeGet(new Request("https://studio-prod.vercel.app/api/auth/me"));
      expect(meRes.status).toBe(200);
      const meJson = await meRes.json();
      expect(meJson.authenticated).toBe(false);
      expect(meJson.databaseConfigured).toBe(false);
      expect(meJson.setupErrorCode).toBe("DATABASE_NOT_CONFIGURED");
      expect(meJson.setupError).toContain("PostgreSQL");

      const loginRes = await loginPost(
        new Request("https://studio-prod.vercel.app/api/auth/login", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            mode: "login",
            email: "admin@studio.local",
            password: "password1234",
          }),
        })
      );
      expect(loginRes.status).toBe(503);
      const loginJson = await loginRes.json();
      expect(loginJson.error).toContain("PostgreSQL");
      expect(loginJson.details?.code).toBe("DATABASE_NOT_CONFIGURED");
    } finally {
      if (prevVercel === undefined) delete process.env.VERCEL;
      else process.env.VERCEL = prevVercel;
      if (prevAppEnv === undefined) delete process.env.APP_ENV;
      else process.env.APP_ENV = prevAppEnv;
      if (prevStrict === undefined) delete process.env.REQUIRE_EXTERNAL_PERSISTENCE;
      else process.env.REQUIRE_EXTERNAL_PERSISTENCE = prevStrict;
      if (prevNodeEnv === undefined) {
        delete (process.env as Record<string, string | undefined>).NODE_ENV;
      } else {
        (process.env as Record<string, string | undefined>).NODE_ENV = prevNodeEnv;
      }
      if (prevDbUrl !== undefined) process.env.DATABASE_URL = prevDbUrl;
    }

    // Empty 500 body never throws JSON.parse SyntaxError in readApiJson
    const empty500 = new Response("", { status: 500 });
    const parsedEmpty = await readApiJson(empty500, "vi");
    expect(parsedEmpty.ok).toBe(false);
    expect(parsedEmpty.status).toBe(500);
    expect(parsedEmpty.errorMessage).toContain("DATABASE_URL");
  });

  it("auto-detects Vercel Marketplace Postgres/Blob aliases, normalizes pg sslmode=require, and bootstraps empty Postgres schema", async () => {
    const prefixedCtx = await getRuntimeContext({
      STUDIO_POSTGRES_URL: "postgresql://user:secret@db.example.supabase.co:5432/postgres?sslmode=require",
      STUDIO_BLOB_READ_WRITE_TOKEN: "vercel_blob_rw_test_token_123",
    });
    expect(prefixedCtx.env.databaseUrl).toContain("db.example.supabase.co");
    expect(prefixedCtx.env.storageProvider).toBe("vercel-blob");
    expect(prefixedCtx.env.blobReadWriteToken).toBe("vercel_blob_rw_test_token_123");

    const pgCfg = normalizePostgresPoolConfig(
      "postgresql://user:secret@db.example.supabase.co:5432/postgres?sslmode=require",
      "pg"
    );
    expect(pgCfg.connectionString).toContain("uselibpqcompat=true");
    expect(pgCfg.connectionTimeoutMillis).toBe(8_000);

    const executedQueries: string[] = [];
    const mockPool = {
      async query(sql: string) {
        executedQueries.push(sql);
        if (sql.includes("to_regclass")) {
          return { rows: [{ users_tbl: null, atlas_tbl: null, items_tbl: null, rl_tbl: null }] };
        }
        return { rows: [], rowCount: 0 };
      },
      async connect() {
        return {
          async query() {
            return { rows: [], rowCount: 0 };
          },
          release() {},
        };
      },
    };

    await ensurePostgresSchemaInitialized(
      mockPool,
      "test-empty-pg-bootstrap",
      "cloudflare-workers"
    );
    // 1 probe query + all DDL statements
    expect(executedQueries.length).toBe(1 + POSTGRES_INITIAL_SCHEMA_STATEMENTS.length);
  });
});
