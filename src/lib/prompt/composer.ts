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

const GENERIC_SHALLOW_DOF_PATTERNS = [
  /^shallow natural optical bokeh$/i,
  /^shallow natural bokeh$/i,
  /^shallow bokeh$/i,
  /^auto$/i,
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
        recommendedLens:
          "35mm medium-format f/8 commercial studio prime lens (edge-to-edge tack-sharp overhead focus)",
      };
    case "low":
      return {
        angleKey: "low",
        cameraDirective:
          "LOW-ANGLE UPWARD CAMERA VIEWPOINT (camera positioned low near floor level tilting upward toward the subject, reproducing the exact upward perspective and elongated lower-body foreshortening of the pose reference — DO NOT raise the camera to eye-level)",
        recommendedLens:
          "35mm medium-format f/8 commercial studio prime lens (edge-to-edge tack-sharp low-angle focus)",
      };
    case "side":
      return {
        angleKey: "side",
        cameraDirective:
          "STRICT 90-DEGREE LATERAL SIDE-PROFILE VIEWPOINT (camera positioned directly at the side of the subject at 90° azimuth at waist/hip fashion camera height ~1.0m with a level horizontal optical axis, matching the exact lateral profile silhouette, torso orientation, and limb alignment of the pose reference without downward leg foreshortening — DO NOT rotate the subject or camera back toward the front)",
        recommendedLens:
          "50mm medium-format f/8 commercial studio prime lens (edge-to-edge tack-sharp subject focus)",
      };
    case "diagonal":
      return {
        angleKey: "diagonal",
        cameraDirective:
          "THREE-QUARTER OBLIQUE DIAGONAL VIEWPOINT (~45° camera azimuth relative to the subject at waist/hip fashion camera height ~1.0m with a level horizontal optical axis, matching the exact oblique shoulder/hip angle, head turn, and depth perspective shown in the diagonal pose reference without downward leg compression)",
        recommendedLens:
          "50mm medium-format f/8 commercial studio prime lens (edge-to-edge tack-sharp subject focus)",
      };
    case "front":
    default:
      return {
        angleKey: norm,
        cameraDirective:
          "DIRECT FRONTAL CAMERA VIEWPOINT (0° frontal azimuth facing the subject straight-on from waist/hip fashion camera height ~1.0m with a level horizontal optical axis so full leg length is preserved without downward foreshortening)",
        recommendedLens:
          "50mm medium-format f/8 commercial studio prime lens (edge-to-edge tack-sharp subject focus)",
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
        "FULL-BODY HEAD-TO-TOE FRAMING: Keep the entire tall human figure completely visible inside the frame from above the crown of the head / raised hands all the way down to both ankles, feet, and floor contact with balanced vertical breathing room. NEVER crop at the waist, hips, thighs, or knees, and DO NOT copy the squat doll head-to-body ratio of the drawing mannequin.",
    };
  }
  if (lower.includes("pose:half_") || lower.includes("pose:upper")) {
    return {
      isFullBody: false,
      framingDirective:
        "UPPER/MEDIUM-BODY FRAMING: Match the exact torso/hip crop boundary of the pose reference while maintaining slender adult fashion-model head-to-shoulder and torso proportions.",
    };
  }
  return {
    isFullBody: true,
    framingDirective:
      "STRICT FULL-LENGTH FASHION FRAMING: Keep the complete head-to-toe figure inside the frame with natural headroom and floor margin while upgrading stature to a tall 7.5–8-heads-tall adult fashion model.",
  };
}

