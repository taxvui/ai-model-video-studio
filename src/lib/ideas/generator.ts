import { z } from "zod";
import {
  clampTotalVideoDuration,
  getVideoModelCapability,
  type VideoAspectRatio,
} from "@/lib/capabilities/matrix";
import type { TextProvider } from "@/lib/providers/text/types";

export const VIDEO_IDEA_CATEGORIES = [
  "product_ad",
  "product_intro",
  "model_experience",
  "unboxing",
  "fashion_runway",
  "lifestyle",
  "cinematic_commercial",
  "tiktok_hook",
  "before_after",
  "product_showcase",
  "brand_story",
  "narrative_storytelling",
] as const;

export type VideoIdeaCategory = (typeof VIDEO_IDEA_CATEGORIES)[number];

export const StoryboardSceneSchema = z.object({
  sceneNumber: z.number().int().min(1).max(6),
  durationSeconds: z.number().int().min(1).max(30),
  visualDescription: z.string().min(1),
  cameraMovement: z.string().min(1),
  action: z.string().min(1),
  audioCue: z.string().default(""),
});

export const GeneratedVideoIdeaItemSchema = z.object({
  category: z.string().min(1),
  title: z.string().min(1),
  goal: z.string().min(1),
  targetAudience: z.string().min(1),
  sceneSetting: z.string().min(1),
  modelAction: z.string().min(1),
  productInteraction: z.string().min(1),
  cameraAngle: z.string().min(1),
  cameraMovement: z.string().min(1),
  lighting: z.string().min(1),
  durationSeconds: z.number().int().min(3).max(60),
  recommendedAspectRatio: z.string().min(1),
  promptVi: z.string().min(1),
  promptEn: z.string().min(1),
  negativePrompt: z.string().default("blurry, distorted face, altered logo, morphing hands, jittery motion"),
  firstFrameSuggestion: z.string().min(1),
  lastFrameSuggestion: z.string().default(""),
  voiceoverScript: z.string().default(""),
  cta: z.string().min(1),
  storyboard: z.array(StoryboardSceneSchema).min(3).max(6),
  stitchingGuide: z.string().default(""),
});

export const VideoIdeasResponseSchema = z.object({
  ideas: z.array(GeneratedVideoIdeaItemSchema).min(5),
});

export type GeneratedVideoIdeaItem = z.infer<typeof GeneratedVideoIdeaItemSchema>;

export interface GenerateVideoIdeasInput {
  model: string;
  klingModel: string;
  characterSummary?: string;
  faceDescription?: string;
  outfitDescription?: string;
  poseDescription?: string;
  productName?: string;
  productDescription?: string;
  productHighlights?: string[];
  brandColors?: string[];
  advertisingGoal?: string;
  preferredCategories?: VideoIdeaCategory[];
  aspectRatio: VideoAspectRatio;
  outfitLocked: boolean;
  identityLocked: boolean;
  preservePackaging: boolean;
  includeStoryboard?: boolean;
  sourceImages?: Array<{ mimeType: string; base64Data: string }>;
}

const VIDEO_IDEAS_JSON_SCHEMA: Record<string, unknown> = {
  type: "object",
  required: ["ideas"],
  properties: {
    ideas: {
      type: "array",
      minItems: 5,
      items: {
        type: "object",
        required: [
          "category",
          "title",
          "goal",
          "targetAudience",
          "sceneSetting",
          "modelAction",
          "productInteraction",
          "cameraAngle",
          "cameraMovement",
          "lighting",
          "durationSeconds",
          "recommendedAspectRatio",
          "promptVi",
          "promptEn",
          "negativePrompt",
          "firstFrameSuggestion",
          "lastFrameSuggestion",
          "voiceoverScript",
          "cta",
          "storyboard",
          "stitchingGuide",
        ],
        properties: {
          category: { type: "string" },
          title: { type: "string" },
          goal: { type: "string" },
          targetAudience: { type: "string" },
          sceneSetting: { type: "string" },
          modelAction: { type: "string" },
          productInteraction: { type: "string" },
          cameraAngle: { type: "string" },
          cameraMovement: { type: "string" },
          lighting: { type: "string" },
          durationSeconds: { type: "integer" },
          recommendedAspectRatio: { type: "string" },
          promptVi: { type: "string" },
          promptEn: { type: "string" },
          negativePrompt: { type: "string" },
          firstFrameSuggestion: { type: "string" },
          lastFrameSuggestion: { type: "string" },
          voiceoverScript: { type: "string" },
          cta: { type: "string" },
          stitchingGuide: { type: "string" },
          storyboard: {
            type: "array",
            minItems: 3,
            maxItems: 6,
            items: {
              type: "object",
              required: [
                "sceneNumber",
                "durationSeconds",
                "visualDescription",
                "cameraMovement",
                "action",
                "audioCue",
              ],
              properties: {
                sceneNumber: { type: "integer" },
                durationSeconds: { type: "integer" },
                visualDescription: { type: "string" },
                cameraMovement: { type: "string" },
                action: { type: "string" },
                audioCue: { type: "string" },
              },
            },
          },
        },
      },
    },
  },
};

