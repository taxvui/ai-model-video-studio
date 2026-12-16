import { describe, expect, it } from "vitest";
import {
  composeCharacterSeriesPrompts,
  composeStructuredImagePrompt,
} from "@/lib/prompt/composer";

describe("Prompt Composer", () => {
  it("builds controlled JSON structure and slot-bound Gemini instructions", () => {
    const result = composeStructuredImagePrompt({
      model: "gemini-3-pro-image",
      character: {
        profileId: "char-1",
        characterCode: "CHAR-01",
        referenceImage: "atlas:face:f71f980dde3",
        additionalApprovedRefs: ["asset:approved-1"],
        identityDescription: "Editorial commercial model",
        hair: "Short dark bob",
        identityLock: true,
        useApprovedOutputsAsRef: true,
      },
      outfit: {
        referenceImages: ["atlas:outfit:SPR-0001"],
        accessories: ["asset:bag-1"],
        description: "Ivory knit top and denim mini skirt",
        outfitLock: true,
      },
      pose: {
        referenceImages: ["atlas:pose:full_sexy_P001"],
        description: "S-curve standing posture",
        cameraAngle: "front",
      },
      product: {
        referenceImages: ["asset:serum-1"],
        name: "Glow Serum 30ml",
        description: "Amber glass dropper bottle with gold cap",
        exactColors: "Amber glass & matte gold",
        exactMaterials: "Glass",
        preservePackaging: true,
        preserveLogoText: true,
      },
      scene: "Sunlit minimalist studio",
      style: "commercial",
      realismLevel: "photorealistic",
      lighting: "Soft key light",
      cameraAngle: "eye-level",
      lens: "85mm f/2.0",
      depthOfField: "shallow bokeh",
      aspectRatio: "9:16",
      resolution: "2K",
      negativePrompt: "blurry text, extra fingers",
    });

    expect(result.structuredJson.character.identityLock).toBe(true);
    expect(result.structuredJson.outfit.outfitLock).toBe(true);
    expect(result.structuredJson.pose.isVisualPostureRefOnly).toBe(true);
    expect(result.structuredJson.pose.framingDirective).toContain(
      "FULL-BODY HEAD-TO-TOE FRAMING"
    );
    expect(result.structuredJson.product.preservePackaging).toBe(true);
    // Pose blueprint MUST be Slot #1 so Nano Banana locks spatial framing & camera viewpoint first
    expect(result.orderedReferenceRefs.map((r) => r.role)).toEqual([
      "pose",
      "primary_face",
      "outfit",
      "accessory",
      "product",
      "character_approved",
    ]);
    expect(result.orderedReferenceRefs[0].inlineInstruction).toContain(
      "MASTER POSE, BODY GEOMETRY & CAMERA ANGLE BLUEPRINT"
    );
    expect(result.orderedReferenceRefs[1].inlineInstruction).toContain(
      "AUTHORITATIVE 1:1 FACIAL IDENTITY LOCK"
    );
    expect(result.orderedReferenceRefs[1].inlineInstruction).toContain(
      "DISCARD PORTRAIT CLOTHING"
    );
    expect(result.orderedReferenceRefs[2].inlineInstruction).toContain(
      "AUTHORITATIVE 1:1 OUTFIT & GARMENT BLUEPRINT"
    );
    expect(result.orderedReferenceRefs[2].inlineInstruction).toContain(
      "STRICT FACE & HEAD EXCLUSION"
    );
    expect(result.finalPromptText).toContain(
      "STRICT POSE, FRAMING & CAMERA ANGLE EXECUTION"
    );
    expect(result.finalPromptText).toContain("7.5 to 8 heads tall");
    expect(result.orderedReferenceRefs[0].inlineInstruction).toContain(
      "TALL FASHION MODEL PROPORTION UPGRADE"
    );
    expect(result.orderedReferenceRefs[1].inlineInstruction).toContain(
      "HEAD-TO-BODY SCALE CALIBRATION"
    );
    expect(result.orderedReferenceRefs[2].inlineInstruction).toContain(
      "GHOST-MANNEQUIN & FLAT-LAY VERTICAL DECOMPRESSION"
    );
    expect(result.finalPromptText).toContain("NEVER invent extra logos");
    expect(result.finalPromptText).toContain("AVOID: blurry text, extra fingers");
    expect(result.finalPromptText).toContain("short stature, stubby legs");
  });

  it("excludes conflicting atlas:model:* reference when primary_face and outfit are set to prevent face/outfit cross-contamination", () => {
    const withFaceAndAtlasModel = composeStructuredImagePrompt({
      model: "gemini-3-pro-image",
      character: {
        referenceImage: "asset:user-face-1",
        modelBodyRef: "atlas:model:styling-99",
        identityLock: true,
      },
      outfit: {
        referenceImages: ["asset:user-outfit-1"],
        outfitLock: true,
      },
      pose: {
        referenceImages: ["atlas:pose:full_sexy_P001@front"],
        poseLock: true,
      },
      scene: "Studio",
      style: "commercial",
      realismLevel: "photorealistic",
      lighting: "Soft key light",
      cameraAngle: "front",
      lens: "50mm",
      depthOfField: "natural",
      aspectRatio: "9:16",
      resolution: "2K",
    });

    expect(withFaceAndAtlasModel.orderedReferenceRefs.map((r) => r.role)).toEqual([
      "pose",
      "primary_face",
      "outfit",
    ]);

    // Conversely, when NO separate primary_face is picked and user only chose modelBodyRef + outfit, model_body is retained with clothing ignored
    const onlyModelAndOutfit = composeStructuredImagePrompt({
      model: "gemini-3-pro-image",
      character: {
        modelBodyRef: "atlas:model:styling-99",
        identityLock: true,
      },
      outfit: {
        referenceImages: ["asset:user-outfit-1"],
        outfitLock: true,
      },
      scene: "Studio",
      style: "commercial",
      realismLevel: "photorealistic",
      lighting: "Soft key light",
      cameraAngle: "front",
      lens: "50mm",
      depthOfField: "natural",
      aspectRatio: "9:16",
      resolution: "2K",
    });

    expect(onlyModelAndOutfit.orderedReferenceRefs.map((r) => r.role)).toEqual([
      "model_body",
      "outfit",
    ]);
    expect(onlyModelAndOutfit.orderedReferenceRefs[0].inlineInstruction).toContain(
      "COMPLETELY IGNORE AND DISCARD all clothing/garments worn in this image"
    );
  });

  it("maps high/low/side/diagonal @angle tokens to non-contradictory camera geometry and full-body lens", () => {
    const highShot = composeStructuredImagePrompt({
      model: "gemini-3-pro-image",
      character: {
        referenceImage: "atlas:face:f009cba9893",
        identityLock: true,
      },
      outfit: {
        referenceImages: ["atlas:outfit:SPR-0001"],
        outfitLock: true,
      },
      pose: {
        referenceImages: ["atlas:pose:full_sexy_P001@high"],
        poseLock: true,
      },
      scene: "Studio",
      style: "commercial",
      realismLevel: "photorealistic",
      lighting: "Soft key light",
      // Even if legacy UI sent eye-level / 85mm defaults, Pose Lock overrides contradictions:
      cameraAngle: "eye-level medium three-quarter shot",
      lens: "85mm f/2.0 portrait prime",
      depthOfField: "natural",
      aspectRatio: "9:16",
      resolution: "2K",
    });

    expect(highShot.structuredJson.pose.resolvedAngleKey).toBe("high");
    expect(highShot.structuredJson.cameraAngle).toContain(
      "HIGH-ANGLE OVERHEAD CAMERA VIEWPOINT"
    );
    expect(highShot.structuredJson.cameraAngle).not.toContain(
      "eye-level medium three-quarter shot"
    );
    expect(highShot.structuredJson.lens).toContain("35mm–50mm");
  });

  it("honors manual prompt override and generates character series prompts", () => {
    const manual = composeStructuredImagePrompt({
      model: "gemini-3-pro-image",
      scene: "Studio",
      style: "studio",
      realismLevel: "photorealistic",
      lighting: "Soft",
      cameraAngle: "front",
      lens: "50mm",
      depthOfField: "medium",
      aspectRatio: "1:1",
      resolution: "1K",
      manualPromptOverride: "Custom user prompt override",
    });
    expect(manual.finalPromptText).toBe("Custom user prompt override");

    const series = composeCharacterSeriesPrompts(
      {
        model: "gemini-3-pro-image",
        character: {
          referenceImage: "atlas:face:f1",
          identityLock: false,
        },
        outfit: {
          referenceImages: ["atlas:outfit:o1"],
          outfitLock: false,
        },
        scene: "Rooftop terrace",
        style: "editorial",
        realismLevel: "photorealistic",
        lighting: "Golden hour",
        cameraAngle: "front",
        lens: "85mm",
        depthOfField: "shallow",
        aspectRatio: "3:4",
        resolution: "2K",
      },
      [
        { poseRef: "atlas:pose:p1", cameraAngle: "front" },
        { poseRef: "atlas:pose:p2", cameraAngle: "side" },
        { poseRef: "atlas:pose:p3", cameraAngle: "high" },
        { poseRef: "atlas:pose:p4", cameraAngle: "diagonal" },
      ]
    );
    expect(series).toHaveLength(4);
    expect(series[0].structuredJson.character.identityLock).toBe(true);
    expect(series[0].structuredJson.outfit.outfitLock).toBe(true);
    expect(series[1].structuredJson.pose.resolvedAngleKey).toBe("side");
    expect(series[1].structuredJson.pose.cameraAngle).toContain("90-DEGREE LATERAL SIDE-PROFILE");
  });
});
