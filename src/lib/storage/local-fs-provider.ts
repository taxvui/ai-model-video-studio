import { signPayloadToken } from "@/lib/security/crypto";
import {
  readStreamToBytes,
  sanitizeStorageKey,
  type PutObjectInput,
  type StorageObjectResult,
  type StorageProvider,
} from "./types";

export async function createLocalFsStorageProvider(
  appUrl: string,
  authSecret: string,
  baseDir?: string
): Promise<StorageProvider> {
  const [fs, path, os] = await Promise.all([
    import(/* webpackIgnore: true */ "node:fs"),
    import(/* webpackIgnore: true */ "node:path"),
    import(/* webpackIgnore: true */ "node:os"),
  ]);

  const isServerlessReadOnlyRoot = Boolean(
    process.env.LAMBDA_TASK_ROOT ||
      process.env.AWS_LAMBDA_FUNCTION_NAME ||
      process.env.NETLIFY ||
      process.env.VERCEL
  );

  let rootDir: string;
  if (baseDir) {
    rootDir = path.resolve(baseDir);
    fs.mkdirSync(rootDir, { recursive: true });
  } else if (isServerlessReadOnlyRoot) {
    rootDir = path.join(os.tmpdir(), "ai-model-video-studio-storage");
    fs.mkdirSync(rootDir, { recursive: true });
  } else {
    const preferredDir = path.resolve(process.cwd(), ".local-storage");
    try {
      fs.mkdirSync(preferredDir, { recursive: true });
      fs.accessSync(preferredDir, fs.constants.W_OK);
      rootDir = preferredDir;
    } catch {
      rootDir = path.join(os.tmpdir(), "ai-model-video-studio-storage");
      fs.mkdirSync(rootDir, { recursive: true });
    }
  }

  function resolveSafePath(key: string): string {
    const safeKey = sanitizeStorageKey(key);
    const full = path.resolve(rootDir, safeKey);
    if (!full.startsWith(rootDir + path.sep) && full !== rootDir) {
      throw new Error("Path traversal detected");
    }
    return full;
  }

  return {
    name: "local-fs",
    async putObject(input: PutObjectInput) {
      const safeKey = sanitizeStorageKey(input.key);
      const targetPath = resolveSafePath(safeKey);
      fs.mkdirSync(path.dirname(targetPath), { recursive: true });
      const bytes = await readStreamToBytes(input.body);
      fs.writeFileSync(targetPath, bytes);
      fs.writeFileSync(
        `${targetPath}.meta.json`,
        JSON.stringify({
          contentType: input.contentType,
          size: bytes.byteLength,
          metadata: input.metadata ?? {},
        })
      );
      return { key: safeKey, size: bytes.byteLength };
    },
    async getObject(key: string): Promise<StorageObjectResult | null> {
      const targetPath = resolveSafePath(key);
      if (!fs.existsSync(targetPath)) return null;
      const buf = fs.readFileSync(targetPath);
      let contentType = "application/octet-stream";
      if (fs.existsSync(`${targetPath}.meta.json`)) {
        try {
          const meta = JSON.parse(fs.readFileSync(`${targetPath}.meta.json`, "utf8"));
          if (meta.contentType) contentType = String(meta.contentType);
        } catch {
          // ignore
        }
      }
      const stream = new ReadableStream<Uint8Array>({
        start(controller) {
          controller.enqueue(new Uint8Array(buf));
          controller.close();
        },
      });
      return { body: stream, contentType, size: buf.byteLength };
    },
    async deleteObject(key: string): Promise<void> {
      const targetPath = resolveSafePath(key);
      if (fs.existsSync(targetPath)) fs.unlinkSync(targetPath);
      if (fs.existsSync(`${targetPath}.meta.json`)) fs.unlinkSync(`${targetPath}.meta.json`);
    },
    async getSignedReadUrl(key: string, expiresInSeconds = 3600): Promise<string> {
      const safeKey = sanitizeStorageKey(key);
      const exp = Math.floor(Date.now() / 1000) + expiresInSeconds;
      const token = await signPayloadToken(
        { k: safeKey, exp, scope: "read" },
        authSecret
      );
      return `${appUrl}/api/media/${safeKey}?token=${encodeURIComponent(token)}`;
    },
    async getExternalProviderReadUrl(key: string, expiresInSeconds = 900): Promise<string> {
      const safeKey = sanitizeStorageKey(key);
      const exp = Math.floor(Date.now() / 1000) + expiresInSeconds;
      const token = await signPayloadToken(
        { k: safeKey, exp, scope: "kling-input" },
        authSecret
      );
      return `${appUrl}/api/media/kling-input/${encodeURIComponent(token)}`;
    },
    async healthCheck() {
      const start = Date.now();
      try {
        fs.mkdirSync(rootDir, { recursive: true });
        return { ok: true, latencyMs: Date.now() - start };
      } catch (err) {
        return {
          ok: false,
          latencyMs: Date.now() - start,
          message: err instanceof Error ? err.message : "Local FS check failed",
        };
      }
    },
  };
}