export async function generateVideoIdeas(
  textProvider: TextProvider,
  input: GenerateVideoIdeasInput
): Promise<{ ideas: GeneratedVideoIdeaItem[]; usageTokens?: number }> {
  const klingCap = getVideoModelCapability(input.klingModel);
  const categoriesList =
    input.preferredCategories && input.preferredCategories.length > 0
      ? input.preferredCategories.join(", ")
      : VIDEO_IDEA_CATEGORIES.slice(0, 6).join(", ");

  const prompt = [
    "You are an expert Commercial Creative Director and Kling AI Video Prompt Engineer.",
    "Generate AT LEAST 5 distinct, high-converting commercial video concepts tailored strictly to the provided assets and constraints.",
    "",
    "CONTEXT:",
    `- Target Kling Video Model: ${klingCap.id} (single-pass up to ${klingCap.maxSinglePassDuration}s, multi-segment sequence up to ${klingCap.maxTotalDuration}s; multi-shot native support: ${klingCap.supportsMultiShot ? "YES" : "NO"}; native audio: ${klingCap.supportsNativeAudio ? "YES" : "NO"})`,
    `- Selected Aspect Ratio: ${input.aspectRatio}`,
    `- Character / Model: ${input.characterSummary || "Fashion/Commercial Model"}`,
    `- Face / Hair Details: ${input.faceDescription || "Consistent with attached reference image"}`,
    `- Outfit: ${input.outfitDescription || "Consistent with attached reference image"}`,
    `- Pose / Posture: ${input.poseDescription || "Consistent with first frame"}`,
    `- Product: ${input.productName || "None specified"} — ${input.productDescription || ""}`,
    input.productHighlights?.length
      ? `- Product Highlights: ${input.productHighlights.join("; ")}`
      : "",
    input.brandColors?.length ? `- Brand Colors: ${input.brandColors.join(", ")}` : "",
    `- Advertising Goal: ${input.advertisingGoal || "Commercial product/brand awareness & conversion"}`,
    `- Preferred Categories to cover: ${categoriesList}`,
    "",
    "STRICT CONSISTENCY & NON-CONTRADICTION RULES:",
    input.identityLocked
      ? "- IDENTITY LOCK IS ON: Never suggest changing the model's facial features, identity, or hair color."
      : "",
    input.outfitLocked
      ? "- OUTFIT LOCK IS ON: NEVER suggest changing outfits, swapping clothes, or wearing a different uniform/dress inside the video concept."
      : "",
    input.preservePackaging
      ? "- PRODUCT PACKAGING LOCK IS ON: Never suggest altering product colors, shape, labels, or brand logo."
      : "",
    "- Every idea must visually match the provided first-frame image(s) seamlessly.",
    "- `promptVi` must be clear, natural Vietnamese for the human operator.",
    "- `promptEn` must be a concise, cinematic, motion-focused English prompt optimized for Kling Image-to-Video (describing subject motion, product interaction, camera movement, lighting, and atmosphere without contradicting the first frame).",
    `- Pick durationSeconds between ${klingCap.minSinglePassDuration} and ${klingCap.maxTotalDuration} seconds (for example 10, 15, 20, 30, 45, or 60 depending on narrative depth).`,
    "- Include a 3 to 6 scene storyboard array for every idea.",
    klingCap.supportsMultiShot
      ? "- Because this Kling model supports multi-shot, set stitchingGuide to explain how the multi-shot prompt cues flow across the single generation."
      : "- Because this Kling model does NOT support multi-shot in one task, populate stitchingGuide in Vietnamese explaining how to generate each storyboard scene as separate short clips and stitch them cleanly in post-production.",
  ]
    .filter(Boolean)
    .join("\n");

  const result = await textProvider.generateStructuredJson(
    {
      model: input.model,
      prompt,
      schema: VIDEO_IDEAS_JSON_SCHEMA,
      images: input.sourceImages,
    },
    (raw) => VideoIdeasResponseSchema.parse(raw)
  );

  // Enforce allowed duration (3..60s) & aspect ratio bounds cleanly
  const normalized = result.data.ideas.map((idea) => {
    const clampedDuration = clampTotalVideoDuration(idea.durationSeconds, klingCap.id);
    return {
      ...idea,
      durationSeconds: clampedDuration,
      recommendedAspectRatio: klingCap.supportedAspectRatios.includes(
        idea.recommendedAspectRatio as VideoAspectRatio
      )
        ? idea.recommendedAspectRatio
        : input.aspectRatio,
    };
  });

  return {
    ideas: normalized,
    usageTokens: result.usageTokens,
  };
}
