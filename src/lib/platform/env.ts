import { z } from "zod";
import { randomTokenHex, sha256Hex } from "@/lib/security/crypto";

export const DEFAULT_GEMINI_API_BASE_URL =
  "https://generativelanguage.googleapis.com";
export const DEFAULT_KLING_API_BASE_URL = "https://api-singapore.klingai.com";

export function normalizeGeminiApiBaseUrl(raw?: string): string {
  const candidate = raw?.trim();
  if (!candidate) return DEFAULT_GEMINI_API_BASE_URL;
  return (
    candidate
      .replace(/\/+$/g, "")
      .replace(/\/(v1beta|v1)$/i, "")
      .replace(/\/+$/g, "") || DEFAULT_GEMINI_API_BASE_URL
  );
}

export function normalizeKlingApiBaseUrl(raw?: string): string {
  const candidate = raw?.trim();
  if (!candidate) return DEFAULT_KLING_API_BASE_URL;
  return (
    candidate
      .replace(/\/+$/g, "")
      .replace(/\/v1$/i, "")
      .replace(/\/+$/g, "") || DEFAULT_KLING_API_BASE_URL
  );
}

export interface CloudflareWorkerBindings {
  DB?: unknown;
  STORAGE_BUCKET?: unknown;
  [key: string]: unknown;
}

export interface StudioEnvConfig {
  geminiApiKey?: string;
  geminiImageModel: string;
  geminiTextModel: string;
  geminiApiBaseUrl: string;

  klingApiKey?: string;
  klingApiBaseUrl: string;
  klingVideoModel: string;
  klingImageModel: string;
  klingEnableWebhook: boolean;

  appUrl: string;
  appEnv: "development" | "preview" | "production" | "test";

  databaseUrl?: string;
  netlifyDbUrl?: string;
  storageProvider: "r2-binding" | "s3" | "vercel-blob" | "netlify-blobs" | "local-fs";
  storageBucket?: string;
  storageEndpoint?: string;
  storageRegion: string;
  storageAccessKeyId?: string;
  storageSecretAccessKey?: string;
  storagePublicBaseUrl?: string;
  blobReadWriteToken?: string;
  netlifySiteId?: string;
  netlifyAuthToken?: string;

  authSecret: string;
  authSecretConfigured: boolean;
  netlifyBlobsContextConfigured: boolean;
  adminEmail: string;
  adminInitialPassword?: string;
  cronSecret?: string;

  maxImageCount: number;
  maxVideoCount: number;
  maxConcurrentImageJobs: number;
  maxConcurrentVideoJobs: number;
  jobPollIntervalMs: number;
  jobMaxRetries: number;
  maxUploadSizeMb: number;
  atlasDevRemoteFallback: boolean;
  requireExternalPersistence: boolean;
}

export interface RuntimeContext {
  env: StudioEnvConfig;
  bindings: CloudflareWorkerBindings;
  runtime: "cloudflare-workers" | "node";
}

let ephemeralAuthSecret: string | null = null;
let warnedMissingProdAuthSecret = false;

function toPositiveInt(raw: string | undefined, fallback: number, max?: number): number {
  if (!raw) return fallback;
  const parsed = Number.parseInt(raw, 10);
  if (!Number.isFinite(parsed) || parsed <= 0) return fallback;
  return max ? Math.min(parsed, max) : parsed;
}

function toNonNegativeInt(raw: string | undefined, fallback: number, max?: number): number {
  if (raw === undefined || raw === "") return fallback;
  const parsed = Number.parseInt(raw, 10);
  if (!Number.isFinite(parsed) || parsed < 0) return fallback;
  return max !== undefined ? Math.min(parsed, max) : parsed;
}

function readVar(
  bindings: CloudflareWorkerBindings,
  key: string
): string | undefined {
  const fromBinding = bindings[key];
  if (typeof fromBinding === "string" && fromBinding.trim().length > 0) {
    return fromBinding.trim();
  }
  const fromProcess =
    typeof process !== "undefined" && process.env ? process.env[key] : undefined;
  if (typeof fromProcess === "string" && fromProcess.trim().length > 0) {
    return fromProcess.trim();
  }
  return undefined;
}

