import type {
  ImageAspectRatio,
  ImageResolution,
} from "@/lib/capabilities/matrix";
import { getImageModelCapability } from "@/lib/capabilities/matrix";

export interface ReferenceSlotInput {
  slotIndex: number;
  role: "primary_face" | "character_approved" | "model_body" | "outfit" | "accessory" | "pose" | "product";
  sourceType: "atlas" | "user_asset";
  id: string;
  label: string;
  storageKey?: string;
  remoteUrl?: string;
}

export interface ComposeImagePromptInput {
  model: string;
  character?: {
    profileId?: string;
    characterCode?: string;
    referenceImage?: string;
    modelBodyRef?: string;
    additionalApprovedRefs?: string[];
    identityDescription?: string;
    hair?: string;
    distinguishingFeatures?: string;
    identityLock: boolean;
    useApprovedOutputsAsRef?: boolean;
  };
  outfit?: {
    referenceImages: string[];
    accessories?: string[];
    description?: string;
    outfitLock: boolean;
  };
  pose?: {
    referenceImages: string[];
    description?: string;
    cameraAngle?: string;
  };
  product?: {
    productId?: string;
    referenceImages: string[];
    name?: string;
    description?: string;
    highlights?: string[];
    exactColors?: string;
    exactMaterials?: string;
    preservePackaging: boolean;
    preserveLogoText: boolean;
  };
  scene: string;
  background?: string;
  style: "studio" | "editorial" | "lifestyle" | "commercial" | "cinematic";
  realismLevel: "photorealistic" | "hyperreal" | "editorial_film";
  lighting: string;
  cameraAngle: string;
  lens: string;
  depthOfField: string;
  aspectRatio: ImageAspectRatio;
  resolution: ImageResolution;
  negativePrompt?: string;
  autoVariations?: boolean;
  manualPromptOverride?: string;
}

export interface StructuredImagePromptJson {
  character: {
    profileId?: string;
    characterCode?: string;
    referenceImage?: string;
    modelBodyRef?: string;
    approvedReferenceImages: string[];
    identityDescription: string;
    hair: string;
    distinguishingFeatures: string;
    identityLock: boolean;
  };
  outfit: {
    referenceImages: string[];
    accessories: string[];
    description: string;
    outfitLock: boolean;
  };
  pose: {
    referenceImages: string[];
    description: string;
    cameraAngle: string;
    isVisualPostureRefOnly: true;
  };
  product: {
    referenceImages: string[];
    name: string;
    description: string;
    exactColors: string;
    exactMaterials: string;
    preservePackaging: boolean;
    preserveLogoText: boolean;
  };
  scene: string;
  background: string;
  style: string;
  realismLevel: string;
  lighting: string;
  cameraAngle: string;
  lens: string;
  depthOfField: string;
  aspectRatio: ImageAspectRatio;
  resolution: ImageResolution;
  negativePrompt: string;
}

export interface ComposedPromptResult {
  structuredJson: StructuredImagePromptJson;
  finalPromptText: string;
  orderedReferenceRefs: Array<{
    slot: number;
    role: ReferenceSlotInput["role"];
    ref: string;
  }>;
  warnings: string[];
}

