import { describe, expect, it } from "vitest";
import { GET as mediaGet } from "@/app/api/media/[...key]/route";
import { buildDownloadHref } from "@/lib/client/local-history-vault";
import { createJsonLocalDatabaseProvider } from "@/lib/db/json-local-provider";
import {
  extractInlineAssetBytes,
  rehydrateInlineAssetsIfMissing,
  shouldEmbedInlineServerlessMedia,
  toRelativeBrowserMediaUrl,
} from "@/lib/media/serverless-inline";
import { getRuntimeContext } from "@/lib/platform/env";
import { bytesToBase64, signPayloadToken } from "@/lib/security/crypto";
import { readStreamToBytes, type StorageProvider } from "@/lib/storage/types";

function createTinyPng(width = 512, height = 896): Uint8Array {
  const buf = new Uint8Array(24);
  buf.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a], 0);
  buf.set([0x00, 0x00, 0x00, 0x0d, 0x49, 0x48, 0x44, 0x52], 8);
  const view = new DataView(buf.buffer);
  view.setUint32(16, width, false);
  view.setUint32(20, height, false);
  return buf;
}

function createEphemeralTestStorage(): StorageProvider & {
  wipeContainerTmp: () => void;
} {
  const map = new Map<string, { bytes: Uint8Array; contentType: string }>();
  return {
    name: "local-fs",
    wipeContainerTmp() {
      map.clear();
    },
    async putObject(input) {
      const bytes = await readStreamToBytes(input.body);
      map.set(input.key, { bytes, contentType: input.contentType });
      return { key: input.key, size: bytes.byteLength };
    },
    async getObject(key) {
      const found = map.get(key);
      if (!found) return null;
      return {
        body: new ReadableStream({
          start(c) {
            c.enqueue(found.bytes);
            c.close();
          },
        }),
        contentType: found.contentType,
        size: found.bytes.byteLength,
      };
    },
    async deleteObject(key) {
      map.delete(key);
    },
    async getSignedReadUrl(key) {
      return `https://ai-model-video-studio.vercel.app/api/media/${key}?token=mock`;
    },
    async getExternalProviderReadUrl(key) {
      return `https://ai-model-video-studio.vercel.app/api/media/kling-input/${key}`;
    },
    async healthCheck() {
      return { ok: true, latencyMs: 1 };
    },
  };
}

describe("Vercel Serverless Cross-Lambda Media Persistence & URL Guards", () => {
  it("ignores accidental APP_URL=http://localhost:3000 when deployed on Vercel", async () => {
    const ctx = await getRuntimeContext({
      APP_URL: "http://localhost:3000",
      VERCEL_ENV: "production",
      VERCEL_PROJECT_PRODUCTION_URL: "ai-model-video-studio.vercel.app",
    });
    expect(ctx.env.appUrl).toBe("https://ai-model-video-studio.vercel.app");
  });

  it("normalizes /api/media URLs to relative paths and preserves data: download URIs without corrupting base64", () => {
    expect(
      toRelativeBrowserMediaUrl(
        "http://localhost:3000/api/media/generated/u1/images/j1/1.png?token=abc"
      )
    ).toBe("/api/media/generated/u1/images/j1/1.png?token=abc");
    expect(
      toRelativeBrowserMediaUrl("https://cdn.example.com/public/1.png")
    ).toBe("https://cdn.example.com/public/1.png");

    const dataUri = "data:image/png;base64,iVBORw0KGgo=";
    expect(buildDownloadHref(dataUri)).toBe(
      "data:image/png;base64,iVBORw0KGgo=#download=1"
    );
    expect(buildDownloadHref(`${dataUri}#mock=1`)).toBe(
      "data:image/png;base64,iVBORw0KGgo=#mock=1&download=1"
    );
    expect(buildDownloadHref("/api/media/a.png?token=1")).toBe(
      "/api/media/a.png?token=1&download=1"
    );
  });

  it("embeds inlineBase64 on Vercel local-fs and rehydrates missing assets across zero-DB Lambdas", async () => {
    const prevVercel = process.env.VERCEL;
    process.env.VERCEL = "1";
    try {
      const png = createTinyPng(1080, 1920);
      expect(shouldEmbedInlineServerlessMedia("local-fs", png.byteLength)).toBe(
        true
      );
      expect(
        shouldEmbedInlineServerlessMedia("vercel-blob", png.byteLength)
      ).toBe(false);

      const db = await createJsonLocalDatabaseProvider(":memory:");
      const storage = createEphemeralTestStorage();
      const user = await db.createUser({
        id: "u-vercel-1",
        email: "trustwalletvn@gmail.com",
        name: "Admin",
        role: "admin",
        passwordHash: "hash",
      });

      const dataUrl = `data:image/png;base64,${bytesToBase64(png)}`;
      await rehydrateInlineAssetsIfMissing({
        db,
        storage,
        userId: user.id,
        maxUploadSizeMb: 20,
        inlineAssets: {
          "asset-from-other-lambda": {
            dataUrl,
            label: "Gemini Portrait #1",
            kind: "generated_image",
          },
        },
      });

      const hydrated = await db.getUserAssetById(
        "asset-from-other-lambda",
        user.id
      );
      expect(hydrated).not.toBeNull();
      expect(hydrated?.width).toBe(1080);
      expect(hydrated?.height).toBe(1920);

      // Simulate cold Lambda B where /tmp storage is wiped
      storage.wipeContainerTmp();
      expect(await storage.getObject(hydrated!.storageKey)).toBeNull();

      const recovered = extractInlineAssetBytes(hydrated);
      expect(recovered).not.toBeNull();
      expect(Array.from(recovered!)).toEqual(Array.from(png));
    } finally {
      if (prevVercel === undefined) delete process.env.VERCEL;
      else process.env.VERCEL = prevVercel;
    }
  });

  it("serves 404 cleanly only when neither /tmp storage nor DB inlineBase64 has the media", async () => {
    const ctx = await getRuntimeContext();
    const token = await signPayloadToken(
      {
        k: "generated/nonexistent/missing.png",
        exp: Math.floor(Date.now() / 1000) + 600,
        scope: "read",
      },
      ctx.env.authSecret
    );
    const res = await mediaGet(
      new Request(
        `http://localhost:3000/api/media/generated/nonexistent/missing.png?token=${encodeURIComponent(
          token
        )}`
      ),
      {
        params: Promise.resolve({
          key: ["generated", "nonexistent", "missing.png"],
        }),
      }
    );
    expect(res.status).toBe(404);
  });
});
