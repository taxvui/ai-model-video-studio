import { GoogleGenAI } from "@google/genai";
import { getImageModelCapability } from "@/lib/capabilities/matrix";
import { parseImageMetadata } from "@/lib/media/image-metadata";
import { normalizeGeminiApiBaseUrl } from "@/lib/platform/env";
import { base64ToBytes } from "@/lib/security/crypto";
import type {
  GeneratedImageResult,
  GenerateImageRequest,
  ImageProvider,
  ProviderHealthResult,
} from "./types";

export interface GeminiInteractionResponseLike {
  id?: string;
  output_text?: string | null;
  output_image?: { data?: string; mime_type?: string } | null;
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

export interface GeminiInteractionsTransport {
  createInteraction(
    params: Record<string, unknown>,
    options: { apiVersion: "v1" | "v1beta"; timeoutMs: number }
  ): Promise<GeminiInteractionResponseLike>;
}

export class GeminiImageProvider implements ImageProvider {
  readonly name = "gemini";
  private readonly resolvedBaseUrl: string;

  constructor(
    private readonly apiKey: string | undefined,
    baseUrl?: string,
    private readonly customTransport?: GeminiInteractionsTransport
  ) {
    this.resolvedBaseUrl = normalizeGeminiApiBaseUrl(baseUrl);
  }

  private getTransport(apiVersion: "v1" | "v1beta", timeoutMs: number): GeminiInteractionsTransport {
    if (this.customTransport) return this.customTransport;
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
    };
  }

  async generateSingleImage(req: GenerateImageRequest): Promise<GeneratedImageResult> {
    if (!this.apiKey && !this.customTransport) {
      throw new Error("GEMINI_API_KEY is not configured on the server.");
    }

    const cap = getImageModelCapability(req.model);
    const requiresV1Beta =
      cap.apiVersion === "v1beta" ||
      req.resolution === "8K" ||
      (cap.supportsPngOutput && req.resolution === "4K");
    const apiVersion: "v1" | "v1beta" = requiresV1Beta ? "v1beta" : "v1";
    const timeoutMs = req.resolution === "4K" || req.resolution === "8K" ? 300_000 : 120_000;

    // Interleave explicit per-image role & spatial-isolation instructions immediately
    // before each reference image so Nano Banana binds pose/camera vs face vs outfit cleanly
    const inputParts: Array<Record<string, unknown>> = [];
    for (let idx = 0; idx < req.references.length; idx += 1) {
      const ref = req.references[idx];
      inputParts.push({
        type: "text",
        text:
          ref.inlineInstruction ||
          `[Reference Image #${idx + 1} — Role: ${ref.role}]`,
      });
      inputParts.push({
        type: "image",
        mime_type: ref.mimeType,
        data: ref.base64Data,
      });
    }
    inputParts.push({
      type: "text",
      text: req.prompt,
    });

    const responseFormat: Record<string, unknown> = {
      type: "image",
      aspect_ratio: req.aspectRatio,
    };

    if (req.resolution !== "Auto") {
      responseFormat.image_size = req.resolution;
    }
    if (apiVersion === "v1beta" && cap.supportsPngOutput) {
      responseFormat.mime_type = "image/png";
    }

    const payload: Record<string, unknown> = {
      model: req.model,
      input: inputParts,
      response_format: responseFormat,
    };

    // Never pass max_output_tokens to Nano Banana image models per SDK spec
    const transport = this.getTransport(apiVersion, timeoutMs);
    const interaction = await transport.createInteraction(payload, {
      apiVersion,
      timeoutMs,
    });

    let base64Image = interaction.output_image?.data ?? "";
    let mimeType = interaction.output_image?.mime_type ?? "image/png";
    const textChunks: string[] = [];
    if (interaction.output_text) textChunks.push(interaction.output_text);

    if (!base64Image && Array.isArray(interaction.steps)) {
      for (const step of interaction.steps) {
        if (step.type !== "model_output" || !Array.isArray(step.content)) continue;
        for (const item of step.content) {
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
        `Gemini (${req.model}) returned no image output. Text response: ${
          textChunks.join(" ").slice(0, 200) || "empty"
        }`
      );
    }

    const bytes = base64ToBytes(base64Image);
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
      model: req.model,
      interactionId: interaction.id,
      textSummary: textChunks.join("\n").trim() || undefined,
      usageTokens: interaction.usage?.total_tokens,
    };
  }

  async testConnection(): Promise<ProviderHealthResult> {
    const start = Date.now();
    if (!this.apiKey) {
      return {
        configured: false,
        ok: false,
        latencyMs: 0,
        message: "GEMINI_API_KEY is not configured in server environment.",
      };
    }

    const base = this.resolvedBaseUrl;
    try {
      const res = await fetch(`${base}/v1beta/models?pageSize=1`, {
        method: "GET",
        headers: {
          "x-goog-api-key": this.apiKey,
        },
        signal: AbortSignal.timeout(15_000),
      });
      if (!res.ok) {
        const body = await res.text().catch(() => "");
        return {
          configured: true,
          ok: false,
          latencyMs: Date.now() - start,
          message: `Gemini API (${base}) returned HTTP ${res.status}: ${body.slice(0, 180)}`,
        };
      }
      return {
        configured: true,
        ok: true,
        latencyMs: Date.now() - start,
        message: `Connected to Gemini API (${base}) successfully.`,
      };
    } catch (err) {
      return {
        configured: true,
        ok: false,
        latencyMs: Date.now() - start,
        message: err instanceof Error ? err.message : "Gemini connection failed",
      };
    }
  }
}
