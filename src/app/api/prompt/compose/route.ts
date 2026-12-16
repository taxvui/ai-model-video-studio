import { NextResponse } from "next/server";
import { z } from "zod";
import { parseJsonBody, withAuth } from "@/lib/api/http";
import { composeStructuredImagePrompt } from "@/lib/prompt/composer";

const ComposeSchema = z.object({
  model: z.string().min(1),
  character: z
    .object({
      profileId: z.string().optional(),
      characterCode: z.string().optional(),
      referenceImage: z.string().optional(),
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
  scene: z.string().default("Clean modern minimalist studio"),
  background: z.string().optional(),
  style: z
    .enum(["studio", "editorial", "lifestyle", "commercial", "cinematic"])
    .default("commercial"),
  realismLevel: z
    .enum(["photorealistic", "hyperreal", "editorial_film"])
    .default("photorealistic"),
  lighting: z.string().default("Soft diffused commercial key light"),
  cameraAngle: z.string().default("match_pose_reference"),
  lens: z.string().default("auto_by_pose"),
  depthOfField: z.string().default("shallow natural bokeh"),
  aspectRatio: z.enum(["1:1", "9:16", "16:9", "4:3", "3:4", "3:2", "21:9"]).default("9:16"),
  resolution: z.enum(["Auto", "1K", "2K", "4K", "8K"]).default("2K"),
  negativePrompt: z.string().optional(),
  manualPromptOverride: z.string().optional(),
});

export async function POST(req: Request) {
  const authRes = await withAuth(req);
  if (!authRes.ok) return authRes.response;

  const parsed = await parseJsonBody(req, ComposeSchema);
  if (!parsed.ok) return parsed.response;

  const composed = composeStructuredImagePrompt(parsed.data);
  return NextResponse.json(composed);
}
