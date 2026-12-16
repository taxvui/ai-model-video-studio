import { describe, expect, it, vi } from "vitest";
import { normalizeKlingApiBaseUrl } from "@/lib/platform/env";
import { KlingVideoProvider } from "@/lib/providers/video/kling-video-provider";

describe("KlingVideoProvider (Modern Path API, 228 Video Effects & Legacy v1)", () => {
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

  it("filters unsupported fields on legacy kling-v2.6-pro and handles submit + poll + webhook", async () => {
    const fetchMock = vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
      const target = String(url);
      if (target.endsWith("/v1/videos/image2video") && init?.method === "POST") {
        const body = JSON.parse(String(init.body));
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

  it("submits modern Kling 4.0 30s 4K HDR & Omni multi-reference tasks and polls GET /tasks?task_ids=...", async () => {
    const calls: Array<{ url: string; body?: Record<string, unknown> }> = [];
    const fetchMock = vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
      const target = String(url);
      calls.push({
        url: target,
        body: init?.body ? JSON.parse(String(init.body)) : undefined,
      });

      if (target.endsWith("/omni-video/kling-4.0") && init?.method === "POST") {
        return new Response(
          JSON.stringify({ code: 0, data: { id: "8936059464", status: "submitted" } }),
          { status: 200 }
        );
      }
      if (target.includes("/tasks?task_ids=8936059464")) {
        return new Response(
          JSON.stringify({
            code: 0,
            data: [
              {
                id: "8936059464",
                status: "succeeded",
                outputs: [
                  {
                    type: "video",
                    id: "vid-1",
                    url: "https://p2-kling.klingai.com/out-30s.mp4",
                    duration: "30",
                  },
                ],
              },
            ],
          }),
          { status: 200 }
        );
      }
      return new Response("Not Found", { status: 404 });
    });

    const provider = new KlingVideoProvider(
      "https://api-singapore.klingai.com",
      { apiKey: "kling-v4-key" },
      fetchMock as unknown as typeof fetch
    );

    const sub = await provider.submitVideoTask({
      model: "kling-4.0",
      mode: "omni",
      prompt: "Luxury runway commercial.",
      firstFrameUrl: "data:image/jpeg;base64,/9j/FIRST==",
      middleFrameUrls: ["data:image/png;base64,iVBORMID=="],
      lastFrameUrl: "data:image/jpeg;base64,/9j/LAST==",
      referImageUrls: [
        { url: "data:image/jpeg;base64,/9j/FACE==", roleLabel: "model identity" },
        { url: "data:image/jpeg;base64,/9j/OUTFIT==", roleLabel: "silk dress" },
      ],
      aspectRatio: "9:16",
      resolution: "4k",
      dynamicRange: "hdr",
      durationSeconds: 30,
      nativeAudio: true,
    });

    expect(sub.taskId).toBe("v4:8936059464");
    const submittedBody = calls[0].body!;
    const settings = submittedBody.settings as Record<string, unknown>;
    expect(settings.duration).toBe(30);
    expect(settings.resolution).toBe("4k");
    expect(settings.dynamic_range).toBe("hdr");
    expect(settings.audio).toBe("native");
    // When first_frame is attached on /omni-video/*, aspect_ratio MUST be "adaptive" so vertical portraits are never squashed
    expect(settings.aspect_ratio).toBe("adaptive");

    const contents = submittedBody.contents as Array<Record<string, unknown>>;
    expect(contents[0].type).toBe("prompt");
    expect(contents.find((c) => c.type === "first_frame")?.url).toBe("/9j/FIRST==");
    expect(contents.find((c) => c.type === "middle_frame")?.url).toBe("iVBORMID==");
    expect(contents.filter((c) => c.type === "refer_image")).toHaveLength(2);
    expect(contents[contents.length - 1].type).toBe("last_frame");

    const queried = await provider.queryVideoTask("omni", sub.taskId);
    expect(queried.status).toBe("completed");
    expect(queried.videoUrl).toBe("https://p2-kling.klingai.com/out-30s.mp4");
    expect(queried.durationSeconds).toBe(30);
  });

  it("keeps 15s image2video on /image-to-video/kling-4.0 without hijacking to /omni-video and enables multi_shot for 15s kling-v3", async () => {
    const calls: Array<{ url: string; body: Record<string, unknown> }> = [];
    const fetchMock = vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
      const target = String(url);
      calls.push({
        url: target,
        body: init?.body ? JSON.parse(String(init.body)) : {},
      });
      return new Response(
        JSON.stringify({ code: 0, data: { id: "task-15s", task_id: "legacy-15s", status: "submitted" } }),
        { status: 200 }
      );
    });

    const provider = new KlingVideoProvider(
      "https://api-singapore.klingai.com",
      { apiKey: "kling-v4-key" },
      fetchMock as unknown as typeof fetch
    );

    await provider.submitVideoTask({
      model: "kling-4.0",
      mode: "image2video",
      prompt: "Editorial commercial walk.",
      firstFrameUrl: "data:image/jpeg;base64,/9j/FRAME15==",
      referImageUrls: [{ url: "data:image/jpeg;base64,/9j/UNUSED==", roleLabel: "face" }],
      aspectRatio: "9:16",
      resolution: "1080p",
      durationSeconds: 15,
    });

    expect(calls[0].url).toBe("https://api-singapore.klingai.com/image-to-video/kling-4.0");
    expect((calls[0].body.settings as Record<string, unknown>).duration).toBe(15);
    const promptObj = (calls[0].body.contents as Array<Record<string, unknown>>)[0];
    expect(String(promptObj.text)).toContain("Generate a 15-second continuous video.");

    // Kling 3.0 >10s (15s) automatically enables multi_shot=true
    await provider.submitVideoTask({
      model: "kling-v3",
      mode: "image2video",
      prompt: "Product showcase.",
      firstFrameUrl: "data:image/jpeg;base64,/9j/V3FRAME==",
      aspectRatio: "9:16",
      resolution: "1080p",
      durationSeconds: 15,
      multiShot: false,
    });
    expect(calls[1].url).toBe("https://api-singapore.klingai.com/image-to-video/kling-3.0");
    expect((calls[1].body.settings as Record<string, unknown>).duration).toBe(15);
    expect((calls[1].body.settings as Record<string, unknown>).multi_shot).toBe(true);

    // Legacy v1 payload for kling-v3 15s also auto-enables multi_shot=true
    const legacyPayload = provider.buildSubmitPayload({
      model: "kling-v3",
      mode: "image2video",
      prompt: "Legacy fallback 15s.",
      firstFrameUrl: "https://cdn.example.com/frame.jpg",
      aspectRatio: "9:16",
      resolution: "1080p",
      durationSeconds: 15,
      multiShot: false,
    });
    expect(legacyPayload.duration).toBe("15");
    expect(legacyPayload.multi_shot).toBe(true);
    expect(legacyPayload.shot_type).toBe("intelligence");
  });

  it("submits single-image and dual-image Kling Video Effect Templates via POST /v1/videos/effects", async () => {
    const effectBodies: Array<Record<string, unknown>> = [];
    const fetchMock = vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
      const target = String(url);
      if (target.endsWith("/v1/videos/effects") && init?.method === "POST") {
        const body = JSON.parse(String(init.body));
        effectBodies.push(body);
        return new Response(
          JSON.stringify({ code: 0, data: { task_id: `fx-${effectBodies.length}` } }),
          { status: 200 }
        );
      }
      if (target.endsWith("/v1/videos/effects/fx-2")) {
        return new Response(
          JSON.stringify({
            code: 0,
            data: {
              task_id: "fx-2",
              task_status: "succeed",
              task_result: {
                videos: [{ id: "v-fx", url: "https://p1.a.kwimgs.com/ootd.mp4" }],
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
      { apiKey: "kling-fx-key" },
      fetchMock as unknown as typeof fetch
    );

    // 1. Single-image effect template (color_mixing)
    const singleSub = await provider.submitVideoTask({
      model: "kling-4.0",
      mode: "effects",
      effectScene: "color_mixing",
      prompt: "",
      firstFrameUrl: "data:image/jpeg;base64,/9j/SINGLE==",
      aspectRatio: "9:16",
      resolution: "1080p",
      durationSeconds: 5,
    });
    expect(singleSub.taskId).toBe("fx:fx-1");
    expect(effectBodies[0]).toEqual({
      effect_scene: "color_mixing",
      input: { image: "/9j/SINGLE==" },
    });

    // 2. Dual-image composite effect template (daily_ootd)
    const dualSub = await provider.submitVideoTask({
      model: "kling-4.0",
      mode: "effects",
      effectScene: "daily_ootd",
      prompt: "",
      firstFrameUrl: "data:image/jpeg;base64,/9j/LEFT==",
      secondImageUrl: "data:image/png;base64,iVBORRIGHT==",
      aspectRatio: "9:16",
      resolution: "1080p",
      durationSeconds: 5,
    });
    expect(dualSub.taskId).toBe("fx:fx-2");
    expect(effectBodies[1]).toEqual({
      effect_scene: "daily_ootd",
      input: { images: ["/9j/LEFT==", "iVBORRIGHT=="] },
    });

    const polledFx = await provider.queryVideoTask("effects", dualSub.taskId);
    expect(polledFx.status).toBe("completed");
    expect(polledFx.videoUrl).toBe("https://p1.a.kwimgs.com/ootd.mp4");
  });

  it("aggregates and deduplicates all-time Kling videos and images across POST /tasks and GET /v1/* endpoints", async () => {
    const fetchMock = vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
      const target = String(url);

      // 1. Modern POST /tasks (cursor pagination + video + image)
      if (target.endsWith("/tasks") && init?.method === "POST") {
        const body = JSON.parse(String(init.body));
        if (body.start_time) {
          // Historical window: empty
          return new Response(
            JSON.stringify({ code: 0, data: { result: [], has_more: false } }),
            { status: 200 }
          );
        }
        if (!body.cursor) {
          return new Response(
            JSON.stringify({
              code: 0,
              data: {
                has_more: true,
                next_cursor: "cursor-page-2",
                result: [
                  {
                    id: "9001001",
                    status: "succeeded",
                    create_time: 1734300000000,
                    contents: [{ type: "prompt", text: "Luxury silk gown commercial" }],
                    usage: { output_duration: "15" },
                    outputs: [
                      {
                        id: "out-v1",
                        type: "video",
                        url: "https://p2-kling.klingai.com/v4/9001001.mp4?token=abc",
                        duration: "15",
                      },
                    ],
                  },
                  {
                    id: "9001002",
                    status: "succeeded",
                    product_type: "image",
                    create_time: 1734200000000,
                    outputs: [
                      {
                        id: "out-img-1",
                        type: "image",
                        url: "https://h1.inkwai.com/bs2/kling/9001002-1.png",
                      },
                      {
                        id: "out-img-2",
                        type: "image",
                        url: "https://h1.inkwai.com/bs2/kling/9001002-2.png",
                      },
                    ],
                  },
                ],
              },
            }),
            { status: 200 }
          );
        }
        return new Response(
          JSON.stringify({
            code: 0,
            data: {
              has_more: false,
              result: [
                {
                  id: "9001003",
                  status: "succeeded",
                  create_time: 1734100000000,
                  outputs: [
                    {
                      id: "out-fx-unified",
                      type: "video",
                      url: "https://p1.a.kwimgs.com/fx/9001003.mp4?sig=111",
                      duration: "5",
                    },
                  ],
                },
              ],
            },
          }),
          { status: 200 }
        );
      }

      // 2. GET /v1/videos/effects returns overlapping task 9001003 with effect_scene + older all-time task 8000555
      if (target.includes("/v1/videos/effects?pageNum=1")) {
        return new Response(
          JSON.stringify({
            code: 0,
            data: [
              {
                task_id: "9001003",
                task_status: "succeed",
                created_at: 1734100000000,
                task_info: { effect_scene: "daily_ootd" },
                task_result: {
                  videos: [
                    {
                      id: "out-fx-unified",
                      url: "https://p1.a.kwimgs.com/fx/9001003.mp4?sig=222",
                      duration: "5",
                    },
                  ],
                },
              },
              {
                task_id: "8000555",
                task_status: "succeed",
                created_at: 1715000000000,
                task_info: { effect_scene: "color_mixing" },
                task_result: {
                  videos: [
                    {
                      id: "out-old-fx",
                      url: "https://p1.a.kwimgs.com/fx/8000555.mp4",
                      duration: "5",
                    },
                  ],
                },
              },
            ],
          }),
          { status: 200 }
        );
      }

      // 3. GET /v1/images/kolors-virtual-try-on returns historical try-on image
      if (target.includes("/v1/images/kolors-virtual-try-on?pageNum=1")) {
        return new Response(
          JSON.stringify({
            code: 0,
            data: [
              {
                task_id: "7000111",
                task_status: "succeed",
                created_at: 1710000000, // seconds timestamp
                task_result: {
                  images: [
                    {
                      index: 0,
                      url: "https://h1.inkwai.com/tryon/7000111.jpg",
                    },
                  ],
                },
              },
            ],
          }),
          { status: 200 }
        );
      }

      // Other /v1/* endpoints empty
      return new Response(JSON.stringify({ code: 0, data: [] }), { status: 200 });
    });

    const provider = new KlingVideoProvider(
      "https://api-singapore.klingai.com",
      { apiKey: "kling-history-key" },
      fetchMock as unknown as typeof fetch
    );

    const history = await provider.listAccountMediaHistory({ deep: false });

    // 5 unique tasks: 9001001, 9001002, 9001003 (deduped across modern + v1_effects), 8000555, 7000111
    expect(history.summary.totalTasks).toBe(5);
    expect(history.summary.totalVideos).toBe(3);
    expect(history.summary.totalImages).toBe(3);
    expect(history.items.map((t) => t.taskId)).toEqual([
      "9001001",
      "9001002",
      "9001003",
      "8000555",
      "7000111",
    ]);

    // Verify 9001003 merged modern_unified + v1_effects without duplicating video output
    const mergedFx = history.items.find((t) => t.taskId === "9001003")!;
    expect(mergedFx.source).toBe("v1_effects");
    expect(mergedFx.effectScene).toBe("daily_ootd");
    expect(mergedFx.outputs).toHaveLength(1);
    expect(mergedFx.sourcesMatched).toContain("modern_unified");
    expect(mergedFx.sourcesMatched).toContain("v1_effects");

    // Verify prompt extracted from modern contents[]
    expect(history.items[0].prompt).toBe("Luxury silk gown commercial");
    expect(history.items[0].durationSeconds).toBe(15);

    // Verify seconds-to-ms normalization on 7000111
    const tryOn = history.items.find((t) => t.taskId === "7000111")!;
    expect(tryOn.createdAtMs).toBe(1710000000 * 1000);
    expect(tryOn.mediaKind).toBe("image");
  });

  it("never falls back to legacy /v1/videos/* on auth/validation/rate-limit errors or modern-only features, and classifies errors accurately", async () => {
    const urlsCalled: string[] = [];
    const authFailFetch = vi.fn(async (url: string | URL | Request) => {
      urlsCalled.push(String(url));
      return new Response(
        JSON.stringify({ code: 1002, message: "Invalid JWT or API key" }),
        { status: 401 }
      );
    });

    const providerAuthFail = new KlingVideoProvider(
      "https://api-singapore.klingai.com",
      { apiKey: "invalid-modern-key" },
      authFailFetch as unknown as typeof fetch
    );

    await expect(
      providerAuthFail.submitVideoTask({
        model: "kling-4.0",
        mode: "image2video",
        prompt: "Test auth rejection",
        firstFrameUrl: "https://cdn.example.com/frame.jpg",
        aspectRatio: "9:16",
        resolution: "1080p",
        durationSeconds: 5,
      })
    ).rejects.toThrow(/Unauthorized \(401\), code=1002/);
    // Must NOT have attempted a second fallback call to /v1/videos/image2video
    expect(urlsCalled).toHaveLength(1);

    // 404 on modern-only 30s Omni task must NOT silently fall back to 10s legacy v1
    const omni404Calls: string[] = [];
    const omni404Fetch = vi.fn(async (url: string | URL | Request) => {
      omni404Calls.push(String(url));
      return new Response(
        JSON.stringify({ code: 404, message: "Endpoint not enabled" }),
        { status: 404 }
      );
    });
    const providerOmni404 = new KlingVideoProvider(
      "https://api-singapore.klingai.com",
      { apiKey: "modern-key" },
      omni404Fetch as unknown as typeof fetch
    );
    await expect(
      providerOmni404.submitVideoTask({
        model: "kling-4.0",
        mode: "omni",
        prompt: "30s Omni sequence",
        firstFrameUrl: "https://cdn.example.com/frame.jpg",
        aspectRatio: "9:16",
        resolution: "4k",
        durationSeconds: 30,
      })
    ).rejects.toThrow(/Endpoint\/Model Unavailable \(404/);
    expect(omni404Calls).toHaveLength(1);

    // Dual-image effect without secondImageUrl must reject unless allowSelfPairDualEffect=true
    await expect(
      providerOmni404.submitVideoTask({
        model: "kling-4.0",
        mode: "effects",
        effectScene: "daily_ootd",
        prompt: "",
        firstFrameUrl: "https://cdn.example.com/frame.jpg",
        aspectRatio: "9:16",
        resolution: "1080p",
        durationSeconds: 5,
      })
    ).rejects.toThrow(/Dual-image effect template.*requires secondImageUrl/);

    // Omni mode on a non-Omni model (kling-4.5-preview) must reject cleanly
    expect(() =>
      providerOmni404.buildModernPayload({
        model: "kling-4.5-preview",
        mode: "omni",
        prompt: "Invalid omni model",
        firstFrameUrl: "https://cdn.example.com/frame.jpg",
        aspectRatio: "9:16",
        resolution: "1080p",
        durationSeconds: 10,
      })
    ).toThrow(/does not support Omni Video/);
  });
});