function buildInlineSlotInstruction(
  slot: number,
  role: ReferenceSlotInput["role"],
  hasPoseBlueprint: boolean,
  framingDirective: string,
  cameraDirective: string,
  hasDedicatedOutfitRef: boolean
): string {
  switch (role) {
    case "pose":
      return [
        `[Reference Image #${slot} — MASTER POSE, BODY GEOMETRY & CAMERA ANGLE BLUEPRINT (SPATIAL SKELETON ONLY)]:`,
        "Use this figure/mannequin image ONLY for 3D joint angles, body posture, and camera viewpoint.",
        `1. CAMERA & PERSPECTIVE: ${cameraDirective}.`,
        `2. FRAMING & SCALE: ${framingDirective}`,
        "3. JOINT ANGLE LOCK: Replicate the exact head tilt and face rotation (follow head center-line crosshairs if drawn), neck angle, shoulder tilt, spine arch, hip contrapposto, left/right arm bends, wrist/hand placement, leg stance, knee bend, and foot placement.",
        "4. TALL FASHION MODEL PROPORTION UPGRADE (CRITICAL ANTI-SHORT RULE): This 2D/3D drawing mannequin uses stylized comic/doll proportions (~6 heads tall with an oversized oval head and shortened lower legs/calves). DO NOT copy the mannequin's squat head-to-body ratio or short shins! Render a tall, slender adult runway/editorial fashion model (172–178 cm stature, classic 7.5 to 8 heads tall, small proportional head relative to shoulder width, graceful neck, and long, slender, naturally elongated thighs and lower legs/calves).",
        "5. ZERO APPEARANCE LEAKAGE: Replace the blank mannequin completely with photorealistic human skin, the exact face from the Facial Identity Reference, and the exact clothing from the Outfit Reference — NEVER render mannequin joints, lines, or blank face.",
      ].join(" ");
    case "primary_face":
      return [
        `[Reference Image #${slot} — AUTHORITATIVE 1:1 FACIAL IDENTITY LOCK (DO NOT ALTER FACE; IGNORE ANY CLOTHING IN THIS PORTRAIT)]:`,
        "1. STRICT BIOMETRIC FACE CLONE: Preserve 100% of this exact person's facial identity — exact face & skull shape, forehead/hairline, eyebrow shape, eye geometry & eyelid crease, iris color, nose bridge & tip, philtrum, lip shape & fullness, cheekbones, jawline, chin, skin tone/undertone, and hairstyle/hair color.",
        "2. DO NOT MODIFY OR GENERICIZE FACE: Never substitute a different person, never average with any other image, and never alter facial features.",
        hasDedicatedOutfitRef
          ? "3. DISCARD PORTRAIT CLOTHING: Completely ignore and remove any shirt, collar, neckline, or garment visible below the neck in this portrait — dress the body EXCLUSIVELY in the Outfit Reference."
          : "",
        hasPoseBlueprint
          ? "4. IGNORE PORTRAIT CROP/CAMERA: Ignore this portrait's tight head-and-shoulders crop and straight-on camera — rotate and place this exact head naturally onto the body posture and camera angle of Reference Image #1 (Pose Blueprint)."
          : "",
        "5. HEAD-TO-BODY SCALE CALIBRATION (ANTI-OVERSIZED-HEAD RULE): Because this reference is a tight macro headshot, scale the head down proportionally on the body to a realistic tall fashion-model 1:7.5 to 1:8 head-to-total-height ratio — NEVER render a large head that makes the model look short or petite.",
      ]
        .filter(Boolean)
        .join(" ");
    case "model_body":
      return [
        `[Reference Image #${slot} — MODEL PHYSIQUE${hasDedicatedOutfitRef ? " ONLY (COMPLETELY IGNORE CLOTHING IN THIS PHOTO)" : " & APPEARANCE"}]:`,
        "Use for slender tall adult fashion-model physique proportions (172–178 cm stature, 7.5–8 heads tall, long proportional legs).",
        hasDedicatedOutfitRef
          ? "CRITICAL: COMPLETELY IGNORE AND DISCARD all clothing/garments worn in this image — dress the subject 100% in the Outfit Reference."
          : "Do NOT override the primary Facial Identity Reference if one is provided.",
      ].join(" ");
    case "outfit":
      return [
        `[Reference Image #${slot} — AUTHORITATIVE 1:1 OUTFIT & GARMENT BLUEPRINT (EXACT DESIGN CLONE — ZERO REDESIGN; IGNORE ANY FACE IN THIS PHOTO)]:`,
        "1. STRICT 1:1 GARMENT REPRODUCTION: Dress the model in this EXACT outfit with zero creative alteration. Replicate 100% of the garment cut, silhouette, neckline/collar shape, shoulder/sleeve construction, bodice structure, waist seam, skirt/trouser cut and pleat/hem style, fabric weave/sheen/translucency, exact color hues, print/pattern placement, lace/embroidery/ribbons/buttons/zippers/straps, hosiery/socks, and footwear.",
        "2. NO DESIGN CHANGES ALLOWED: Do NOT redesign, simplify, modernize, swap fabrics, change colors, add unrequested jackets/belts/accessories, or omit details shown in this outfit reference.",
        "3. STRICT FACE & HEAD EXCLUSION: If a human model, face, head, or hair appears wearing the clothes in this outfit photo, COMPLETELY IGNORE AND DISCARD that person's face, head, and hair — keep 100% of the face and hair from the Facial Identity Reference!",
        hasPoseBlueprint
          ? "4. NATURAL POSE DRAPING ONLY: Ignore the static standing posture of this outfit photo — deform, fold, and perspective-rotate these exact garments naturally onto the 3D limb posture and camera angle of Reference Image #1 (Pose Blueprint)."
          : "",
        "5. GHOST-MANNEQUIN & FLAT-LAY VERTICAL DECOMPRESSION (CRITICAL ANTI-SHORT-LEGS RULE): E-commerce ghost-mannequin and flat-lay outfit cards (e.g., floating hat + top + mini-skirt + knee-high socks + shoes) artificially compress vertical spacing between the skirt/shorts hem, socks, and shoes so all items fit compactly in one product card (~5-head height). NEVER copy that compressed vertical gap! Fit these exact garments onto a tall 175 cm (7.5–8 heads tall) slender fashion model with full, naturally elongated adult thighs and lower legs.",
      ]
        .filter(Boolean)
        .join(" ");
    case "accessory":
      return `[Reference Image #${slot} — EXACT ACCESSORY BLUEPRINT]: Replicate 100% of this accessory's exact shape, hardware, material, color, and natural placement without redesigning it. Ignore any human face if visible.`;
    case "product":
      return `[Reference Image #${slot} — COMMERCIAL PRODUCT FIDELITY LOCK]: Preserve exact physical shape, proportions, packaging, colors, label typography, and brand logo 1:1 without alteration.`;
    case "character_approved":
      return [
        `[Reference Image #${slot} — SECONDARY FACIAL IDENTITY REINFORCEMENT ONLY]:`,
        "Reinforces the exact same person's facial identity from an approved Character Profile shot.",
        hasDedicatedOutfitRef
          ? "CRITICAL: COMPLETELY IGNORE any outfit/clothing worn in this previous shot — dress the subject 100% in the Outfit Reference."
          : "",
        hasPoseBlueprint
          ? "Ignore the pose, framing, background, and camera angle from this previous shot."
          : "",
      ]
        .filter(Boolean)
        .join(" ");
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
      ? "Waist-level full-length commercial fashion shot (level horizontal optical axis ~1.0m camera height, elongated natural leg perspective without downward foreshortening)"
      : rawUserCamera;

  const rawUserLens = input.lens?.trim() ?? "";
  const isGenericLens =
    !rawUserLens ||
    GENERIC_DEFAULT_LENS_PATTERNS.some((rx) => rx.test(rawUserLens));

  const effectiveLens = hasPoseRef
    ? isGenericLens || (framingInfo.isFullBody && /85mm/i.test(rawUserLens))
      ? framingInfo.isFullBody
        ? "35mm–50mm medium-format f/8 commercial studio prime lens (edge-to-edge tack-sharp full-body focus without telephoto cropping)"
        : angleGeo.recommendedLens
      : rawUserLens
    : isGenericLens
      ? "50mm medium-format f/8 commercial studio prime lens (edge-to-edge tack-sharp subject focus)"
      : rawUserLens;

  const rawUserDof = input.depthOfField?.trim() ?? "";
  const effectiveDepthOfField =
    !rawUserDof || GENERIC_SHALLOW_DOF_PATTERNS.some((rx) => rx.test(rawUserDof))
      ? "deep f/5.6–f/8 tack-sharp commercial focus across 100% of the subject's face, eyes, hair strands, hands, outfit fabric weave, and shoes, with clean subtle background separation (NEVER blur any part of the model or clothing)"
      : rawUserDof;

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
    depthOfField: effectiveDepthOfField,
    aspectRatio: input.aspectRatio,
    resolution: input.resolution,
    negativePrompt: input.negativePrompt?.trim() ?? "",
  };

  // Assemble ordered reference list respecting model reference limit.
  // CRITICAL: When a Pose reference is present, place POSE FIRST (Slot #1) so Nano Banana
  // anchors canvas framing, 3D camera elevation/azimuth, and limb geometry to the Pose Blueprint
  // rather than to the close-up front face portrait or straight-standing ghost-mannequin outfit!
  const orderedReferenceRefs: OrderedReferenceEntry[] = [];
  const hasDedicatedOutfitRef = structuredJson.outfit.referenceImages.length > 0;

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
        angleGeo.cameraDirective,
        hasDedicatedOutfitRef
      ),
    });
  };

  if (cap.maxReferenceImages === 1 && structuredJson.character.referenceImage) {
    pushRef("primary_face", structuredJson.character.referenceImage);
    for (const poseRef of structuredJson.pose.referenceImages) {
      pushRef("pose", poseRef);
    }
  } else {
    for (const poseRef of structuredJson.pose.referenceImages) {
      pushRef("pose", poseRef);
    }
    pushRef("primary_face", structuredJson.character.referenceImage);
  }

  // CRITICAL ANTI-CONTAMINATION GUARD:
  // Atlas "model" items (Portrait Atlas `sec=styling`) depict DIFFERENT people wearing DIFFERENT outfits.
  // When `primary_face` is present, sending `atlas:model:*` or any `modelBodyRef` alongside a dedicated `outfit`
  // cross-contaminates both the face and garment design!
  // Only include `model_body` when NO `primary_face` was chosen, OR when it comes from a CharacterProfile with no outfit conflict.
  const hasPrimaryFace = Boolean(structuredJson.character.referenceImage?.trim());
  const modelBodyIsAtlasStyling = Boolean(
    structuredJson.character.modelBodyRef?.startsWith("atlas:model:")
  );
  const shouldIncludeModelBody =
    Boolean(structuredJson.character.modelBodyRef) &&
    structuredJson.character.modelBodyRef !== structuredJson.character.referenceImage &&
    (!hasPrimaryFace ||
      (!modelBodyIsAtlasStyling &&
        (!structuredJson.character.identityLock || Boolean(structuredJson.character.profileId)) &&
        !hasDedicatedOutfitRef));

  if (shouldIncludeModelBody) {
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
    `Create a ${structuredJson.realismLevel} ${structuredJson.style} ${shotFramingLead} fashion photograph in ${structuredJson.aspectRatio} aspect ratio featuring a tall, slender adult fashion model (172–178 cm stature, classic 7.5-to-8-heads-tall editorial proportions, refined small head-to-shoulder scale, and long graceful legs).`,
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

  const faceSlots = orderedReferenceRefs
    .filter((r) => r.role === "primary_face")
    .map((r) => `#${r.slot}`);
  const outfitSlots = orderedReferenceRefs
    .filter((r) => r.role === "outfit")
    .map((r) => `#${r.slot}`);

  sections.push(
    [
      `3. STRICT 1:1 FACIAL IDENTITY LOCK${faceSlots.length ? ` (SOURCE: Reference Image ${faceSlots.join(", ")})` : ""}:`,
      structuredJson.character.identityDescription ||
        "Photorealistic human model whose face is an exact 1:1 match to the Facial Identity Reference.",
      structuredJson.character.hair ? `Hair: ${structuredJson.character.hair}.` : "",
      structuredJson.character.distinguishingFeatures
        ? `Distinguishing traits: ${structuredJson.character.distinguishingFeatures}.`
        : "",
      structuredJson.character.identityLock
        ? "NON-NEGOTIABLE FACE FIDELITY: Preserve the exact person's facial bone structure, eye shape, eyelid fold, iris color, nose bridge/tip, lip contour, jawline, chin, skin tone, and hairstyle without any alteration, beautification drift, or face-averaging. NEVER copy a face from an outfit reference image, and NEVER copy clothing from the face reference image."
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
        `4. STRICT 1:1 OUTFIT & GARMENT DESIGN CLONE${outfitSlots.length ? ` (SOURCE: Reference Image ${outfitSlots.join(", ")})` : ""}:`,
        structuredJson.outfit.referenceImages.length > 0
          ? `Replicate the exact garment design shown in Reference Image ${outfitSlots.join(", ")} down to every seam, cut, neckline, collar, sleeve length, silhouette, hem length, fabric texture, pattern/print, button/zipper/ribbon/strap detail, and exact color hue.`
          : "",
        structuredJson.outfit.description
          ? `Garment specification: ${structuredJson.outfit.description}.`
          : "",
        "ZERO REDESIGN POLICY: Do NOT alter the garment design, do NOT invent extra layers/jackets/belts/patterns, do NOT omit cutouts/trims/accessories shown in the outfit reference, and do NOT carry over any clothing from the face portrait. Adapt only natural cloth folds and perspective to fit the model's pose.",
        structuredJson.outfit.outfitLock
          ? "OUTFIT LOCK ACTIVE: 100% design, color, pattern, and material fidelity to the Outfit Reference Image is mandatory."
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
    "7. ULTRA-HIGH-DEFINITION OPTICAL SHARPNESS & MICRO-TEXTURE (100MP MEDIUM-FORMAT RAW ACUITY): Capture with the optical clarity of a 100MP medium-format commercial digital back (Hasselblad H6D-100c / Phase One IQ4) and high-speed studio strobe flash sync (zero motion blur, zero lens haze): razor-sharp iris & individual eyelash detail with crisp catchlights, authentic natural human micro skin-pore texture (NEVER waxy, plastic, or over-smoothed airbrushing), individually resolved hair strands, and high-frequency tack-sharp fabric weave, stitching, seams, lace, buttons, and typography across 100% of the subject from head to toe."
  );

  sections.push(
    "ANATOMICAL STATURE & PROPORTION LOCK (NON-NEGOTIABLE ANTI-SHORT / ANTI-STUBBY RULE): Render realistic tall adult runway/commercial model anatomy (172–178 cm / 5'8\"–5'10\", 7.5 to 8 heads tall, long slender thighs and lower legs/calves, natural high waistline, proportional small head-to-shoulder ratio). NEVER inherit 5.5–6 head chibi/doll proportions from the pose mannequin, NEVER paste an oversized macro head from the face portrait, and NEVER compress leg length to match compact ghost-mannequin or flat-lay outfit product cards."
  );

  sections.push(
    "CRITICAL GUARDRAILS: (1) Never alter, swap, or blend the model's facial identity — if an outfit reference image contains a human face, discard that face completely and keep ONLY the face from the Facial Identity Reference. (2) Never modify, redesign, recolor, simplify, or add/remove pieces from the Outfit Reference design, and never let clothing from the Face Portrait bleed into the outfit. (3) Never render mannequin joints, sketch lines, or headless ghost-mannequin artifacts. (4) Do not fabricate unrequested logos, watermarks, or random text."
  );

  const antiShortAvoidTerms =
    angleGeo.angleKey === "high"
      ? "short stature, stubby legs, short legs, oversized head, big head, chibi/doll proportions, squat compressed torso-to-leg ratio, dwarf proportions"
      : "short stature, stubby legs, short legs, oversized head, big head, chibi/doll proportions, squat compressed torso-to-leg ratio, dwarf proportions, downward camera tilt foreshortening legs";

  const antiBlurAvoidTerms =
    "blurry, out-of-focus subject, soft focus, motion blur, defocus on face or clothing, low resolution, pixelated, JPEG compression artifacts, muddy textures, waxy airbrushed plastic skin, smudged facial details, blurred fabric weave";

  const combinedAvoid = [
    structuredJson.negativePrompt,
    antiShortAvoidTerms,
    antiBlurAvoidTerms,
  ]
    .filter(Boolean)
    .join(", ");
  sections.push(`AVOID: ${combinedAvoid}.`);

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