export function composeStructuredImagePrompt(
  input: ComposeImagePromptInput
): ComposedPromptResult {
  const cap = getImageModelCapability(input.model);
  const warnings: string[] = [];

  const structuredJson: StructuredImagePromptJson = {
    character: {
      profileId: input.character?.profileId,
      characterCode: input.character?.characterCode,
      referenceImage: input.character?.referenceImage,
      modelBodyRef: input.character?.modelBodyRef,
      approvedReferenceImages:
        input.character?.useApprovedOutputsAsRef === false
          ? []
          : input.character?.additionalApprovedRefs ?? [],
      identityDescription: input.character?.identityDescription?.trim() ?? "",
      hair: input.character?.hair?.trim() ?? "",
      distinguishingFeatures: input.character?.distinguishingFeatures?.trim() ?? "",
      identityLock: input.character?.identityLock ?? true,
    },
    outfit: {
      referenceImages: input.outfit?.referenceImages ?? [],
      accessories: input.outfit?.accessories ?? [],
      description: input.outfit?.description?.trim() ?? "",
      outfitLock: input.outfit?.outfitLock ?? true,
    },
    pose: {
      referenceImages: input.pose?.referenceImages ?? [],
      description: input.pose?.description?.trim() ?? "",
      cameraAngle: input.pose?.cameraAngle?.trim() || input.cameraAngle,
      isVisualPostureRefOnly: true,
    },
    product: {
      referenceImages: input.product?.referenceImages ?? [],
      name: input.product?.name?.trim() ?? "",
      description: input.product?.description?.trim() ?? "",
      exactColors: input.product?.exactColors?.trim() ?? "",
      exactMaterials: input.product?.exactMaterials?.trim() ?? "",
      preservePackaging: input.product?.preservePackaging ?? true,
      preserveLogoText: input.product?.preserveLogoText ?? true,
    },
    scene: input.scene.trim(),
    background: input.background?.trim() ?? "",
    style: input.style,
    realismLevel: input.realismLevel,
    lighting: input.lighting.trim(),
    cameraAngle: input.cameraAngle.trim(),
    lens: input.lens.trim(),
    depthOfField: input.depthOfField.trim(),
    aspectRatio: input.aspectRatio,
    resolution: input.resolution,
    negativePrompt: input.negativePrompt?.trim() ?? "",
  };

  // Assemble ordered reference list respecting model reference limit
  const orderedReferenceRefs: Array<{
    slot: number;
    role: ReferenceSlotInput["role"];
    ref: string;
  }> = [];

  const pushRef = (role: ReferenceSlotInput["role"], ref?: string) => {
    if (!ref || !ref.trim()) return;
    if (orderedReferenceRefs.length >= cap.maxReferenceImages) {
      warnings.push(
        `Reference limit (${cap.maxReferenceImages}) reached for ${cap.id}; skipped ${role}.`
      );
      return;
    }
    orderedReferenceRefs.push({
      slot: orderedReferenceRefs.length + 1,
      role,
      ref: ref.trim(),
    });
  };

  // Priority order: Primary Face -> Full-Body Styling Model -> Product -> Outfit -> Pose -> Approved Consistency Refs
  pushRef("primary_face", structuredJson.character.referenceImage);
  if (
    structuredJson.character.modelBodyRef &&
    structuredJson.character.modelBodyRef !== structuredJson.character.referenceImage
  ) {
    pushRef("model_body", structuredJson.character.modelBodyRef);
  }
  for (const prodRef of structuredJson.product.referenceImages) {
    pushRef("product", prodRef);
  }
  for (const outfitRef of structuredJson.outfit.referenceImages) {
    pushRef("outfit", outfitRef);
  }
  for (const accRef of structuredJson.outfit.accessories) {
    pushRef("accessory", accRef);
  }
  for (const poseRef of structuredJson.pose.referenceImages) {
    pushRef("pose", poseRef);
  }
  for (const approvedRef of structuredJson.character.approvedReferenceImages.slice(0, 2)) {
    pushRef("character_approved", approvedRef);
  }

  if (orderedReferenceRefs.length > cap.maxHighFidelityRefs) {
    warnings.push(
      `${orderedReferenceRefs.length} references attached; ${cap.id} maintains peak fidelity up to ${cap.maxHighFidelityRefs} references.`
    );
  }

  if (input.manualPromptOverride && input.manualPromptOverride.trim().length > 0) {
    return {
      structuredJson,
      finalPromptText: input.manualPromptOverride.trim(),
      orderedReferenceRefs,
      warnings,
    };
  }

  const slotLines = orderedReferenceRefs.map((entry) => {
    switch (entry.role) {
      case "primary_face":
        return `- [Reference Image #${entry.slot}]: PRIMARY FACIAL IDENTITY. Use this image as the authoritative facial identity reference (facial structure, eyes, nose, jawline, skin tone, hair framing).`;
      case "model_body":
        return `- [Reference Image #${entry.slot}]: MODEL STYLING & PHYSIQUE REFERENCE. Follow body proportions and overall model styling while preserving the primary facial identity.`;
      case "character_approved":
        return `- [Reference Image #${entry.slot}]: APPROVED CHARACTER CONSISTENCY REFERENCE. Reinforces the exact same person across shots without altering the primary face.`;
      case "outfit":
        return `- [Reference Image #${entry.slot}]: OUTFIT DESIGN REFERENCE. Replicate exact garment silhouette, cut, fabric texture, seams, and colors.`;
      case "accessory":
        return `- [Reference Image #${entry.slot}]: ACCESSORY REFERENCE. Match accessory shape, material, and placement accurately.`;
      case "pose":
        return `- [Reference Image #${entry.slot}]: VISUAL POSTURE & COMPOSITION REFERENCE. Follow the body stance, limb placement, and framing visually (treat mannequin/figure strictly as a visual posture guide, not wireframe or skeleton lines).`;
      case "product":
        return `- [Reference Image #${entry.slot}]: COMMERCIAL PRODUCT REFERENCE. Preserve exact physical shape, proportions, packaging, colors, label typography, and brand logo without alteration.`;
      default:
        return `- [Reference Image #${entry.slot}]: Visual reference.`;
    }
  });

  const sections: string[] = [
    `Create a commercial ${structuredJson.style} photograph (${structuredJson.realismLevel} quality) in ${structuredJson.aspectRatio} framing.`,
  ];

  if (slotLines.length > 0) {
    sections.push(`REFERENCE ASSIGNMENTS (DO NOT CROSS-MIX):\n${slotLines.join("\n")}`);
  }

  sections.push(
    [
      "SUBJECT & IDENTITY:",
      structuredJson.character.identityDescription || "Commercial fashion/brand model matching the primary face reference.",
      structuredJson.character.hair ? `Hair: ${structuredJson.character.hair}.` : "",
      structuredJson.character.distinguishingFeatures
        ? `Distinguishing traits: ${structuredJson.character.distinguishingFeatures}.`
        : "",
      structuredJson.character.identityLock
        ? "IDENTITY LOCK ACTIVE: Maintain consistent facial features and identity from the primary face reference."
        : "",
    ]
      .filter(Boolean)
      .join(" ")
  );

  if (
    structuredJson.outfit.description ||
    structuredJson.outfit.referenceImages.length > 0
  ) {
    sections.push(
      [
        "WARDROBE & STYLING:",
        structuredJson.outfit.description || "Wear the exact outfit shown in the outfit reference image(s).",
        structuredJson.outfit.outfitLock
          ? "OUTFIT LOCK ACTIVE: Do not invent alternative clothing, patterns, or swap garments."
          : "",
      ]
        .filter(Boolean)
        .join(" ")
    );
  }

  if (structuredJson.pose.description || structuredJson.pose.referenceImages.length > 0) {
    sections.push(
      `POSE & CAMERA COMPOSITION: ${
        structuredJson.pose.description ||
        "Adopt the natural human posture and framing from the visual pose reference."
      } Camera angle: ${structuredJson.pose.cameraAngle}.`
    );
  }

  if (
    structuredJson.product.name ||
    structuredJson.product.description ||
    structuredJson.product.referenceImages.length > 0
  ) {
    sections.push(
      [
        "PRODUCT INTEGRITY (STRICT COMMERCIAL FIDELITY):",
        structuredJson.product.name ? `Product: ${structuredJson.product.name}.` : "",
        structuredJson.product.description,
        structuredJson.product.exactColors
          ? `Exact colors: ${structuredJson.product.exactColors}.`
          : "",
        structuredJson.product.exactMaterials
          ? `Exact materials: ${structuredJson.product.exactMaterials}.`
          : "",
        structuredJson.product.preservePackaging
          ? "Keep exact product packaging, silhouette, and proportions unchanged."
          : "",
        structuredJson.product.preserveLogoText
          ? "Keep existing brand logo and packaging text crisp and legible; NEVER invent extra logos, brand names, or watermarks not present in the original product image."
          : "",
      ]
        .filter(Boolean)
        .join(" ")
    );
  }

  sections.push(
    [
      "SCENE & PHOTOGRAPHY:",
      structuredJson.scene ? `Setting: ${structuredJson.scene}.` : "",
      structuredJson.background ? `Background: ${structuredJson.background}.` : "",
      structuredJson.lighting ? `Lighting: ${structuredJson.lighting}.` : "",
      structuredJson.lens ? `Lens & Camera: ${structuredJson.lens}.` : "",
      structuredJson.depthOfField ? `Depth of field: ${structuredJson.depthOfField}.` : "",
    ]
      .filter(Boolean)
      .join(" ")
  );

  sections.push(
    "CRITICAL GUARDRAILS: Never mix facial identity, outfit details, or product branding between unrelated references. Do not fabricate unrequested logos, watermarks, or random text. Whenever any fine detail is uncertain, prioritize faithful preservation of the provided reference image(s) over inventing new details."
  );

  if (structuredJson.negativePrompt) {
    sections.push(`AVOID: ${structuredJson.negativePrompt}.`);
  }

  return {
    structuredJson,
    finalPromptText: sections.join("\n\n"),
    orderedReferenceRefs,
    warnings,
  };
}

export function composeCharacterSeriesPrompts(
  baseInput: ComposeImagePromptInput,
  variants: Array<{
    poseRef?: string;
    poseDescription?: string;
    cameraAngle?: string;
    scene?: string;
  }>
): ComposedPromptResult[] {
  return variants.map((v) =>
    composeStructuredImagePrompt({
      ...baseInput,
      character: baseInput.character
        ? { ...baseInput.character, identityLock: true }
        : undefined,
      outfit: baseInput.outfit
        ? { ...baseInput.outfit, outfitLock: true }
        : undefined,
      pose: {
        referenceImages: v.poseRef ? [v.poseRef] : baseInput.pose?.referenceImages ?? [],
        description: v.poseDescription ?? baseInput.pose?.description,
        cameraAngle: v.cameraAngle ?? baseInput.cameraAngle,
      },
      cameraAngle: v.cameraAngle ?? baseInput.cameraAngle,
      scene: v.scene ?? baseInput.scene,
    })
  );
}
