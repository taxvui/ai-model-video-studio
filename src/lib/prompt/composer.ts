import type {
  ImageAspectRatio,
  ImageResolution,
} from "@/lib/capabilities/matrix";
import {
  normalizePoseAngleKey,
  parseAtlasReference,
} from "@/lib/media/atlas-urls";
import { getImageModelCapability } from "@/lib/capabilities/matrix";

export interface ReferenceSlotInput {
  slotIndex: number;
  role:
    | "pose"
    | "primary_face"
    | "model_body"
    | "outfit"
    | "accessory"
    | "product"
    | "character_approved";
  sourceType: "atlas" | "user_asset";
  id: string;
  label: string;
  storageKey?: string;
  remoteUrl?: string;
}

export interface OrderedReferenceEntry {
  slot: number;
  role: ReferenceSlotInput["role"];
  ref: string;
  inlineInstruction: string;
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
    poseLock?: boolean;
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
  cameraAngle?: string;
  lens?: string;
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
    resolvedAngleKey: string;
    cameraAngle: string;
    framingDirective: string;
    poseLock: boolean;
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
  orderedReferenceRefs: OrderedReferenceEntry[];
  warnings: string[];
}

const GENERIC_DEFAULT_CAMERA_PATTERNS = [
  /^match_pose_reference$/i,
  /^auto$/i,
  /^eye-level medium three-quarter shot$/i,
  /^eye-level medium shot$/i,
];

const GENERIC_DEFAULT_LENS_PATTERNS = [
  /^auto_by_pose$/i,
  /^match_pose_perspective$/i,
  /^auto$/i,
  /^85mm f\/2\.0 portrait prime$/i,
];

export function describePoseAngleGeometry(angleKey?: string | null): {
  angleKey: string;
  cameraDirective: string;
  recommendedLens: string;
} {
  const norm = normalizePoseAngleKey(angleKey) ?? "front";
  switch (norm) {
    case "high":
      return {
        angleKey: "high",
        cameraDirective:
          "HIGH-ANGLE OVERHEAD CAMERA VIEWPOINT (elevated camera positioned high above the subject tilting sharply downward, reproducing the exact top-down perspective compression, head-to-body foreshortening, and floor projection of the pose reference — DO NOT flatten or lower the camera to eye-level)",
        recommendedLens: "35mm full-frame prime lens (natural overhead perspective)",
      };
    case "low":
      return {
        angleKey: "low",
        cameraDirective:
          "LOW-ANGLE UPWARD CAMERA VIEWPOINT (camera positioned low near floor level tilting upward toward the subject, reproducing the exact upward perspective and elongated lower-body foreshortening of the pose reference — DO NOT raise the camera to eye-level)",
        recommendedLens: "35mm full-frame prime lens (natural low-angle perspective)",
      };
    case "side":
      return {
        angleKey: "side",
        cameraDirective:
          "STRICT 90-DEGREE LATERAL SIDE-PROFILE VIEWPOINT (camera positioned directly at the side of the subject at 90° azimuth, matching the exact lateral profile silhouette, torso orientation, and limb alignment of the pose reference — DO NOT rotate the subject or camera back toward the front)",
        recommendedLens: "50mm standard full-frame prime lens",
      };
    case "diagonal":
      return {
        angleKey: "diagonal",
        cameraDirective:
          "THREE-QUARTER OBLIQUE DIAGONAL VIEWPOINT (~45° camera azimuth relative to the subject, matching the exact oblique shoulder/hip angle, head turn, and depth foreshortening shown in the diagonal pose reference)",
        recommendedLens: "50mm standard full-frame prime lens",
      };
    case "front":
    default:
      return {
        angleKey: norm,
        cameraDirective:
          "DIRECT FRONTAL CAMERA VIEWPOINT (0° frontal azimuth facing the subject straight-on at the exact camera height and distance depicted in the pose reference)",
        recommendedLens: "50mm standard full-frame prime lens",
      };
  }
}

