import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { createSqliteLocalProvider } from "@/lib/db/sqlite-local-provider";
import { JobService } from "@/lib/jobs/job-service";
import { getRuntimeContext } from "@/lib/platform/env";
import type { ImageProvider } from "@/lib/providers/image/types";
import type { VideoProvider } from "@/lib/providers/video/types";
import { createLocalFsStorageProvider } from "@/lib/storage/local-fs-provider";

function makePngBytes(): Uint8Array {
  const buf = new Uint8Array(24);
  buf.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a], 0);
  buf.set([0x00, 0x00, 0x00, 0x0d, 0x49, 0x48, 0x44, 0x52], 8);
  new DataView(buf.buffer).setUint32(16, 1536, false);
  new DataView(buf.buffer).setUint32(20, 2752, false);
  return buf;
}

describe("JobService Lifecycle Integration", () => {
  it("runs image job lifecycle, deduplicates idempotency keys, and enforces user isolation", async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "studio-job-"));
    try {
      const ctx = await getRuntimeContext({
        APP_ENV: "test",
        AUTH_SECRET: "unit-test-secret",
        MAX_CONCURRENT_IMAGE_JOBS: "2",
      });
      const db = await createSqliteLocalProvider(":memory:");
      const storage = await createLocalFsStorageProvider(
        "http://localhost:3000",
        ctx.env.authSecret,
        tmpDir
      );

      await db.createUser({
        id: "user-a",
        email: "a@studio.local",
        name: "User A",
        role: "creator",
        passwordHash: "hash",
      });
      await db.createUser({
        id: "user-b",
        email: "b@studio.local",
        name: "User B",
        role: "creator",
        passwordHash: "hash",
      });

      const mockImageProvider: ImageProvider = {
        name: "gemini",
        async generateSingleImage() {
          return {
            bytes: makePngBytes(),
            mimeType: "image/png",
            width: 1536,
            height: 2752,
            model: "gemini-3-pro-image",
            interactionId: "mock-int-1",
          };
        },
        async testConnection() {
          return { configured: true, ok: true, latencyMs: 5, message: "ok" };
        },
      };

      const svc = new JobService(ctx, db, storage, {
        imageProvider: mockImageProvider,
      });

      const first = await svc.createImageJob({
        userId: "user-a",
        jobType: "image",
        model: "gemini-3-pro-image",
        idempotencyKey: "idem-001",
        structuredPrompt: { scene: "Studio" },
        promptText: "Commercial model photo",
        references: [],
        aspectRatio: "9:16",
        resolution: "2K",
        outputCount: 2,
      });
      expect(first.deduplicated).toBe(false);
      expect(first.job.status).toBe("queued");

      const duplicate = await svc.createImageJob({
        userId: "user-a",
        jobType: "image",
        model: "gemini-3-pro-image",
        idempotencyKey: "idem-001",
        structuredPrompt: { scene: "Studio" },
        promptText: "Commercial model photo",
        references: [],
        aspectRatio: "9:16",
        resolution: "2K",
        outputCount: 2,
      });
      expect(duplicate.deduplicated).toBe(true);
      expect(duplicate.job.id).toBe(first.job.id);

      await svc.processImageJob(first.job.id);

      const completed = await db.getJobById(first.job.id, "user-a");
      expect(completed?.job.status).toBe("completed");
      expect(completed?.job.actualResolution).toBe("1536x2752");
      expect(completed?.items).toHaveLength(2);
      expect(completed?.items[0].outputAssetId).toBeTruthy();

      // User B must NOT see User A's job
      const forbiddenView = await db.getJobById(first.job.id, "user-b");
      expect(forbiddenView).toBeNull();

      // Simulate a serverless job frozen in "validating" after returning HTTP 202
      const frozen = await svc.createImageJob({
        userId: "user-a",
        jobType: "image",
        model: "gemini-3-pro-image",
        structuredPrompt: { scene: "Frozen serverless" },
        promptText: "Recover me",
        references: [],
        aspectRatio: "9:16",
        resolution: "2K",
        outputCount: 1,
      });
      await db.claimJobForProcessing(frozen.job.id, ["queued"], "validating");
      // Force stale check with staleMs = 0 to simulate >15s frozen Lambda container
      const recovered = await svc.advanceImageJobIfStale(frozen.job.id, 0);
      expect(recovered).toBe(true);
      const afterRecovery = await db.getJobById(frozen.job.id, "user-a");
      expect(afterRecovery?.job.status).toBe("completed");
      expect(afterRecovery?.items[0].status).toBe("completed");
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it("handles API error & cancellation cleanly on video jobs", async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "studio-vjob-"));
    try {
      const ctx = await getRuntimeContext({
        APP_ENV: "test",
        AUTH_SECRET: "unit-test-secret",
      });
      const db = await createSqliteLocalProvider(":memory:");
      const storage = await createLocalFsStorageProvider(
        "http://localhost:3000",
        ctx.env.authSecret,
        tmpDir
      );

      await db.createUser({
        id: "user-a",
        email: "a@studio.local",
        name: "User A",
        role: "creator",
        passwordHash: "hash",
      });

      const failingVideoProvider: VideoProvider = {
        name: "kling",
        async submitVideoTask() {
          throw new Error("Kling 429 Quota Exceeded");
        },
        async queryVideoTask() {
          return { taskId: "x", status: "failed", rawStatus: "failed" };
        },
        parseWebhookPayload() {
          return null;
        },
        async testConnection() {
          return { configured: true, ok: false, latencyMs: 10, message: "429" };
        },
      };

      const svc = new JobService(ctx, db, storage, {
        videoProvider: failingVideoProvider,
      });

      const created = await svc.createVideoJob({
        userId: "user-a",
        mode: "text2video",
        model: "kling-4.0",
        prompt: "Fashion runway walk",
        aspectRatio: "9:16",
        resolution: "1080p",
        durationSeconds: 5,
        outputCount: 1,
      });

      await svc.submitVideoJob(created.job.id);
      const failed = await db.getJobById(created.job.id, "user-a");
      expect(failed?.job.status).toBe("failed");
      expect(failed?.job.errorMessage).toContain("Kling 429");

      // Test cancel on queued job
      const created2 = await svc.createVideoJob({
        userId: "user-a",
        mode: "text2video",
        model: "kling-4.0",
        prompt: "Runway 2",
        aspectRatio: "9:16",
        resolution: "1080p",
        durationSeconds: 5,
        outputCount: 1,
      });
      const cancelled = await svc.cancelJob(created2.job.id, "user-a");
      expect(cancelled).toBe(true);
      const fetched2 = await db.getJobById(created2.job.id, "user-a");
      expect(fetched2?.job.status).toBe("cancelled");
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });
});