export function isEphemeralServerlessEnvironment(): boolean {
  return Boolean(
    typeof process !== "undefined" &&
      process.env &&
      (process.env.VERCEL ||
        process.env.NETLIFY ||
        process.env.CF_PAGES ||
        process.env.AWS_LAMBDA_FUNCTION_NAME)
  );
}

const STANDARD_DATABASE_URL_KEYS = [
  "DATABASE_URL",
  "NETLIFY_DB_URL",
  "NETLIFY_DATABASE_URL",
  "POSTGRES_URL",
  "POSTGRES_PRISMA_URL",
  "POSTGRES_URL_NON_POOLING",
  "NEON_DATABASE_URL",
  "SUPABASE_DB_URL",
] as const;

const PREFIXED_DATABASE_URL_REGEX =
  /(?:^|_)(?:DATABASE_URL|POSTGRES_URL|POSTGRES_PRISMA_URL|POSTGRES_URL_NON_POOLING|DB_URL)$/i;
const POSTGRES_SCHEME_REGEX = /^postgres(?:ql)?:\/\//i;

function resolveDatabaseUrl(
  bindings: CloudflareWorkerBindings,
  overrides?: Partial<Record<string, string | undefined>>
): string | undefined {
  const explicitlyCleared = Boolean(
    overrides &&
      STANDARD_DATABASE_URL_KEYS.some(
        (k) => Object.prototype.hasOwnProperty.call(overrides, k) && !overrides[k]?.trim()
      )
  );
  if (explicitlyCleared) {
    for (const key of STANDARD_DATABASE_URL_KEYS) {
      const ov = overrides?.[key];
      if (typeof ov === "string" && ov.trim().length > 0) return ov.trim();
    }
    return undefined;
  }

  for (const key of STANDARD_DATABASE_URL_KEYS) {
    const val = readVar(bindings, key);
    if (val) return val;
  }

  for (const [key, rawVal] of Object.entries(bindings)) {
    if (
      typeof rawVal === "string" &&
      PREFIXED_DATABASE_URL_REGEX.test(key) &&
      POSTGRES_SCHEME_REGEX.test(rawVal.trim())
    ) {
      return rawVal.trim();
    }
  }

  if (typeof process !== "undefined" && process.env) {
    for (const [key, rawVal] of Object.entries(process.env)) {
      if (
        typeof rawVal === "string" &&
        PREFIXED_DATABASE_URL_REGEX.test(key) &&
        POSTGRES_SCHEME_REGEX.test(rawVal.trim())
      ) {
        return rawVal.trim();
      }
    }
  }

  return undefined;
}

const PREFIXED_BLOB_TOKEN_REGEX = /(?:^|_)BLOB_READ_WRITE_TOKEN$/i;

function resolveBlobReadWriteToken(
  bindings: CloudflareWorkerBindings,
  overrides?: Partial<Record<string, string | undefined>>
): string | undefined {
  if (
    overrides &&
    Object.prototype.hasOwnProperty.call(overrides, "BLOB_READ_WRITE_TOKEN") &&
    !overrides.BLOB_READ_WRITE_TOKEN?.trim()
  ) {
    return undefined;
  }

  const direct = readVar(bindings, "BLOB_READ_WRITE_TOKEN");
  if (direct) return direct;

  for (const [key, rawVal] of Object.entries(bindings)) {
    if (
      typeof rawVal === "string" &&
      rawVal.trim().length > 0 &&
      PREFIXED_BLOB_TOKEN_REGEX.test(key)
    ) {
      return rawVal.trim();
    }
  }

  if (typeof process !== "undefined" && process.env) {
    for (const [key, rawVal] of Object.entries(process.env)) {
      if (
        typeof rawVal === "string" &&
        rawVal.trim().startsWith("vercel_blob_rw_") &&
        PREFIXED_BLOB_TOKEN_REGEX.test(key)
      ) {
        return rawVal.trim();
      }
    }
  }

  return undefined;
}

