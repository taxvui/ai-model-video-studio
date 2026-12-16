import { describe, expect, it, vi } from "vitest";
import { GET as mediaGet } from "@/app/api/media/[...key]/route";
import { buildDownloadHref } from "@/lib/client/local-history-vault";
import { getDatabaseProvider } from "@/lib/db";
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

  it("self-heals /api/media/.../videos/<jobId>/1.mp4 across isolated Vercel Lambdas using DB providerResultUrl and normalizes video/mp4 MIME type", async () => {
    const ctx = await getRuntimeContext();
    const db = await getDatabaseProvider(ctx);
    const userId = `u-vid-${crypto.randomUUID().slice(0, 8)}`;
    const jobId = crypto.randomUUID();
    const assetId = crypto.randomUUID();
    const storageKey = `generated/${userId}/videos/${jobId}/1.mp4`;

    await db.createUser({
      id: userId,
      email: `${userId}@studio.local`,
      name: "Video User",
      role: "admin",
      passwordHash: "hash",
    });

    await db.createUserAsset({
      id: assetId,
      userId,
      assetKind: "generated_video",
      label: "Kling Video #1",
      mimeType: "video/mp4",
      storageKey,
      width: 1080,
      height: 1920,
      sizeBytes: 32,
      sha256: null,
      metadata: { jobId },
    });

    await db.createJob(
      {
        id: jobId,
        userId,
        jobType: "video_i2v",
        provider: "kling",
        model: "kling-4.0",
        idempotencyKey: null,
        structuredPrompt: {},
        promptText: "Runway walk",
        negativePrompt: "",
        referenceAssets: [],
        aspectRatio: "9:16",
        requestedResolution: "1080p",
        actualResolution: "1080p",
        outputCount: 1,
        options: {},
        status: "completed",
        progressPct: 100,
        providerTaskIds: ["v4:mock-vid-1"],
        estimatedCostUsd: 0.4,
        actualCostUsd: 0.4,
        errorCode: null,
        errorMessage: null,
        errorDetail: null,
        retryCount: 0,
        nextPollAt: null,
      },
      [
        {
          id: crypto.randomUUID(),
          jobId,
          userId,
          itemIndex: 0,
          providerTaskId: "v4:mock-vid-1",
          status: "completed",
          outputAssetId: assetId,
          mimeType: "video/mp4",
          actualWidth: 1080,
          actualHeight: 1920,
          durationSeconds: 5,
          providerResultUrl: "https://v15-kling.klingai.com/bs2/mock-clip.mp4",
          errorMessage: null,
        },
      ]
    );

    // Note: We intentionally do NOT write storageKey into storage (simulating isolated /tmp on another Vercel Lambda)
    const fakeMp4Bytes = new Uint8Array([
      0x00, 0x00, 0x00, 0x18, 0x66, 0x74, 0x79, 0x70, 0x69, 0x73, 0x6f, 0x6d,
    ]);
    const fetchSpy = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValueOnce(
        new Response(fakeMp4Bytes, {
          status: 206,
          headers: {
            // Simulate S3/CDN returning generic application/octet-stream so MIME normalizer converts to video/mp4
            "Content-Type": "application/octet-stream",
            "Content-Range": "bytes 0-11/12",
          },
        })
      );

    try {
      const token = await signPayloadToken(
        {
          k: storageKey,
          exp: Math.floor(Date.now() / 1000) + 600,
          scope: "read",
        },
        ctx.env.authSecret
      );
      const res = await mediaGet(
        new Request(
          `https://ai-model-video-studio.vercel.app/api/media/${storageKey}?token=${encodeURIComponent(
            token
          )}`,
          {
            headers: { Range: "bytes=0-" },
          }
        ),
        {
          params: Promise.resolve({
            key: storageKey.split("/"),
          }),
        }
      );

      expect(res.status).toBe(206);
      expect(res.headers.get("content-type")).toBe("video/mp4");
      const body = new Uint8Array(await res.arrayBuffer());
      expect(Array.from(body)).toEqual(Array.from(fakeMp4Bytes));
    } finally {
      fetchSpy.mockRestore();
    }
  });
});
