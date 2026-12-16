import { isEphemeralServerlessEnvironment, type RuntimeContext } from "@/lib/platform/env";
import { signPayloadToken } from "@/lib/security/crypto";
import { R2StorageProvider, type R2BucketLike } from "./r2-provider";
import { S3StorageProvider } from "./s3-provider";
import {
  readStreamToBytes,
  sanitizeStorageKey,
  type PutObjectInput,
  type StorageProvider,
} from "./types";
import { VercelBlobStorageProvider } from "./vercel-blob-provider";

let cachedLocalFs: StorageProvider | null = null;
const memoryObjects = new Map<string, { bytes: Uint8Array; contentType: string }>();

function createMemoryStorageProvider(appUrl: string, authSecret: string): StorageProvider {
  return {
    name: "local-fs",
    async putObject(input: PutObjectInput) {
      const safeKey = sanitizeStorageKey(input.key);
      const bytes = await readStreamToBytes(input.body);
      if (memoryObjects.size > 60) {
        const oldest = memoryObjects.keys().next().value;
        if (oldest) memoryObjects.delete(oldest);
      }
      memoryObjects.set(safeKey, { bytes, contentType: input.contentType });
      return { key: safeKey, size: bytes.byteLength };
    },
    async getObject(key: string) {
      const safeKey = sanitizeStorageKey(key);
      const entry = memoryObjects.get(safeKey);
      if (!entry) return null;
      const stream = new ReadableStream<Uint8Array>({
        start(controller) {
          controller.enqueue(entry.bytes);
          controller.close();
        },
      });
      return {
        body: stream,
        contentType: entry.contentType,
        size: entry.bytes.byteLength,
      };
    },
    async deleteObject(key: string) {
      memoryObjects.delete(sanitizeStorageKey(key));
    },
    async getSignedReadUrl(key: string, expiresInSeconds = 3600) {
      const safeKey = sanitizeStorageKey(key);
      const exp = Math.floor(Date.now() / 1000) + expiresInSeconds;
      const token = await signPayloadToken(
        { k: safeKey, exp, scope: "read" },
        authSecret
      );
      return `${appUrl}/api/media/${safeKey}?token=${encodeURIComponent(token)}`;
    },
    async getExternalProviderReadUrl(key: string, expiresInSeconds = 900) {
      const safeKey = sanitizeStorageKey(key);
      const exp = Math.floor(Date.now() / 1000) + expiresInSeconds;
      const token = await signPayloadToken(
        { k: safeKey, exp, scope: "kling-input" },
        authSecret
      );
      return `${appUrl}/api/media/kling-input/${encodeURIComponent(token)}`;
    },
    async healthCheck() {
      return {
        ok: true,
        latencyMs: 1,
        message: "Zero-config ephemeral memory storage active.",
      };
    },
  };
}

export async function getStorageProvider(ctx: RuntimeContext): Promise<StorageProvider> {
  const { env, bindings, runtime } = ctx;

  if (env.storageProvider === "r2-binding" && bindings.STORAGE_BUCKET) {
    return new R2StorageProvider(
      bindings.STORAGE_BUCKET as R2BucketLike,
      env.appUrl,
      env.authSecret,
      env.storagePublicBaseUrl
    );
  }

  if (env.storageProvider === "s3") {
    if (!env.storageBucket || !env.storageEndpoint || !env.storageAccessKeyId || !env.storageSecretAccessKey) {
      throw new Error(
        "S3 storage selected but STORAGE_BUCKET, STORAGE_ENDPOINT, STORAGE_ACCESS_KEY_ID, or STORAGE_SECRET_ACCESS_KEY is missing."
      );
    }
    return new S3StorageProvider({
      bucket: env.storageBucket,
      endpoint: env.storageEndpoint,
      region: env.storageRegion,
      accessKeyId: env.storageAccessKeyId,
      secretAccessKey: env.storageSecretAccessKey,
      appUrl: env.appUrl,
      authSecret: env.authSecret,
      publicBaseUrl: env.storagePublicBaseUrl,
    });
  }

  if (env.storageProvider === "vercel-blob") {
    if (!env.blobReadWriteToken) {
      throw new Error("Vercel Blob selected but BLOB_READ_WRITE_TOKEN is missing.");
    }
    return new VercelBlobStorageProvider(
      env.blobReadWriteToken,
      env.appUrl,
      env.authSecret,
      env.storagePublicBaseUrl
    );
  }

  if (env.storageProvider === "netlify-blobs") {
    if (
      !env.netlifyBlobsContextConfigured &&
      (!env.netlifySiteId || !env.netlifyAuthToken)
    ) {
      throw new Error(
        "Netlify Blobs selected outside Netlify runtime without NETLIFY_SITE_ID and NETLIFY_AUTH_TOKEN."
      );
    }
    const { NetlifyBlobsStorageProvider } = await import("./netlify-blobs-provider");
    return new NetlifyBlobsStorageProvider(
      env.appUrl,
      env.authSecret,
      env.netlifySiteId,
      env.netlifyAuthToken
    );
  }

  if (runtime === "cloudflare-workers") {
    if (bindings.STORAGE_BUCKET) {
      return new R2StorageProvider(
        bindings.STORAGE_BUCKET as R2BucketLike,
        env.appUrl,
        env.authSecret,
        env.storagePublicBaseUrl
      );
    }
    if (env.requireExternalPersistence) {
      throw new Error(
        "local-fs storage is not available in Cloudflare Workers. Bind R2 (STORAGE_BUCKET) or configure S3."
      );
    }
    return createMemoryStorageProvider(env.appUrl, env.authSecret);
  }

  if (
    env.requireExternalPersistence &&
    env.appEnv === "production" &&
    isEphemeralServerlessEnvironment()
  ) {
    throw new Error(
      "local-fs storage cannot be used when REQUIRE_EXTERNAL_PERSISTENCE=true in production serverless environments (Vercel/Netlify/Cloudflare). Configure Cloudflare R2, S3-compatible storage, Vercel Blob, or Netlify Blobs."
    );
  }

  if (!cachedLocalFs) {
    const { createLocalFsStorageProvider } = await import("./local-fs-provider");
    cachedLocalFs = await createLocalFsStorageProvider(env.appUrl, env.authSecret);
  }
  return cachedLocalFs;
}
