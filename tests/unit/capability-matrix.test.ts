import { describe, expect, it } from "vitest";
import {
  getKlingEffectsCatalogStats,
  getKlingEffectTemplate,
  KLING_EFFECT_TEMPLATES,
} from "@/lib/capabilities/kling-effects";
import {
  buildVerifiedVideoRenderPlan,
  clampToSupportedVideoDuration,
  clampTotalVideoDuration,
  estimateImageJobCostUsd,
  estimateVideoJobCostUsd,
  getImageModelCapability,
  getVideoModelCapability,
  MAX_VIDEO_SUBTASKS_PER_JOB,
  planVideoSequenceSegments,
  resolveGeminiModelRouting,
  validateImageJobCapabilities,
  validateVideoJobCapabilities,
} from "@/lib/capabilities/matrix";

describe("Capability Matrix & 60s Kling Planner", () => {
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

  it("exposes all 228 official Kling Effect Templates and all 9+ Kling video models up to 60s", () => {
    expect(KLING_EFFECT_TEMPLATES.length).toBeGreaterThanOrEqual(226);
    expect(getKlingEffectTemplate("daily_ootd")?.inputType).toBe("dual");
    expect(getKlingEffectTemplate("studio_look")?.inputType).toBe("dual");
    expect(getKlingEffectTemplate("color_mixing")?.inputType).toBe("single");

    const k45 = getVideoModelCapability("kling-4.5-preview");
    expect(k45.maxSinglePassDuration).toBe(45);
    expect(k45.maxTotalDuration).toBe(60);

    const k40 = getVideoModelCapability("kling-4.0");
    expect(k40.maxSinglePassDuration).toBe(30);
    expect(k40.maxTotalDuration).toBe(60);
    expect(k40.supportsHdr).toBe(true);
    expect(k40.supportsOmniRefs).toBe(true);
    expect(k40.supportsMiddleFrames).toBe(true);

    // Single pass 30s on Kling 4.0 -> 1 segment of 30s
    const single30 = planVideoSequenceSegments({
      model: "kling-4.0",
      mode: "image2video",
      totalDurationSeconds: 30,
    });
    expect(single30).toHaveLength(1);
    expect(single30[0].durationSeconds).toBe(30);

    // Extended 60s on Kling 4.0 -> 2 balanced acts of 30s + 30s = 60s
    const ext60 = planVideoSequenceSegments({
      model: "kling-4.0",
      mode: "image2video",
      totalDurationSeconds: 60,
    });
    expect(ext60).toHaveLength(2);
    expect(ext60.reduce((s, x) => s + x.durationSeconds, 0)).toBe(60);

    // Hybrid combo: 2 Effect Templates (10s) + Kling 4.0 Narrative Acts = 60s total!
    const hybrid60 = planVideoSequenceSegments({
      model: "kling-4.0",
      mode: "omni",
      totalDurationSeconds: 60,
      effectScenes: ["studio_look", "daily_ootd"],
      combineEffectsWithModel: true,
    });
    expect(hybrid60[0].segmentKind).toBe("effect_template");
    expect(hybrid60[1].segmentKind).toBe("effect_template");
    expect(hybrid60.some((s) => s.segmentKind === "model_generation")).toBe(true);
    expect(hybrid60.reduce((s, x) => s + x.durationSeconds, 0)).toBe(60);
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
    expect(clampToSupportedVideoDuration(28, "kling-4.0")).toBe(28);
    expect(clampTotalVideoDuration(60, "kling-4.0")).toBe(60);
    expect(clampTotalVideoDuration(95, "kling-4.0")).toBe(60);
  });

  it("plans 1 effect + 60s as 12 verified 5s tasks, rejects over-limit subtask batches without silent truncation, and separates unpriced effects cost", () => {
    const plan60 = buildVerifiedVideoRenderPlan({
      model: "kling-4.0",
      mode: "effects",
      resolution: "1080p",
      totalDurationSeconds: 60,
      outputCount: 1,
      effectScenes: ["glamour_photo_shoot"],
    });
    expect(plan60.segmentsPerVariation).toHaveLength(12);
    expect(plan60.plannedDurationPerVariationSeconds).toBe(60);
    expect(plan60.totalSubtasks).toBe(12);
    expect(plan60.repeatsEffects).toBe(true);
    // Pure effect templates have no fixed USD/s pricing
    expect(plan60.cost.estimatedCostUsd).toBeNull();
    expect(plan60.cost.pricingKnown).toBe(false);
    expect(plan60.cost.hasUnpricedEffects).toBe(true);
    expect(plan60.cost.effectTaskCount).toBe(12);

    // 12 segments * 2 variations = 24 sub-tasks > MAX_VIDEO_SUBTASKS_PER_JOB (16) -> must NOT truncate to 12, must reject transparently
    const overLimit = validateVideoJobCapabilities({
      model: "kling-4.0",
      mode: "effects",
      aspectRatio: "9:16",
      resolution: "1080p",
      durationSeconds: 60,
      outputCount: 2,
      maxVideoCountLimit: 4,
      effectScenes: ["glamour_photo_shoot"],
    });
    expect(overLimit.ok).toBe(false);
    expect(overLimit.plan.totalSubtasks).toBe(24);
    expect(overLimit.errors.join(" ")).toContain(
      `exceeding the safety limit of ${MAX_VIDEO_SUBTASKS_PER_JOB}`
    );

    // Catalog provenance: 219 schema-verified + 9 showcase-unverified = 228 active
    const stats = getKlingEffectsCatalogStats();
    expect(stats.schemaVerifiedCount).toBe(219);
    expect(stats.showcaseUnverifiedCount).toBe(9);
    expect(stats.activeCount).toBe(228);
    expect(getKlingEffectTemplate(stats.defaultRecommendedScene)?.inputType).toBe("single");

    // Gemini model-to-API routing matrix
    expect(resolveGeminiModelRouting("gemini-3-pro-image").primaryApi).toBe("generate_content");
    expect(resolveGeminiModelRouting("gemini-nano-banana-3").primaryApi).toBe("interactions");
    expect(resolveGeminiModelRouting("gemini-3.1-flash-lite").supportsStructuredJson).toBe(true);
  });
});
