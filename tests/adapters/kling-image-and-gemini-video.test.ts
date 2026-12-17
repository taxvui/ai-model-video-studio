import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import {
  buildVerifiedVideoRenderPlan,
  getImageModelCapability,
  getVideoModelCapability,
  validateImageJobCapabilities,
  validateVideoJobCapabilities,
} from "@/lib/capabilities/matrix";
import { createSqliteLocalProvider } from "@/lib/db/sqlite-local-provider";
import { JobService } from "@/lib/jobs/job-service";
import { resolveProviderVideoProxyUrl } from "@/lib/media/serverless-inline";
import { getRuntimeContext } from "@/lib/platform/env";
import { composeStructuredImagePrompt } from "@/lib/prompt/composer";
import { KlingImageProvider } from "@/lib/providers/image/kling-image-provider";
import { GeminiVideoProvider } from "@/lib/providers/video/gemini-video-provider";
import { bytesToBase64 } from "@/lib/security/crypto";
import { createLocalFsStorageProvider } from "@/lib/storage/local-fs-provider";

function makePngBytes(width = 1080, height = 1920): Uint8Array {
  const buf = new Uint8Array(24);
  buf.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a], 0);
  buf.set([0x00, 0x00, 0x00, 0x0d, 0x49, 0x48, 0x44, 0x52], 8);
  new DataView(buf.buffer).setUint32(16, width, false);
  new DataView(buf.buffer).setUint32(20, height, false);
  return buf;
}

function makeMinimalMp4Bytes(): Uint8Array {
  // Minimal ISO BMFF ftypisom header passes parseVideoMagicBytes("video/mp4")
  const bytes = new Uint8Array(32);
  bytes.set([0x00, 0x00, 0x00, 0x18, 0x66, 0x74, 0x79, 0x70], 0); // size=24, "ftyp"
  bytes.set([0x69, 0x73, 0x6f, 0x6d, 0x00, 0x00, 0x02, 0x00], 8); // "isom"
  bytes.set([0x69, 0x73, 0x6f, 0x6d, 0x6d, 0x70, 0x34, 0x32], 16); // "isommp42"
  return bytes;
}

