import {
  hmacSha256Bytes,
  sha256Hex,
  signPayloadToken,
  toHex,
} from "@/lib/security/crypto";
import {
  readStreamToBytes,
  sanitizeStorageKey,
  type PutObjectInput,
  type StorageObjectResult,
  type StorageProvider,
} from "./types";

function encodeRfc3986Path(pathStr: string): string {
  return pathStr
    .split("/")
    .map((seg) => encodeURIComponent(seg))
    .join("/");
}

function formatAmzDate(date: Date): { amzDate: string; dateStamp: string } {
  const iso = date.toISOString().replace(/[:-]|\.\d{3}/g, "");
  return {
    amzDate: iso,
    dateStamp: iso.slice(0, 8),
  };
}

async function getSigningKey(
  secretKey: string,
  dateStamp: string,
  region: string,
  service = "s3"
): Promise<Uint8Array> {
  const kDate = await hmacSha256Bytes(`AWS4${secretKey}`, dateStamp);
  const kRegion = await hmacSha256Bytes(kDate, region);
  const kService = await hmacSha256Bytes(kRegion, service);
  return hmacSha256Bytes(kService, "aws4_request");
}

export interface S3Config {
  bucket: string;
  endpoint: string;
  region: string;
  accessKeyId: string;
  secretAccessKey: string;
  appUrl: string;
  authSecret: string;
  publicBaseUrl?: string;
}

export class S3StorageProvider implements StorageProvider {
  readonly name = "s3" as const;

  constructor(private readonly cfg: S3Config) {}

  private buildObjectUrl(key: string): URL {
    const cleanEndpoint = this.cfg.endpoint.replace(/\/+$/g, "");
    const safeKey = sanitizeStorageKey(key);
    return new URL(`${cleanEndpoint}/${this.cfg.bucket}/${encodeRfc3986Path(safeKey)}`);
  }

  private async signRequest(
    method: "GET" | "PUT" | "DELETE" | "HEAD",
    url: URL,
    payloadHash: string,
    extraHeaders: Record<string, string> = {}
  ): Promise<Record<string, string>> {
    const { amzDate, dateStamp } = formatAmzDate(new Date());
    const headers: Record<string, string> = {
      host: url.host,
      "x-amz-content-sha256": payloadHash,
      "x-amz-date": amzDate,
      ...extraHeaders,
    };

    const sortedKeys = Object.keys(headers)
      .map((k) => k.toLowerCase())
      .sort();
    const canonicalHeaders =
      sortedKeys
        .map((k) => {
          const origKey = Object.keys(headers).find((h) => h.toLowerCase() === k)!;
          return `${k}:${headers[origKey].trim()}`;
        })
        .join("\n") + "\n";
    const signedHeaders = sortedKeys.join(";");

    const canonicalRequest = [
      method,
      url.pathname,
      url.search ? url.search.slice(1) : "",
      canonicalHeaders,
      signedHeaders,
      payloadHash,
    ].join("\n");

    const credentialScope = `${dateStamp}/${this.cfg.region}/s3/aws4_request`;
    const stringToSign = [
      "AWS4-HMAC-SHA256",
      amzDate,
      credentialScope,
      await sha256Hex(canonicalRequest),
    ].join("\n");

    const signingKey = await getSigningKey(
      this.cfg.secretAccessKey,
      dateStamp,
      this.cfg.region
    );
    const signature = toHex(await hmacSha256Bytes(signingKey, stringToSign));

    return {
      ...headers,
      Authorization: `AWS4-HMAC-SHA256 Credential=${this.cfg.accessKeyId}/${credentialScope}, SignedHeaders=${signedHeaders}, Signature=${signature}`,
    };
  }

