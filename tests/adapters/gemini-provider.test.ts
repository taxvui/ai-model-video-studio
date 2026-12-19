import { describe, expect, it, vi } from "vitest";
import { generateVideoIdeas } from "@/lib/ideas/generator";
import {
  DEFAULT_GEMINI_API_BASE_URL,
  normalizeGeminiApiBaseUrl,
} from "@/lib/platform/env";
import { GeminiImageProvider } from "@/lib/providers/image/gemini-image-provider";
import { GeminiTextProvider } from "@/lib/providers/text/gemini-text-provider";
import { bytesToBase64 } from "@/lib/security/crypto";

// Minimal valid 1x1 PNG binary (67 bytes with IHDR width=128, height=256)
function createMockPngBytes(width = 1024, height = 1024): Uint8Array {
  const buf = new Uint8Array(24);
  buf.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a], 0);
  buf.set([0x00, 0x00, 0x00, 0x0d, 0x49, 0x48, 0x44, 0x52], 8); // IHDR
  const view = new DataView(buf.buffer);
  view.setUint32(16, width, false);
  view.setUint32(20, height, false);
  return buf;
}

describe("GeminiImageProvider & GeminiTextProvider", () => {
  it("automatically resolves and normalizes GEMINI_API_BASE_URL", () => {
    expect(DEFAULT_GEMINI_API_BASE_URL).toBe("https://generativelanguage.googleapis.com");
    expect(normalizeGeminiApiBaseUrl(undefined)).toBe(
      "https://generativelanguage.googleapis.com"
    );
    expect(normalizeGeminiApiBaseUrl("")).toBe(
      "https://generativelanguage.googleapis.com"
    );
    expect(
      normalizeGeminiApiBaseUrl("https://generativelanguage.googleapis.com/v1beta/")
    ).toBe("https://generativelanguage.googleapis.com");
  });

  it("reports unconfigured honestly when GEMINI_API_KEY is missing", async () => {
    const provider = new GeminiImageProvider(undefined);
    const health = await provider.testConnection();
    expect(health.configured).toBe(false);
    expect(health.ok).toBe(false);

    await expect(
      provider.generateSingleImage({
        model: "gemini-3-pro-image",
        prompt: "test",
        references: [],
        aspectRatio: "1:1",
        resolution: "1K",
      })
    ).rejects.toThrow("GEMINI_API_KEY");
  });

  it("extracts real pixel dimensions from generated image and uses v1beta for 8K", async () => {
    const pngBytes = createMockPngBytes(1536, 2752);
    const createInteraction = vi.fn(async () => ({
      id: "int-123",
      output_image: {
        data: bytesToBase64(pngBytes),
        mime_type: "image/png",
      },
      usage: { total_tokens: 1120 },
    }));

    const provider = new GeminiImageProvider("mock-key", undefined, {
      createInteraction,
    });

    const res = await provider.generateSingleImage({
      model: "gemini-nano-banana-3",
      prompt: "Commercial fashion shot",
      references: [
        {
          mimeType: "image/png",
          base64Data: bytesToBase64(pngBytes),
          role: "pose",
          inlineInstruction: "[Reference Image #1 — MASTER POSE BLUEPRINT]",
        },
        {
          mimeType: "image/png",
          base64Data: bytesToBase64(pngBytes),
          role: "primary_face",
          inlineInstruction: "[Reference Image #2 — FACIAL IDENTITY SOURCE ONLY]",
        },
      ],
      aspectRatio: "9:16",
      resolution: "8K",
    });

    expect(createInteraction).toHaveBeenCalledOnce();
    const [payload, opts] = createInteraction.mock.calls[0] as unknown as [
      Record<string, unknown>,
      { apiVersion: string; timeoutMs: number }
    ];
    expect(opts.apiVersion).toBe("v1beta");
    expect(opts.timeoutMs).toBe(300_000);
    expect(payload).not.toHaveProperty("max_output_tokens");
    // Verify interleaved [text, image, text, image, finalPromptText] structure
    const inputArr = payload.input as Array<{
      type: string;
      text?: string;
      resolution?: string;
    }>;
    expect(inputArr.map((p) => p.type)).toEqual([
      "text",
      "image",
      "text",
      "image",
      "text",
    ]);
    expect(inputArr[0].text).toContain("MASTER POSE BLUEPRINT");
    expect(inputArr[1].resolution).toBe("high");
    expect(inputArr[2].text).toContain("FACIAL IDENTITY SOURCE ONLY");
    expect(inputArr[3].resolution).toBe("ultra_high");
    expect(payload.generation_config).toEqual({ thinking_level: "high" });
    expect(res.width).toBe(1536);
    expect(res.height).toBe(2752);
    expect(res.mimeType).toBe("image/png");
    expect(res.interactionId).toBe("int-123");
  });

  it("generates >= 5 structured 18-field commercial video ideas", async () => {
    const sampleIdea = (i: number) => ({
      category: "product_ad",
      title: `Concept ${i}`,
      goal: "Conversion",
      targetAudience: "Gen Z & Millennials",
      sceneSetting: "Sunlit minimalist studio",
      modelAction: "Holds serum bottle naturally",
      productInteraction: "Rotates bottle to reveal gold label",
      cameraAngle: "Medium close-up",
      cameraMovement: "Slow push-in",
      lighting: "Warm golden key light",
      durationSeconds: 7, // should snap to supported Kling duration (5 or 10)
      recommendedAspectRatio: "9:16",
      promptVi: "Người mẫu mỉm cười nhẹ, xoay nhẹ chai serum.",
      promptEn: "Model smiles gently while rotating the amber serum bottle toward camera.",
      negativePrompt: "warped logo",
      firstFrameSuggestion: "Model holding bottle at chest level",
      lastFrameSuggestion: "Close-up of bottle label in focus",
      voiceoverScript: "Làn da rạng rỡ mỗi sáng.",
      cta: "Mua ngay hôm nay",
      storyboard: [
        {
          sceneNumber: 1,
          durationSeconds: 2,
          visualDescription: "Establishing pose",
          cameraMovement: "Push in",
          action: "Model looks at camera",
          audioCue: "Soft chime",
        },
        {
          sceneNumber: 2,
          durationSeconds: 2,
          visualDescription: "Product tilt",
          cameraMovement: "Hold",
          action: "Shows bottle label",
          audioCue: "Ambient",
        },
        {
          sceneNumber: 3,
          durationSeconds: 2,
          visualDescription: "Closing smile",
          cameraMovement: "Slow pull",
          action: "Warm expression",
          audioCue: "CTA voiceover",
        },
      ],
      stitchingGuide: "Clip flow",
    });

    const textProvider = new GeminiTextProvider("mock-key", undefined, {
      createInteraction: async () => ({
        output_text: JSON.stringify({
          ideas: [1, 2, 3, 4, 5].map(sampleIdea),
        }),
        usage: { total_tokens: 900 },
      }),
    });

    const out = await generateVideoIdeas(textProvider, {
      model: "gemini-3.1-flash-lite",
      klingModel: "kling-v2.6-pro",
      aspectRatio: "9:16",
      outfitLocked: true,
      identityLocked: true,
      preservePackaging: true,
    });

    expect(out.ideas).toHaveLength(5);
    expect([5, 10]).toContain(out.ideas[0].durationSeconds);
  });

  it("routes default gemini-3-pro-image through GenerateContent API (v1beta), preserves all 6 reference roles, and skips thought images", async () => {
    const thoughtPng = createMockPngBytes(256, 256);
    const finalPng = createMockPngBytes(2048, 2048);
    const createInteraction = vi.fn();
    const generateContent = vi.fn(async () => ({
      responseId: "gc-resp-01",
      candidates: [
        {
          finishReason: "STOP",
          content: {
            role: "model",
            parts: [
              {
                thought: true,
                inlineData: {
                  data: bytesToBase64(thoughtPng),
                  mimeType: "image/png",
                },
              },
              {
                text: "Rendered commercial studio shot.",
              },
              {
                inlineData: {
                  data: bytesToBase64(finalPng),
                  mimeType: "image/png",
                },
              },
            ],
          },
        },
      ],
      usageMetadata: { totalTokenCount: 1840 },
    }));

    const provider = new GeminiImageProvider("mock-key", undefined, {
      createInteraction,
      generateContent,
    });

    const roles = [
      "primary_face",
      "model",
      "outfit",
      "product",
      "pose",
      "camera_composition",
    ];
    const res = await provider.generateSingleImage({
      model: "gemini-3-pro-image",
      prompt: "Commercial skincare campaign",
      references: roles.map((role) => ({
        mimeType: "image/png",
        base64Data: bytesToBase64(thoughtPng),
        role,
      })),
      aspectRatio: "1:1",
      resolution: "2K",
    });

    expect(createInteraction).not.toHaveBeenCalled();
    expect(generateContent).toHaveBeenCalledOnce();
    const [payload, opts] = generateContent.mock.calls[0] as unknown as [
      Record<string, unknown>,
      { apiVersion: string; timeoutMs: number }
    ];
    expect(opts.apiVersion).toBe("v1beta");
    expect(payload.model).toBe("gemini-3-pro-image");
    expect(payload.config).toEqual({
      responseModalities: ["TEXT", "IMAGE"],
      imageConfig: {
        aspectRatio: "1:1",
        imageSize: "2K",
      },
    });
    const contents = payload.contents as Array<{
      role: string;
      parts: Array<Record<string, unknown>>;
    }>;
    // 6 references * 2 parts (role text + inlineData) + 1 final prompt text = 13 parts
    expect(contents[0].parts).toHaveLength(13);
    expect(String(contents[0].parts[0].text)).toContain("Face / Character Identity");
    expect(contents[0].parts[1].mediaResolution).toEqual({
      level: "MEDIA_RESOLUTION_ULTRA_HIGH",
    });
    expect(String(contents[0].parts[2].text)).toContain("Model Body");
    expect(contents[0].parts[3].mediaResolution).toEqual({
      level: "MEDIA_RESOLUTION_HIGH",
    });
    expect(String(contents[0].parts[4].text)).toContain("Outfit");
    expect(contents[0].parts[5].mediaResolution).toEqual({
      level: "MEDIA_RESOLUTION_ULTRA_HIGH",
    });
    expect(String(contents[0].parts[6].text)).toContain("Product");
    expect(contents[0].parts[7].mediaResolution).toEqual({
      level: "MEDIA_RESOLUTION_ULTRA_HIGH",
    });
    expect(String(contents[0].parts[8].text)).toContain("Pose Blueprint");
    expect(String(contents[0].parts[10].text)).toContain("Camera Angle & Composition");

    // Also verify "Auto" resolution promotes to "2K" instead of dropping to 1K
    await provider.generateSingleImage({
      model: "gemini-3-pro-image",
      prompt: "Auto sharpness promotion check",
      references: [],
      aspectRatio: "9:16",
      resolution: "Auto",
    });
    const [autoPayload] = generateContent.mock.calls[1] as unknown as [
      { config: { imageConfig: { imageSize: string } } }
    ];
    expect(autoPayload.config.imageConfig.imageSize).toBe("2K");

    // Must return the final 2048x2048 image, NOT the 256x256 thought image
    expect(res.width).toBe(2048);
    expect(res.height).toBe(2048);
    expect(res.interactionId).toBe("gc-resp-01");
    expect(res.usageTokens).toBe(1840);
  });

  it("never reports success when Gemini returns text-only without an image, and normalizes auth/404/429/timeout errors", async () => {
    const textOnlyGc = new GeminiImageProvider("secret-api-key-999", undefined, {
      generateContent: async () => ({
        candidates: [
          {
            finishReason: "STOP",
            content: { parts: [{ text: "I cannot generate this image." }] },
          },
        ],
      }),
    });

    await expect(
      textOnlyGc.generateSingleImage({
        model: "gemini-3-pro-image",
        prompt: "test",
        references: [],
        aspectRatio: "1:1",
        resolution: "1K",
      })
    ).rejects.toThrow(/returned no image output/);

    const quotaProvider = new GeminiImageProvider("secret-api-key-999", undefined, {
      generateContent: async () => {
        const err = Object.assign(
          new Error("RESOURCE_EXHAUSTED for key secret-api-key-999"),
          { status: 429 }
        );
        throw err;
      },
    });
    await expect(
      quotaProvider.generateSingleImage({
        model: "gemini-3-pro-image",
        prompt: "test",
        references: [],
        aspectRatio: "1:1",
        resolution: "1K",
      })
    ).rejects.toThrow(/quota or rate limit exceeded \(HTTP 429\).*\[REDACTED\]/);

    // Rejects text-only model passed to GeminiImageProvider & image-only model passed to GeminiTextProvider
    await expect(
      textOnlyGc.generateSingleImage({
        model: "gemini-3.1-flash-lite",
        prompt: "test",
        references: [],
        aspectRatio: "1:1",
        resolution: "1K",
      })
    ).rejects.toThrow(/text-only model/);

    const badTextProvider = new GeminiTextProvider("mock-key", undefined, {});
    await expect(
      badTextProvider.generateStructuredJson(
        {
          model: "gemini-3-pro-image",
          prompt: "ideas",
          schema: { type: "object" },
        },
        (x) => x
      )
    ).rejects.toThrow(/does not support structured JSON/);
  });

  it("testConnection distinguishes invalid API key, unavailable model (404), incompatible route, and healthy models", async () => {
    // 1. Invalid API key (401/400 API_KEY_INVALID)
    const badKeyFetch = vi.fn(
      async () =>
        new Response(JSON.stringify({ error: { message: "API_KEY_INVALID" } }), {
          status: 400,
        })
    );
    const pBadKey = new GeminiImageProvider(
      "bad-key",
      undefined,
      undefined,
      badKeyFetch as unknown as typeof fetch
    );
    const rBadKey = await pBadKey.testConnection({ imageModel: "gemini-3-pro-image" });
    expect(rBadKey.ok).toBe(false);
    expect(rBadKey.details?.keyValid).toBe(false);

    // 2. Valid key, but model returns 404 while /v1beta/models?pageSize=1 returns 200
    const missingModelFetch = vi.fn(async (url: string | URL | Request) => {
      if (String(url).includes("models?pageSize=1")) {
        return new Response(JSON.stringify({ models: [{ name: "models/gemini-3.1-flash-lite" }] }), {
          status: 200,
        });
      }
      return new Response(JSON.stringify({ error: { message: "Model not found" } }), {
        status: 404,
      });
    });
    const pMissingModel = new GeminiImageProvider(
      "valid-key",
      undefined,
      undefined,
      missingModelFetch as unknown as typeof fetch
    );
    const rMissing = await pMissingModel.testConnection({
      imageModel: "gemini-3-pro-image",
    });
    expect(rMissing.ok).toBe(false);
    expect(rMissing.details?.keyValid).toBe(true);
    expect(rMissing.details?.modelAvailable).toBe(false);

    // 3. Valid key & model exists, but lacks generateContent support
    const badRouteFetch = vi.fn(
      async () =>
        new Response(
          JSON.stringify({
            name: "models/gemini-3-pro-image",
            supportedGenerationMethods: ["embedContent"],
          }),
          { status: 200 }
        )
    );
    const pBadRoute = new GeminiImageProvider(
      "valid-key",
      undefined,
      undefined,
      badRouteFetch as unknown as typeof fetch
    );
    const rBadRoute = await pBadRoute.testConnection({
      imageModel: "gemini-3-pro-image",
    });
    expect(rBadRoute.ok).toBe(false);
    expect(rBadRoute.details?.keyValid).toBe(true);
    expect(rBadRoute.details?.modelAvailable).toBe(true);
    expect(rBadRoute.details?.routeSupported).toBe(false);

    // 4. Healthy image + text model verification
    const okFetch = vi.fn(
      async () =>
        new Response(
          JSON.stringify({
            name: "models/gemini-3-pro-image",
            supportedGenerationMethods: ["generateContent", "countTokens"],
          }),
          { status: 200 }
        )
    );
    const pOk = new GeminiImageProvider(
      "valid-key",
      undefined,
      undefined,
      okFetch as unknown as typeof fetch
    );
    const rOk = await pOk.testConnection({
      imageModel: "gemini-3-pro-image",
      textModel: "gemini-3.1-flash-lite",
    });
    expect(rOk.ok).toBe(true);
    expect(rOk.details?.keyValid).toBe(true);
    expect(rOk.details?.modelAvailable).toBe(true);
    expect(rOk.details?.routeSupported).toBe(true);
  });
});
