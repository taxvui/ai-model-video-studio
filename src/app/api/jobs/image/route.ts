import { NextResponse } from "next/server";
import { z } from "zod";
import { apiError, parseJsonBody, withAuth } from "@/lib/api/http";
import { getImageModelCapability } from "@/lib/capabilities/matrix";
import { JobService } from "@/lib/jobs/job-service";
import { parseAtlasReference } from "@/lib/media/atlas-urls";
import {
  extractInlineAssetDataUrl,
  InlineAssetPayloadSchema,
  isZeroDbEphemeralServerless,
  rehydrateInlineAssetsIfMissing,
  toRelativeBrowserMediaUrl,
} from "@/lib/media/serverless-inline";
import { scheduleBackground } from "@/lib/platform/env";
import {
  composeCharacterSeriesPrompts,
  composeStructuredImagePrompt,
} from "@/lib/prompt/composer";
import { checkRateLimit } from "@/lib/security/rate-limit";

export const maxDuration = 60;

const CreateImageJobSchema = z.object({
  idempotencyKey: z.string().min(4).max(120).optional(),
  jobType: z.enum(["image", "image_series"]).default("image"),
  model: z.string().min(1).optional(),
  outputCount: z.number().int().min(1).max(10).default(1),
  character: z
    .object({
      profileId: z.string().optional(),
      characterCode: z.string().optional(),
      referenceImage: z.string().optional(),
      modelBodyRef: z.string().optional(),
      additionalApprovedRefs: z.array(z.string()).optional(),
      identityDescription: z.string().optional(),
      hair: z.string().optional(),
      distinguishingFeatures: z.string().optional(),
      identityLock: z.boolean().default(true),
      useApprovedOutputsAsRef: z.boolean().default(true),
    })
    .optional(),
  outfit: z
    .object({
      referenceImages: z.array(z.string()).default([]),
      accessories: z.array(z.string()).optional(),
      description: z.string().optional(),
      outfitLock: z.boolean().default(true),
    })
    .optional(),
  pose: z
    .object({
      referenceImages: z.array(z.string()).default([]),
      description: z.string().optional(),
      cameraAngle: z.string().optional(),
      poseLock: z.boolean().default(true),
    })
    .optional(),
  product: z
    .object({
      productId: z.string().optional(),
      referenceImages: z.array(z.string()).default([]),
      name: z.string().optional(),
      description: z.string().optional(),
      highlights: z.array(z.string()).optional(),
      exactColors: z.string().optional(),
      exactMaterials: z.string().optional(),
      preservePackaging: z.boolean().default(true),
      preserveLogoText: z.boolean().default(true),
    })
    .optional(),
  scene: z.string().default("Clean commercial studio set"),
  background: z.string().optional(),
  style: z
    .enum(["studio", "editorial", "lifestyle", "commercial", "cinematic"])
    .default("commercial"),
  realismLevel: z
    .enum(["photorealistic", "hyperreal", "editorial_film"])
    .default("photorealistic"),
  lighting: z.string().default("Crisp commercial studio strobe key light + subtle rim light"),
  cameraAngle: z.string().default("match_pose_reference"),
  lens: z.string().default("auto_by_pose"),
  depthOfField: z
    .string()
    .default(
      "f/8 tack-sharp full-subject commercial focus with clean subtle background separation"
    ),
  aspectRatio: z
    .enum(["1:1", "9:16", "16:9", "4:3", "3:4", "3:2", "21:9"])
    .default("9:16"),
  resolution: z.enum(["Auto", "1K", "2K", "4K", "8K"]).default("2K"),
  negativePrompt: z.string().optional(),
  autoVariations: z.boolean().default(false),
  manualPromptOverride: z.string().optional(),
  seriesVariants: z
    .array(
      z.object({
        poseRef: z.string().optional(),
        poseDescription: z.string().optional(),
        cameraAngle: z.string().optional(),
        scene: z.string().optional(),
      })
    )
    .max(10)
    .optional(),
  inlineAssets: z.record(z.string(), InlineAssetPayloadSchema).optional(),
});

