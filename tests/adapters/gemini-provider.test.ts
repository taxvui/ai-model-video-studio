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
    const inputArr = payload.input as Array<{ type: string; text?: string }>;
    expect(inputArr.map((p) => p.type)).toEqual([
      "text",
      "image",
      "text",
      "image",
      "text",
    ]);
    expect(inputArr[0].text).toContain("MASTER POSE BLUEPRINT");
    expect(inputArr[2].text).toContain("FACIAL IDENTITY SOURCE ONLY");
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
});