export function inferPoseFramingDirective(poseRef?: string): {
  isFullBody: boolean;
  framingDirective: string;
} {
  if (!poseRef) {
    return {
      isFullBody: false,
      framingDirective: "Match subject framing and crop naturally to the scene.",
    };
  }
  const { atlasId } = parseAtlasReference(poseRef);
  const lower = atlasId.toLowerCase();
  if (lower.includes("pose:full_") || lower.includes("pair60_")) {
    return {
      isFullBody: true,
      framingDirective:
        "FULL-BODY HEAD-TO-TOE FRAMING: Keep the entire human figure completely visible inside the frame from above the crown of the head / raised hands all the way down to both ankles, feet, and floor contact, matching the scale and margins of the pose reference. NEVER crop at the waist, hips, thighs, or knees.",
    };
  }
  if (lower.includes("pose:half_")) {
    return {
      isFullBody: false,
      framingDirective:
        "UPPER/MEDIUM-BODY FRAMING: Match the exact torso/hip crop boundary and subject scale of the pose reference.",
    };
  }
  return {
    isFullBody: true,
    framingDirective:
      "STRICT REFERENCE FRAMING: Match the exact head-to-foot crop boundaries, subject scale, and negative space margins shown in the pose reference image.",
  };
}

function buildInlineSlotInstruction(
  slot: number,
  role: ReferenceSlotInput["role"],
  hasPoseBlueprint: boolean,
  framingDirective: string,
  cameraDirective: string
): string {
  switch (role) {
    case "pose":
      return [
        `[Reference Image #${slot} — MASTER POSE, BODY GEOMETRY & CAMERA ANGLE BLUEPRINT (HIGHEST SPATIAL PRIORITY)]:`,
        "Use this figure/mannequin image strictly as the exact 3D structural skeleton, body posture, and camera viewpoint blueprint.",
        `1. CAMERA & PERSPECTIVE: ${cameraDirective}.`,
        `2. FRAMING & SCALE: ${framingDirective}`,
        "3. ANATOMICAL LOCK: Replicate the exact head tilt and face rotation (follow the head center-line crosshairs if drawn), neck angle, shoulder tilt, spine arch, hip contrapposto, left/right arm bends, wrist/hand placement, leg stance, knee bend, and foot/tiptoe position.",
        "4. REAL HUMAN CONVERSION: Replace the blank line-art/mannequin body completely with photorealistic human anatomy, real skin, real facial features, and real fabric clothing — NEVER render mannequin ball-joints, construction lines, crosshairs, or wireframe contours.",
      ].join(" ");
    case "primary_face":
      return hasPoseBlueprint
        ? `[Reference Image #${slot} — FACIAL IDENTITY SOURCE ONLY (DO NOT COPY ITS CLOSE-UP FRAMING OR EYE-LEVEL CAMERA)]: Transfer ONLY this person's facial identity (eye shape, nose, lips, jawline, skin tone, and hair style/color) onto the head of the subject. COMPLETELY IGNORE this portrait's tight head-and-shoulders crop, straight-on eye-level camera, and neutral posture — rotate, tilt, and scale the face naturally to match the head orientation and camera elevation of Reference Image #1 (Pose Blueprint).`
        : `[Reference Image #${slot} — PRIMARY FACIAL IDENTITY]: Use this image as the authoritative facial identity reference (facial structure, eyes, nose, jawline, skin tone, hair style/color).`;
    case "model_body":
      return hasPoseBlueprint
        ? `[Reference Image #${slot} — BODY PROPORTIONS & STYLING VIBE ONLY]: Match overall physique proportions and model styling vibe while keeping the exact facial identity and locking 100% of the posture and camera angle to Reference Image #1 (Pose Blueprint).`
        : `[Reference Image #${slot} — MODEL STYLING & PHYSIQUE REFERENCE]: Follow body proportions and model styling accurately.`;
    case "outfit":
      return hasPoseBlueprint
        ? `[Reference Image #${slot} — WARDROBE GARMENTS & ACCESSORIES SOURCE ONLY (DO NOT COPY ITS RIGID FRONT-STANDING POSTURE)]: Dress the subject in these exact clothing items, fabric textures, colors, footwear, and accessories. COMPLETELY IGNORE the straight front-facing invisible-mannequin stance of this garment photo — bend, drape, fold, and perspective-rotate the garments naturally onto the exact body posture and camera angle of Reference Image #1 (Pose Blueprint).`
        : `[Reference Image #${slot} — OUTFIT DESIGN REFERENCE]: Replicate exact garment silhouette, cut, fabric texture, seams, footwear, and colors.`;
    case "accessory":
      return `[Reference Image #${slot} — ACCESSORY REFERENCE]: Match exact accessory shape, material, color, and natural placement on the posed subject.`;
    case "product":
      return `[Reference Image #${slot} — COMMERCIAL PRODUCT FIDELITY REFERENCE]: Preserve exact physical shape, proportions, packaging, colors, label typography, and brand logo without alteration, positioned naturally in the subject's active hand or interaction point.`;
    case "character_approved":
      return hasPoseBlueprint
        ? `[Reference Image #${slot} — SECONDARY IDENTITY REINFORCEMENT ONLY]: Reinforces the same person's identity consistency. DO NOT copy the pose, background, or camera angle from this previous shot — obey Reference Image #1 for pose and camera.`
        : `[Reference Image #${slot} — APPROVED CHARACTER CONSISTENCY REFERENCE]: Reinforces the exact same person across shots.`;
    default:
      return `[Reference Image #${slot}]: Visual reference.`;
  }
}

