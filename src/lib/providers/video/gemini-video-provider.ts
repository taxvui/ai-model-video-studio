import {
  getVideoModelCapability,
  type VideoAspectRatio,
  type VideoMode,
  type VideoResolution,
} from "@/lib/capabilities/matrix";
import {
  isEphemeralServerlessEnvironment,
  normalizeGeminiApiBaseUrl,
} from "@/lib/platform/env";
import {
  extractGeminiFileId,
  isValidGeminiInteractionId,
} from "@/lib/providers/image/gemini-history";
import { normalizeGeminiProviderError } from "@/lib/providers/image/gemini-image-provider";
import type { ProviderHealthResult } from "@/lib/providers/image/types";
import { describeKlingCameraMovement } from "@/lib/providers/video/kling-video-provider";
import { bytesToBase64 } from "@/lib/security/crypto";
import { logEvent } from "@/lib/security/logger";
import { isAllowedGeminiDownloadUrl, ssrfSafeFetch } from "@/lib/security/ssrf";
import type {
  NormalizedProviderVideoStatus,
  QueryVideoTaskResult,
  SubmitVideoTaskRequest,
  SubmitVideoTaskResult,
  VideoProvider,
} from "./types";

export const GEMINI_INTERACTION_TASK_PREFIX = "gem_int:";
export const GEMINI_FILE_TASK_PREFIX = "gem_file:";
export const GEMINI_READY_INTERACTION_TASK_PREFIX = "gem_ready_int:";
export const GEMINI_VEO_OPERATION_TASK_PREFIX = "veo_op:";

export function isGeminiVideoTaskId(taskId: string | null | undefined): boolean {
  if (!taskId) return false;
  return (
    taskId.startsWith(GEMINI_INTERACTION_TASK_PREFIX) ||
    taskId.startsWith(GEMINI_FILE_TASK_PREFIX) ||
    taskId.startsWith(GEMINI_READY_INTERACTION_TASK_PREFIX) ||
    taskId.startsWith(GEMINI_VEO_OPERATION_TASK_PREFIX)
  );
}

interface ParsedInlineImage {
  mimeType: string;
  base64Data: string;
}

interface RawGeminiErrorEntry {
  code?: string | number;
  message?: string;
  status?: string;
}

interface RawGeminiInteractionVideoPart {
  type?: string;
  text?: string;
  uri?: string;
  data?: string;
  mime_type?: string;
  mimeType?: string;
}

interface RawGeminiInteractionResponse {
  id?: string;
  status?: string;
  /** Official Interactions OpenAPI v1beta diagnostic fault array */
  errors?: RawGeminiErrorEntry[];
  /** Legacy/fallback singular error object */
  error?: RawGeminiErrorEntry;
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

export function formatGeminiInteractionDiagnosticError(
  data: Pick<RawGeminiInteractionResponse, "errors" | "error"> | null | undefined
): string | undefined {
  if (!data) return undefined;
  const parts: string[] = [];

  if (Array.isArray(data.errors)) {
    for (const entry of data.errors) {
      if (!entry) continue;
      const msg = entry.message?.trim();
      const code =
        entry.code !== undefined && entry.code !== null
          ? String(entry.code).trim()
          : "";
      if (msg && code) {
        parts.push(`[${code}] ${msg}`);
      } else if (msg) {
        parts.push(msg);
      } else if (code) {
        parts.push(`[${code}]`);
      }
    }
  }

  if (parts.length === 0 && data.error) {
    const msg = data.error.message?.trim();
    const code =
      data.error.code !== undefined && data.error.code !== null
        ? String(data.error.code).trim()
        : "";
    if (msg && code) {
      parts.push(`[${code}] ${msg}`);
    } else if (msg) {
      parts.push(msg);
    } else if (code) {
      parts.push(`[${code}]`);
    }
  }

  return parts.length > 0 ? parts.join("; ") : undefined;
}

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
    "In a single continuous shot, maintain tall adult fashion-model body proportions (175 cm, 7.5–8 heads tall, slender proportional legs, natural head-to-shoulder scale) and realistic commercial cinematography without vertical squashing."
  );
  if (
    cameraCue &&
    !req.prompt.toLowerCase().includes(cameraCue.toLowerCase())
  ) {
    parts.push(cameraCue);
  }
  if (req.nativeAudio === false) {
    parts.push("No dialogue. No background music. No extra sound effects.");
  }
  if (req.negativePrompt?.trim()) {
    parts.push(`Do not include: ${req.negativePrompt.trim()}.`);
  }

  return parts.filter(Boolean).join(" ").slice(0, 10_000);
}

