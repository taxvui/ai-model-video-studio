import { signPayloadToken } from "@/lib/security/crypto";
import {
  sanitizeStorageKey,
  type PutObjectInput,
  type StorageObjectResult,
  type StorageProvider,
} from "./types";

export interface R2BucketLike {
  put(
    key: string,
    value: Uint8Array | ReadableStream<Uint8Array>,
    options?: {
      httpMetadata?: { contentType?: string; cacheControl?: string };
      customMetadata?: Record<string, string>;
    }
  ): Promise<{ size?: number } | null>;
  get(key: string): Promise<{
    body: ReadableStream<Uint8Array>;
    size?: number;
    httpMetadata?: { contentType?: string };
  } | null>;
  delete(key: string): Promise<void>;
  head(key: string): Promise<unknown>;
  list(options?: { limit?: number }): Promise<{ objects?: unknown[] }>;
}

export class R2StorageProvider implements StorageProvider {
  readonly name = "r2-binding" as const;

  constructor(
    private readonly bucket: R2BucketLike,
    private readonly appUrl: string,
    private readonly authSecret: string,
    private readonly publicBaseUrl?: string
  ) {}

  async putObject(input: PutObjectInput): Promise<{ key: string; size?: number }> {
    const key = sanitizeStorageKey(input.key);
    const res = await this.bucket.put(key, input.body, {
      httpMetadata: {
        contentType: input.contentType,
        cacheControl: input.cacheControl ?? "private, max-age=3600",
      },
      customMetadata: input.metadata,
    });
    return {
      key,
      size: res?.size ?? (input.body instanceof Uint8Array ? input.body.byteLength : undefined),
    };
  }

  async getObject(key: string): Promise<StorageObjectResult | null> {
    const safeKey = sanitizeStorageKey(key);
    const obj = await this.bucket.get(safeKey);
    if (!obj) return null;
    return {
      body: obj.body,
      contentType: obj.httpMetadata?.contentType ?? "application/octet-stream",
      size: obj.size,
    };
  }

  async deleteObject(key: string): Promise<void> {
    await this.bucket.delete(sanitizeStorageKey(key));
  }

  async getSignedReadUrl(key: string, expiresInSeconds = 3600): Promise<string> {
    const safeKey = sanitizeStorageKey(key);
    const exp = Math.floor(Date.now() / 1000) + expiresInSeconds;
    const token = await signPayloadToken({ k: safeKey, exp, scope: "read" }, this.authSecret);
    return `${this.appUrl}/api/media/${safeKey}?token=${encodeURIComponent(token)}`;
  }

  async getExternalProviderReadUrl(key: string, expiresInSeconds = 900): Promise<string> {
    const safeKey = sanitizeStorageKey(key);
    if (this.publicBaseUrl) {
      return `${this.publicBaseUrl}/${safeKey}`;
    }
    const exp = Math.floor(Date.now() / 1000) + expiresInSeconds;
    const token = await signPayloadToken(
      { k: safeKey, exp, scope: "kling-input" },
      this.authSecret
    );
    return `${this.appUrl}/api/media/kling-input/${encodeURIComponent(token)}`;
  }

  async healthCheck(): Promise<{ ok: boolean; latencyMs: number; message?: string }> {
    const start = Date.now();
    try {
      await this.bucket.list({ limit: 1 });
      return { ok: true, latencyMs: Date.now() - start };
    } catch (err) {
      return {
        ok: false,
        latencyMs: Date.now() - start,
        message: err instanceof Error ? err.message : "R2 health check failed",
      };
    }
  }
}
