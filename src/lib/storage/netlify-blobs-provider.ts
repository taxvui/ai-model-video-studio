import { signPayloadToken } from "@/lib/security/crypto";
import {
  readStreamToBytes,
  sanitizeStorageKey,
  type PutObjectInput,
  type StorageObjectResult,
  type StorageProvider,
} from "./types";

export class NetlifyBlobsStorageProvider implements StorageProvider {
  readonly name = "netlify-blobs" as const;
  private readonly storeName = "ai-studio-media";

  constructor(
    private readonly siteId: string,
    private readonly authToken: string,
    private readonly appUrl: string,
    private readonly authSecret: string
  ) {}

  private blobApiUrl(key: string): string {
    const safeKey = sanitizeStorageKey(key);
    return `https://api.netlify.com/api/v1/blobs/${encodeURIComponent(this.siteId)}/${this.storeName}/${encodeURIComponent(safeKey)}`;
  }

  async putObject(input: PutObjectInput): Promise<{ key: string; size?: number }> {
    const safeKey = sanitizeStorageKey(input.key);
    const bytes = await readStreamToBytes(input.body);
    const res = await fetch(this.blobApiUrl(safeKey), {
      method: "PUT",
      headers: {
        Authorization: `Bearer ${this.authToken}`,
        "Content-Type": input.contentType,
      },
      body: bytes as unknown as BodyInit,
    });
    if (!res.ok) {
      throw new Error(`Netlify Blobs putObject failed (${res.status})`);
    }
    return { key: safeKey, size: bytes.byteLength };
  }

  async getObject(key: string): Promise<StorageObjectResult | null> {
    const safeKey = sanitizeStorageKey(key);
    const res = await fetch(this.blobApiUrl(safeKey), {
      headers: { Authorization: `Bearer ${this.authToken}` },
    });
    if (res.status === 404) return null;
    if (!res.ok || !res.body) {
      throw new Error(`Netlify Blobs getObject failed (${res.status})`);
    }
    const len = res.headers.get("content-length");
    return {
      body: res.body,
      contentType: res.headers.get("content-type") ?? "application/octet-stream",
      size: len ? Number.parseInt(len, 10) : undefined,
    };
  }

  async deleteObject(key: string): Promise<void> {
    await fetch(this.blobApiUrl(key), {
      method: "DELETE",
      headers: { Authorization: `Bearer ${this.authToken}` },
    });
  }

  async getSignedReadUrl(key: string, expiresInSeconds = 3600): Promise<string> {
    const safeKey = sanitizeStorageKey(key);
    const exp = Math.floor(Date.now() / 1000) + expiresInSeconds;
    const token = await signPayloadToken(
      { k: safeKey, exp, scope: "read" },
      this.authSecret
    );
    return `${this.appUrl}/api/media/${safeKey}?token=${encodeURIComponent(token)}`;
  }

  async getExternalProviderReadUrl(key: string, expiresInSeconds = 900): Promise<string> {
    const safeKey = sanitizeStorageKey(key);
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
      const url = `https://api.netlify.com/api/v1/blobs/${encodeURIComponent(this.siteId)}/${this.storeName}`;
      const res = await fetch(url, {
        headers: { Authorization: `Bearer ${this.authToken}` },
      });
      return {
        ok: res.ok,
        latencyMs: Date.now() - start,
        message: res.ok ? undefined : `HTTP ${res.status}`,
      };
    } catch (err) {
      return {
        ok: false,
        latencyMs: Date.now() - start,
        message: err instanceof Error ? err.message : "Netlify Blobs check failed",
      };
    }
  }
}