  async createPresignedUrl(
    method: "GET" | "PUT",
    key: string,
    expiresInSeconds = 900
  ): Promise<string> {
    const url = this.buildObjectUrl(key);
    const { amzDate, dateStamp } = formatAmzDate(new Date());
    const credentialScope = `${dateStamp}/${this.cfg.region}/s3/aws4_request`;

    const queryParams = new URLSearchParams({
      "X-Amz-Algorithm": "AWS4-HMAC-SHA256",
      "X-Amz-Credential": `${this.cfg.accessKeyId}/${credentialScope}`,
      "X-Amz-Date": amzDate,
      "X-Amz-Expires": String(expiresInSeconds),
      "X-Amz-SignedHeaders": "host",
    });

    const sortedQuery = Array.from(queryParams.entries())
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(v)}`)
      .join("&");

    const canonicalRequest = [
      method,
      url.pathname,
      sortedQuery,
      `host:${url.host}\n`,
      "host",
      "UNSIGNED-PAYLOAD",
    ].join("\n");

    const stringToSign = [
      "AWS4-HMAC-SHA256",
      amzDate,
      credentialScope,
      await sha256Hex(canonicalRequest),
    ].join("\n");

    const signingKey = await getSigningKey(
      this.cfg.secretAccessKey,
      dateStamp,
      this.cfg.region
    );
    const signature = toHex(await hmacSha256Bytes(signingKey, stringToSign));

    return `${url.origin}${url.pathname}?${sortedQuery}&X-Amz-Signature=${signature}`;
  }

  async putObject(input: PutObjectInput): Promise<{ key: string; size?: number }> {
    const safeKey = sanitizeStorageKey(input.key);
    const bytes = await readStreamToBytes(input.body);
    const url = this.buildObjectUrl(safeKey);
    const payloadHash = await sha256Hex(bytes);
    const headers = await this.signRequest("PUT", url, payloadHash, {
      "content-type": input.contentType,
      "cache-control": input.cacheControl ?? "private, max-age=3600",
    });

    const res = await fetch(url.toString(), {
      method: "PUT",
      headers,
      body: bytes as unknown as BodyInit,
    });
    if (!res.ok) {
      const txt = await res.text().catch(() => "");
      throw new Error(`S3 putObject failed (${res.status}): ${txt.slice(0, 200)}`);
    }
    return { key: safeKey, size: bytes.byteLength };
  }

  async getObject(key: string): Promise<StorageObjectResult | null> {
    const safeKey = sanitizeStorageKey(key);
    const url = this.buildObjectUrl(safeKey);
    const headers = await this.signRequest("GET", url, "UNSIGNED-PAYLOAD");
    const res = await fetch(url.toString(), { method: "GET", headers });
    if (res.status === 404) return null;
    if (!res.ok || !res.body) {
      throw new Error(`S3 getObject failed (${res.status})`);
    }
    const contentLength = res.headers.get("content-length");
    return {
      body: res.body,
      contentType: res.headers.get("content-type") ?? "application/octet-stream",
      size: contentLength ? Number.parseInt(contentLength, 10) : undefined,
    };
  }

  async deleteObject(key: string): Promise<void> {
    const safeKey = sanitizeStorageKey(key);
    const url = this.buildObjectUrl(safeKey);
    const headers = await this.signRequest("DELETE", url, "UNSIGNED-PAYLOAD");
    const res = await fetch(url.toString(), { method: "DELETE", headers });
    if (!res.ok && res.status !== 404) {
      throw new Error(`S3 deleteObject failed (${res.status})`);
    }
  }

  async getSignedReadUrl(key: string, expiresInSeconds = 3600): Promise<string> {
    const safeKey = sanitizeStorageKey(key);
    const exp = Math.floor(Date.now() / 1000) + expiresInSeconds;
    const token = await signPayloadToken(
      { k: safeKey, exp, scope: "read" },
      this.cfg.authSecret
    );
    return `${this.cfg.appUrl}/api/media/${safeKey}?token=${encodeURIComponent(token)}`;
  }

  async getExternalProviderReadUrl(key: string, expiresInSeconds = 900): Promise<string> {
    const safeKey = sanitizeStorageKey(key);
    if (this.cfg.publicBaseUrl) {
      return `${this.cfg.publicBaseUrl}/${safeKey}`;
    }
    return this.createPresignedUrl("GET", safeKey, expiresInSeconds);
  }

  async createSignedUploadTarget(
    key: string,
    contentType: string
  ): Promise<{ uploadUrl: string; method: "PUT"; headers: Record<string, string> }> {
    const uploadUrl = await this.createPresignedUrl("PUT", key, 600);
    return {
      uploadUrl,
      method: "PUT",
      headers: { "Content-Type": contentType },
    };
  }

  async healthCheck(): Promise<{ ok: boolean; latencyMs: number; message?: string }> {
    const start = Date.now();
    try {
      const cleanEndpoint = this.cfg.endpoint.replace(/\/+$/g, "");
      const url = new URL(`${cleanEndpoint}/${this.cfg.bucket}?list-type=2&max-keys=1`);
      const headers = await this.signRequest("GET", url, "UNSIGNED-PAYLOAD");
      const res = await fetch(url.toString(), { method: "GET", headers });
      if (!res.ok) {
        return {
          ok: false,
          latencyMs: Date.now() - start,
          message: `S3 endpoint returned HTTP ${res.status}`,
        };
      }
      return { ok: true, latencyMs: Date.now() - start };
    } catch (err) {
      return {
        ok: false,
        latencyMs: Date.now() - start,
        message: err instanceof Error ? err.message : "S3 health check failed",
      };
    }
  }
}
