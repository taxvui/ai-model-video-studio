import { GoogleGenAI } from "@google/genai";
import {
  getImageModelCapability,
  resolveGeminiModelRouting,
  type ImageResolution,
} from "@/lib/capabilities/matrix";
import { parseImageMetadata } from "@/lib/media/image-metadata";
import { normalizeGeminiApiBaseUrl } from "@/lib/platform/env";
import { base64ToBytes } from "@/lib/security/crypto";
import type {
  GeneratedImageResult,
  GenerateImageRequest,
  ImageProvider,
  ProviderHealthResult,
  TestConnectionOptions,
} from "./types";

export interface GeminiInteractionResponseLike {
  id?: string;
  status?: string;
  errors?: Array<{ code?: string | number; message?: string }>;
  error?: { code?: string | number; message?: string };
  output_text?: string | null;
  output_image?: { data?: string; mime_type?: string } | null;
  outputs?: Array<{
    type?: string;
    text?: string;
    data?: string;
    mime_type?: string;
  }>;
  steps?: Array<{
    type?: string;
    content?: Array<{
      type?: string;
      text?: string;
      data?: string;
      mime_type?: string;
    }>;
  }>;
  usage?: {
    total_tokens?: number;
  };
}

export interface GeminiGenerateContentPartLike {
  text?: string;
  thought?: boolean;
  inlineData?: { data?: string; mimeType?: string };
  inline_data?: { data?: string; mime_type?: string };
}

export interface GeminiGenerateContentResponseLike {
  responseId?: string;
  data?: string;
  text?: string;
  promptFeedback?: {
    blockReason?: string;
    blockReasonMessage?: string;
  };
  candidates?: Array<{
    finishReason?: string;
    finishMessage?: string;
    content?: {
      role?: string;
      parts?: GeminiGenerateContentPartLike[];
    };
  }>;
  usageMetadata?: {
    totalTokenCount?: number;
  };
}

export interface GeminiInteractionsTransport {
  createInteraction?(
    params: Record<string, unknown>,
    options: { apiVersion: "v1" | "v1beta"; timeoutMs: number }
  ): Promise<GeminiInteractionResponseLike>;
  generateContent?(
    params: Record<string, unknown>,
    options: { apiVersion: "v1" | "v1beta"; timeoutMs: number }
  ): Promise<GeminiGenerateContentResponseLike>;
}

function isUltraDetailReferenceRole(role: string): boolean {
  const normalized = role.trim().toLowerCase();
  return (
    normalized === "primary_face" ||
    normalized === "face" ||
    normalized === "character" ||
    normalized === "outfit" ||
    normalized === "accessory" ||
    normalized === "product"
  );
}

function resolveEffectiveGeminiImageSize(
  requested: ImageResolution,
  supportedResolutions: ImageResolution[]
): "1K" | "2K" | "4K" | "8K" {
  // Never leave `imageSize`/`image_size` unset on "Auto" (which makes Gemini drop down to 1K / ~768x1376).
  // Promote "Auto" to crisp "2K" (~1536x2752 / 2048x2048, 4x pixel density of 1K) whenever supported.
  if (requested === "Auto") {
    return supportedResolutions.includes("2K") ? "2K" : "1K";
  }
  return requested;
}

function buildRoleFallbackInstruction(index: number, role: string): string {
  const normalized = role.trim().toLowerCase();
  const num = index + 1;
  switch (normalized) {
    case "primary_face":
    case "face":
    case "character":
    case "character_approved":
      return `[Reference Image #${num} — Role: Face / Character Identity. Preserve exact facial bone structure, eyes, nose, lips, skin tone, and identity features without copying background or pose.]`;
    case "model":
    case "model_body":
      return `[Reference Image #${num} — Role: Model Body & Physique Reference. Match overall body proportions, stature, and build.]`;
    case "outfit":
    case "accessory":
      return `[Reference Image #${num} — Role: Outfit & Garment Design Reference. Replicate exact garment cut, fabric texture, seams, patterns, and color hues 1:1 without altering design.]`;
    case "product":
      return `[Reference Image #${num} — Role: Commercial Product Reference. Preserve exact packaging geometry, brand logo, typography, material finish, and colors.]`;
    case "pose":
      return `[Reference Image #${num} — Role: Pose Blueprint. Match exact limb placement, torso orientation, head tilt, and stance.]`;
    case "camera":
    case "composition":
    case "camera_composition":
      return `[Reference Image #${num} — Role: Camera Angle & Composition Reference. Match camera elevation, framing crop, focal perspective, and spatial layout.]`;
    default:
      return `[Reference Image #${num} — Role: ${role}]`;
  }
}

