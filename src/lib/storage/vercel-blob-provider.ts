import { signPayloadToken } from "@/lib/security/crypto";
import {
  readStreamToBytes,
  sanitizeStorageKey,
  type PutObjectInput,
  type StorageObjectResult,
  type StorageProvider,
} from "./types";

export class VercelBlobStorageProvider implements StorageProvider {
  readonly name = "vercel-blob" as const;

  constructor(
    private readonly token: string,
    private readonly appUrl: string,
    private readonly authSecret: string,
    private readonly publicBaseUrl?: string
  ) {}

  async putObject(input: PutObjectInput): Promise<{ key: string; size?: number }> {
    const safeKey = sanitizeStorageKey(input.key);
    const bytes = await readStreamToBytes(input.body);
    const res = await fetch(`https://blob.vercel-storage.com/${safeKey}`, {
      method: "PUT",
      headers: {
        Authorization: `Bearer ${this.token}`,
        "x-content-type": input.contentType,
        "x-add-random-suffix": "0",
      },
      body: bytes as unknown as BodyInit,
    });
    if (!res.ok) {
      const errText = await res.text().catch(() => "");
      throw new Error(`Vercel Blob upload failed (${res.status}): ${errText.slice(0, 200)}`);
    }
    return { key: safeKey, size: bytes.byteLength };
  }

  async getObject(key: string): Promise<StorageObjectResult | null> {
    const safeKey = sanitizeStorageKey(key);
    const baseUrl = this.publicBaseUrl ?? "https://blob.vercel-storage.com";
    const res = await fetch(`${baseUrl}/${safeKey}`, {
      headers: { Authorization: `Bearer ${this.token}` },
    });
    if (res.status === 404) return null;
    if (!res.ok || !res.body) {
      throw new Error(`Vercel Blob getObject failed (${res.status})`);
    }
    const len = res.headers.get("content-length");
    return {
      body: res.body,
      contentType: res.headers.get("content-type") ?? "application/octet-stream",
      size: len ? Number.parseInt(len, 10) : undefined,
    };
  }

  async deleteObject(key: string): Promise<void> {
    const safeKey = sanitizeStorageKey(key);
    const baseUrl = this.publicBaseUrl ?? "https://blob.vercel-storage.com";
    await fetch("https://blob.vercel-storage.com/delete", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${this.token}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ urls: [`${baseUrl}/${safeKey}`] }),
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
      const res = await fetch("https://blob.vercel-storage.com?limit=1", {
        headers: { Authorization: `Bearer ${this.token}` },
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
        message: err instanceof Error ? err.message : "Vercel Blob check failed",
      };
    }
  }
}
