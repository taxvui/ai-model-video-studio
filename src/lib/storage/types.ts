export interface PutObjectInput {
  key: string;
  body: Uint8Array | ReadableStream<Uint8Array>;
  contentType: string;
  cacheControl?: string;
  metadata?: Record<string, string>;
}

export interface StorageObjectResult {
  body: ReadableStream<Uint8Array>;
  contentType: string;
  size?: number;
}

export interface StorageProvider {
  readonly name: "r2-binding" | "s3" | "vercel-blob" | "netlify-blobs" | "local-fs";
  putObject(input: PutObjectInput): Promise<{ key: string; size?: number }>;
  getObject(key: string): Promise<StorageObjectResult | null>;
  deleteObject(key: string): Promise<void>;
  getSignedReadUrl(key: string, expiresInSeconds?: number): Promise<string>;
  getExternalProviderReadUrl(key: string, expiresInSeconds?: number): Promise<string>;
  createSignedUploadTarget?(
    key: string,
    contentType: string,
    maxBytes: number
  ): Promise<{
    uploadUrl: string;
    method: "PUT" | "POST";
    headers?: Record<string, string>;
  }>;
  healthCheck(): Promise<{ ok: boolean; latencyMs: number; message?: string }>;
}

export function sanitizeStorageKey(key: string): string {
  const normalized = key.replace(/\\/g, "/").replace(/^\/+/, "");
  if (
    !normalized ||
    normalized.includes("..") ||
    normalized.includes("\0") ||
    normalized.startsWith("/")
  ) {
    throw new Error(`Invalid storage key: ${key}`);
  }
  return normalized;
}

export async function readStreamToBytes(
  input: Uint8Array | ReadableStream<Uint8Array>
): Promise<Uint8Array> {
  if (input instanceof Uint8Array) return input;
  const reader = input.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    if (value) {
      chunks.push(value);
      total += value.byteLength;
    }
  }
  const merged = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    merged.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return merged;
}
