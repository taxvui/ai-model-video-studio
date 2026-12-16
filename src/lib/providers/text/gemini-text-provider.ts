import { GoogleGenAI } from "@google/genai";
import { resolveGeminiModelRouting } from "@/lib/capabilities/matrix";
import { normalizeGeminiApiBaseUrl } from "@/lib/platform/env";
import {
  normalizeGeminiProviderError,
  type GeminiGenerateContentResponseLike,
  type GeminiInteractionResponseLike,
  type GeminiInteractionsTransport,
} from "@/lib/providers/image/gemini-image-provider";
import type { GenerateStructuredJsonRequest, TextProvider } from "./types";

export class GeminiTextProvider implements TextProvider {
  readonly name = "gemini-text";
  private readonly resolvedBaseUrl: string;

  constructor(
    private readonly apiKey: string | undefined,
    baseUrl?: string,
    private readonly customTransport?: GeminiInteractionsTransport
  ) {
    this.resolvedBaseUrl = normalizeGeminiApiBaseUrl(baseUrl);
  }

  async generateStructuredJson<T>(
    req: GenerateStructuredJsonRequest,
    validate: (raw: unknown) => T
  ): Promise<{ data: T; usageTokens?: number }> {
    if (!this.apiKey && !this.customTransport) {
      throw new Error("GEMINI_API_KEY is not configured on the server.");
    }

    const routing = resolveGeminiModelRouting(req.model);
    if (!routing.supportsStructuredJson) {
      throw new Error(
        `Gemini model '${req.model}' does not support structured JSON output (image-generation model cannot be used as GEMINI_TEXT_MODEL).`
      );
    }

    const timeoutMs = 60_000;
    let rawText = "";
    let usageTokens: number | undefined;

    if (routing.primaryApi === "generate_content") {
      const apiVersion = routing.apiVersion;
      const parts: Array<Record<string, unknown>> = [];
      if (req.images && req.images.length > 0) {
        for (const img of req.images) {
          parts.push({
            inlineData: {
              mimeType: img.mimeType,
              data: img.base64Data,
            },
          });
        }
      }
      parts.push({ text: req.prompt });

      const payload: Record<string, unknown> = {
        model: routing.id,
        contents: [{ role: "user", parts }],
        config: {
          responseMimeType: "application/json",
          responseJsonSchema: req.schema,
        },
      };

      let response: GeminiGenerateContentResponseLike;
      try {
        if (this.customTransport) {
          if (!this.customTransport.generateContent) {
            throw new Error(
              "Mock Gemini transport does not implement generateContent()."
            );
          }
          response = await this.customTransport.generateContent(payload, {
            apiVersion,
            timeoutMs,
          });
        } else {
          const client = new GoogleGenAI({
            apiKey: this.apiKey!,
            httpOptions: {
              apiVersion,
              timeout: timeoutMs,
              baseUrl: this.resolvedBaseUrl,
            },
          });
          response = (await client.models.generateContent(
            payload as unknown as Parameters<typeof client.models.generateContent>[0]
          )) as unknown as GeminiGenerateContentResponseLike;
        }
      } catch (err) {
        throw normalizeGeminiProviderError(
          err,
          routing.id,
          "generate_content",
          timeoutMs,
          this.apiKey
        );
      }

      if (response.promptFeedback?.blockReason) {
        throw new Error(
          `Gemini (${routing.id}) blocked structured JSON request due to ${response.promptFeedback.blockReason}.`
        );
      }

      if (Array.isArray(response.candidates)) {
        for (const candidate of response.candidates) {
          for (const part of candidate.content?.parts ?? []) {
            if (part.thought === true) continue;
            if (typeof part.text === "string") {
              rawText += part.text;
            }
          }
        }
      }
      if (!rawText && typeof response.text === "string") {
        rawText = response.text;
      }
      usageTokens = response.usageMetadata?.totalTokenCount;
    } else {
      const apiVersion = routing.apiVersion;
      const input: unknown =
        req.images && req.images.length > 0
          ? [
              ...req.images.map((img) => ({
                type: "image",
                mime_type: img.mimeType,
                data: img.base64Data,
              })),
              { type: "text", text: req.prompt },
            ]
          : req.prompt;

      const payload: Record<string, unknown> = {
        model: routing.id,
        input,
        response_format: {
          type: "text",
          mime_type: "application/json",
          schema: req.schema,
        },
      };

      let response: GeminiInteractionResponseLike;
      try {
        if (this.customTransport) {
          if (!this.customTransport.createInteraction) {
            throw new Error(
              "Mock Gemini transport does not implement createInteraction()."
            );
          }
          response = await this.customTransport.createInteraction(payload, {
            apiVersion,
            timeoutMs,
          });
        } else {
          const client = new GoogleGenAI({
            apiKey: this.apiKey!,
            httpOptions: {
              apiVersion,
              timeout: timeoutMs,
              baseUrl: this.resolvedBaseUrl,
            },
          });
          response = (await client.interactions.create(
            payload as unknown as Parameters<typeof client.interactions.create>[0]
          )) as unknown as GeminiInteractionResponseLike;
        }
      } catch (err) {
        throw normalizeGeminiProviderError(
          err,
          routing.id,
          "interactions",
          timeoutMs,
          this.apiKey
        );
      }

      if (
        response.status === "failed" ||
        response.status === "cancelled" ||
        response.status === "incomplete"
      ) {
        throw new Error(
          `Gemini (${routing.id}) structured JSON interaction ended with status '${response.status}': ${
            response.error?.message || "empty output"
          }`
        );
      }

      rawText = response.output_text ?? "";
      if (!rawText && Array.isArray(response.outputs)) {
        for (const item of response.outputs) {
          if (item.type === "thought") continue;
          if (item.type === "text" && item.text) {
            rawText += item.text;
          }
        }
      }
      if (!rawText && Array.isArray(response.steps)) {
        for (const step of response.steps) {
          if (step.type !== "model_output" || !Array.isArray(step.content)) continue;
          for (const item of step.content) {
            if (item.type === "thought") continue;
            if (item.type === "text" && item.text) {
              rawText += item.text;
            }
          }
        }
      }
      usageTokens = response.usage?.total_tokens;
    }

    if (!rawText.trim()) {
      throw new Error(`Gemini (${routing.id}) returned empty structured JSON output.`);
    }

    let parsed: unknown;
    try {
      const cleaned = rawText
        .trim()
        .replace(/^```json\s*/i, "")
        .replace(/^```\s*/i, "")
        .replace(/\s*```$/i, "");
      parsed = JSON.parse(cleaned);
    } catch (err) {
      throw new Error(
        `Gemini returned invalid JSON for structured output: ${
          err instanceof Error ? err.message : "parse error"
        }`
      );
    }

    return {
      data: validate(parsed),
      usageTokens,
    };
  }
}