export async function POST(req: Request) {
  const authRes = await withAuth(req, { requireStorage: true });
  if (!authRes.ok) return authRes.response;
  const { ctx, db, storage, user } = authRes.value;

  const rl = await checkRateLimit(db, "jobs_image", user.id, 20, 60_000);
  if (!rl.allowed) {
    return apiError("Image generation rate limit exceeded. Please wait a minute.", 429);
  }

  const parsed = await parseJsonBody(req, CreateImageJobSchema);
  if (!parsed.ok) return parsed.response;

  const data = parsed.data;
  const model = data.model || ctx.env.geminiImageModel;
  const imgCap = getImageModelCapability(model);

  if (imgCap.provider === "kling") {
    if (!ctx.env.klingApiKey) {
      return apiError(
        "KLING_API_KEY is not configured in server ENV. Set KLING_API_KEY to generate images with Kling AI models.",
        503
      );
    }
  } else if (!ctx.env.geminiApiKey) {
    return apiError(
      "GEMINI_API_KEY is not configured in server ENV. Cannot submit real Gemini image generation.",
      503
    );
  }

  if (data.inlineAssets) {
    await rehydrateInlineAssetsIfMissing({
      db,
      storage,
      userId: user.id,
      inlineAssets: data.inlineAssets,
      maxUploadSizeMb: ctx.env.maxUploadSizeMb,
    });
  }

  // Hydrate CharacterProfile references if selected
  let characterInput = data.character;
  if (data.character?.profileId) {
    const profile = await db.getCharacterProfileById(
      data.character.profileId,
      user.id
    );
    if (profile) {
      const approvedRefs =
        profile.useApprovedOutputsAsRef &&
        data.character.useApprovedOutputsAsRef !== false
          ? profile.approvedOutputAssetIds.map((id) => `asset:${id}`)
          : [];
      characterInput = {
        ...data.character,
        characterCode: profile.characterCode,
        referenceImage: data.character.referenceImage || profile.primaryFaceRef,
        modelBodyRef: data.character.modelBodyRef || profile.fullBodyRef || undefined,
        additionalApprovedRefs: approvedRefs,
        identityDescription:
          data.character.identityDescription || profile.identityDescription,
        hair:
          data.character.hair ||
          [profile.hairStyle, profile.hairColor].filter(Boolean).join(", "),
        distinguishingFeatures:
          data.character.distinguishingFeatures || profile.distinguishingFeatures,
        identityLock: profile.attributeLocks.face,
      };
    }
  }

  // Hydrate Pose & Outfit descriptions from RuiC-PoseAtlas DB metadata so textual cues
  // reinforce the high-resolution reference blueprints without conflict
  let hydratedPose = data.pose;
  if (data.pose && data.pose.referenceImages.length > 0) {
    const primaryPoseRef = data.pose.referenceImages[0];
    if (primaryPoseRef.startsWith("atlas:")) {
      const parsedPose = parseAtlasReference(primaryPoseRef);
      const poseRecord = await db.getAtlasAssetById(parsedPose.atlasId);
      if (poseRecord) {
        const englishPoseName =
          poseRecord.names?.en || poseRecord.title || poseRecord.externalCode;
        const stanceCategoryCue = /坐/.test(poseRecord.subCategory)
          ? "seated/sitting posture"
          : /卧|躺|趴/.test(poseRecord.subCategory)
            ? "reclining/lying floor posture"
            : /跪|蹲/.test(poseRecord.subCategory)
              ? "kneeling/crouching posture"
              : "";
        const atlasDesc = [englishPoseName, stanceCategoryCue]
          .filter(Boolean)
          .join(", ");
        const combinedDesc = [atlasDesc, data.pose.description?.trim()]
          .filter(Boolean)
          .join(". ");
        hydratedPose = {
          ...data.pose,
          description: combinedDesc,
          cameraAngle: parsedPose.angle || data.pose.cameraAngle,
        };
      }
    }
  }

  let hydratedOutfit = data.outfit;
  if (data.outfit && data.outfit.referenceImages.length > 0 && !data.outfit.description?.trim()) {
    const hasCustomUploadedOutfit = data.outfit.referenceImages.some((r) =>
      r.startsWith("asset:")
    );
    // Only auto-hydrate Atlas tag text when ALL outfit references are Costume Atlas items
    // (never overwrite or bias a custom uploaded outfit photo with stale Atlas tags!)
    if (!hasCustomUploadedOutfit) {
      const outfitSpecs: string[] = [];
      for (const oRef of data.outfit.referenceImages.slice(0, 3)) {
        if (!oRef.startsWith("atlas:")) continue;
        const parsedOutfit = parseAtlasReference(oRef);
        const outfitRecord = await db.getAtlasAssetById(parsedOutfit.atlasId);
        if (outfitRecord) {
          const core = [
            outfitRecord.colorKey,
            outfitRecord.materialKey,
            outfitRecord.category,
          ]
            .filter(Boolean)
            .join(" ");
          const tags =
            outfitRecord.styleTags.length > 0
              ? outfitRecord.styleTags.join(", ")
              : "";
          const spec = [core, tags ? `(${tags})` : ""].filter(Boolean).join(" ");
          if (spec) outfitSpecs.push(spec);
        }
      }
      if (outfitSpecs.length > 0) {
        hydratedOutfit = {
          ...data.outfit,
          description: `1:1 exact visual clone of the attached Outfit Reference (${outfitSpecs.join(" + ")}) — preserve exact cut, seams, color shade, and construction without modification`,
        };
      }
    } else {
      hydratedOutfit = {
        ...data.outfit,
        description:
          "1:1 exact visual clone of the attached uploaded Outfit Reference image — replicate exact garment design, cut, neckline, sleeves, length, fabric texture, pattern, and color hues with zero design modification",
      };
    }
  }

  const composeInput = {
    model,
    character: characterInput,
    outfit: hydratedOutfit,
    pose: hydratedPose,
    product: data.product,
    scene: data.scene,
    background: data.background,
    style: data.style,
    realismLevel: data.realismLevel,
    lighting: data.lighting,
    cameraAngle: data.cameraAngle,
    lens: data.lens,
    depthOfField: data.depthOfField,
    aspectRatio: data.aspectRatio,
    resolution: data.resolution,
    negativePrompt: data.negativePrompt,
    autoVariations: data.autoVariations,
    manualPromptOverride: data.manualPromptOverride,
  };

  const composed = composeStructuredImagePrompt(composeInput);

  let seriesPrompts: Array<{
    promptText: string;
    structuredPrompt: Record<string, unknown>;
    references: Array<{ ref: string; role: string }>;
  }> | undefined;

  if (data.jobType === "image_series" && data.seriesVariants && data.seriesVariants.length > 0) {
    seriesPrompts = composeCharacterSeriesPrompts(composeInput, data.seriesVariants).map(
      (c) => ({
        promptText: c.finalPromptText,
        structuredPrompt: c.structuredJson as unknown as Record<string, unknown>,
        references: c.orderedReferenceRefs.map((r) => ({
          ref: r.ref,
          role: r.role,
          inlineInstruction: r.inlineInstruction,
        })),
      })
    );
  }

  const service = new JobService(ctx, db, storage);
  try {
    const created = await service.createImageJob({
      userId: user.id,
      jobType: data.jobType,
      model,
      idempotencyKey: data.idempotencyKey,
      structuredPrompt: composed.structuredJson as unknown as Record<string, unknown>,
      promptText: composed.finalPromptText,
      seriesPrompts,
      negativePrompt: data.negativePrompt,
      references: composed.orderedReferenceRefs.map((r) => ({
        ref: r.ref,
        role: r.role,
        inlineInstruction: r.inlineInstruction,
      })),
      aspectRatio: data.aspectRatio,
      resolution: data.resolution,
      outputCount:
        data.jobType === "image_series" && seriesPrompts
          ? Math.min(ctx.env.maxImageCount, Math.max(data.outputCount, seriesPrompts.length))
          : data.outputCount,
      options: {
        style: data.style,
        realismLevel: data.realismLevel,
        autoVariations: data.autoVariations,
        poseAngle: composed.structuredJson.pose.resolvedAngleKey,
      },
    });

    const runSynchronously = isZeroDbEphemeralServerless(ctx);

    if (!created.deduplicated) {
      if (runSynchronously) {
        await service.processImageJob(created.job.id);
      } else {
        await scheduleBackground(() => service.processImageJob(created.job.id));
      }
    }

    if (runSynchronously) {
      const latest = (await db.getJobById(created.job.id, user.id)) ?? created;
      const enrichedItems = await Promise.all(
        latest.items.map(async (item) => {
          let signedUrl: string | null = null;
          if (item.outputAssetId) {
            const asset = await db.getUserAssetById(item.outputAssetId, user.id);
            if (asset) {
              signedUrl =
                extractInlineAssetDataUrl(asset) ??
                toRelativeBrowserMediaUrl(
                  await storage.getSignedReadUrl(asset.storageKey, 3600)
                );
            }
          }
          return { ...item, signedUrl };
        })
      );

      return NextResponse.json(
        {
          job: latest.job,
          items: enrichedItems,
          deduplicated: created.deduplicated,
          warnings: composed.warnings,
        },
        { status: 200 }
      );
    }

    return NextResponse.json(
      {
        job: created.job,
        items: created.items,
        deduplicated: created.deduplicated,
        warnings: composed.warnings,
      },
      { status: 202 }
    );
  } catch (err) {
    return apiError(
      err instanceof Error ? err.message : "Failed to create image job",
      400
    );
  }
}