export function normalizeGeminiProviderError(
  err: unknown,
  model: string,
  apiSurface: "generate_content" | "interactions",
  timeoutMs: number,
  apiKey?: string
): Error {
  const redact = (msg: string): string => {
    if (!apiKey || apiKey.length < 6) return msg;
    return msg.split(apiKey).join("[REDACTED]");
  };

  const rawMsg = redact(
    err instanceof Error ? err.message : typeof err === "string" ? err : "Unknown Gemini error"
  );
  const status =
    typeof (err as { status?: unknown })?.status === "number"
      ? ((err as { status: number }).status)
      : typeof (err as { code?: unknown })?.code === "number"
        ? ((err as { code: number }).code)
        : undefined;
  const errName = err instanceof Error ? err.name : "";

  if (
    errName === "AbortError" ||
    errName === "TimeoutError" ||
    /timed?\s*out|timeout|aborted/i.test(rawMsg)
  ) {
    return new Error(
      `Gemini request timed out after ${Math.round(timeoutMs / 1000)}s on model '${model}' (${apiSurface}).`
    );
  }

  if (
    status === 401 ||
    status === 403 ||
    /API_KEY_INVALID|API key not valid|PERMISSION_DENIED|UNAUTHENTICATED/i.test(rawMsg)
  ) {
    return new Error(
      `Gemini authentication failed (HTTP ${status ?? 401}): invalid or unauthorized GEMINI_API_KEY. ${rawMsg}`
    );
  }

  if (
    status === 429 ||
    /RESOURCE_EXHAUSTED|quota|rate[\s_-]*limit|too many requests/i.test(rawMsg)
  ) {
    return new Error(
      `Gemini quota or rate limit exceeded (HTTP 429) for model '${model}': ${rawMsg}`
    );
  }

  if (
    status === 404 ||
    /NOT_FOUND|is not found for API version|not supported for/i.test(rawMsg)
  ) {
    return new Error(
      `Gemini model '${model}' is unavailable or not supported on route '${apiSurface}' (HTTP 404): ${rawMsg}`
    );
  }

  if (status === 400 || /INVALID_ARGUMENT/i.test(rawMsg)) {
    return new Error(
      `Gemini rejected request parameters (HTTP 400) for model '${model}' (${apiSurface}): ${rawMsg}`
    );
  }

  if (err instanceof Error && rawMsg === err.message) {
    return err;
  }
  return new Error(rawMsg);
}

export class GeminiImageProvider implements ImageProvider {
  readonly name = "gemini";
  private readonly resolvedBaseUrl: string;

  constructor(
    private readonly apiKey: string | undefined,
    baseUrl?: string,
    private readonly customTransport?: GeminiInteractionsTransport,
    private readonly customFetch?: typeof fetch
  ) {
    this.resolvedBaseUrl = normalizeGeminiApiBaseUrl(baseUrl);
  }

  private getTransport(
    apiVersion: "v1" | "v1beta",
    timeoutMs: number
  ): Required<GeminiInteractionsTransport> {
    if (this.customTransport) {
      return {
        createInteraction: async (params, options) => {
          if (!this.customTransport?.createInteraction) {
            throw new Error(
              "Mock Gemini transport does not implement createInteraction()."
            );
          }
          return this.customTransport.createInteraction(params, options);
        },
        generateContent: async (params, options) => {
          if (!this.customTransport?.generateContent) {
            throw new Error(
              "Mock Gemini transport does not implement generateContent()."
            );
          }
          return this.customTransport.generateContent(params, options);
        },
      };
    }

    if (!this.apiKey) {
      throw new Error("GEMINI_API_KEY is not configured on the server.");
    }
    const client = new GoogleGenAI({
      apiKey: this.apiKey,
      httpOptions: {
        apiVersion,
        timeout: timeoutMs,
        baseUrl: this.resolvedBaseUrl,
      },
    });
    return {
      async createInteraction(params) {
        const res = await client.interactions.create(
          params as unknown as Parameters<typeof client.interactions.create>[0]
        );
        return res as unknown as GeminiInteractionResponseLike;
      },
      async generateContent(params) {
        const res = await client.models.generateContent(
          params as unknown as Parameters<typeof client.models.generateContent>[0]
        );
        return res as unknown as GeminiGenerateContentResponseLike;
      },
    };
  }