export class GeminiVideoProvider implements VideoProvider {
  readonly name = "gemini";
  private readonly baseUrl: string;
  private readonly apiKey?: string;
  private readonly pollTimeoutMs: number;
  private readonly createTimeoutMs: number;

  constructor(
    apiKey?: string,
    baseUrl?: string,
    private readonly fetchImpl: typeof fetch = fetch,
    options?: {
      requestTimeoutMs?: number;
      createTimeoutMs?: number;
    }
  ) {
    this.apiKey = apiKey?.trim() || undefined;
    this.baseUrl = normalizeGeminiApiBaseUrl(baseUrl);
    this.pollTimeoutMs = options?.requestTimeoutMs ?? 35_000;
    // Vercel Hobby serverless functions cap execution at 60s (`maxDuration = 60`),
    // so abort cleanly at 55s on ephemeral serverless to surface a clear timeout log,
    // while allowing 300s (5 minutes) on persistent Node/VPS/Docker servers.
    this.createTimeoutMs =
      options?.createTimeoutMs ??
      options?.requestTimeoutMs ??
      (isEphemeralServerlessEnvironment() ? 55_000 : 300_000);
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
      const lowerHost = (() => {
        try {
          return new URL(trimmed).hostname.toLowerCase();
        } catch {
          return "";
        }
      })();
      const socialHeaders: Record<string, string> =
        lowerHost.includes("tiktok") || lowerHost.includes("byte")
          ? { Referer: "https://www.tiktok.com/" }
          : lowerHost.includes("instagram")
            ? { Referer: "https://www.instagram.com/" }
            : lowerHost.includes("fbcdn") || lowerHost.includes("facebook")
              ? { Referer: "https://www.facebook.com/" }
              : {};

      const res =
        this.fetchImpl !== fetch
          ? await this.fetchImpl(trimmed, { method: "GET", headers: socialHeaders })
          : await ssrfSafeFetch(
              trimmed,
              { method: "GET", headers: socialHeaders },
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

  /**
   * Resolves a reference motion video for Gemini Omni 1.2 Flash R2V (`mode === "motion_control"`).
   * Streams the remote social video into memory (ZERO disk or web-storage writes!) and uploads it
   * ephemerally to Google's Files API (`POST /upload/v1beta/files`) so Interactions API receives
   * `{ type: "video", uri, mime_type }`.
   */
  private async resolveMotionVideoPart(
    rawVideoUrl: string,
    platformHint?: "tiktok" | "facebook" | "instagram"
  ): Promise<Record<string, unknown>> {
    const key = this.assertConfigured();
    const trimmed = rawVideoUrl.trim();

    if (trimmed.startsWith("data:video/")) {
      const match = /^data:([^;,]+);base64,([\s\S]+)$/i.exec(trimmed);
      if (!match) {
        throw new Error("Malformed inline motion reference video data URI.");
      }
      return {
        type: "video",
        mime_type: match[1].trim().toLowerCase() || "video/mp4",
        data: match[2].replace(/\s+/g, ""),
      };
    }

    if (
      isAllowedGeminiDownloadUrl(trimmed, this.baseUrl) &&
      trimmed.includes("/files/")
    ) {
      return {
        type: "video",
        uri: trimmed,
        mime_type: "video/mp4",
      };
    }

    const referer =
      platformHint === "tiktok"
        ? "https://www.tiktok.com/"
        : platformHint === "instagram"
          ? "https://www.instagram.com/"
          : platformHint === "facebook"
            ? "https://www.facebook.com/"
            : undefined;
    const reqHeaders: Record<string, string> = {
      "User-Agent":
        "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36",
      Accept: "video/mp4,video/*;q=0.9,*/*;q=0.8",
      ...(referer ? { Referer: referer } : {}),
    };

    const videoRes =
      this.fetchImpl !== fetch
        ? await this.fetchImpl(trimmed, { method: "GET", headers: reqHeaders })
        : await ssrfSafeFetch(
            trimmed,
            { method: "GET", headers: reqHeaders },
            { maxBytes: 60 * 1024 * 1024, timeoutMs: 35_000 }
          );

    if (!videoRes.ok) {
      throw new Error(
        `Failed to stream reference motion video from social CDN (HTTP ${videoRes.status}).`
      );
    }

    const videoBytes = new Uint8Array(await videoRes.arrayBuffer());
    if (videoBytes.byteLength === 0) {
      throw new Error("Reference motion video returned empty content (0 bytes).");
    }
    const rawMime =
      videoRes.headers.get("content-type")?.split(";")[0]?.trim().toLowerCase() ??
      "";
    const mimeType = rawMime.startsWith("video/") ? rawMime : "video/mp4";

    // Start Gemini Files API resumable upload session
    const startRes = await this.fetchImpl(`${this.baseUrl}/upload/v1beta/files`, {
      method: "POST",
      headers: {
        "x-goog-api-key": key,
        "X-Goog-Upload-Protocol": "resumable",
        "X-Goog-Upload-Command": "start",
        "X-Goog-Upload-Header-Content-Length": String(videoBytes.byteLength),
        "X-Goog-Upload-Header-Content-Type": mimeType,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        file: { display_name: `motion_ref_${Date.now()}` },
      }),
    });

    const uploadUrl = startRes.headers.get("x-goog-upload-url")?.trim();
    if (!startRes.ok || !uploadUrl) {
      if (videoBytes.byteLength <= 15 * 1024 * 1024) {
        return {
          type: "video",
          mime_type: mimeType,
          data: bytesToBase64(videoBytes),
        };
      }
      throw new Error(
        `Gemini Files API resumable session start failed (HTTP ${startRes.status}).`
      );
    }

    const finalizeRes = await this.fetchImpl(uploadUrl, {
      method: "POST",
      headers: {
        "Content-Length": String(videoBytes.byteLength),
        "X-Goog-Upload-Offset": "0",
        "X-Goog-Upload-Command": "upload, finalize",
        "Content-Type": mimeType,
      },
      body: videoBytes as unknown as BodyInit,
    });

    if (!finalizeRes.ok) {
      throw new Error(
        `Gemini Files API video upload finalize failed (HTTP ${finalizeRes.status}).`
      );
    }

    const uploadedJson = (await finalizeRes.json().catch(() => ({}))) as {
      file?: RawGeminiFileStatusResponse;
      name?: string;
      uri?: string;
      state?: string;
    };
    const fileObj = uploadedJson.file ?? uploadedJson;
    const fileUri = fileObj.uri?.trim();
    const fileName = fileObj.name?.trim();
    if (!fileUri) {
      throw new Error("Gemini Files API upload did not return a file.uri.");
    }

    let currentState = (fileObj.state ?? "ACTIVE").trim().toUpperCase();
    if (fileName && currentState === "PROCESSING") {
      const cleanName = fileName.startsWith("files/")
        ? fileName
        : `files/${fileName}`;
      for (let attempt = 0; attempt < 10; attempt += 1) {
        await new Promise((r) => setTimeout(r, 1500));
        const poll = await this.requestGeminiJson<RawGeminiFileStatusResponse>(
          "GET",
          `/v1beta/${cleanName}`,
          "gemini-omni-1.2-flash",
          undefined,
          15_000
        );
        currentState = (poll.data?.state ?? "PROCESSING").trim().toUpperCase();
        if (currentState === "ACTIVE") break;
        if (currentState === "FAILED") {
          throw new Error(
            poll.data?.error?.message ||
              "Gemini Files API failed to index reference motion video."
          );
        }
      }
    }

    return {
      type: "video",
      uri: fileUri,
      mime_type: mimeType,
    };
  }

  private async requestGeminiJson<T>(
    method: "GET" | "POST",
    pathWithQuery: string,
    modelForError: string,
    body?: Record<string, unknown>,
    customTimeoutMs?: number
  ): Promise<{ httpStatus: number; data: T | null; rawText: string }> {
    const key = this.assertConfigured();
    const timeoutMs = customTimeoutMs ?? this.pollTimeoutMs;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);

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
        timeoutMs,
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
    isVeoLro: boolean,
    timeoutMs?: number
  ): never {
    let parsedMsg = rawText.slice(0, 500);
    try {
      const parsed = JSON.parse(rawText) as {
        error?: { message?: string; status?: string };
        errors?: RawGeminiErrorEntry[];
      };
      const diag = formatGeminiInteractionDiagnosticError(parsed);
      if (diag) {
        parsedMsg = diag;
      } else if (parsed?.error?.message) {
        parsedMsg = parsed.error.message;
      }
    } catch {
      // keep raw text snippet
    }

    logEvent("error", "gemini_video.http_error", {
      model,
      isVeoLro,
      httpStatus,
      message: parsedMsg.slice(0, 300),
    });

    if (isVeoLro && httpStatus === 404) {
      throw new Error(
        `Google Veo model '${model}' is not available on standard Google AI Studio GEMINI_API_KEY endpoints (HTTP 404: Veo Preview in Gemini API was shut down in favor of Gemini Omni 1.2 Flash). Please select 'Gemini Omni 1.2 Flash' (gemini-omni-1.2-flash).`
      );
    }

    throw normalizeGeminiProviderError(
      Object.assign(new Error(`HTTP ${httpStatus}: ${parsedMsg}`), {
        status: httpStatus,
      }),
      model,
      "interactions",
      timeoutMs ?? this.pollTimeoutMs,
      this.apiKey
    );
  }

