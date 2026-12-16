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
    private readonly appUrl: string,
    private readonly authSecret: string,
    private readonly siteId?: string,
    private readonly authToken?: string
  ) {}

  private async openStore() {
    const { getStore } = await import("@netlify/blobs");
    if (this.siteId && this.authToken) {
      return getStore({
        name: this.storeName,
        siteID: this.siteId,
        token: this.authToken,
        consistency: "strong",
      });
    }
    return getStore({
      name: this.storeName,
      consistency: "strong",
    });
  }

  async putObject(input: PutObjectInput): Promise<{ key: string; size?: number }> {
    const safeKey = sanitizeStorageKey(input.key);
    const bytes = await readStreamToBytes(input.body);
    const store = await this.openStore();
    const copy = new Uint8Array(bytes.byteLength);
    copy.set(bytes);
    await store.set(safeKey, copy.buffer, {
      metadata: {
        contentType: input.contentType,
        size: bytes.byteLength,
        ...(input.metadata ?? {}),
      },
    });
    return { key: safeKey, size: bytes.byteLength };
  }

  async getObject(key: string): Promise<StorageObjectResult | null> {
    const safeKey = sanitizeStorageKey(key);
    const store = await this.openStore();
    const entry = await store.getWithMetadata(safeKey, { type: "stream" });
    if (entry === null) return null;
    const contentType =
      typeof entry.metadata?.contentType === "string"
        ? entry.metadata.contentType
        : "application/octet-stream";
    const size =
      typeof entry.metadata?.size === "number" ? entry.metadata.size : undefined;
    return {
      body: entry.data,
      contentType,
      size,
    };
  }

  async deleteObject(key: string): Promise<void> {
    const safeKey = sanitizeStorageKey(key);
    const store = await this.openStore();
    await store.delete(safeKey);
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
      const store = await this.openStore();
      await store.list();
      return {
        ok: true,
        latencyMs: Date.now() - start,
        message: "Connected to Netlify Blobs store successfully.",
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
