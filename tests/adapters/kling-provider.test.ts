import { describe, expect, it, vi } from "vitest";
import { normalizeKlingApiBaseUrl } from "@/lib/platform/env";
import { KlingVideoProvider } from "@/lib/providers/video/kling-video-provider";

describe("KlingVideoProvider", () => {
  it("reports unconfigured when KLING_API_KEY is absent", async () => {
    const provider = new KlingVideoProvider("https://api-singapore.klingai.com", {});
    const health = await provider.testConnection();
    expect(health.configured).toBe(false);
    expect(health.ok).toBe(false);
    expect(health.message).toContain("KLING_API_KEY");
  });

  it("normalizes Singapore baseUrl and resolves Bearer token or compact ak:sk from KLING_API_KEY", async () => {
    expect(normalizeKlingApiBaseUrl(undefined)).toBe("https://api-singapore.klingai.com");
    expect(normalizeKlingApiBaseUrl("https://api-singapore.klingai.com/v1/")).toBe(
      "https://api-singapore.klingai.com"
    );

    const bearerProvider = new KlingVideoProvider(
      "https://api-singapore.klingai.com/v1/",
      { apiKey: "Bearer kling-live-token-xyz" }
    );
    expect(await bearerProvider.resolveAuthToken()).toBe("kling-live-token-xyz");

    const pairProvider = new KlingVideoProvider("https://api-singapore.klingai.com", {
      apiKey: "ak-test:sk-test-secret",
    });
    const jwt = await pairProvider.resolveAuthToken();
    expect(jwt.split(".")).toHaveLength(3);
  });

  it("detects Kling business error codes on HTTP 200 during testConnection", async () => {
    const fetchMock = vi.fn(
      async () =>
        new Response(
          JSON.stringify({ code: 1002, message: "Authentication token invalid" }),
          { status: 200 }
        )
    );
    const provider = new KlingVideoProvider(
      "https://api-singapore.klingai.com",
      { apiKey: "bad-key" },
      fetchMock as unknown as typeof fetch
    );
    const health = await provider.testConnection();
    expect(health.configured).toBe(true);
    expect(health.ok).toBe(false);
    expect(health.message).toContain("code=1002");
  });

  it("filters unsupported fields on kling-v2.6-pro and handles submit + poll + webhook", async () => {
    const fetchMock = vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
      const target = String(url);
      if (target.endsWith("/v1/videos/image2video") && init?.method === "POST") {
        const body = JSON.parse(String(init.body));
        // kling-v2.6-pro maps to upstream model_name kling-v2-6 + mode pro, locks aspect ratio to first frame, and omits sound/multi_shot/cfg_scale
        expect(body.model_name).toBe("kling-v2-6");
        expect(body.mode).toBe("pro");
        expect(body.cfg_scale).toBeUndefined();
        expect(body.aspect_ratio).toBeUndefined();
        expect(body.sound).toBeUndefined();
        expect(body.multi_shot).toBeUndefined();
        expect(body.image).toBe("https://cdn.example.com/frame.png");
        return new Response(
          JSON.stringify({ code: 0, data: { task_id: "kling-task-99" } }),
          { status: 200 }
        );
      }

      if (target.includes("/v1/videos/image2video/kling-task-99")) {
        return new Response(
          JSON.stringify({
            code: 0,
            data: {
              task_id: "kling-task-99",
              task_status: "succeed",
              task_result: {
                videos: [{ url: "https://cdn.klingai.com/out.mp4", duration: "5" }],
              },
            },
          }),
          { status: 200 }
        );
      }

      return new Response("Not Found", { status: 404 });
    });

    const provider = new KlingVideoProvider(
      "https://api-singapore.klingai.com",
      { apiKey: "bearer-key-123" },
      fetchMock as unknown as typeof fetch
    );

    const sub = await provider.submitVideoTask({
      model: "kling-v2.6-pro",
      mode: "image2video",
      prompt: "Slow push-in",
      firstFrameUrl: "https://cdn.example.com/frame.png",
      aspectRatio: "9:16",
      resolution: "1080p",
      durationSeconds: 5,
      nativeAudio: true,
      multiShot: true,
    });
    expect(sub.taskId).toBe("kling-task-99");

    const status = await provider.queryVideoTask("image2video", "kling-task-99");
    expect(status.status).toBe("completed");
    expect(status.videoUrl).toBe("https://cdn.klingai.com/out.mp4");

    const webhookParsed = provider.parseWebhookPayload({
      data: {
        task_id: "kling-task-99",
        task_status: "failed",
        task_status_msg: "Safety check blocked",
      },
    });
    expect(webhookParsed?.status).toBe("failed");
    expect(webhookParsed?.errorMessage).toBe("Safety check blocked");
  });

  it("clamps duration to 3..15s, strips data-URI prefixes, enforces mode=pro for sound=on, adds shot_type for multi_shot, and falls back to kling-v3 on model_name 1201", async () => {
    const submittedBodies: Array<Record<string, unknown>> = [];
    let callCount = 0;

    const fetchMock = vi.fn(async (_url: string | URL | Request, init?: RequestInit) => {
      callCount += 1;
      const body = JSON.parse(String(init?.body ?? "{}"));
      submittedBodies.push(body);

      if (callCount === 1) {
        return new Response(
          JSON.stringify({
            code: 1201,
            message: "model_name value 'kling-4.0' is invalid, allowed values: kling-v2-6, kling-v3",
          }),
          { status: 400 }
        );
      }

      return new Response(
        JSON.stringify({ code: 0, data: { task_id: "kling-v3-task-42" } }),
        { status: 200 }
      );
    });

    const provider = new KlingVideoProvider(
      "https://api-singapore.klingai.com",
      { apiKey: "bearer-key-123" },
      fetchMock as unknown as typeof fetch
    );

    const sub = await provider.submitVideoTask({
      model: "kling-4.0",
      mode: "image2video",
      prompt: "Editorial model turns toward camera.",
      firstFrameUrl: "data:image/jpeg;base64,/9j/4AAQSkZJRgABAQ==",
      aspectRatio: "9:16",
      resolution: "720p",
      // Even if a stale payload passed 20, it must clamp to 15 (max allowed on Kling REST v1)
      durationSeconds: 20 as unknown as 15,
      nativeAudio: true,
      multiShot: true,
      cameraControl: "push_in",
    });

    expect(sub.taskId).toBe("kling-v3-task-42");
    expect(submittedBodies).toHaveLength(2);
    expect(submittedBodies[0].model_name).toBe("kling-4.0");
    expect(submittedBodies[1].model_name).toBe("kling-v3");

    const finalPayload = submittedBodies[1];
    expect(finalPayload.duration).toBe("15");
    expect(finalPayload.image).toBe("/9j/4AAQSkZJRgABAQ==");
    expect(finalPayload.mode).toBe("pro");
    expect(finalPayload.sound).toBe("on");
    expect(finalPayload.multi_shot).toBe(true);
    expect(finalPayload.shot_type).toBe("intelligence");
    expect(finalPayload.resolution).toBeUndefined();
    expect(finalPayload.aspect_ratio).toBeUndefined();
    expect(finalPayload.camera_control).toBeUndefined();
    expect(String(finalPayload.prompt)).toContain("dolly push-in");
  });
});
