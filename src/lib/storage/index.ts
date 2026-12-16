import type { RuntimeContext } from "@/lib/platform/env";
import { R2StorageProvider, type R2BucketLike } from "./r2-provider";
import { S3StorageProvider } from "./s3-provider";
import { VercelBlobStorageProvider } from "./vercel-blob-provider";
import type { StorageProvider } from "./types";

let cachedLocalFs: StorageProvider | null = null;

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
    throw new Error(
      "local-fs storage is not available in Cloudflare Workers. Bind R2 (STORAGE_BUCKET) or configure S3."
    );
  }

  const isEphemeralServerless = Boolean(
    typeof process !== "undefined" &&
      process.env &&
      (process.env.VERCEL ||
        process.env.NETLIFY ||
        process.env.CF_PAGES ||
        process.env.AWS_LAMBDA_FUNCTION_NAME)
  );
  if (env.appEnv === "production" && isEphemeralServerless) {
    throw new Error(
      "local-fs storage cannot be used in production serverless environments (Vercel/Netlify/Cloudflare). Configure Cloudflare R2, S3-compatible storage, Vercel Blob, or Netlify Blobs."
    );
  }

  if (!cachedLocalFs) {
    const { createLocalFsStorageProvider } = await import("./local-fs-provider");
    cachedLocalFs = await createLocalFsStorageProvider(env.appUrl, env.authSecret);
  }
  return cachedLocalFs;
}
