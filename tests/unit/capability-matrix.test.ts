import { describe, expect, it } from "vitest";
import {
  clampToSupportedVideoDuration,
  estimateImageJobCostUsd,
  estimateVideoJobCostUsd,
  getImageModelCapability,
  getVideoModelCapability,
  validateImageJobCapabilities,
  validateVideoJobCapabilities,
} from "@/lib/capabilities/matrix";

describe("Capability Matrix", () => {
  it("gates 8K exclusively to models that support native 8K", () => {
    const proCap = getImageModelCapability("gemini-3-pro-image");
    const nb3Cap = getImageModelCapability("gemini-nano-banana-3");

    expect(proCap.supports8K).toBe(false);
    expect(proCap.supportedResolutions).not.toContain("8K");
    expect(nb3Cap.supports8K).toBe(true);
    expect(nb3Cap.supportedResolutions).toContain("8K");

    const invalid8k = validateImageJobCapabilities({
      model: "gemini-3-pro-image",
      aspectRatio: "9:16",
      resolution: "8K",
      outputCount: 1,
      referenceImageCount: 2,
      maxImageCountLimit: 10,
    });
    expect(invalid8k.ok).toBe(false);

    const valid8k = validateImageJobCapabilities({
      model: "gemini-nano-banana-3",
      aspectRatio: "9:16",
      resolution: "8K",
      outputCount: 1,
      referenceImageCount: 2,
      maxImageCountLimit: 10,
    });
    expect(valid8k.ok).toBe(true);
  });

  it("validates Kling model features and warns on first-frame aspect ratio mismatch", () => {
    const v26 = getVideoModelCapability("kling-v2.6-pro");
    expect(v26.firstFrameLocksAspectRatioOnI2V).toBe(true);
    expect(v26.supportsMultiShot).toBe(false);

    const checkMismatch = validateVideoJobCapabilities({
      model: "kling-v2.6-pro",
      mode: "image2video",
      aspectRatio: "9:16",
      resolution: "1080p",
      durationSeconds: 5,
      outputCount: 1,
      maxVideoCountLimit: 4,
      firstFrameAspectRatio: "16:9",
    });
    expect(checkMismatch.ok).toBe(true);
    expect(checkMismatch.warnings.length).toBeGreaterThan(0);

    const unsupportedRes = validateVideoJobCapabilities({
      model: "kling-v2.6-pro",
      mode: "image2video",
      aspectRatio: "9:16",
      resolution: "4k",
      durationSeconds: 5,
      outputCount: 1,
      maxVideoCountLimit: 4,
    });
    expect(unsupportedRes.ok).toBe(false);

    expect(estimateImageJobCostUsd("gemini-3-pro-image", "2K", 4)).toBe(0.24);
    expect(estimateVideoJobCostUsd("kling-4.0", "1080p", 5, 2)).toBe(0.8);

    const k40 = getVideoModelCapability("kling-4.0");
    expect(k40.supportedDurations).toEqual([3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15]);
    expect(clampToSupportedVideoDuration(20, "kling-4.0")).toBe(15);
    expect(clampToSupportedVideoDuration(8, "kling-v3")).toBe(8);
    expect(clampToSupportedVideoDuration(20, "kling-v2.6-pro")).toBe(10);
  });
});
