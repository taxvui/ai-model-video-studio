import {
  getVideoModelCapability,
  type VideoAspectRatio,
  type VideoMode,
  type VideoResolution,
} from "@/lib/capabilities/matrix";
import { normalizeGeminiApiBaseUrl } from "@/lib/platform/env";
import {
  extractGeminiFileId,
  isValidGeminiInteractionId,
} from "@/lib/providers/image/gemini-history";
import { normalizeGeminiProviderError } from "@/lib/providers/image/gemini-image-provider";
import type { ProviderHealthResult } from "@/lib/providers/image/types";
import { describeKlingCameraMovement } from "@/lib/providers/video/kling-video-provider";
import { bytesToBase64 } from "@/lib/security/crypto";
import { isAllowedGeminiDownloadUrl, ssrfSafeFetch } from "@/lib/security/ssrf";
import type {
  NormalizedProviderVideoStatus,
  QueryVideoTaskResult,
  SubmitVideoTaskRequest,
  SubmitVideoTaskResult,
  VideoProvider,
} from "./types";

export const GEMINI_INTERACTION_TASK_PREFIX = "gem_int:";
export const GEMINI_VEO_OPERATION_TASK_PREFIX = "veo_op:";

export function isGeminiVideoTaskId(taskId: string | null | undefined): boolean {
  if (!taskId) return false;
  return (
    taskId.startsWith(GEMINI_INTERACTION_TASK_PREFIX) ||
    taskId.startsWith(GEMINI_VEO_OPERATION_TASK_PREFIX)
  );
}

interface ParsedInlineImage {
  mimeType: string;
  base64Data: string;
}

interface RawGeminiInteractionVideoPart {
  type?: string;
  text?: string;
  uri?: string;
  data?: string;
  mime_type?: string;
  mimeType?: string;
}

interface RawGeminiInteractionPollResponse {
  id?: string;
  status?: string;
  error?: { code?: string | number; message?: string };
  output_text?: string | null;
  output_video?: RawGeminiInteractionVideoPart | null;
  outputs?: RawGeminiInteractionVideoPart[];
  steps?: Array<{
    type?: string;
    role?: string;
    content?: RawGeminiInteractionVideoPart[];
  }>;
}

interface RawGeminiFileStatusResponse {
  name?: string;
  uri?: string;
  state?: string;
  mimeType?: string;
  error?: { code?: number; message?: string };
}

interface RawVeoOperationResponse {
  name?: string;
  done?: boolean;
  error?: { code?: number; message?: string };
  response?: {
    generateVideoResponse?: {
      generatedSamples?: Array<{
        video?: {
          uri?: string;
          bytesBase64Encoded?: string;
          mimeType?: string;
        };
      }>;
      raiMediaFilteredCount?: number;
      raiMediaFilteredReasons?: string[];
    };
    generatedVideos?: Array<{
      video?: {
        uri?: string;
        videoBytes?: string;
        bytesBase64Encoded?: string;
        mimeType?: string;
      };
    }>;
    videos?: Array<{
      uri?: string;
      bytesBase64Encoded?: string;
      mimeType?: string;
    }>;
  };
}

const SAFE_VEO_OPERATION_NAME_RE = /^[a-zA-Z0-9][a-zA-Z0-9/_.-]{2,240}$/;

function normalizeGeminiVideoAspectRatio(
  requested: VideoAspectRatio
): "9:16" | "16:9" {
  if (requested === "16:9" || requested === "4:3" || requested === "21:9") {
    return "16:9";
  }
  return "9:16";
}

function normalizeGeminiVideoResolution(
  requested: VideoResolution
): "720p" | "1080p" | "4k" {
  if (requested === "4k") return "4k";
  if (requested === "1080p") return "1080p";
  return "720p";
}