async function resolveCloudflareBindings(): Promise<{
  bindings: CloudflareWorkerBindings;
  isWorkers: boolean;
}> {
  try {
    const mod = (await import(
      /* webpackIgnore: true */ "cloudflare:workers"
    )) as { env?: CloudflareWorkerBindings };
    if (mod && mod.env) {
      return { bindings: mod.env, isWorkers: true };
    }
  } catch {
    // Not running inside Cloudflare Workers runtime
  }
  return { bindings: {}, isWorkers: false };
}

const StorageProviderEnum = z.enum([
  "r2-binding",
  "s3",
  "vercel-blob",
  "netlify-blobs",
  "local-fs",
]);

export async function getRuntimeContext(
  overrides?: Partial<Record<string, string | undefined>>
): Promise<RuntimeContext> {
  if (typeof window !== "undefined") {
    throw new Error("getRuntimeContext() must only be called on the server");
  }

  const { bindings, isWorkers } = await resolveCloudflareBindings();
  const mergedBindings: CloudflareWorkerBindings = {
    ...bindings,
    ...(overrides ?? {}),
  };

  const rawAppEnv =
    readVar(mergedBindings, "APP_ENV") ??
    (readVar(mergedBindings, "NODE_ENV") === "production"
      ? "production"
      : readVar(mergedBindings, "NODE_ENV") === "test"
        ? "test"
        : "development");

  const appEnv: StudioEnvConfig["appEnv"] =
    rawAppEnv === "production" || rawAppEnv === "preview" || rawAppEnv === "test"
      ? rawAppEnv
      : "development";

  const netlifyBlobsContextConfigured = Boolean(
    readVar(mergedBindings, "NETLIFY_BLOBS_CONTEXT")
  );
  const resolvedBlobToken = resolveBlobReadWriteToken(mergedBindings, overrides);
  const netlifyDbUrl = readVar(mergedBindings, "NETLIFY_DB_URL");
  const databaseUrl = resolveDatabaseUrl(mergedBindings, overrides);

  const explicitAuthSecret = readVar(mergedBindings, "AUTH_SECRET");
  let authSecret = explicitAuthSecret;
  if (!authSecret) {
    // Derive a deterministic 256-bit secret from deployment-scoped credentials/IDs so
    // all serverless Lambda instances share the exact same signing key even without AUTH_SECRET.
    const deploymentPrivateSeed = [
      readVar(mergedBindings, "GEMINI_API_KEY"),
      readVar(mergedBindings, "KLING_API_KEY"),
      readVar(mergedBindings, "ADMIN_INITIAL_PASSWORD"),
      databaseUrl,
      resolvedBlobToken,
      readVar(mergedBindings, "STORAGE_SECRET_ACCESS_KEY"),
      readVar(mergedBindings, "NETLIFY_AUTH_TOKEN"),
      readVar(mergedBindings, "VERCEL_DEPLOYMENT_ID"),
      readVar(mergedBindings, "DEPLOY_ID"),
    ]
      .filter(Boolean)
      .join("|");

    if (deploymentPrivateSeed.length > 0) {
      authSecret = await sha256Hex(
        `ai-studio-derived-auth-v1|${deploymentPrivateSeed}`
      );
    } else {
      if (!ephemeralAuthSecret) {
        ephemeralAuthSecret = randomTokenHex(32);
      }
      authSecret = ephemeralAuthSecret;
      if (appEnv === "production" && !warnedMissingProdAuthSecret) {
        warnedMissingProdAuthSecret = true;
        console.warn(
          "[AI Studio] AUTH_SECRET is not set in environment variables. Using a 256-bit ephemeral secret per instance; configure AUTH_SECRET in your hosting provider for persistent sessions across cold starts."
        );
      }
    }
  }

  const rawStorage = readVar(mergedBindings, "STORAGE_PROVIDER");
  let storageProvider: StudioEnvConfig["storageProvider"] = "local-fs";
  if (rawStorage && StorageProviderEnum.safeParse(rawStorage).success) {
    storageProvider = rawStorage as StudioEnvConfig["storageProvider"];
  } else if (mergedBindings.STORAGE_BUCKET) {
    storageProvider = "r2-binding";
  } else if (
    readVar(mergedBindings, "STORAGE_BUCKET") &&
    readVar(mergedBindings, "STORAGE_ACCESS_KEY_ID") &&
    readVar(mergedBindings, "STORAGE_SECRET_ACCESS_KEY")
  ) {
    storageProvider = "s3";
  } else if (resolvedBlobToken) {
    storageProvider = "vercel-blob";
  } else if (
    netlifyBlobsContextConfigured ||
    (readVar(mergedBindings, "NETLIFY_SITE_ID") &&
      readVar(mergedBindings, "NETLIFY_AUTH_TOKEN"))
  ) {
    storageProvider = "netlify-blobs";
  }

  const vercelProdHost =
    readVar(mergedBindings, "VERCEL_ENV") !== "preview"
      ? readVar(mergedBindings, "VERCEL_PROJECT_PRODUCTION_URL")
      : undefined;
  const vercelHost = vercelProdHost ?? readVar(mergedBindings, "VERCEL_URL");

  const rawConfiguredAppUrl = readVar(mergedBindings, "APP_URL");
  const isLocalhostConfiguredUrl =
    typeof rawConfiguredAppUrl === "string" &&
    /^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?(\/|$)/i.test(
      rawConfiguredAppUrl.trim()
    );
  const deployedPlatformUrl = vercelHost
    ? `https://${vercelHost.replace(/^https?:\/\//i, "")}`
    : readVar(mergedBindings, "URL");

  const appUrl =
    rawConfiguredAppUrl && !(isLocalhostConfiguredUrl && deployedPlatformUrl)
      ? rawConfiguredAppUrl
      : deployedPlatformUrl ?? "http://localhost:3000";

  const resolvedAdminEmail = (
    readVar(mergedBindings, "ADMIN_EMAIL") ??
    readVar(mergedBindings, "ADMIN_EMAI") ??
    "admin@studio.local"
  )
    .trim()
    .toLowerCase();

  const env: StudioEnvConfig = {
    geminiApiKey: readVar(mergedBindings, "GEMINI_API_KEY"),
    geminiImageModel:
      readVar(mergedBindings, "GEMINI_IMAGE_MODEL") ?? "gemini-3-pro-image",
    geminiTextModel:
      readVar(mergedBindings, "GEMINI_TEXT_MODEL") ?? "gemini-3.1-flash-lite",
    geminiApiBaseUrl: normalizeGeminiApiBaseUrl(
      readVar(mergedBindings, "GEMINI_API_BASE_URL") ??
        readVar(mergedBindings, "GOOGLE_GEMINI_BASE_URL")
    ),

    klingApiKey: readVar(mergedBindings, "KLING_API_KEY"),
    klingApiBaseUrl: normalizeKlingApiBaseUrl(
      readVar(mergedBindings, "KLING_API_BASE_URL")
    ),
    klingVideoModel: readVar(mergedBindings, "KLING_VIDEO_MODEL") ?? "kling-4.0",
    klingImageModel: readVar(mergedBindings, "KLING_IMAGE_MODEL") ?? "kling-4.0",
    klingEnableWebhook:
      (readVar(mergedBindings, "KLING_ENABLE_WEBHOOK") ?? "true").toLowerCase() !==
      "false",

    appUrl: appUrl.replace(/\/+$/g, ""),
    appEnv,

    databaseUrl,
    netlifyDbUrl,
    storageProvider,
    storageBucket: readVar(mergedBindings, "STORAGE_BUCKET"),
    storageEndpoint: readVar(mergedBindings, "STORAGE_ENDPOINT"),
    storageRegion: readVar(mergedBindings, "STORAGE_REGION") ?? "auto",
    storageAccessKeyId: readVar(mergedBindings, "STORAGE_ACCESS_KEY_ID"),
    storageSecretAccessKey: readVar(mergedBindings, "STORAGE_SECRET_ACCESS_KEY"),
    storagePublicBaseUrl: readVar(mergedBindings, "STORAGE_PUBLIC_BASE_URL")?.replace(
      /\/+$/g,
      ""
    ),
    blobReadWriteToken: resolvedBlobToken,
    netlifySiteId: readVar(mergedBindings, "NETLIFY_SITE_ID"),
    netlifyAuthToken: readVar(mergedBindings, "NETLIFY_AUTH_TOKEN"),

    authSecret,
    authSecretConfigured: Boolean(explicitAuthSecret),
    netlifyBlobsContextConfigured,
    adminEmail: resolvedAdminEmail,
    adminInitialPassword: readVar(mergedBindings, "ADMIN_INITIAL_PASSWORD"),
    cronSecret: readVar(mergedBindings, "CRON_SECRET"),

    maxImageCount: toPositiveInt(readVar(mergedBindings, "MAX_IMAGE_COUNT"), 10, 10),
    maxVideoCount: toPositiveInt(readVar(mergedBindings, "MAX_VIDEO_COUNT"), 4, 4),
    maxConcurrentImageJobs: toPositiveInt(
      readVar(mergedBindings, "MAX_CONCURRENT_IMAGE_JOBS"),
      3,
      10
    ),
    maxConcurrentVideoJobs: toPositiveInt(
      readVar(mergedBindings, "MAX_CONCURRENT_VIDEO_JOBS"),
      2,
      6
    ),
    jobPollIntervalMs: toPositiveInt(
      readVar(mergedBindings, "JOB_POLL_INTERVAL_MS"),
      10_000,
      60_000
    ),
    jobMaxRetries: toNonNegativeInt(readVar(mergedBindings, "JOB_MAX_RETRIES"), 2, 5),
    maxUploadSizeMb: toPositiveInt(
      readVar(mergedBindings, "MAX_UPLOAD_SIZE_MB"),
      20,
      50
    ),
    atlasDevRemoteFallback:
      (readVar(mergedBindings, "ATLAS_DEV_REMOTE_FALLBACK") ?? "true") !== "false",
    requireExternalPersistence:
      (readVar(mergedBindings, "REQUIRE_EXTERNAL_PERSISTENCE") ?? "false").toLowerCase() ===
      "true",
  };

  return {
    env,
    bindings: mergedBindings,
    runtime: isWorkers ? "cloudflare-workers" : "node",
  };
}

