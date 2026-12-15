export interface GenerateStructuredJsonRequest {
  model: string;
  prompt: string;
  schema: Record<string, unknown>;
  images?: Array<{ mimeType: string; base64Data: string }>;
}

export interface TextProvider {
  readonly name: string;
  generateStructuredJson<T>(
    req: GenerateStructuredJsonRequest,
    validate: (raw: unknown) => T
  ): Promise<{ data: T; usageTokens?: number }>;
}