describe("Kling Image Provider & Google Gemini / Veo Video Provider", () => {
  it("validates Kling Image & Gemini/Veo Video capabilities, Veo 8s 1080p planning, and single-slot face priority", () => {
    const klingImg4 = getImageModelCapability("kling-image-4.0");
    expect(klingImg4.provider).toBe("kling");
    expect(klingImg4.maxReferenceImages).toBe(10);
    expect(klingImg4.supportedResolutions).toContain("4K");

    // Alias KLING_IMAGE_MODEL=kling-4.0 resolves to kling-image-4.0
    expect(getImageModelCapability("kling-4.0").id).toBe("kling-image-4.0");

    const validKlingImg = validateImageJobCapabilities({
      model: "kling-v2-1",
      aspectRatio: "9:16",
      resolution: "2K",
      outputCount: 2,
      referenceImageCount: 3,
      maxImageCountLimit: 10,
    });
    expect(validKlingImg.ok).toBe(true);

    // Kling 1.5 (maxReferenceImages=1) prioritizes primary_face in slot #1 when both face and pose are supplied
    const composedV15 = composeStructuredImagePrompt({
      model: "kling-v1-5",
      character: {
        referenceImage: "asset:face-123",
        identityLock: true,
      },
      pose: {
        referenceImages: ["atlas:pose:full_sexy_P001@front"],
      },
      scene: "Studio",
      style: "commercial",
      realismLevel: "photorealistic",
      lighting: "Soft key light",
      depthOfField: "shallow",
      aspectRatio: "9:16",
      resolution: "2K",
    });
    expect(composedV15.orderedReferenceRefs).toHaveLength(1);
    expect(composedV15.orderedReferenceRefs[0].role).toBe("primary_face");

    // Gemini Omni 1.2 Flash supports 3-15s single pass, clamped to <=10s per pass when hasTailFrame is true
    const omniCap = getVideoModelCapability("gemini-omni-1.2-flash");
    expect(omniCap.provider).toBe("gemini");
    expect(omniCap.apiProtocol).toBe("gemini_interactions");

    const omniTwoFrame15 = buildVerifiedVideoRenderPlan({
      model: "gemini-omni-1.2-flash",
      mode: "image2video",
      resolution: "1080p",
      totalDurationSeconds: 15,
      outputCount: 1,
      hasTailFrame: true,
    });
    expect(omniTwoFrame15.segmentsPerVariation.length).toBe(2);
    expect(
      omniTwoFrame15.segmentsPerVariation.every((s) => s.durationSeconds <= 10)
    ).toBe(true);

    // Google Veo 3.1 enforces 8s passes when resolution is 1080p or 4k: 16s -> 2 × 8s
    const veoPlan16 = buildVerifiedVideoRenderPlan({
      model: "veo-3.1-generate-001",
      mode: "image2video",
      resolution: "1080p",
      totalDurationSeconds: 16,
      outputCount: 1,
    });
    expect(veoPlan16.segmentsPerVariation).toHaveLength(2);
    expect(veoPlan16.segmentsPerVariation.map((s) => s.durationSeconds)).toEqual([
      8, 8,
    ]);

    // Kling Effect Templates are rejected cleanly when a Gemini/Veo model is selected
    const invalidGemEffects = validateVideoJobCapabilities({
      model: "gemini-omni-1.2-flash",
      mode: "effects",
      aspectRatio: "9:16",
      resolution: "1080p",
      durationSeconds: 10,
      outputCount: 1,
      maxVideoCountLimit: 4,
      effectScenes: ["studio_look"],
    });
    expect(invalidGemEffects.ok).toBe(false);
  });

  it("submits Kling Image 4.0 Omni multi-ref, falls back to /v1/images/omni-image on 404, polls, and extracts real PNG dimensions", async () => {
    const pngBytes = makePngBytes(1440, 2560);
    const calls: Array<{ method: string; url: string; body?: unknown }> = [];
    let pollHits = 0;

    const mockFetch: typeof fetch = async (input, init) => {
      const url = typeof input === "string" ? input : input.toString();
      const method = init?.method ?? "GET";
      const body = init?.body ? JSON.parse(String(init.body)) : undefined;
      calls.push({ method, url, body });

      if (url.endsWith("/omni-image/kling-4.0") && method === "POST") {
        // Simulate 404 on modern path so provider falls back cleanly to /v1/images/omni-image
        return new Response(JSON.stringify({ code: 404, message: "Not found" }), {
          status: 404,
        });
      }

      if (url.endsWith("/v1/images/omni-image") && method === "POST") {
        return new Response(
          JSON.stringify({
            code: 0,
            data: { task_id: "kimg-task-99", task_status: "submitted" },
          }),
          { status: 200 }
        );
      }

      if (url.endsWith("/v1/images/omni-image/kimg-task-99") && method === "GET") {
        pollHits += 1;
        if (pollHits === 1) {
          return new Response(
            JSON.stringify({
              code: 0,
              data: { task_id: "kimg-task-99", task_status: "processing" },
            }),
            { status: 200 }
          );
        }
        return new Response(
          JSON.stringify({
            code: 0,
            data: {
              task_id: "kimg-task-99",
              task_status: "succeed",
              task_result: {
                images: [
                  {
                    index: 0,
                    url: "https://p1.klingai.com/kling/img/kimg-task-99.png",
                  },
                ],
              },
            },
          }),
          { status: 200 }
        );
      }

      if (url === "https://p1.klingai.com/kling/img/kimg-task-99.png") {
        const copy = new Uint8Array(pngBytes.byteLength);
        copy.set(pngBytes);
        return new Response(copy.buffer, {
          status: 200,
          headers: { "content-type": "image/png" },
        });
      }

      return new Response("unexpected", { status: 500 });
    };

    const provider = new KlingImageProvider(
      "https://api-singapore.klingai.com",
      "kling-bearer-test-key",
      mockFetch,
      { pollIntervalMs: 5, maxPollAttempts: 5 }
    );

    const refBase64 = bytesToBase64(makePngBytes(512, 512));
    const result = await provider.generateSingleImage({
      model: "kling-image-4.0",
      prompt: "Editorial fashion portrait in sunlit limestone studio.",
      references: [
        { mimeType: "image/png", base64Data: refBase64, role: "primary_face" },
        { mimeType: "image/png", base64Data: refBase64, role: "outfit" },
      ],
      aspectRatio: "9:16",
      resolution: "4K",
    });

    expect(result.width).toBe(1440);
    expect(result.height).toBe(2560);
    expect(result.mimeType).toBe("image/png");
    expect(result.interactionId).toBe("kimg-task-99");

    const v1Submit = calls.find((c) => c.url.endsWith("/v1/images/omni-image"));
    expect(v1Submit).toBeDefined();
    const submittedBody = v1Submit?.body as Record<string, unknown>;
    expect(submittedBody.resolution).toBe("4k");
    expect(String(submittedBody.prompt)).toContain("<<<image_1>>>");
    expect(String(submittedBody.prompt)).toContain("<<<image_2>>>");
    expect((submittedBody.image_list as unknown[]).length).toBe(2);
  });

  it("never falls back on 401 unauthorized in KlingImageProvider and blocks non-Kling CDN SSRF output URLs", async () => {
    let callCount = 0;
    const authFailFetch: typeof fetch = async () => {
      callCount += 1;
      return new Response(
        JSON.stringify({ code: 1002, message: "Invalid token" }),
        { status: 401 }
      );
    };
    const provider = new KlingImageProvider(
      "https://api-singapore.klingai.com",
      "bad-key",
      authFailFetch,
      { pollIntervalMs: 5 }
    );
    await expect(
      provider.generateSingleImage({
        model: "kling-image-4.0",
        prompt: "Test",
        references: [],
        aspectRatio: "1:1",
        resolution: "1K",
      })
    ).rejects.toThrow(/Unauthorized \(401/);
    expect(callCount).toBe(1);

    const ssrfFetch: typeof fetch = async (input) => {
      const url = String(input);
      if (url.endsWith("/v1/images/generations")) {
        return new Response(
          JSON.stringify({
            code: 0,
            data: {
              task_id: "ssrf-1",
              task_status: "succeed",
              task_result: {
                images: [{ url: "https://evil.example.com/payload.png" }],
              },
            },
          }),
          { status: 200 }
        );
      }
      return new Response("blocked", { status: 500 });
    };
    const ssrfProvider = new KlingImageProvider(
      "https://api-singapore.klingai.com",
      "valid-key",
      ssrfFetch,
      { pollIntervalMs: 5 }
    );
    await expect(
      ssrfProvider.generateSingleImage({
        model: "kling-v1-5",
        prompt: "Portrait",
        references: [],
        aspectRatio: "1:1",
        resolution: "1K",
      })
    ).rejects.toThrow(/SSRF protection/);
  });

  it("executes Gemini Omni 1.2 Flash unary URI Interactions (no background=true), parses plural errors[], and enforces Veo 3.1 personGeneration rules", async () => {
    const requests: Array<{ method: string; url: string; body?: unknown }> = [];
    let fileChecks = 0;

    const mockGeminiFetch: typeof fetch = async (input, init) => {
      const url = typeof input === "string" ? input : input.toString();
      const method = init?.method ?? "GET";
      const body = init?.body ? JSON.parse(String(init.body)) : undefined;
      requests.push({ method, url, body });

      // 1. Gemini Omni 1.2 Flash unary interaction creation returns output_video.uri directly
      if (url.endsWith("/v1beta/interactions") && method === "POST") {
        const promptStr = JSON.stringify(body);
        if (promptStr.includes("TRIGGER_PLURAL_ERRORS")) {
          return new Response(
            JSON.stringify({
              id: "v1_failed_999",
              status: "failed",
              errors: [
                {
                  code: "content_blocked",
                  message:
                    "Input image contains a recognizable public figure blocked by policy.",
                },
              ],
            }),
            { status: 200 }
          );
        }

        return new Response(
          JSON.stringify({
            id: "v1_omni_vid_123",
            status: "completed",
            output_video: {
              type: "video",
              mime_type: "video/mp4",
              uri: "https://generativelanguage.googleapis.com/v1beta/files/gemvid777:download?alt=media",
            },
          }),
          { status: 200 }
        );
      }

      // 2. Poll legacy/fallback failed interaction -> exposes plural errors[] diagnostic message
      if (url.endsWith("/v1beta/interactions/v1_poll_failed_1") && method === "GET") {
        return new Response(
          JSON.stringify({
            id: "v1_poll_failed_1",
            status: "failed",
            errors: [
              {
                code: "unsupported_background_mode",
                message: "Background execution is not supported for gemini-omni-1.2-flash.",
              },
            ],
          }),
          { status: 200 }
        );
      }

      // 3. Files API status check: first PROCESSING, then ACTIVE
      if (url.endsWith("/v1beta/files/gemvid777") && method === "GET") {
        fileChecks += 1;
        return new Response(
          JSON.stringify({
            name: "files/gemvid777",
            state: fileChecks === 1 ? "PROCESSING" : "ACTIVE",
            mimeType: "video/mp4",
          }),
          { status: 200 }
        );
      }

      // 4. Google Veo 3.1 :predictLongRunning
      if (
        url.endsWith("/v1beta/models/veo-3.1-generate-001:predictLongRunning") &&
        method === "POST"
      ) {
        return new Response(
          JSON.stringify({
            name: "models/veo-3.1-generate-001/operations/op-veo-888",
            done: false,
          }),
          { status: 200 }
        );
      }

      // 5. Google Veo 3.1 operation poll -> done with generatedSamples
      if (
        url.endsWith("/v1beta/models/veo-3.1-generate-001/operations/op-veo-888") &&
        method === "GET"
      ) {
        return new Response(
          JSON.stringify({
            name: "models/veo-3.1-generate-001/operations/op-veo-888",
            done: true,
            response: {
              generateVideoResponse: {
                generatedSamples: [
                  {
                    video: {
                      uri: "https://generativelanguage.googleapis.com/v1beta/files/veofile999:download?alt=media",
                    },
                  },
                ],
              },
            },
          }),
          { status: 200 }
        );
      }

      if (url.endsWith("/v1beta/files/veofile999") && method === "GET") {
        return new Response(
          JSON.stringify({ name: "files/veofile999", state: "ACTIVE" }),
          { status: 200 }
        );
      }

      return new Response("not mocked", { status: 500 });
    };

    const provider = new GeminiVideoProvider(
      "gem-test-api-key",
      "https://generativelanguage.googleapis.com",
      mockGeminiFetch
    );

    const frameDataUri = `data:image/png;base64,${bytesToBase64(makePngBytes())}`;
    const omniSub = await provider.submitVideoTask({
      model: "gemini-omni-1.2-flash",
      mode: "image2video",
      prompt: "Model turns toward the camera with a warm commercial smile.",
      firstFrameUrl: frameDataUri,
      lastFrameUrl: frameDataUri,
      aspectRatio: "9:16",
      resolution: "720p",
      durationSeconds: 12, // clamped to 10s because both first + last frames are attached
      nativeAudio: false,
    });
    expect(omniSub.taskId).toBe("gem_file:gemvid777|v1_omni_vid_123");

    const createReq = requests.find((r) => r.url.endsWith("/v1beta/interactions"));
    const createBody = createReq?.body as Record<string, unknown>;
    // CRITICAL: background must NOT be set on gemini-omni-1.2-flash!
    expect(createBody.background).toBeUndefined();
    expect(createBody.store).toBe(true);
    expect((createBody.response_format as Record<string, unknown>).duration).toBe(
      "10s"
    );
    const inputArr = createBody.input as Array<Record<string, unknown>>;
    expect(inputArr).toHaveLength(3); // 2 images + 1 natural-language text prompt
    const textPart = String(inputArr[2].text);
    expect(textPart).toContain("starting frame");
    expect(textPart).toContain("final frame");
    expect(textPart).not.toContain("<FIRST_FRAME>");
    expect(textPart).toContain("No dialogue");

    // First poll: file is still PROCESSING -> returns "processing"
    const poll1 = await provider.queryVideoTask("image2video", omniSub.taskId);
    expect(poll1.status).toBe("processing");

    // Second poll: file is ACTIVE -> returns "completed" with gemini://file/gemvid777
    const poll2 = await provider.queryVideoTask("image2video", omniSub.taskId);
    expect(poll2.status).toBe("completed");
    expect(poll2.videoUrl).toBe("gemini://file/gemvid777");
    expect(resolveProviderVideoProxyUrl(poll2.videoUrl)).toBe(
      "/api/gemini/media-proxy?source=file&fileId=gemvid777"
    );

    // Plural errors[] array on failed creation & failed interaction poll is surfaced verbatim!
    await expect(
      provider.submitVideoTask({
        model: "gemini-omni-1.2-flash",
        mode: "text2video",
        prompt: "TRIGGER_PLURAL_ERRORS",
        aspectRatio: "9:16",
        resolution: "720p",
        durationSeconds: 5,
      })
    ).rejects.toThrow(/\[content_blocked\] Input image contains a recognizable public figure/);

    const failedPoll = await provider.queryVideoTask(
      "text2video",
      "gem_int:v1_poll_failed_1"
    );
    expect(failedPoll.status).toBe("failed");
    expect(failedPoll.errorMessage).toContain(
      "[unsupported_background_mode] Background execution is not supported"
    );

    // Veo 3.1 I2V -> personGeneration: "allow_adult", durationSeconds: 8 at 1080p
    const veoSub = await provider.submitVideoTask({
      model: "veo-3.1-generate-001",
      mode: "image2video",
      prompt: "Cinematic slow dolly push-in on runway outfit.",
      firstFrameUrl: frameDataUri,
      aspectRatio: "9:16",
      resolution: "1080p",
      durationSeconds: 6, // upgraded to 8 because 1080p on Veo 3.1 requires 8s
    });
    expect(veoSub.taskId).toBe(
      "veo_op:models/veo-3.1-generate-001/operations/op-veo-888"
    );
    const veoCreates = requests.filter((r) =>
      r.url.includes(":predictLongRunning")
    );
    const veoI2vParams = (
      veoCreates[0]?.body as { parameters: Record<string, unknown> }
    ).parameters;
    expect(veoI2vParams.durationSeconds).toBe(8);
    expect(veoI2vParams.resolution).toBe("1080p");
    expect(veoI2vParams.personGeneration).toBe("allow_adult");

    // Veo 3.1 T2V -> personGeneration: "allow_all" per official veo.md spec
    await provider.submitVideoTask({
      model: "veo-3.1-generate-001",
      mode: "text2video",
      prompt: "Cinematic aerial coastline at golden hour.",
      aspectRatio: "16:9",
      resolution: "720p",
      durationSeconds: 6,
    });
    const veoT2vParams = (
      requests.filter((r) => r.url.includes(":predictLongRunning"))[1]
        ?.body as { parameters: Record<string, unknown> }
    ).parameters;
    expect(veoT2vParams.personGeneration).toBe("allow_all");
    expect(veoT2vParams.durationSeconds).toBe(6);

    const veoPoll = await provider.queryVideoTask("image2video", veoSub.taskId);
    expect(veoPoll.status).toBe("completed");
    expect(veoPoll.videoUrl).toBe("gemini://file/veofile999");
  });

  it("executes full JobService multi-provider lifecycle for Kling Image jobs and Gemini Omni Video jobs", async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "studio-multi-prov-"));
    try {
      const ctx = await getRuntimeContext({
        APP_ENV: "test",
        AUTH_SECRET: "multi-provider-test-secret",
        GEMINI_API_KEY: "gem-test-key",
        KLING_API_KEY: "kling-test-key",
      });
      const db = await createSqliteLocalProvider(":memory:");
      const storage = await createLocalFsStorageProvider(
        "http://localhost:3000",
        ctx.env.authSecret,
        tmpDir
      );

      await db.createUser({
        id: "u1",
        email: "u1@studio.local",
        name: "Creator",
        role: "creator",
        passwordHash: "hash",
      });

      const pngBytes = makePngBytes(1080, 1920);
      const mp4Bytes = makeMinimalMp4Bytes();

      const mockFetch: typeof fetch = async (input, init) => {
        const url = typeof input === "string" ? input : input.toString();
        const method = init?.method ?? "GET";

        // Kling Image 2.1 mock
        if (url.endsWith("/v1/images/generations") && method === "POST") {
          return new Response(
            JSON.stringify({
              code: 0,
              data: {
                task_id: "kimg-job-1",
                task_status: "succeed",
                task_result: {
                  images: [{ url: "https://p1.klingai.com/out/kimg-job-1.png" }],
                },
              },
            }),
            { status: 200 }
          );
        }
        if (url === "https://p1.klingai.com/out/kimg-job-1.png") {
          const copy = new Uint8Array(pngBytes.byteLength);
          copy.set(pngBytes);
          return new Response(copy.buffer, {
            status: 200,
            headers: { "content-type": "image/png" },
          });
        }

        // Gemini Omni 1.2 Flash Video unary URI mock
        if (url.endsWith("/v1beta/interactions") && method === "POST") {
          return new Response(
            JSON.stringify({
              id: "v1_job_vid_1",
              status: "completed",
              output_video: {
                type: "video",
                mime_type: "video/mp4",
                uri: "https://generativelanguage.googleapis.com/v1beta/files/jobvidfile1:download?alt=media",
              },
            }),
            { status: 200 }
          );
        }
        if (url.endsWith("/v1beta/files/jobvidfile1") && method === "GET") {
          return new Response(
            JSON.stringify({ name: "files/jobvidfile1", state: "ACTIVE" }),
            { status: 200 }
          );
        }
        if (url.includes("/v1beta/files/jobvidfile1:download")) {
          const copy = new Uint8Array(mp4Bytes.byteLength);
          copy.set(mp4Bytes);
          return new Response(copy.buffer, {
            status: 200,
            headers: { "content-type": "video/mp4" },
          });
        }

        return new Response("unexpected url: " + url, { status: 500 });
      };

      const klingImgProvider = new KlingImageProvider(
        ctx.env.klingApiBaseUrl,
        ctx.env.klingApiKey,
        mockFetch,
        { pollIntervalMs: 5 }
      );
      const geminiVidProvider = new GeminiVideoProvider(
        ctx.env.geminiApiKey,
        ctx.env.geminiApiBaseUrl,
        mockFetch
      );

      const svc = new JobService(ctx, db, storage, {
        klingImageProvider: klingImgProvider,
        geminiVideoProvider: geminiVidProvider,
        fetchImpl: mockFetch,
      });

      // 1. Run Kling Image job -> creates UserAsset that will be used as First Frame for Gemini Video!
      const imgJob = await svc.createImageJob({
        userId: "u1",
        jobType: "image",
        model: "kling-v2-1",
        structuredPrompt: { scene: "Studio" },
        promptText: "Fashion lookbook portrait",
        references: [],
        aspectRatio: "9:16",
        resolution: "2K",
        outputCount: 1,
      });
      expect(imgJob.job.provider).toBe("kling");

      await svc.processImageJob(imgJob.job.id);
      const completedImg = await db.getJobById(imgJob.job.id, "u1");
      expect(completedImg?.job.status).toBe("completed");
      const generatedFrameAssetId = completedImg?.items[0]?.outputAssetId;
      expect(generatedFrameAssetId).toBeTruthy();

      // 2. Run Gemini Omni 1.2 Flash Video job using the Kling-generated image as First Frame!
      const vidJob = await svc.createVideoJob({
        userId: "u1",
        mode: "image2video",
        model: "gemini-omni-1.2-flash",
        prompt: "Smooth commercial motion from the starting frame.",
        firstFrameAssetId: generatedFrameAssetId!,
        aspectRatio: "9:16",
        resolution: "1080p",
        durationSeconds: 8,
        outputCount: 1,
        nativeAudio: true,
      });
      expect(vidJob.job.provider).toBe("gemini");

      await svc.submitVideoJob(vidJob.job.id);
      await svc.advanceVideoJobIfDue(vidJob.job.id, true);

      const completedVid = await db.getJobById(vidJob.job.id, "u1");
      expect(completedVid?.job.status).toBe("completed");
      expect(completedVid?.items[0]?.providerTaskId).toBe(
        "gem_file:jobvidfile1|v1_job_vid_1"
      );
      expect(completedVid?.items[0]?.providerResultUrl).toBe(
        "gemini://file/jobvidfile1"
      );
      expect(completedVid?.items[0]?.outputAssetId).toBeTruthy();
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });
});
