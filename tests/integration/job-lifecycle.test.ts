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

  it("verifies full multi-segment completion, partial-result preservation (1 or multiple failed acts), webhook-vs-polling races, in-place retry, download error TaskId preservation, and timeout", async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "studio-vfull-"));
    const originalFetch = globalThis.fetch;
    try {
      // Minimal valid MP4 ftyp header (28 bytes) served from an allowlisted Kling CDN domain
      const fakeMp4 = new Uint8Array([
        0x00, 0x00, 0x00, 0x18, 0x66, 0x74, 0x79, 0x70,
        0x69, 0x73, 0x6f, 0x6d, 0x00, 0x00, 0x02, 0x00,
        0x69, 0x73, 0x6f, 0x6d, 0x69, 0x73, 0x6f, 0x32,
      ]);

      let failDownloadForUrl = "";
      let downloadCallCount = 0;
      globalThis.fetch = (async (input: string | URL | Request) => {
        const url = String(input);
        downloadCallCount += 1;
        if (failDownloadForUrl && url === failDownloadForUrl) {
          return new Response("Gateway error", { status: 502 });
        }
        return new Response(fakeMp4, {
          status: 200,
          headers: { "content-type": "video/mp4" },
        });
      }) as typeof fetch;

      const ctx = await getRuntimeContext({
        APP_ENV: "test",
        AUTH_SECRET: "unit-test-secret",
        JOB_MAX_RETRIES: "0",
        JOB_POLL_INTERVAL_MS: "100",
        MAX_CONCURRENT_VIDEO_JOBS: "6",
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

      const firstFrameAsset = await db.createUserAsset({
        id: "frame-001",
        userId: "user-a",
        assetKind: "generated_image",
        label: "Model Frame",
        mimeType: "image/png",
        storageKey: "uploads/user-a/model/frame-001.png",
        width: 1080,
        height: 1920,
        sizeBytes: 24,
        sha256: null,
        metadata: {},
      });
      await storage.putObject({
        key: firstFrameAsset.storageKey,
        body: makePngBytes(),
        contentType: "image/png",
      });

      let taskSeq = 0;
      const taskStates = new Map<
        string,
        { status: "processing" | "completed" | "failed"; url?: string; err?: string }
      >();

      const mockKling: VideoProvider = {
        name: "kling",
        async submitVideoTask() {
          taskSeq += 1;
          const id = `fx:task-${taskSeq}`;
          taskStates.set(id, {
            status: "completed",
            url: `https://cdn.klingai.com/videos/${taskSeq}.mp4`,
          });
          return { taskId: id, rawStatus: "submitted" };
        },
        async queryVideoTask(_mode, taskId) {
          const st = taskStates.get(taskId) ?? { status: "processing" };
          return {
            taskId,
            status: st.status,
            rawStatus: st.status,
            videoUrl: st.url,
            durationSeconds: 5,
            errorMessage: st.err,
          };
        },
        parseWebhookPayload(body) {
          const b = body as { taskId?: string; status?: "completed" | "failed"; url?: string; err?: string };
          if (!b?.taskId || !b?.status) return null;
          return {
            taskId: b.taskId,
            status: b.status,
            rawStatus: b.status,
            videoUrl: b.url,
            durationSeconds: 5,
            errorMessage: b.err,
          };
        },
        async testConnection() {
          return { configured: true, ok: true, latencyMs: 5, message: "ok" };
        },
      };

      const svc = new JobService(ctx, db, storage, { videoProvider: mockKling });

      // 1. 1 Effect + 15s => 3 verified 5s tasks; ALL 3 succeed (webhook arrives before polling on #1, polling finishes before late webhook on #2)
      const jobAllOk = await svc.createVideoJob({
        userId: "user-a",
        mode: "effects",
        model: "kling-4.0",
        prompt: "Fashion reel",
        firstFrameAssetId: firstFrameAsset.id,
        effectScenes: ["glamour_photo_shoot"],
        aspectRatio: "9:16",
        resolution: "1080p",
        durationSeconds: 15,
        outputCount: 1,
      });
      expect(jobAllOk.items).toHaveLength(3);
      expect(jobAllOk.job.estimatedCostUsd).toBeNull(); // Unpriced effect units

      await svc.submitVideoJob(jobAllOk.job.id);
      const afterSub = (await db.getJobById(jobAllOk.job.id))!;
      const firstTaskId = afterSub.items[0].providerTaskId!;
      const secondTaskId = afterSub.items[1].providerTaskId!;

      // Cross-job webhook token mismatch must be rejected
      const mismatchHook = await svc.handleKlingWebhook(
        {
          taskId: firstTaskId,
          status: "completed",
          url: taskStates.get(firstTaskId)!.url,
        },
        "wrong-job-id"
      );
      expect(mismatchHook.forbidden).toBe(true);

      // Webhook arrives BEFORE polling for task #1 (also pipelines segment #3)
      const beforeDownloads = downloadCallCount;
      const hookOk = await svc.handleKlingWebhook(
        {
          taskId: firstTaskId,
          status: "completed",
          url: taskStates.get(firstTaskId)!.url,
        },
        jobAllOk.job.id
      );
      expect(hookOk.handled).toBe(true);

      // Advance polling to finish remaining segments
      await svc.advanceVideoJobIfDue(jobAllOk.job.id, true);
      const doneAll = (await db.getJobById(jobAllOk.job.id))!;
      expect(doneAll.job.status).toBe("completed");
      expect(doneAll.job.options.completionState).toBe("complete");
      expect(doneAll.items.every((i) => i.status === "completed" && i.outputAssetId)).toBe(true);

      // Late duplicate webhook arriving AFTER polling completed must NOT re-download or regress status
      const downloadsAfterComplete = downloadCallCount;
      await svc.handleKlingWebhook(
        {
          taskId: secondTaskId,
          status: "completed",
          url: taskStates.get(secondTaskId)!.url,
        },
        jobAllOk.job.id
      );
      expect(downloadCallCount).toBe(downloadsAfterComplete);
      expect(downloadCallCount - beforeDownloads).toBe(3);

      // 2. Partial Result: 1 segment fails out of 3 (via download failure -> preserves providerTaskId & providerResultUrl!), then in-place retry recovers ONLY the failed segment without creating a new Kling task!
      const jobPartial = await svc.createVideoJob({
        userId: "user-a",
        mode: "effects",
        model: "kling-4.0",
        prompt: "Partial test",
        firstFrameAssetId: firstFrameAsset.id,
        effectScenes: ["glamour_photo_shoot"],
        aspectRatio: "9:16",
        resolution: "1080p",
        durationSeconds: 15,
        outputCount: 1,
      });
      await svc.submitVideoJob(jobPartial.job.id);
      const subPartial = (await db.getJobById(jobPartial.job.id))!;
      const seg2TaskId = subPartial.items[1].providerTaskId!;
      failDownloadForUrl = taskStates.get(seg2TaskId)!.url!;

      await svc.advanceVideoJobIfDue(jobPartial.job.id, true);
      await svc.advanceVideoJobIfDue(jobPartial.job.id, true);

      const partialState = (await db.getJobById(jobPartial.job.id))!;
      // Parent job MUST NOT claim completed when 1 of 3 segments failed!
      expect(partialState.job.status).toBe("failed");
      expect(partialState.job.errorCode).toBe("PARTIAL_RESULT");
      expect(partialState.job.options.completionState).toBe("partial");
      // Completed segments #1 and #3 remain preserved with outputAssetId
      expect(partialState.items[0].status).toBe("completed");
      expect(partialState.items[0].outputAssetId).toBeTruthy();
      expect(partialState.items[2].status).toBe("completed");
      expect(partialState.items[2].outputAssetId).toBeTruthy();
      // Failed segment #2 preserves providerTaskId AND providerResultUrl
      expect(partialState.items[1].status).toBe("failed");
      expect(partialState.items[1].providerTaskId).toBe(seg2TaskId);
      expect(partialState.items[1].providerResultUrl).toBe(failDownloadForUrl);

      // Now clear transient CDN failure and call retryJob -> must NOT submit any new Kling task!
      failDownloadForUrl = "";
      const taskSeqBeforeRetry = taskSeq;
      const retried = await svc.retryJob(jobPartial.job.id, "user-a");
      expect(retried.deduplicated).toBe(false);
      // Calling retryJob a second time while active is idempotent
      const dupRetry = await svc.retryJob(jobPartial.job.id, "user-a");
      expect(dupRetry.deduplicated).toBe(true);

      await svc.advanceVideoJobIfDue(jobPartial.job.id, true);
      expect(taskSeq).toBe(taskSeqBeforeRetry); // Zero duplicate Kling tasks submitted!
      const recoveredFull = (await db.getJobById(jobPartial.job.id))!;
      expect(recoveredFull.job.status).toBe("completed");
      expect(recoveredFull.items.every((i) => i.status === "completed")).toBe(true);

      // 3. Multiple segments fail + Job Wall-Clock Timeout
      const jobTimeout = await svc.createVideoJob({
        userId: "user-a",
        mode: "effects",
        model: "kling-4.0",
        prompt: "Timeout test",
        firstFrameAssetId: firstFrameAsset.id,
        effectScenes: ["glamour_photo_shoot"],
        aspectRatio: "9:16",
        resolution: "1080p",
        durationSeconds: 10,
        outputCount: 1,
        options: { maxRuntimeMs: 1 },
      });
      await svc.submitVideoJob(jobTimeout.job.id);
      for (const it of (await db.getJobById(jobTimeout.job.id))!.items) {
        if (it.providerTaskId) {
          taskStates.set(it.providerTaskId, { status: "processing" });
        }
      }
      await new Promise((r) => setTimeout(r, 15));
      await svc.advanceVideoJobIfDue(jobTimeout.job.id, true);
      const timedOutState = (await db.getJobById(jobTimeout.job.id))!;
      expect(timedOutState.job.status).toBe("failed");
      expect(timedOutState.job.errorCode).toBe("JOB_TIMEOUT");
    } finally {
      globalThis.fetch = originalFetch;
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });
});