  async generateSingleImage(req: GenerateImageRequest): Promise<GeneratedImageResult> {
    if (!this.apiKey && !this.customTransport) {
      throw new Error("GEMINI_API_KEY is not configured on the server.");
    }

    const routing = resolveGeminiModelRouting(req.model);
    if (!routing.supportsImageOutput) {
      throw new Error(
        `Gemini model '${req.model}' is a text-only model and does not support image generation.`
      );
    }

    const cap = getImageModelCapability(routing.id);
    const effectiveSize = resolveEffectiveGeminiImageSize(
      req.resolution,
      cap.supportedResolutions
    );
    const timeoutMs =
      effectiveSize === "4K" || effectiveSize === "8K" ? 300_000 : 120_000;

    if (routing.primaryApi === "generate_content") {
      return this.generateViaGenerateContent(
        req,
        routing.id,
        effectiveSize,
        timeoutMs
      );
    }
    return this.generateViaInteractions(
      req,
      routing.id,
      effectiveSize,
      cap.apiVersion,
      cap.supportsPngOutput,
      timeoutMs
    );
  }

  private async generateViaGenerateContent(
    req: GenerateImageRequest,
    modelId: string,
    effectiveSize: "1K" | "2K" | "4K" | "8K",
    timeoutMs: number
  ): Promise<GeneratedImageResult> {
    // GenerateContent imageConfig (aspectRatio, imageSize) and per-part mediaResolution require v1beta on @google/genai
    const apiVersion = "v1beta" as const;
    const buildParts = (includeMediaResolution: boolean): Array<Record<string, unknown>> => {
      const built: Array<Record<string, unknown>> = [];
      for (let idx = 0; idx < req.references.length; idx += 1) {
        const ref = req.references[idx];
        built.push({
          text: ref.inlineInstruction || buildRoleFallbackInstruction(idx, ref.role),
        });
        built.push({
          inlineData: {
            mimeType: ref.mimeType,
            data: ref.base64Data,
          },
          ...(includeMediaResolution
            ? {
                mediaResolution: {
                  level: isUltraDetailReferenceRole(ref.role)
                    ? "MEDIA_RESOLUTION_ULTRA_HIGH"
                    : "MEDIA_RESOLUTION_HIGH",
                },
              }
            : {}),
        });
      }
      built.push({
        text: req.prompt,
      });
      return built;
    };

    const imageConfig: Record<string, unknown> = {
      aspectRatio: req.aspectRatio,
      imageSize: effectiveSize,
    };

    const buildPayload = (includeMediaResolution: boolean): Record<string, unknown> => ({
      model: modelId,
      contents: [
        {
          role: "user",
          parts: buildParts(includeMediaResolution),
        },
      ],
      config: {
        responseModalities: ["TEXT", "IMAGE"],
        imageConfig,
      },
    });

    const transport = this.getTransport(apiVersion, timeoutMs);
    let response: GeminiGenerateContentResponseLike;
    try {
      response = await transport.generateContent(buildPayload(true), {
        apiVersion,
        timeoutMs,
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      if (/media[_\s]?resolution/i.test(msg)) {
        try {
          response = await transport.generateContent(buildPayload(false), {
            apiVersion,
            timeoutMs,
          });
        } catch (retryErr) {
          throw normalizeGeminiProviderError(
            retryErr,
            modelId,
            "generate_content",
            timeoutMs,
            this.apiKey
          );
        }
      } else {
        throw normalizeGeminiProviderError(
          err,
          modelId,
          "generate_content",
          timeoutMs,
          this.apiKey
        );
      }
    }

    if (response.promptFeedback?.blockReason) {
      throw new Error(
        `Gemini (${modelId}) blocked image prompt due to ${response.promptFeedback.blockReason}${
          response.promptFeedback.blockReasonMessage
            ? `: ${response.promptFeedback.blockReasonMessage}`
            : ""
        }.`
      );
    }

    let base64Image = "";
    let mimeType = "image/png";
    const textChunks: string[] = [];
    const finishReasons: string[] = [];

    if (Array.isArray(response.candidates)) {
      for (const candidate of response.candidates) {
        if (candidate.finishReason) {
          finishReasons.push(
            candidate.finishMessage
              ? `${candidate.finishReason} (${candidate.finishMessage})`
              : candidate.finishReason
          );
        }
        const candParts = candidate.content?.parts;
        if (!Array.isArray(candParts)) continue;
        for (const part of candParts) {
          // Skip interim thinking-process images/thoughts from Gemini 3 Pro Image
          if (part.thought === true) continue;
          const inline = part.inlineData ?? {
            data: part.inline_data?.data,
            mimeType: part.inline_data?.mime_type,
          };
          if (inline?.data) {
            base64Image = inline.data;
            mimeType = inline.mimeType || mimeType;
          } else if (typeof part.text === "string" && part.text.trim()) {
            textChunks.push(part.text);
          }
        }
      }
    }

    if (!base64Image && typeof response.data === "string" && response.data.length > 0) {
      base64Image = response.data;
    }
    if (textChunks.length === 0 && typeof response.text === "string" && response.text.trim()) {
      textChunks.push(response.text);
    }

    if (!base64Image) {
      const reasonSuffix =
        finishReasons.length > 0 ? ` Finish reason: ${finishReasons.join(", ")}.` : "";
      throw new Error(
        `Gemini (${modelId}) returned no image output via GenerateContent API.${reasonSuffix} Text response: ${
          textChunks.join(" ").slice(0, 240) || "empty"
        }`
      );
    }

    return this.buildImageResult({
      base64Image,
      mimeType,
      model: modelId,
      interactionId: response.responseId,
      textChunks,
      usageTokens: response.usageMetadata?.totalTokenCount,
    });
  }

  private async generateViaInteractions(
    req: GenerateImageRequest,
    modelId: string,
    effectiveSize: "1K" | "2K" | "4K" | "8K",
    defaultApiVersion: "v1" | "v1beta",
    supportsPngOutput: boolean,
    timeoutMs: number
  ): Promise<GeneratedImageResult> {
    const requiresV1Beta =
      defaultApiVersion === "v1beta" ||
      effectiveSize === "8K" ||
      supportsPngOutput;
    const apiVersion: "v1" | "v1beta" = requiresV1Beta ? "v1beta" : "v1";

    const buildInputParts = (
      includeInputResolution: boolean
    ): Array<Record<string, unknown>> => {
      const built: Array<Record<string, unknown>> = [];
      for (let idx = 0; idx < req.references.length; idx += 1) {
        const ref = req.references[idx];
        built.push({
          type: "text",
          text: ref.inlineInstruction || buildRoleFallbackInstruction(idx, ref.role),
        });
        built.push({
          type: "image",
          mime_type: ref.mimeType,
          data: ref.base64Data,
          ...(includeInputResolution
            ? {
                resolution: isUltraDetailReferenceRole(ref.role)
                  ? "ultra_high"
                  : "high",
              }
            : {}),
        });
      }
      built.push({
        type: "text",
        text: req.prompt,
      });
      return built;
    };

    const responseFormat: Record<string, unknown> = {
      type: "image",
      aspect_ratio: req.aspectRatio,
      image_size: effectiveSize,
    };

    if (apiVersion === "v1beta" && supportsPngOutput) {
      responseFormat.mime_type = "image/png";
    }

    const buildPayload = (
      includeEnhancedSharpnessConfig: boolean
    ): Record<string, unknown> => ({
      model: modelId,
      input: buildInputParts(includeEnhancedSharpnessConfig),
      response_format: responseFormat,
      ...(includeEnhancedSharpnessConfig
        ? {
            generation_config: {
              thinking_level: "high",
            },
          }
        : {}),
    });

    // Never pass max_output_tokens to Nano Banana image models per SDK spec
    const transport = this.getTransport(apiVersion, timeoutMs);
    let interaction: GeminiInteractionResponseLike;
    try {
      interaction = await transport.createInteraction(buildPayload(true), {
        apiVersion,
        timeoutMs,
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      if (/thinking_level|resolution/i.test(msg)) {
        try {
          interaction = await transport.createInteraction(buildPayload(false), {
            apiVersion,
            timeoutMs,
          });
        } catch (retryErr) {
          throw normalizeGeminiProviderError(
            retryErr,
            modelId,
            "interactions",
            timeoutMs,
            this.apiKey
          );
        }
      } else {
        throw normalizeGeminiProviderError(
          err,
          modelId,
          "interactions",
          timeoutMs,
          this.apiKey
        );
      }
    }

    if (
      interaction.status === "failed" ||
      interaction.status === "cancelled" ||
      interaction.status === "incomplete"
    ) {
      const errFromList = Array.isArray(interaction.errors)
        ? interaction.errors
            .map((e) =>
              e?.message
                ? e.code
                  ? `[${e.code}] ${e.message}`
                  : e.message
                : ""
            )
            .filter(Boolean)
            .join("; ")
        : "";
      throw new Error(
        `Gemini (${modelId}) interaction ended with status '${interaction.status}': ${
          errFromList || interaction.error?.message || "no image generated"
        }`
      );
    }

    let base64Image = interaction.output_image?.data ?? "";
    let mimeType = interaction.output_image?.mime_type ?? "image/png";
    const textChunks: string[] = [];
    if (interaction.output_text) textChunks.push(interaction.output_text);

    if (!base64Image && Array.isArray(interaction.outputs)) {
      for (const item of interaction.outputs) {
        if (item.type === "thought") continue;
        if (item.type === "image" && item.data) {
          base64Image = item.data;
          mimeType = item.mime_type || mimeType;
        } else if (item.type === "text" && item.text) {
          textChunks.push(item.text);
        }
      }
    }

    if (!base64Image && Array.isArray(interaction.steps)) {
      for (const step of interaction.steps) {
        if (step.type !== "model_output" || !Array.isArray(step.content)) continue;
        for (const item of step.content) {
          if (item.type === "thought") continue;
          if (item.type === "image" && item.data) {
            base64Image = item.data;
            mimeType = item.mime_type || mimeType;
          } else if (item.type === "text" && item.text) {
            textChunks.push(item.text);
          }
        }
      }
    }

    if (!base64Image) {
      throw new Error(
        `Gemini (${modelId}) returned no image output via Interactions API. Text response: ${
          textChunks.join(" ").slice(0, 240) || "empty"
        }`
      );
    }

    return this.buildImageResult({
      base64Image,
      mimeType,
      model: modelId,
      interactionId: interaction.id,
      textChunks,
      usageTokens: interaction.usage?.total_tokens,
    });
  }

  private buildImageResult(input: {
    base64Image: string;
    mimeType: string;
    model: string;
    interactionId?: string;
    textChunks: string[];
    usageTokens?: number;
  }): GeneratedImageResult {
    const bytes = base64ToBytes(input.base64Image);
    let mimeType = input.mimeType;
    let width: number | undefined;
    let height: number | undefined;
    try {
      const meta = parseImageMetadata(bytes);
      mimeType = meta.mimeType;
      width = meta.width;
      height = meta.height;
    } catch {
      // Keep reported mimeType if binary parser cannot read dimensions
    }

    return {
      bytes,
      mimeType,
      width,
      height,
      model: input.model,
      interactionId: input.interactionId,
      textSummary: input.textChunks.join("\n").trim() || undefined,
      usageTokens: input.usageTokens,
    };
  }

  async testConnection(options?: TestConnectionOptions): Promise<ProviderHealthResult> {
    const start = Date.now();
    if (!this.apiKey) {
      return {
        configured: false,
        ok: false,
        latencyMs: 0,
        message: "GEMINI_API_KEY is not configured in server environment.",
        details: {
          keyValid: false,
          modelAvailable: false,
          routeSupported: false,
        },
      };
    }

    const fetchFn = this.customFetch ?? globalThis.fetch;
    const base = this.resolvedBaseUrl;
    const imageModelId = (options?.imageModel || "gemini-3-pro-image").trim();
    const imageRouting = resolveGeminiModelRouting(imageModelId);

    if (!imageRouting.supportsImageOutput) {
      return {
        configured: true,
        ok: false,
        latencyMs: Date.now() - start,
        message: `Configured GEMINI_IMAGE_MODEL '${imageModelId}' is a text-only model and cannot generate images.`,
        details: {
          keyValid: null,
          modelAvailable: false,
          routeSupported: false,
          imageModel: imageRouting.id,
          apiSurface: imageRouting.primaryApi,
        },
      };
    }

    try {
      const modelUrl = `${base}/${imageRouting.apiVersion}/models/${encodeURIComponent(
        imageRouting.id
      )}`;
      const res = await fetchFn(modelUrl, {
        method: "GET",
        headers: {
          "x-goog-api-key": this.apiKey,
        },
        signal: AbortSignal.timeout(15_000),
      });

      if (!res.ok) {
        const body = await res.text().catch(() => "");
        const isInvalidKey =
          res.status === 401 ||
          res.status === 403 ||
          /API_KEY_INVALID|API key not valid|PERMISSION_DENIED|UNAUTHENTICATED/i.test(body);

        if (isInvalidKey) {
          return {
            configured: true,
            ok: false,
            latencyMs: Date.now() - start,
            message: `Invalid GEMINI_API_KEY (HTTP ${res.status}): authentication rejected by Gemini API.`,
            details: {
              keyValid: false,
              modelAvailable: false,
              routeSupported: false,
              imageModel: imageRouting.id,
              apiSurface: imageRouting.primaryApi,
              httpStatus: res.status,
            },
          };
        }

        if (res.status === 429) {
          return {
            configured: true,
            ok: false,
            latencyMs: Date.now() - start,
            message: `Gemini API key is valid, but quota/rate limit (HTTP 429) is currently exceeded.`,
            details: {
              keyValid: true,
              modelAvailable: null,
              routeSupported: null,
              imageModel: imageRouting.id,
              apiSurface: imageRouting.primaryApi,
              httpStatus: 429,
            },
          };
        }

        if (res.status === 404) {
          // Probe models list to distinguish valid key + unavailable model vs wrong baseUrl / bad key
          const listRes = await fetchFn(`${base}/v1beta/models?pageSize=1`, {
            method: "GET",
            headers: { "x-goog-api-key": this.apiKey },
            signal: AbortSignal.timeout(10_000),
          }).catch(() => null);

          if (listRes && (listRes.status === 401 || listRes.status === 403)) {
            return {
              configured: true,
              ok: false,
              latencyMs: Date.now() - start,
              message: `Invalid GEMINI_API_KEY (HTTP ${listRes.status}): authentication rejected by Gemini API.`,
              details: {
                keyValid: false,
                modelAvailable: false,
                routeSupported: false,
                imageModel: imageRouting.id,
                apiSurface: imageRouting.primaryApi,
                httpStatus: listRes.status,
              },
            };
          }

          const keyValid = Boolean(listRes && listRes.ok);
          return {
            configured: true,
            ok: false,
            latencyMs: Date.now() - start,
            message: keyValid
              ? `Gemini API key is valid, but image model '${imageRouting.id}' is not available on ${imageRouting.apiVersion} (HTTP 404). Check model ID or paid tier eligibility.`
              : `Gemini endpoint '${modelUrl}' returned HTTP 404. Verify GEMINI_API_BASE_URL and model ID '${imageRouting.id}'.`,
            details: {
              keyValid,
              modelAvailable: false,
              routeSupported: false,
              imageModel: imageRouting.id,
              apiSurface: imageRouting.primaryApi,
              apiVersion: imageRouting.apiVersion,
              httpStatus: 404,
            },
          };
        }

        return {
          configured: true,
          ok: false,
          latencyMs: Date.now() - start,
          message: `Gemini API (${base}) returned HTTP ${res.status}: ${body.slice(0, 180)}`,
          details: {
            keyValid: res.status < 500 ? false : null,
            modelAvailable: false,
            routeSupported: false,
            imageModel: imageRouting.id,
            apiSurface: imageRouting.primaryApi,
            httpStatus: res.status,
          },
        };
      }

      const modelMeta = (await res.json().catch(() => ({}))) as {
        name?: string;
        supportedGenerationMethods?: string[];
      };
      const methods = Array.isArray(modelMeta.supportedGenerationMethods)
        ? modelMeta.supportedGenerationMethods
        : [];

      if (
        imageRouting.primaryApi === "generate_content" &&
        methods.length > 0 &&
        !methods.includes("generateContent")
      ) {
        return {
          configured: true,
          ok: false,
          latencyMs: Date.now() - start,
          message: `Gemini API key is valid and model '${imageRouting.id}' exists, but it does not support the 'generateContent' route (supported methods: ${methods.join(", ")}).`,
          details: {
            keyValid: true,
            modelAvailable: true,
            routeSupported: false,
            imageModel: imageRouting.id,
            apiSurface: imageRouting.primaryApi,
            supportedGenerationMethods: methods,
          },
        };
      }

      if (
        imageRouting.primaryApi === "interactions" &&
        methods.length > 0 &&
        !methods.some((m) =>
          ["generateContent", "createInteraction", "interactions", "bidiGenerateContent"].includes(
            m
          )
        )
      ) {
        return {
          configured: true,
          ok: false,
          latencyMs: Date.now() - start,
          message: `Gemini model '${imageRouting.id}' does not expose a generative route compatible with Interactions API (supported methods: ${methods.join(", ")}).`,
          details: {
            keyValid: true,
            modelAvailable: true,
            routeSupported: false,
            imageModel: imageRouting.id,
            apiSurface: imageRouting.primaryApi,
            supportedGenerationMethods: methods,
          },
        };
      }

      // Optionally verify configured text model as well if provided
      let textModelVerified: Record<string, unknown> | undefined;
      if (options?.textModel) {
        const textRouting = resolveGeminiModelRouting(options.textModel);
        if (!textRouting.supportsStructuredJson) {
          return {
            configured: true,
            ok: false,
            latencyMs: Date.now() - start,
            message: `Image model '${imageRouting.id}' is ready, but GEMINI_TEXT_MODEL '${textRouting.id}' does not support structured JSON text generation.`,
            details: {
              keyValid: true,
              modelAvailable: true,
              routeSupported: false,
              imageModel: imageRouting.id,
              textModel: textRouting.id,
              textRouteSupported: false,
            },
          };
        }
        const txtRes = await fetchFn(
          `${base}/${textRouting.apiVersion}/models/${encodeURIComponent(textRouting.id)}`,
          {
            method: "GET",
            headers: { "x-goog-api-key": this.apiKey },
            signal: AbortSignal.timeout(10_000),
          }
        );
        if (!txtRes.ok) {
          return {
            configured: true,
            ok: false,
            latencyMs: Date.now() - start,
            message: `Image model '${imageRouting.id}' is ready, but GEMINI_TEXT_MODEL '${textRouting.id}' returned HTTP ${txtRes.status} on ${textRouting.apiVersion}.`,
            details: {
              keyValid: true,
              modelAvailable: false,
              routeSupported: true,
              imageModel: imageRouting.id,
              textModel: textRouting.id,
              textModelAvailable: false,
              httpStatus: txtRes.status,
            },
          };
        }
        textModelVerified = {
          textModel: textRouting.id,
          textApiSurface: textRouting.primaryApi,
          textModelAvailable: true,
        };
      }

      return {
        configured: true,
        ok: true,
        latencyMs: Date.now() - start,
        message: `Gemini API key valid; model '${imageRouting.id}' verified on ${imageRouting.primaryApi} (${imageRouting.apiVersion})${
          textModelVerified ? ` and text model '${textModelVerified.textModel}' ready` : ""
        }.`,
        details: {
          keyValid: true,
          modelAvailable: true,
          routeSupported: true,
          imageModel: imageRouting.id,
          apiSurface: imageRouting.primaryApi,
          apiVersion: imageRouting.apiVersion,
          supportedGenerationMethods: methods,
          ...textModelVerified,
        },
      };
    } catch (err) {
      return {
        configured: true,
        ok: false,
        latencyMs: Date.now() - start,
        message: err instanceof Error ? err.message : "Gemini connection failed",
        details: {
          keyValid: null,
          modelAvailable: null,
          routeSupported: null,
          imageModel: imageRouting.id,
        },
      };
    }
  }
}