  /**
   * Builds official unary Interactions API v1beta payload for Gemini Omni 1.2 Flash (`gemini-omni-1.2-flash`).
   *
   * IMPORTANT (per official Google `omni.md` & `background-execution.md`):
   * - Do NOT set `background: true`! Background execution is only supported for text/agent
   *   models (`gemini-4-*`, `gemini-3.8-flash`, `antigravity-*`) and causes `gemini-omni-1.2-flash`
   *   interactions to fail immediately with `status: "failed"`.
   * - Instead, call unary `POST /v1beta/interactions` with `response_format: { type: "video", delivery: "uri", ... }`,
   *   extract the returned `files/<fileId>` URI from `output_video.uri`, and poll `GET /v1beta/files/<fileId>`
   *   asynchronously until `state === "ACTIVE"`.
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

    if (req.mode === "motion_control") {
      if (!req.firstFrameUrl?.trim()) {
        throw new Error(
          "Character reference image is required for Gemini Omni 1.2 Flash Motion Control."
        );
      }
      if (!req.motionVideoUrl?.trim()) {
        throw new Error(
          "Reference motion video URL is required for Gemini Omni 1.2 Flash Motion Control."
        );
      }
      const charImg = await this.resolveImageInput(req.firstFrameUrl);
      inputParts.push({
        type: "image",
        mime_type: charImg.mimeType,
        data: charImg.base64Data,
      });

      if (req.referImageUrls?.length) {
        const extra = req.referImageUrls.slice(0, 3);
        for (let i = 0; i < extra.length; i += 1) {
          const parsed = await this.resolveImageInput(extra[i].url);
          inputParts.push({
            type: "image",
            mime_type: parsed.mimeType,
            data: parsed.base64Data,
          });
          bindingNotes.push(
            `Preserve ${extra[i].roleLabel || "styling details"} from image ${i + 2}.`
          );
        }
      }

      const videoPart = await this.resolveMotionVideoPart(
        req.motionVideoUrl,
        req.motionVideoPlatform
      );
      inputParts.push(videoPart);

      if (req.characterOrientation === "image") {
        bindingNotes.unshift(
          "Generate a new video of the exact character shown in the first reference image (strictly preserving their facial identity, hairstyle, and 1:1 outfit design, anchored to their initial facing orientation from the reference image) performing the choreography, body movements, and gestures from the reference video."
        );
      } else {
        bindingNotes.unshift(
          "Generate a new video where the exact character shown in the first reference image (strictly preserving their facial identity, hairstyle, and 1:1 outfit design) performs the exact choreography, body movement, posture transitions, and camera framing from the reference video."
        );
      }
    } else if (hasFirst && hasLast && req.firstFrameUrl && req.lastFrameUrl) {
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
        "Use the first image as the starting frame and the second image as the final frame, transitioning smoothly between them while preserving the model's facial appearance and exact outfit design."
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
          "Use this image as the starting frame, preserving the subject's appearance, hairstyle, and exact 1:1 garment design."
        );
      } else {
        bindingNotes.push("Use the first image as the starting frame.");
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
            `Preserve ${ref.roleLabel || "subject styling and garment details"} from image ${imgNum}.`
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
          `Use image ${i + 1} as a reference for ${ref.roleLabel || "subject appearance and styling"}.`
        );
      }
    }

    inputParts.push({
      type: "text",
      text: buildGeminiVideoPrompt(req, bindingNotes),
    });

    return {
      model: cap.id,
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
   * Enforces official Veo API rules (`veo.md`):
   * - `durationSeconds` MUST be 8 whenever resolution is 1080p/4k, lastFrame is used, or referenceImages are attached.
   * - `personGeneration` MUST be `"allow_all"` for Text-to-Video, and `"allow_adult"` for Image-to-Video / Interpolation / ReferenceImages.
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

    const hasAnyInputImage =
      Boolean(instance.image) ||
      Boolean(instance.lastFrame) ||
      Boolean(instance.referenceImages);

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
      personGeneration: hasAnyInputImage ? "allow_adult" : "allow_all",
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
        `Kling Effect Templates are not supported on Google model '${cap.id}'. Choose Image-to-Video, Multi-Ref, Motion Control, or Text-to-Video.`
      );
    }

    if (cap.apiProtocol === "veo_lro") {
      if (req.mode === "motion_control") {
        throw new Error(
          `Motion Control (reference video motion transfer) is supported on Google Gemini Omni 1.2 Flash ('gemini-omni-1.2-flash') and Kling AI, not '${cap.id}'. Please select 'Gemini Omni 1.2 Flash'.`
        );
      }
      const veo = await this.buildVeoPredictLongRunningPayload(req);
      logEvent("info", "gemini_video.submit_request", {
        protocol: "veo_lro",
        endpointPath: veo.endpointPath,
        model: cap.id,
        mode: req.mode,
        resolution: req.resolution,
        durationSeconds: req.durationSeconds,
      });

      const res = await this.requestGeminiJson<{ name?: string; done?: boolean }>(
        "POST",
        veo.endpointPath,
        cap.id,
        veo.body,
        this.pollTimeoutMs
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
      logEvent("info", "gemini_video.submit_ok", {
        protocol: "veo_lro",
        model: cap.id,
        operationName: opName,
      });
      return {
        taskId: `${GEMINI_VEO_OPERATION_TASK_PREFIX}${opName}`,
        rawStatus: res.data.done ? "done" : "running",
      };
    }

    // Default: Unary Gemini Interactions API v1beta (`gemini-omni-1.2-flash`) with `delivery: "uri"`
    const payload = await this.buildOmniInteractionsPayload(req);
    const respFormat = payload.response_format as Record<string, unknown>;
    const inputList = payload.input as Array<Record<string, unknown>>;
    const attachedImagesCount = inputList.filter(
      (p) => p.type === "image"
    ).length;

    logEvent("info", "gemini_video.submit_request", {
      protocol: "gemini_interactions_unary_uri",
      endpointPath: "/v1beta/interactions",
      model: cap.id,
      mode: req.mode,
      aspectRatio: respFormat.aspect_ratio,
      resolution: respFormat.resolution,
      duration: respFormat.duration,
      attachedImagesCount,
    });

    const res = await this.requestGeminiJson<RawGeminiInteractionResponse>(
      "POST",
      "/v1beta/interactions",
      cap.id,
      payload,
      this.createTimeoutMs
    );
    if (!res.data) {
      this.throwGeminiHttpError(
        res.httpStatus,
        res.rawText,
        cap.id,
        false,
        this.createTimeoutMs
      );
    }

    const interactionId = res.data.id?.trim() || "";
    const rawStatus = (res.data.status ?? "completed").trim().toLowerCase();
    const diagError = formatGeminiInteractionDiagnosticError(res.data);
    const extracted = this.extractVideoFromInteraction(res.data);

    // 1. Check immediate failure or platform errors[] list
    if (
      rawStatus === "failed" ||
      rawStatus === "error" ||
      rawStatus === "cancelled" ||
      rawStatus === "canceled" ||
      rawStatus === "expired" ||
      (diagError && !extracted.uri && !extracted.hasInlineData)
    ) {
      const reason =
        diagError ||
        extracted.textExplanation ||
        "Request rejected by Gemini video safety or policy filter (recognizable public figures and minors are restricted).";
      logEvent("error", "gemini_video.submit_failed", {
        model: cap.id,
        interactionId: interactionId || null,
        rawStatus,
        reason: reason.slice(0, 400),
      });
      throw new Error(
        `Gemini Omni 1.2 Flash video generation failed (${rawStatus}${
          interactionId ? `, id=${interactionId}` : ""
        }): ${reason}`
      );
    }

    // 2. Primary `delivery: "uri"` path: extract `files/<fileId>` from creation response
    // (per Google `omni.md`, `output_video.uri` is returned on initial creation, then polled via Files API until ACTIVE)
    if (extracted.uri) {
      const fileId = extractGeminiFileId(extracted.uri);
      if (fileId) {
        logEvent("info", "gemini_video.submit_ok", {
          protocol: "gemini_interactions_unary_uri",
          model: cap.id,
          interactionId: interactionId || null,
          fileId,
          rawStatus,
        });
        return {
          taskId: `${GEMINI_FILE_TASK_PREFIX}${fileId}${
            interactionId ? `|${interactionId}` : ""
          }`,
          rawStatus: "file_processing",
        };
      }
    }

    // 3. Inline base64 video returned directly in creation response (when `store: true` saved the interaction)
    if (extracted.hasInlineData && interactionId) {
      logEvent("info", "gemini_video.submit_ok", {
        protocol: "gemini_interactions_inline_stored",
        model: cap.id,
        interactionId,
        outputIndex: extracted.mediaOutputIndex,
        rawStatus,
      });
      return {
        taskId: `${GEMINI_READY_INTERACTION_TASK_PREFIX}${interactionId}:${extracted.mediaOutputIndex}`,
        rawStatus: "completed",
      };
    }

    // 4. Async/in-progress interaction fallback (if server returned queued/in_progress before output_video)
    if (
      (rawStatus === "in_progress" ||
        rawStatus === "queued" ||
        rawStatus === "processing" ||
        rawStatus === "running") &&
      interactionId
    ) {
      logEvent("info", "gemini_video.submit_ok", {
        protocol: "gemini_interactions_polling",
        model: cap.id,
        interactionId,
        rawStatus,
      });
      return {
        taskId: `${GEMINI_INTERACTION_TASK_PREFIX}${interactionId}`,
        rawStatus,
      };
    }

    // 5. Completed without any video content (e.g. text-only safety refusal)
    const noVideoReason =
      extracted.textExplanation ||
      diagError ||
      "Gemini completed without returning video output. Check prompt wording or try a different portrait/reference image (Google blocks recognizable public figures and minors).";
    logEvent("error", "gemini_video.no_video_output", {
      model: cap.id,
      interactionId: interactionId || null,
      rawStatus,
      reason: noVideoReason.slice(0, 400),
    });
    throw new Error(
      `Gemini Omni 1.2 Flash returned no video (${
        interactionId ? `id=${interactionId}` : rawStatus
      }): ${noVideoReason}`
    );
  }

  private extractVideoFromInteraction(
    data: RawGeminiInteractionResponse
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
        if (
          step.type === "user_input" ||
          step.type === "thought" ||
          step.role === "user"
        ) {
          continue;
        }
        if (!Array.isArray(step.content)) continue;
        for (const part of step.content) {
          if (!part || typeof part !== "object") continue;
          if (part.type !== "thought" && typeof part.text === "string" && part.text.trim()) {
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
    const cleanFileId = extractGeminiFileId(fileId);
    if (!cleanFileId) {
      return {
        taskId,
        status: "failed",
        rawStatus: "invalid_file_id",
        errorMessage: "Invalid Gemini Files video identifier.",
      };
    }

    const fileRes = await this.requestGeminiJson<RawGeminiFileStatusResponse>(
      "GET",
      `/v1beta/files/${encodeURIComponent(cleanFileId)}`,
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
        const msg =
          fileRes.data.error?.message ||
          `Gemini Files post-processing failed for files/${cleanFileId}.`;
        logEvent("error", "gemini_video.file_failed", {
          taskId,
          fileId: cleanFileId,
          error: msg,
        });
        return {
          taskId,
          status: "failed",
          rawStatus: "file_failed",
          errorMessage: msg,
        };
      }
    }

    return {
      taskId,
      status: "completed",
      rawStatus: "completed",
      videoUrl: `gemini://file/${cleanFileId}`,
      providerVideoId: cleanFileId,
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

    const res = await this.requestGeminiJson<RawGeminiInteractionResponse>(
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
    const diagError = formatGeminiInteractionDiagnosticError(res.data);
    const extracted = this.extractVideoFromInteraction(res.data);

    if (
      rawStatus === "failed" ||
      rawStatus === "error" ||
      rawStatus === "cancelled" ||
      rawStatus === "canceled" ||
      rawStatus === "expired"
    ) {
      const errorMessage =
        diagError ||
        extracted.textExplanation ||
        `Gemini video interaction (${interactionId}) ended with status '${rawStatus}'. Note: Gemini Omni 1.2 Flash requires unary execution (re-submit a new task rather than retrying an old background interaction).`;
      logEvent("error", "gemini_video.poll_failed", {
        interactionId,
        rawStatus,
        error: errorMessage.slice(0, 400),
      });
      return {
        taskId,
        status: "failed",
        rawStatus,
        errorMessage,
      };
    }

    if (rawStatus === "queued" || rawStatus === "pending") {
      return { taskId, status: "queued", rawStatus };
    }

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

    const noVidMsg =
      diagError ||
      extracted.textExplanation ||
      "Gemini interaction completed without producing a video output (prompt or reference image may have triggered safety filtering).";
    logEvent("error", "gemini_video.poll_no_video", {
      interactionId,
      rawStatus,
      error: noVidMsg.slice(0, 400),
    });
    return {
      taskId,
      status: "failed",
      rawStatus: "no_video_output",
      errorMessage: noVidMsg,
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
      const msg =
        res.data.error.message || "Google Veo video generation failed.";
      logEvent("error", "gemini_video.veo_failed", {
        operationName: cleanOp,
        code: res.data.error.code,
        error: msg,
      });
      return {
        taskId,
        status: "failed",
        rawStatus: "failed",
        errorMessage: msg,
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
      logEvent("warn", "gemini_video.veo_rai_filtered", {
        operationName: cleanOp,
        reason: reasonMsg,
      });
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
      errorMessage:
        "Google Veo operation completed without a downloadable video URI.",
    };
  }

  async queryVideoTask(
    _mode: VideoMode,
    taskId: string
  ): Promise<QueryVideoTaskResult> {
    if (taskId.startsWith(GEMINI_FILE_TASK_PREFIX)) {
      const rest = taskId.slice(GEMINI_FILE_TASK_PREFIX.length);
      const fileId = rest.split("|")[0]?.trim() ?? "";
      return this.verifyGeminiFileReady(taskId, fileId);
    }

    if (taskId.startsWith(GEMINI_READY_INTERACTION_TASK_PREFIX)) {
      const rest = taskId.slice(GEMINI_READY_INTERACTION_TASK_PREFIX.length);
      const lastColon = rest.lastIndexOf(":");
      const interactionId = lastColon > 0 ? rest.slice(0, lastColon) : rest;
      const idx =
        lastColon > 0 ? Number.parseInt(rest.slice(lastColon + 1), 10) || 0 : 0;
      return {
        taskId,
        status: "completed",
        rawStatus: "completed",
        videoUrl: `gemini://interaction/${interactionId}:${idx}`,
        providerVideoId: interactionId,
      };
    }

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
    // Gemini Interactions & Veo LRO use Files/Operation polling rather than push webhooks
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