export interface SafeDiagnosticStatus {
  runtime: "cloudflare-workers" | "node";
  appEnv: StudioEnvConfig["appEnv"];
  appUrl: string;
  gemini: {
    configured: boolean;
    baseUrl: string;
    isCustomBaseUrl: boolean;
    imageModel: string;
    textModel: string;
  };
  kling: {
    configured: boolean;
    authMode: "bearer" | "jwt_pair" | "unconfigured";
    baseUrl: string;
    videoModel: string;
    imageModel: string;
  };
  database: {
    adapter: "d1" | "postgres" | "sqlite-local";
    configured: boolean;
  };
  storage: {
    adapter: StudioEnvConfig["storageProvider"];
    configured: boolean;
    publicBaseUrlConfigured: boolean;
  };
  security: {
    authSecretConfigured: boolean;
    adminEmail: string;
    atlasDevRemoteFallback: boolean;
  };
  limits: {
    maxImageCount: number;
    maxVideoCount: number;
    maxConcurrentImageJobs: number;
    maxConcurrentVideoJobs: number;
    jobPollIntervalMs: number;
    jobMaxRetries: number;
    maxUploadSizeMb: number;
  };
}

export function getSafeDiagnosticStatus(ctx: RuntimeContext): SafeDiagnosticStatus {
  const { env, bindings, runtime } = ctx;
  const cleanedKlingKey = env.klingApiKey?.replace(/^Bearer\s+/i, "").trim() ?? "";
  const hasKlingPair = Boolean(cleanedKlingKey && cleanedKlingKey.includes(":"));
  const hasKlingBearer = Boolean(cleanedKlingKey && !cleanedKlingKey.includes(":"));

  const dbAdapter: SafeDiagnosticStatus["database"]["adapter"] = bindings.DB
    ? "d1"
    : env.databaseUrl
      ? "postgres"
      : "sqlite-local";

  const strictServerlessProd =
    env.requireExternalPersistence &&
    env.appEnv === "production" &&
    isEphemeralServerlessEnvironment();

  const databaseConfigured =
    dbAdapter === "d1" || dbAdapter === "postgres"
      ? true
      : !strictServerlessProd;

  const storageConfigured =
    env.storageProvider === "r2-binding"
      ? Boolean(bindings.STORAGE_BUCKET)
      : env.storageProvider === "s3"
        ? Boolean(
            env.storageBucket && env.storageAccessKeyId && env.storageSecretAccessKey
          )
        : env.storageProvider === "vercel-blob"
          ? Boolean(env.blobReadWriteToken)
          : env.storageProvider === "netlify-blobs"
            ? Boolean(
                env.netlifyBlobsContextConfigured ||
                  (env.netlifySiteId && env.netlifyAuthToken)
              )
            : !strictServerlessProd;

  return {
    runtime,
    appEnv: env.appEnv,
    appUrl: env.appUrl,
    gemini: {
      configured: Boolean(env.geminiApiKey),
      baseUrl: env.geminiApiBaseUrl,
      isCustomBaseUrl: env.geminiApiBaseUrl !== DEFAULT_GEMINI_API_BASE_URL,
      imageModel: env.geminiImageModel,
      textModel: env.geminiTextModel,
    },
    kling: {
      configured: hasKlingBearer || hasKlingPair,
      authMode: hasKlingPair ? "jwt_pair" : hasKlingBearer ? "bearer" : "unconfigured",
      baseUrl: env.klingApiBaseUrl,
      videoModel: env.klingVideoModel,
      imageModel: env.klingImageModel,
    },
    database: {
      adapter: dbAdapter,
      configured: databaseConfigured,
    },
    storage: {
      adapter: env.storageProvider,
      configured: storageConfigured,
      publicBaseUrlConfigured: Boolean(env.storagePublicBaseUrl),
    },
    security: {
      authSecretConfigured: env.authSecretConfigured,
      adminEmail: env.adminEmail,
      atlasDevRemoteFallback: env.atlasDevRemoteFallback,
    },
    limits: {
      maxImageCount: env.maxImageCount,
      maxVideoCount: env.maxVideoCount,
      maxConcurrentImageJobs: env.maxConcurrentImageJobs,
      maxConcurrentVideoJobs: env.maxConcurrentVideoJobs,
      jobPollIntervalMs: env.jobPollIntervalMs,
      jobMaxRetries: env.jobMaxRetries,
      maxUploadSizeMb: env.maxUploadSizeMb,
    },
  };
}

export async function scheduleBackground(
  work: Promise<unknown> | (() => Promise<unknown>)
): Promise<void> {
  const runSafe = async () => {
    try {
      await (typeof work === "function" ? work() : work);
    } catch (err) {
      console.error(
        "[background-task-error]",
        err instanceof Error ? err.message : String(err)
      );
    }
  };

  // 1. Cloudflare Workers waitUntil
  try {
    const mod = (await import(
      /* webpackIgnore: true */ "cloudflare:workers"
    )) as { waitUntil?: (p: Promise<unknown>) => void };
    if (typeof mod.waitUntil === "function") {
      mod.waitUntil(runSafe());
      return;
    }
  } catch {
    // Outside Cloudflare Workers
  }

  // 2. Next.js 15.1+/16 after() -> hooks into Netlify & Vercel serverless waitUntil
  try {
    const { after } = await import("next/server");
    if (typeof after === "function") {
      after(runSafe);
      return;
    }
  } catch {
    // Called outside a Next.js request scope (e.g. unit tests or CLI)
  }

  // 3. Direct fallback for standalone Node server / tests
  void runSafe();
}
