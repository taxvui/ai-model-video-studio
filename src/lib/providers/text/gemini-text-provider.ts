import { GoogleGenAI } from "@google/genai";
import { normalizeGeminiApiBaseUrl } from "@/lib/platform/env";
import type { GeminiInteractionsTransport } from "@/lib/providers/image/gemini-image-provider";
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
      model: req.model,
      input,
      response_format: {
        type: "text",
        mime_type: "application/json",
        schema: req.schema,
      },
    };

    let response;
    if (this.customTransport) {
      response = await this.customTransport.createInteraction(payload, {
        apiVersion: "v1",
        timeoutMs: 60_000,
      });
    } else {
      const client = new GoogleGenAI({
        apiKey: this.apiKey!,
        httpOptions: {
          apiVersion: "v1",
          timeout: 60_000,
          baseUrl: this.resolvedBaseUrl,
        },
      });
      response = (await client.interactions.create(
        payload as unknown as Parameters<typeof client.interactions.create>[0]
      )) as unknown as {
        output_text?: string | null;
        steps?: Array<{
          type?: string;
          content?: Array<{ type?: string; text?: string }>;
        }>;
        usage?: { total_tokens?: number };
      };
    }

    let rawText = response.output_text ?? "";
    if (!rawText && Array.isArray(response.steps)) {
      for (const step of response.steps) {
        if (step.type !== "model_output" || !Array.isArray(step.content)) continue;
        for (const item of step.content) {
          if (item.type === "text" && item.text) {
            rawText += item.text;
          }
        }
      }
    }

    if (!rawText.trim()) {
      throw new Error(`Gemini (${req.model}) returned empty structured JSON output.`);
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
      usageTokens: response.usage?.total_tokens,
    };
  }
}