function buildGeminiVideoPrompt(
  req: SubmitVideoTaskRequest,
  bindingNotes: string[]
): string {
  const cameraCue = describeKlingCameraMovement(req.cameraControl);
  const parts: string[] = [];

  if (bindingNotes.length > 0) {
    parts.push(bindingNotes.join(" "));
  }
  if (req.prompt.trim()) {
    parts.push(req.prompt.trim());
  }
  parts.push(
    "Maintain tall adult fashion-model body proportions (175 cm, 7.5–8 heads tall, slender proportional legs, natural head-to-shoulder scale) and realistic commercial cinematography without vertical squashing."
  );
  if (
    cameraCue &&
    !req.prompt.toLowerCase().includes(cameraCue.toLowerCase())
  ) {
    parts.push(cameraCue);
  }
  if (req.nativeAudio === false) {
    parts.push(
      "Silent video: no spoken dialogue, no background music, and no extra sound effects."
    );
  }
  if (req.negativePrompt?.trim()) {
    parts.push(`Avoid: ${req.negativePrompt.trim()}.`);
  }

  return parts.filter(Boolean).join(" ").slice(0, 10_000);
}

export class GeminiVideoProvider implements VideoProvider {
  readonly name = "gemini";
  private readonly baseUrl: string;
  private readonly apiKey?: string;
  private readonly requestTimeoutMs: number;

  constructor(
    apiKey?: string,
    baseUrl?: string,
    private readonly fetchImpl: typeof fetch = fetch,
    options?: { requestTimeoutMs?: number }
  ) {
    this.apiKey = apiKey?.trim() || undefined;
    this.baseUrl = normalizeGeminiApiBaseUrl(baseUrl);
    this.requestTimeoutMs = options?.requestTimeoutMs ?? 45_000;
  }

  private assertConfigured(): string {
    if (!this.apiKey) {
      throw new Error(
        "GEMINI_API_KEY is not configured on the server. Set GEMINI_API_KEY to generate videos with Gemini Omni 1.2 Flash or Google Veo 3.1."
      );
    }
    return this.apiKey;
  }

  private async resolveImageInput(raw: string): Promise<ParsedInlineImage> {
    const trimmed = raw.trim();
    if (trimmed.startsWith("data:")) {
      const match = /^data:([^;,]+);base64,([\s\S]+)$/i.exec(trimmed);
      if (match) {
        return {
          mimeType: match[1].trim().toLowerCase() || "image/png",
          base64Data: match[2].replace(/\s+/g, ""),
        };
      }
    }

    if (/^https?:\/\//i.test(trimmed)) {
      const res =
        this.fetchImpl !== fetch
          ? await this.fetchImpl(trimmed, { method: "GET" })
          : await ssrfSafeFetch(
              trimmed,
              { method: "GET" },
              { maxBytes: 25 * 1024 * 1024, timeoutMs: 30_000 }
            );
      if (!res.ok) {
        throw new Error(
          `Failed to load reference image for Gemini/Veo video (HTTP ${res.status}).`
        );
      }
      const bytes = new Uint8Array(await res.arrayBuffer());
      const headerMime =
        res.headers.get("content-type")?.split(";")[0]?.trim().toLowerCase() ?? "";
      return {
        mimeType: headerMime.startsWith("image/") ? headerMime : "image/png",
        base64Data: bytesToBase64(bytes),
      };
    }

    return {
      mimeType: "image/png",
      base64Data: trimmed.replace(/\s+/g, ""),
    };
  }

