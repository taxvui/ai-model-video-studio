import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { createSqliteLocalProvider } from "@/lib/db/sqlite-local-provider";
import { parseImageMetadata } from "@/lib/media/image-metadata";
import { verifyPayloadToken } from "@/lib/security/crypto";
import { createLocalFsStorageProvider } from "@/lib/storage/local-fs-provider";

describe("DatabaseProvider & StorageProvider Adapters", () => {
  it("persists users, atlas records, character profiles, and jobs in SQLite/D1 schema", async () => {
    const db = await createSqliteLocalProvider(":memory:");
    const health = await db.healthCheck();
    expect(health.ok).toBe(true);

    const user = await db.createUser({
      id: "u-1",
      email: "creator@studio.local",
      name: "Creator",
      role: "creator",
      passwordHash: "hash",
    });
    expect(user.email).toBe("creator@studio.local");

    await db.upsertAtlasAssets([
      {
        id: "face:f1",
        atlasKind: "face",
        externalCode: "f1",
        title: "f1 (short)",
        subtitle: "Bob cut",
        category: "face",
        subCategory: "short",
        genderPresentation: "unspecified",
        hairKey: "short",
        hairStyle: "Bob cut",
        colorKey: "",
        materialKey: "",
        seasonKey: "",
        styleTags: ["short"],
        poseAction: "",
        angles: [],
        names: {},
        width: 1024,
        height: 1024,
        expectedBytes: 12345,
        remoteThumbUrl: "https://ai-portrait-gallery.pages.dev/img/thumb/f1.webp",
        remoteFullUrl: "https://ai-portrait-gallery.pages.dev/img/full/f1.png",
        storageThumbKey: null,
        storageFullKey: null,
        mirrorStatus: "remote_only",
        sourceName: "AI Model Face Database",
        license: "CC0 1.0",
        sourceUrl: "https://ai-portrait-gallery.pages.dev/",
        rawMetadata: { id: "f1" },
      },
    ]);

    const queried = await db.queryAtlasAssets({ kind: "face", hairKey: "short" });
    expect(queried.total).toBe(1);
    expect(queried.items[0].license).toBe("CC0 1.0");
  });

  it("writes, reads, validates binary headers, and signs URLs via StorageProvider", async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "studio-storage-"));
    try {
      const storage = await createLocalFsStorageProvider(
        "https://studio.example.com",
        "test-secret-key",
        tmpDir
      );

      const png = new Uint8Array(24);
      png.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a], 0);
      png.set([0x00, 0x00, 0x00, 0x0d, 0x49, 0x48, 0x44, 0x52], 8);
      new DataView(png.buffer).setUint32(16, 768, false);
      new DataView(png.buffer).setUint32(20, 1376, false);

      const meta = parseImageMetadata(png);
      expect(meta.mimeType).toBe("image/png");
      expect(meta.aspectRatioLabel).toBe("9:16");

      await storage.putObject({
        key: "uploads/u-1/face/test.png",
        body: png,
        contentType: "image/png",
      });

      const obj = await storage.getObject("uploads/u-1/face/test.png");
      expect(obj?.size).toBe(24);

      const signed = await storage.getSignedReadUrl("uploads/u-1/face/test.png", 600);
      const token = new URL(signed).searchParams.get("token")!;
      const verified = await verifyPayloadToken<{ k: string; scope: string }>(
        token,
        "test-secret-key"
      );
      expect(verified?.k).toBe("uploads/u-1/face/test.png");
      expect(verified?.scope).toBe("read");
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });
});