export function composeStructuredImagePrompt(
  input: ComposeImagePromptInput
): ComposedPromptResult {
  const cap = getImageModelCapability(input.model);
  const warnings: string[] = [];

  const poseRefs = input.pose?.referenceImages ?? [];
  const primaryPoseRef = poseRefs[0];
  const hasPoseRef = poseRefs.length > 0;
  const poseLock = input.pose?.poseLock ?? true;

  // Extract explicit @angle from poseRef first, then pose.cameraAngle
  const parsedPrimaryPose = primaryPoseRef
    ? parseAtlasReference(primaryPoseRef)
    : undefined;
  const rawPoseAngleToken =
    parsedPrimaryPose?.angle ||
    input.pose?.cameraAngle?.split("/")[0]?.trim() ||
    undefined;

  const angleGeo = describePoseAngleGeometry(rawPoseAngleToken);
  const framingInfo = inferPoseFramingDirective(primaryPoseRef);

  const rawUserCamera = input.cameraAngle?.trim() ?? "";
  const isGenericCamera =
    !rawUserCamera ||
    GENERIC_DEFAULT_CAMERA_PATTERNS.some((rx) => rx.test(rawUserCamera));

  const effectiveCameraAngle = hasPoseRef
    ? isGenericCamera || poseLock
      ? angleGeo.cameraDirective
      : `${angleGeo.cameraDirective}. Additional framing note: ${rawUserCamera}`
    : isGenericCamera
      ? "Eye-level commercial medium-full shot"
      : rawUserCamera;

  const rawUserLens = input.lens?.trim() ?? "";
  const isGenericLens =
    !rawUserLens ||
    GENERIC_DEFAULT_LENS_PATTERNS.some((rx) => rx.test(rawUserLens));

  const effectiveLens = hasPoseRef
    ? isGenericLens || (framingInfo.isFullBody && /85mm/i.test(rawUserLens))
      ? framingInfo.isFullBody
        ? "35mm–50mm full-frame prime lens (full-body perspective without telephoto cropping)"
        : angleGeo.recommendedLens
      : rawUserLens
    : isGenericLens
      ? "50mm f/2.0 standard commercial prime"
      : rawUserLens;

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
      referenceImages: poseRefs,
      description: input.pose?.description?.trim() ?? "",
      resolvedAngleKey: angleGeo.angleKey,
      cameraAngle: effectiveCameraAngle,
      framingDirective: framingInfo.framingDirective,
      poseLock,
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
    cameraAngle: effectiveCameraAngle,
    lens: effectiveLens,
    depthOfField: input.depthOfField.trim(),
    aspectRatio: input.aspectRatio,
    resolution: input.resolution,
    negativePrompt: input.negativePrompt?.trim() ?? "",
  };

  // Assemble ordered reference list respecting model reference limit.
  // CRITICAL: When a Pose reference is present, place POSE FIRST (Slot #1) so Nano Banana
  // anchors canvas framing, 3D camera elevation/azimuth, and limb geometry to the Pose Blueprint
  // rather than to the close-up front face portrait or straight-standing ghost-mannequin outfit!
  const orderedReferenceRefs: OrderedReferenceEntry[] = [];

  const pushRef = (role: ReferenceSlotInput["role"], ref?: string) => {
    if (!ref || !ref.trim()) return;
    if (orderedReferenceRefs.length >= cap.maxReferenceImages) {
      warnings.push(
        `Reference limit (${cap.maxReferenceImages}) reached for ${cap.id}; skipped ${role}.`
      );
      return;
    }
    const slot = orderedReferenceRefs.length + 1;
    orderedReferenceRefs.push({
      slot,
      role,
      ref: ref.trim(),
      inlineInstruction: buildInlineSlotInstruction(
        slot,
        role,
        hasPoseRef,
        framingInfo.framingDirective,
        angleGeo.cameraDirective
      ),
    });
  };

  for (const poseRef of structuredJson.pose.referenceImages) {
    pushRef("pose", poseRef);
  }
  pushRef("primary_face", structuredJson.character.referenceImage);
  if (
    structuredJson.character.modelBodyRef &&
    structuredJson.character.modelBodyRef !== structuredJson.character.referenceImage
  ) {
    pushRef("model_body", structuredJson.character.modelBodyRef);
  }
  for (const outfitRef of structuredJson.outfit.referenceImages) {
    pushRef("outfit", outfitRef);
  }
  for (const accRef of structuredJson.outfit.accessories) {
    pushRef("accessory", accRef);
  }
  for (const prodRef of structuredJson.product.referenceImages) {
    pushRef("product", prodRef);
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

  const slotSummaryLines = orderedReferenceRefs.map(
    (entry) => `- ${entry.inlineInstruction}`
  );

  const shotFramingLead = hasPoseRef
    ? framingInfo.isFullBody
      ? "full-body head-to-toe"
      : "pose-matched"
    : "commercial";

  const sections: string[] = [
    `Create a ${structuredJson.realismLevel} ${structuredJson.style} ${shotFramingLead} photograph in ${structuredJson.aspectRatio} aspect ratio.`,
  ];

  if (hasPoseRef) {
    sections.push(
      [
        "1. STRICT POSE, FRAMING & CAMERA ANGLE EXECUTION (TOP PRIORITY):",
        `Camera Viewpoint: ${structuredJson.pose.cameraAngle}.`,
        `Framing Rule: ${structuredJson.pose.framingDirective}`,
        structuredJson.pose.description
          ? `Exact Body Action & Posture: ${structuredJson.pose.description}.`
          : "Exact Body Action & Posture: Reproduce every joint angle, limb position, torso twist, hip tilt, head inclination, and foot stance from Reference Image #1.",
        structuredJson.pose.poseLock
          ? "POSE & CAMERA LOCK ACTIVE: Do NOT revert to a default straight front-standing pose or an eye-level close-up portrait. The camera height, camera tilt, subject rotation, and full limb geometry MUST match Reference Image #1."
          : "",
      ]
        .filter(Boolean)
        .join(" ")
    );
  } else if (structuredJson.pose.description) {
    sections.push(
      `1. POSE & CAMERA COMPOSITION: ${structuredJson.pose.description}. Camera angle: ${structuredJson.cameraAngle}.`
    );
  }

  if (slotSummaryLines.length > 0) {
    sections.push(`2. MULTIMODAL REFERENCE BINDING (DO NOT CROSS-MIX ROLES):\n${slotSummaryLines.join("\n")}`);
  }

  sections.push(
    [
      "3. SUBJECT & FACIAL IDENTITY:",
      structuredJson.character.identityDescription ||
        "Photorealistic human model matching the facial identity reference.",
      structuredJson.character.hair ? `Hair: ${structuredJson.character.hair}.` : "",
      structuredJson.character.distinguishingFeatures
        ? `Distinguishing traits: ${structuredJson.character.distinguishingFeatures}.`
        : "",
      structuredJson.character.identityLock
        ? "IDENTITY LOCK ACTIVE: Preserve the exact person's facial structure, eyes, nose, lips, skin tone, and hair while turning/tilting their head naturally to match the required pose and camera angle."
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
        "4. WARDROBE & NATURAL GARMENT DRAPING:",
        structuredJson.outfit.description ||
          "Dress the model in the exact outfit, footwear, and accessories shown in the outfit reference image(s).",
        "Adapt fabric folds, hem drape, sleeves, and footwear perspective naturally to the model's posed limbs and camera viewpoint.",
        structuredJson.outfit.outfitLock
          ? "OUTFIT LOCK ACTIVE: Keep the exact garment design, colors, and materials without inventing different clothes."
          : "",
      ]
        .filter(Boolean)
        .join(" ")
    );
  }

  if (
    structuredJson.product.name ||
    structuredJson.product.description ||
    structuredJson.product.referenceImages.length > 0
  ) {
    sections.push(
      [
        "5. PRODUCT INTEGRITY (STRICT COMMERCIAL FIDELITY):",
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
      "6. SCENE, LIGHTING & OPTICS:",
      structuredJson.scene ? `Setting: ${structuredJson.scene}.` : "",
      structuredJson.background ? `Background: ${structuredJson.background}.` : "",
      structuredJson.lighting ? `Lighting: ${structuredJson.lighting}.` : "",
      `Lens & Perspective: ${structuredJson.lens} aligned with the camera angle.`,
      structuredJson.depthOfField ? `Depth of field: ${structuredJson.depthOfField}.` : "",
    ]
      .filter(Boolean)
      .join(" ")
  );

  sections.push(
    "CRITICAL GUARDRAILS: Never render mannequin joints, sketch lines, or headless ghost-mannequin artifacts. Never let a close-up face reference override a full-body or angled pose reference. Do not fabricate unrequested logos, watermarks, or random text."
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
  return variants.map((v) => {
    const nextPoseRefs = v.poseRef
      ? [v.poseRef]
      : baseInput.pose?.referenceImages ?? [];
    const parsedAngle = v.poseRef ? parseAtlasReference(v.poseRef).angle : undefined;
    const explicitVariantCamera = v.cameraAngle ?? parsedAngle;

    return composeStructuredImagePrompt({
      ...baseInput,
      character: baseInput.character
        ? { ...baseInput.character, identityLock: true }
        : undefined,
      outfit: baseInput.outfit
        ? { ...baseInput.outfit, outfitLock: true }
        : undefined,
      pose: {
        referenceImages: nextPoseRefs,
        description: v.poseDescription ?? baseInput.pose?.description,
        cameraAngle: explicitVariantCamera ?? baseInput.pose?.cameraAngle,
        poseLock: baseInput.pose?.poseLock ?? true,
      },
      cameraAngle: explicitVariantCamera ?? baseInput.cameraAngle,
      scene: v.scene ?? baseInput.scene,
    });
  });
}
