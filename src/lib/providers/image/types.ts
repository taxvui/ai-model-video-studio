import type {
  ImageAspectRatio,
  ImageResolution,
} from "@/lib/capabilities/matrix";

export interface ImageReferencePayload {
  mimeType: string;
  base64Data: string;
  role: string;
  inlineInstruction?: string;
}

export interface GenerateImageRequest {
  model: string;
  prompt: string;
  references: ImageReferencePayload[];
  aspectRatio: ImageAspectRatio;
  resolution: ImageResolution;
}

export interface GeneratedImageResult {
  bytes: Uint8Array;
  mimeType: string;
  width?: number;
  height?: number;
  model: string;
  interactionId?: string;
  textSummary?: string;
  usageTokens?: number;
  estimatedCostUsd?: number;
}

export interface ProviderHealthResult {
  configured: boolean;
  ok: boolean;
  latencyMs: number;
  message: string;
  details?: Record<string, unknown>;
}

export interface TestConnectionOptions {
  imageModel?: string;
  textModel?: string;
}

export interface ImageProvider {
  readonly name: string;
  generateSingleImage(req: GenerateImageRequest): Promise<GeneratedImageResult>;
  testConnection(options?: TestConnectionOptions): Promise<ProviderHealthResult>;
}