  private async requestGeminiJson<T>(
    method: "GET" | "POST",
    pathWithQuery: string,
    modelForError: string,
    body?: Record<string, unknown>
  ): Promise<{ httpStatus: number; data: T | null; rawText: string }> {
    const key = this.assertConfigured();
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), this.requestTimeoutMs);

    try {
      const res = await this.fetchImpl(`${this.baseUrl}${pathWithQuery}`, {
        method,
        headers: {
          "x-goog-api-key": key,
          "Content-Type": "application/json",
          Accept: "application/json",
        },
        body: body ? JSON.stringify(body) : undefined,
        signal: controller.signal,
      });

      const rawText = await res.text();
      if (!res.ok) {
        return { httpStatus: res.status, data: null, rawText };
      }

      if (!rawText.trim()) {
        return { httpStatus: res.status, data: {} as T, rawText: "" };
      }

      return {
        httpStatus: res.status,
        data: JSON.parse(rawText) as T,
        rawText,
      };
    } catch (err) {
      throw normalizeGeminiProviderError(
        err,
        modelForError,
        "interactions",
        this.requestTimeoutMs,
        key
      );
    } finally {
      clearTimeout(timer);
    }
  }

  private throwGeminiHttpError(
    httpStatus: number,
    rawText: string,
    model: string,
    isVeoLro: boolean
  ): never {
    let parsedMsg = rawText.slice(0, 500);
    try {
      const parsed = JSON.parse(rawText) as {
        error?: { message?: string; status?: string };
      };
      if (parsed?.error?.message) {
        parsedMsg = parsed.error.message;
      }
    } catch {
      // keep raw text snippet
    }

    if (isVeoLro && httpStatus === 404) {
      throw new Error(
        `Google Veo model '${model}' is not available on this GEMINI_API_KEY endpoint (HTTP 404: ${parsedMsg}). Switch to 'Gemini Omni 1.2 Flash' (gemini-omni-1.2-flash), Google's active Gemini API video generation model.`
      );
    }

    throw normalizeGeminiProviderError(
      Object.assign(new Error(`HTTP ${httpStatus}: ${parsedMsg}`), {
        status: httpStatus,
      }),
      model,
      "interactions",
      this.requestTimeoutMs,
      this.apiKey
    );
  }

  /**
   * Builds background Interactions API v1beta payload for Gemini Omni 1.2 Flash (`gemini-omni-1.2-flash`).
   * Uses natural-language image binding (no deprecated <FIRST_FRAME> / <IMAGE_REF_N> XML tags).
   */
  async buildOmniInteractionsPayload(
    req: SubmitVideoTaskRequest
  ): Promise<Record<string, unknown>> {
    const cap = getVideoModelCapability(req.model);
    const aspectRatio = normalizeGeminiVideoAspectRatio(req.aspectRatio);
    const resolution = normalizeGeminiVideoResolution(req.resolution);

    const hasFirst = Boolean(req.firstFrameUrl?.trim());
    const hasLast = Boolean(req.lastFrameUrl?.trim()) && cap.supportsTailFrame;

    // Two-frame Start+End keyframe generation supports 3s..10s; other modes support 3s..15s
    const maxAllowedSec = hasFirst && hasLast ? 10 : 15;
    const durationSec = Math.min(
      maxAllowedSec,
      Math.max(3, Math.round(req.durationSeconds))
    );

    const inputParts: Array<Record<string, unknown>> = [];
    const bindingNotes: string[] = [];

    if (hasFirst && hasLast && req.firstFrameUrl && req.lastFrameUrl) {
      const startImg = await this.resolveImageInput(req.firstFrameUrl);
      const endImg = await this.resolveImageInput(req.lastFrameUrl);
      inputParts.push(
        {
          type: "image",
          mime_type: startImg.mimeType,
          data: startImg.base64Data,
        },
        {
          type: "image",
          mime_type: endImg.mimeType,
          data: endImg.base64Data,
        }
      );
      bindingNotes.push(
        "Use the first image as the exact starting frame and the second image as the final frame, transitioning smoothly between them while preserving exact model facial identity and outfit design."
      );
    } else if (hasFirst && req.firstFrameUrl) {
      const startImg = await this.resolveImageInput(req.firstFrameUrl);
      inputParts.push({
        type: "image",
        mime_type: startImg.mimeType,
        data: startImg.base64Data,
      });

      const extraRefs =
        req.mode === "omni" && req.referImageUrls?.length
          ? req.referImageUrls.slice(0, 5)
          : [];

      if (extraRefs.length === 0) {
        bindingNotes.push(
          "Use this image as the exact starting frame, preserving the model's facial identity, hairstyle, and exact 1:1 garment design."
        );
      } else {
        bindingNotes.push("Use image 1 as the exact starting frame.");
        for (let i = 0; i < extraRefs.length; i += 1) {
          const ref = extraRefs[i];
          const parsed = await this.resolveImageInput(ref.url);
          inputParts.push({
            type: "image",
            mime_type: parsed.mimeType,
            data: parsed.base64Data,
          });
          const imgNum = i + 2;
          bindingNotes.push(
            `Preserve ${ref.roleLabel || "subject identity and garment details"} strictly from image ${imgNum}.`
          );
        }
      }
    } else if (req.referImageUrls?.length) {
      const refs = req.referImageUrls.slice(0, 6);
      for (let i = 0; i < refs.length; i += 1) {
        const ref = refs[i];
        const parsed = await this.resolveImageInput(ref.url);
        inputParts.push({
          type: "image",
          mime_type: parsed.mimeType,
          data: parsed.base64Data,
        });
        bindingNotes.push(
          `Use image ${i + 1} as the reference for ${ref.roleLabel || "subject identity and styling"}.`
        );
      }
    }

    inputParts.push({
      type: "text",
      text: buildGeminiVideoPrompt(req, bindingNotes),
    });

    return {
      model: cap.id,
      background: true,
      store: true,
      input: inputParts,
      response_format: {
        type: "video",
        delivery: "uri",
        aspect_ratio: aspectRatio,
        duration: `${durationSec}s`,
        resolution,
      },
    };
  }

  /**
   * Builds Google Veo 3.1 `:predictLongRunning` REST payload.
   * Enforces Veo API rule: durationSeconds MUST be 8 whenever resolution is 1080p/4k,
   * lastFrame interpolation is used, or referenceImages are attached.
   */
  async buildVeoPredictLongRunningPayload(
    req: SubmitVideoTaskRequest
  ): Promise<{ endpointPath: string; body: Record<string, unknown> }> {
    const cap = getVideoModelCapability(req.model);
    const aspectRatio = normalizeGeminiVideoAspectRatio(req.aspectRatio);
    const resolution = normalizeGeminiVideoResolution(req.resolution);

    const instance: Record<string, unknown> = {};
    const bindingNotes: string[] = [];

    const hasFirst = Boolean(req.firstFrameUrl?.trim());
    const hasLast = Boolean(req.lastFrameUrl?.trim()) && cap.supportsTailFrame;
    const hasOmniRefs =
      req.mode === "omni" && Boolean(req.referImageUrls?.length);

    if (hasOmniRefs && !hasLast) {
      // Veo 3.1 referenceImages mode supports up to 3 asset reference images
      const combinedRefs: Array<{ url: string; roleLabel?: string }> = [];
      if (hasFirst && req.firstFrameUrl) {
        combinedRefs.push({
          url: req.firstFrameUrl,
          roleLabel: "primary starting model composition",
        });
      }
      for (const r of req.referImageUrls ?? []) {
        if (combinedRefs.length >= 3) break;
        combinedRefs.push({ url: r.url, roleLabel: r.roleLabel });
      }

      const referenceImages: Array<Record<string, unknown>> = [];
      for (let i = 0; i < combinedRefs.length; i += 1) {
        const parsed = await this.resolveImageInput(combinedRefs[i].url);
        referenceImages.push({
          image: {
            bytesBase64Encoded: parsed.base64Data,
            mimeType: parsed.mimeType,
          },
          referenceType: "asset",
        });
        if (combinedRefs[i].roleLabel) {
          bindingNotes.push(
            `Preserve ${combinedRefs[i].roleLabel} from reference asset #${i + 1}.`
          );
        }
      }
      if (referenceImages.length > 0) {
        instance.referenceImages = referenceImages;
      }
    } else {
      if (hasFirst && req.firstFrameUrl) {
        const first = await this.resolveImageInput(req.firstFrameUrl);
        instance.image = {
          bytesBase64Encoded: first.base64Data,
          mimeType: first.mimeType,
        };
      }
      if (hasLast && req.lastFrameUrl) {
        const last = await this.resolveImageInput(req.lastFrameUrl);
        instance.lastFrame = {
          bytesBase64Encoded: last.base64Data,
          mimeType: last.mimeType,
        };
      }
    }

    instance.prompt = buildGeminiVideoPrompt(req, bindingNotes);

    const requires8s =
      resolution === "1080p" ||
      resolution === "4k" ||
      Boolean(instance.lastFrame) ||
      Boolean(instance.referenceImages);

    const rounded = Math.round(req.durationSeconds);
    const durationSeconds = requires8s
      ? 8
      : rounded === 4 || rounded === 6 || rounded === 8
        ? rounded
        : 8;

    const parameters: Record<string, unknown> = {
      aspectRatio,
      resolution,
      durationSeconds,
      personGeneration: "allow_adult",
    };

    return {
      endpointPath: `/v1beta/models/${encodeURIComponent(cap.id)}:predictLongRunning`,
      body: {
        instances: [instance],
        parameters,
      },
    };
  }

  async submitVideoTask(
    req: SubmitVideoTaskRequest
  ): Promise<SubmitVideoTaskResult> {
    const cap = getVideoModelCapability(req.model);

    if (req.mode === "effects") {
      throw new Error(
        `Kling Effect Templates are not supported on Google model '${cap.id}'. Choose Image-to-Video, Multi-Ref, or Text-to-Video.`
      );
    }

    if (cap.apiProtocol === "veo_lro") {
      const veo = await this.buildVeoPredictLongRunningPayload(req);
      const res = await this.requestGeminiJson<{ name?: string; done?: boolean }>(
        "POST",
        veo.endpointPath,
        cap.id,
        veo.body
      );
      if (!res.data) {
        this.throwGeminiHttpError(res.httpStatus, res.rawText, cap.id, true);
      }
      const opName = res.data.name?.trim();
      if (!opName) {
        throw new Error(
          `Google Veo (${cap.id}) accepted request without returning an operation name.`
        );
      }
      return {
        taskId: `${GEMINI_VEO_OPERATION_TASK_PREFIX}${opName}`,
        rawStatus: res.data.done ? "done" : "running",
      };
    }

    // Default: Gemini Interactions API v1beta (`gemini-omni-1.2-flash`)
    const payload = await this.buildOmniInteractionsPayload(req);
    const res = await this.requestGeminiJson<{ id?: string; status?: string }>(
      "POST",
      "/v1beta/interactions",
      cap.id,
      payload
    );
    if (!res.data) {
      this.throwGeminiHttpError(res.httpStatus, res.rawText, cap.id, false);
    }
    const interactionId = res.data.id?.trim();
    if (!interactionId) {
      throw new Error(
        `Gemini Interactions API (${cap.id}) accepted video task without returning an interaction ID.`
      );
    }
    return {
      taskId: `${GEMINI_INTERACTION_TASK_PREFIX}${interactionId}`,
      rawStatus: res.data.status || "in_progress",
    };
  }

  private extractVideoFromInteraction(
    data: RawGeminiInteractionPollResponse
  ): {
    uri?: string;
    hasInlineData: boolean;
    mediaOutputIndex: number;
    textExplanation?: string;
  } {
    const candidates: RawGeminiInteractionVideoPart[] = [];
    const texts: string[] = [];

    if (typeof data.output_text === "string" && data.output_text.trim()) {
      texts.push(data.output_text.trim());
    }
    if (data.output_video && typeof data.output_video === "object") {
      candidates.push({ ...data.output_video, type: "video" });
    }
    if (Array.isArray(data.outputs)) {
      for (const out of data.outputs) {
        if (!out || typeof out !== "object") continue;
        if (typeof out.text === "string" && out.text.trim()) {
          texts.push(out.text.trim());
        }
        candidates.push(out);
      }
    }
    if (Array.isArray(data.steps)) {
      for (const step of data.steps) {
        if (step.type === "user_input" || step.role === "user") continue;
        if (!Array.isArray(step.content)) continue;
        for (const part of step.content) {
          if (!part || typeof part !== "object") continue;
          if (typeof part.text === "string" && part.text.trim()) {
            texts.push(part.text.trim());
          }
          candidates.push(part);
        }
      }
    }

    let mediaIdx = 0;
    for (const part of candidates) {
      const partType = (part.type ?? "").toLowerCase();
      const mime = (part.mime_type ?? part.mimeType ?? "").toLowerCase();
      const isVideo = partType === "video" || mime.startsWith("video/");
      const isImage = partType === "image" || mime.startsWith("image/");

      if (isVideo && (part.uri || part.data)) {
        return {
          uri: part.uri?.trim() || undefined,
          hasInlineData: Boolean(part.data?.trim()),
          mediaOutputIndex: mediaIdx,
          textExplanation: texts.join(" ").slice(0, 400) || undefined,
        };
      }
      if ((isVideo || isImage) && (part.uri || part.data)) {
        mediaIdx += 1;
      }
    }

    return {
      hasInlineData: false,
      mediaOutputIndex: 0,
      textExplanation: texts.join(" ").slice(0, 400) || undefined,
    };
  }

  private async verifyGeminiFileReady(
    taskId: string,
    fileId: string
  ): Promise<QueryVideoTaskResult> {
    const fileRes = await this.requestGeminiJson<RawGeminiFileStatusResponse>(
      "GET",
      `/v1beta/files/${encodeURIComponent(fileId)}`,
      "gemini-files"
    );

    if (fileRes.data) {
      const state = (fileRes.data.state ?? "").toUpperCase();
      if (state === "PROCESSING" || state === "STATE_UNSPECIFIED") {
        return {
          taskId,
          status: "processing",
          rawStatus: `file_${state.toLowerCase()}`,
        };
      }
      if (state === "FAILED") {
        return {
          taskId,
          status: "failed",
          rawStatus: "file_failed",
          errorMessage:
            fileRes.data.error?.message ||
            `Gemini Files post-processing failed for files/${fileId}.`,
        };
      }
    }

    return {
      taskId,
      status: "completed",
      rawStatus: "completed",
      videoUrl: `gemini://file/${fileId}`,
      providerVideoId: fileId,
    };
  }

  private async queryInteractionVideoTask(
    taskId: string,
    interactionId: string
  ): Promise<QueryVideoTaskResult> {
    if (!isValidGeminiInteractionId(interactionId)) {
      return {
        taskId,
        status: "failed",
        rawStatus: "invalid_id",
        errorMessage: "Invalid Gemini Interaction ID.",
      };
    }

    const res = await this.requestGeminiJson<RawGeminiInteractionPollResponse>(
      "GET",
      `/v1beta/interactions/${encodeURIComponent(interactionId)}`,
      "gemini-omni-1.2-flash"
    );
    if (!res.data) {
      this.throwGeminiHttpError(
        res.httpStatus,
        res.rawText,
        "gemini-omni-1.2-flash",
        false
      );
    }

    const rawStatus = (res.data.status ?? "in_progress").trim().toLowerCase();
    if (
      rawStatus === "failed" ||
      rawStatus === "error" ||
      rawStatus === "cancelled" ||
      rawStatus === "canceled" ||
      rawStatus === "expired"
    ) {
      return {
        taskId,
        status: "failed",
        rawStatus,
        errorMessage:
          res.data.error?.message ||
          `Gemini video interaction ended with status '${rawStatus}'.`,
      };
    }

    if (rawStatus === "queued" || rawStatus === "pending") {
      return { taskId, status: "queued", rawStatus };
    }

    const extracted = this.extractVideoFromInteraction(res.data);

    if (
      rawStatus !== "completed" &&
      rawStatus !== "succeeded" &&
      !extracted.uri &&
      !extracted.hasInlineData
    ) {
      return {
        taskId,
        status: "processing",
        rawStatus: rawStatus || "in_progress",
      };
    }

    if (extracted.uri) {
      const fileId = extractGeminiFileId(extracted.uri);
      if (fileId) {
        return this.verifyGeminiFileReady(taskId, fileId);
      }
      if (isAllowedGeminiDownloadUrl(extracted.uri, this.baseUrl)) {
        return {
          taskId,
          status: "completed",
          rawStatus: "completed",
          videoUrl: extracted.uri,
          providerVideoId: interactionId,
        };
      }
    }

    if (extracted.hasInlineData) {
      return {
        taskId,
        status: "completed",
        rawStatus: "completed",
        videoUrl: `gemini://interaction/${interactionId}:${extracted.mediaOutputIndex}`,
        providerVideoId: interactionId,
      };
    }

    return {
      taskId,
      status: "failed",
      rawStatus: "no_video_output",
      errorMessage:
        extracted.textExplanation ||
        "Gemini interaction completed without producing a video output (prompt or reference image may have triggered safety filtering).",
    };
  }

  private async queryVeoOperationTask(
    taskId: string,
    operationName: string
  ): Promise<QueryVideoTaskResult> {
    const cleanOp = operationName.trim().replace(/^\/+/, "");
    if (
      !SAFE_VEO_OPERATION_NAME_RE.test(cleanOp) ||
      cleanOp.includes("..") ||
      !cleanOp.includes("operations/")
    ) {
      return {
        taskId,
        status: "failed",
        rawStatus: "invalid_operation",
        errorMessage: "Invalid Google Veo operation identifier.",
      };
    }

    const res = await this.requestGeminiJson<RawVeoOperationResponse>(
      "GET",
      `/v1beta/${cleanOp}`,
      "veo-3.1"
    );
    if (!res.data) {
      this.throwGeminiHttpError(res.httpStatus, res.rawText, "veo-3.1", true);
    }

    if (!res.data.done) {
      return {
        taskId,
        status: "processing",
        rawStatus: "running",
      };
    }

    if (res.data.error) {
      return {
        taskId,
        status: "failed",
        rawStatus: "failed",
        errorMessage:
          res.data.error.message || "Google Veo video generation failed.",
      };
    }

    const genVideoResp = res.data.response?.generateVideoResponse;
    const sampleVideo =
      genVideoResp?.generatedSamples?.[0]?.video ??
      res.data.response?.generatedVideos?.[0]?.video ??
      res.data.response?.videos?.[0];

    if (!sampleVideo) {
      const raiReasons = genVideoResp?.raiMediaFilteredReasons;
      const reasonMsg =
        Array.isArray(raiReasons) && raiReasons.length > 0
          ? `Google Veo safety filter blocked output: ${raiReasons.join("; ")}`
          : "Google Veo operation finished without returning any video sample.";
      return {
        taskId,
        status: "failed",
        rawStatus: "rai_filtered",
        errorMessage: reasonMsg,
      };
    }

    if (sampleVideo.uri) {
      const fileId = extractGeminiFileId(sampleVideo.uri);
      if (fileId) {
        return this.verifyGeminiFileReady(taskId, fileId);
      }
      if (isAllowedGeminiDownloadUrl(sampleVideo.uri, this.baseUrl)) {
        return {
          taskId,
          status: "completed",
          rawStatus: "completed",
          videoUrl: sampleVideo.uri,
        };
      }
    }

    const inlineB64 =
      sampleVideo.bytesBase64Encoded ??
      (sampleVideo as { videoBytes?: string }).videoBytes;
    if (inlineB64) {
      const mime = sampleVideo.mimeType || "video/mp4";
      return {
        taskId,
        status: "completed",
        rawStatus: "completed",
        videoUrl: `data:${mime};base64,${inlineB64}`,
      };
    }

    return {
      taskId,
      status: "failed",
      rawStatus: "missing_uri",
      errorMessage: "Google Veo operation completed without a downloadable video URI.",
    };
  }

  async queryVideoTask(
    _mode: VideoMode,
    taskId: string
  ): Promise<QueryVideoTaskResult> {
    if (taskId.startsWith(GEMINI_VEO_OPERATION_TASK_PREFIX)) {
      return this.queryVeoOperationTask(
        taskId,
        taskId.slice(GEMINI_VEO_OPERATION_TASK_PREFIX.length)
      );
    }

    const interactionId = taskId.startsWith(GEMINI_INTERACTION_TASK_PREFIX)
      ? taskId.slice(GEMINI_INTERACTION_TASK_PREFIX.length)
      : taskId;
    return this.queryInteractionVideoTask(taskId, interactionId);
  }

  parseWebhookPayload(_body: unknown): QueryVideoTaskResult | null {
    // Gemini Interactions & Veo LRO use background polling rather than push webhooks
    return null;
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

    try {
      const res = await this.requestGeminiJson<{ models?: unknown[] }>(
        "GET",
        "/v1beta/models?pageSize=5",
        "gemini-omni-1.2-flash"
      );
      if (!res.data) {
        this.throwGeminiHttpError(
          res.httpStatus,
          res.rawText,
          "gemini-omni-1.2-flash",
          false
        );
      }
      const status: NormalizedProviderVideoStatus = "completed";
      return {
        configured: true,
        ok: status === "completed",
        latencyMs: Date.now() - start,
        message: `Connected to Google Gemini & Veo Video API (${this.baseUrl})`,
      };
    } catch (err) {
      return {
        configured: true,
        ok: false,
        latencyMs: Date.now() - start,
        message:
          err instanceof Error
            ? err.message
            : "Failed to verify Gemini Video API connection.",
      };
    }
  }
}
