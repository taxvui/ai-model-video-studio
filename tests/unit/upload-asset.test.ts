import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  DIRECT_UPLOAD_MAX_BYTES,
  readApiJson,
  UPLOAD_CHUNK_SIZE_BYTES,
  uploadStudioAsset,
} from "@/lib/client/upload-asset";
import { createSqliteLocalProvider } from "@/lib/db/sqlite-local-provider";
import { persistValidatedImageUpload } from "@/lib/media/persist-upload";
import { createLocalFsStorageProvider } from "@/lib/storage/local-fs-provider";

function makeFakePngBytes(sizeBytes: number): Uint8Array<ArrayBuffer> {
  const bytes = new Uint8Array(new ArrayBuffer(Math.max(24, sizeBytes)));
  bytes.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a], 0);
  bytes.set([0x00, 0x00, 0x00, 0x0d, 0x49, 0x48, 0x44, 0x52], 8);
  new DataView(bytes.buffer).setUint32(16, 1080, false);
  new DataView(bytes.buffer).setUint32(20, 1920, false);
  return bytes;
}

describe("Resilient Outfit & Asset Upload Pipeline", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("parses empty or plain-text 413 serverless gateway responses without throwing JSON.parse errors", async () => {
    const empty413 = new Response("", {
      status: 413,
      headers: { "Content-Type": "text/plain" },
    });
    const parsedEmpty = await readApiJson(empty413, "vi");
    expect(parsedEmpty.ok).toBe(false);
    expect(parsedEmpty.status).toBe(413);
    expect(parsedEmpty.errorMessage).toContain("413");

    const plain502 = new Response("Bad Gateway", {
      status: 502,
      headers: { "Content-Type": "text/plain" },
    });
    const parsed502 = await readApiJson(plain502, "en");
    expect(parsed502.ok).toBe(false);
    expect(parsed502.status).toBe(502);
    expect(parsed502.errorMessage).toContain("502");
  });

  it("automatically retries via chunked upload when POST /api/uploads returns HTTP 413", async () => {
    const pngBytes = makeFakePngBytes(512 * 1024);
    const file = new File([pngBytes], "outfit-dress.png", { type: "image/png" });

    const calls: string[] = [];
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
      calls.push(url);

      if (url === "/api/uploads") {
        // Simulate Netlify/Lambda edge 413 plain-text response
        return new Response("Payload Too Large", {
          status: 413,
          headers: { "Content-Type": "text/plain" },
        });
      }
      if (url.startsWith("/api/uploads/chunk?")) {
        return Response.json({ ok: true, chunkIndex: 0, sizeBytes: pngBytes.byteLength });
      }
      if (url === "/api/uploads/complete") {
        return Response.json(
          {
            asset: {
              id: "asset-outfit-1",
              assetKind: "outfit",
              label: "outfit-dress.png",
              mimeType: "image/png",
              storageKey: "uploads/u-1/outfit/asset-outfit-1.png",
              width: 1080,
              height: 1920,
              sizeBytes: pngBytes.byteLength,
              signedUrl: "https://songao-studio.netlify.app/api/media/uploads/u-1/outfit/asset-outfit-1.png?token=abc",
            },
          },
          { status: 201 }
        );
      }
      throw new Error(`Unexpected URL ${url}`);
    });

    const uploaded = await uploadStudioAsset({
      file,
      kind: "outfit",
      locale: "vi",
    });

    expect(uploaded.id).toBe("asset-outfit-1");
    expect(calls[0]).toBe("/api/uploads");
    expect(calls[1]).toContain("/api/uploads/chunk?");
    expect(calls[2]).toBe("/api/uploads/complete");
  });

  it("splits large (> 3.2 MB) outfit files directly into 2.2 MB chunks without hitting single-request limits", async () => {
    const largeBytes = makeFakePngBytes(DIRECT_UPLOAD_MAX_BYTES + UPLOAD_CHUNK_SIZE_BYTES);
    const expectedChunks = Math.ceil(largeBytes.byteLength / UPLOAD_CHUNK_SIZE_BYTES);
    const file = new File([largeBytes], "heavy-couture.png", { type: "image/png" });

    // Disable browser Image decode in jsdom so chunking path is exercised directly on large bytes
    const origCreateObjectURL = URL.createObjectURL;
    Object.defineProperty(URL, "createObjectURL", {
      value: undefined,
      configurable: true,
    });

    try {
      const receivedChunkSizes: number[] = [];
      vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
        const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
        if (url.startsWith("/api/uploads/chunk?")) {
          const body = init?.body as Uint8Array;
          receivedChunkSizes.push(body.byteLength);
          expect(body.byteLength).toBeLessThanOrEqual(UPLOAD_CHUNK_SIZE_BYTES);
          return Response.json({ ok: true });
        }
        if (url === "/api/uploads/complete") {
          return Response.json(
            {
              asset: {
                id: "asset-heavy-2",
                assetKind: "outfit",
                label: "heavy-couture.png",
                mimeType: "image/png",
                storageKey: "uploads/u-1/outfit/asset-heavy-2.png",
                width: 1080,
                height: 1920,
                sizeBytes: largeBytes.byteLength,
                signedUrl: "https://example.com/signed",
              },
            },
            { status: 201 }
          );
        }
        throw new Error(`Should not call single-shot upload for >3.2MB file: ${url}`);
      });

      const uploaded = await uploadStudioAsset({
        file,
        kind: "outfit",
        locale: "vi",
      });

      expect(uploaded.id).toBe("asset-heavy-2");
      expect(receivedChunkSizes.length).toBe(expectedChunks);
      expect(receivedChunkSizes.reduce((a, b) => a + b, 0)).toBe(largeBytes.byteLength);
    } finally {
      Object.defineProperty(URL, "createObjectURL", {
        value: origCreateObjectURL,
        configurable: true,
      });
    }
  });

  it("persists assembled image bytes and rejects non-image payloads in persistValidatedImageUpload", async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "studio-upload-test-"));
    try {
      const db = await createSqliteLocalProvider(":memory:");
      await db.createUser({
        id: "u-up",
        email: "up@studio.local",
        name: "Uploader",
        role: "admin",
        passwordHash: "hash",
      });
      const storage = await createLocalFsStorageProvider(
        "https://songao-studio.netlify.app",
        "secret-1234567890",
        tmpDir
      );

      const validRes = await persistValidatedImageUpload({
        bytes: makeFakePngBytes(2048),
        kind: "outfit",
        label: "Silk Blazer",
        originalName: "blazer.png",
        maxUploadSizeMb: 20,
        userId: "u-up",
        db,
        storage,
      });
      expect(validRes.status).toBe(201);
      const validBody = await validRes.json();
      expect(validBody.asset.assetKind).toBe("outfit");
      expect(validBody.asset.width).toBe(1080);

      const spoofedRes = await persistValidatedImageUpload({
        bytes: new TextEncoder().encode("not-an-image-payload-at-all"),
        kind: "outfit",
        label: "Bad",
        maxUploadSizeMb: 20,
        userId: "u-up",
        db,
        storage,
      });
      expect(spoofedRes.status).toBe(415);
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });
});
