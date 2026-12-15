import { NextResponse } from "next/server";
import { z } from "zod";
import { apiError, parseJsonBody, withAuth } from "@/lib/api/http";
import {
  generateVideoIdeas,
  VIDEO_IDEA_CATEGORIES,
  type VideoIdeaCategory,
} from "@/lib/ideas/generator";
import { JobService } from "@/lib/jobs/job-service";
import { GeminiTextProvider } from "@/lib/providers/text/gemini-text-provider";
import { bytesToBase64 } from "@/lib/security/crypto";
import { checkRateLimit } from "@/lib/security/rate-limit";

const GenerateIdeasSchema = z.object({
  klingModel: z.string().default("kling-4.0"),
  sourceJobId: z.string().nullable().optional(),
  sourceAssetId: z.string().nullable().optional(),
  characterId: z.string().nullable().optional(),
  productId: z.string().nullable().optional(),
  characterSummary: z.string().max(600).optional(),
  faceDescription: z.string().max(400).optional(),
  outfitDescription: z.string().max(400).optional(),
  poseDescription: z.string().max(400).optional(),
  productName: z.string().max(150).optional(),
  productDescription: z.string().max(800).optional(),
  productHighlights: z.array(z.string()).max(10).optional(),
  brandColors: z.array(z.string()).max(8).optional(),
  advertisingGoal: z.string().max(500).optional(),
  preferredCategories: z.array(z.enum(VIDEO_IDEA_CATEGORIES)).max(12).optional(),
  aspectRatio: z.enum(["9:16", "16:9", "1:1", "4:3", "3:4", "21:9"]).default("9:16"),
  outfitLocked: z.boolean().default(true),
  identityLocked: z.boolean().default(true),
  preservePackaging: z.boolean().default(true),
});

export async function POST(req: Request) {
  const authRes = await withAuth(req);
  if (!authRes.ok) return authRes.response;
  const { ctx, db, storage, user } = authRes.value;

  const rl = await checkRateLimit(db, "ideas_generate", user.id, 15, 60_000);
  if (!rl.allowed) {
    return apiError("Idea generation rate limit exceeded. Please wait a minute.", 429);
  }

  if (!ctx.env.geminiApiKey) {
    return apiError(
      "GEMINI_API_KEY is not configured in the server environment. Configure it in ENV before generating AI video ideas.",
      503
    );
  }

  const parsed = await parseJsonBody(req, GenerateIdeasSchema);
  if (!parsed.ok) return parsed.response;

  const data = parsed.data;
  const sourceImages: Array<{ mimeType: string; base64Data: string }> = [];

  if (data.sourceAssetId) {
    try {
      const svc = new JobService(ctx, db, storage);
      const resolved = await svc.resolveReferenceBytes(
        user.id,
        `asset:${data.sourceAssetId}`
      );
      sourceImages.push({
        mimeType: resolved.mimeType,
        base64Data: bytesToBase64(resolved.bytes),
      });
    } catch {
      // Proceed with textual context if optional image cannot be loaded
    }
  }

  let characterSummary = data.characterSummary;
  let faceDescription = data.faceDescription;
  const outfitDescription = data.outfitDescription;
  if (data.characterId) {
    const char = await db.getCharacterProfileById(data.characterId, user.id);
    if (char) {
      characterSummary =
        characterSummary || `${char.name} (${char.characterCode}) - ${char.stylePreset}`;
      faceDescription =
        faceDescription ||
        `${char.identityDescription}. Hair: ${char.hairStyle} ${char.hairColor}. ${char.distinguishingFeatures}`;
    }
  }

  let productName = data.productName;
  let productDescription = data.productDescription;
  let productHighlights = data.productHighlights;
  let brandColors = data.brandColors;
  if (data.productId) {
    const prod = await db.getProductById(data.productId, user.id);
    if (prod) {
      productName = productName || prod.name;
      productDescription = productDescription || prod.description;
      productHighlights = productHighlights?.length ? productHighlights : prod.highlights;
      brandColors = brandColors?.length ? brandColors : prod.brandColors;
    }
  }

  try {
    const textProvider = new GeminiTextProvider(
      ctx.env.geminiApiKey,
      ctx.env.geminiApiBaseUrl
    );
    const result = await generateVideoIdeas(textProvider, {
      model: ctx.env.geminiTextModel,
      klingModel: data.klingModel,
      characterSummary,
      faceDescription,
      outfitDescription,
      poseDescription: data.poseDescription,
      productName,
      productDescription,
      productHighlights,
      brandColors,
      advertisingGoal: data.advertisingGoal,
      preferredCategories: data.preferredCategories as VideoIdeaCategory[] | undefined,
      aspectRatio: data.aspectRatio,
      outfitLocked: data.outfitLocked,
      identityLocked: data.identityLocked,
      preservePackaging: data.preservePackaging,
      sourceImages,
    });

    const savedIdeas = await db.createVideoIdeas(
      result.ideas.map((idea) => ({
        id: crypto.randomUUID(),
        userId: user.id,
        sourceJobId: data.sourceJobId ?? null,
        sourceAssetId: data.sourceAssetId ?? null,
        characterId: data.characterId ?? null,
        productId: data.productId ?? null,
        category: idea.category,
        title: idea.title,
        goal: idea.goal,
        targetAudience: idea.targetAudience,
        sceneSetting: idea.sceneSetting,
        modelAction: idea.modelAction,
        productInteraction: idea.productInteraction,
        cameraAngle: idea.cameraAngle,
        cameraMovement: idea.cameraMovement,
        lighting: idea.lighting,
        durationSeconds: idea.durationSeconds,
        recommendedAspectRatio: idea.recommendedAspectRatio,
        promptVi: idea.promptVi,
        promptEn: idea.promptEn,
        negativePrompt: idea.negativePrompt,
        firstFrameSuggestion: idea.firstFrameSuggestion,
        lastFrameSuggestion: idea.lastFrameSuggestion,
        voiceoverScript: idea.voiceoverScript,
        cta: idea.cta,
        storyboard: idea.storyboard,
        stitchingGuide: idea.stitchingGuide,
        isSaved: false,
      }))
    );

    return NextResponse.json(
      { ideas: savedIdeas, usageTokens: result.usageTokens },
      { status: 201 }
    );
  } catch (err) {
    return apiError(
      err instanceof Error ? err.message : "Failed to generate video ideas",
      502
    );
  }
}
