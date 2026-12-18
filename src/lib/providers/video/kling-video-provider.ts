import {
  getKlingEffectsCatalogStats,
  getKlingEffectTemplate,
} from "@/lib/capabilities/kling-effects";
import {
  clampToSupportedVideoDuration,
  getVideoModelCapability,
  VIDEO_MODEL_CAPABILITIES,
  type VideoMode,
} from "@/lib/capabilities/matrix";
import {
  DEFAULT_KLING_API_BASE_URL,
  normalizeKlingApiBaseUrl,
} from "@/lib/platform/env";
import { signJwtHs256 } from "@/lib/security/crypto";
import { logEvent } from "@/lib/security/logger";
import type { ProviderHealthResult } from "@/lib/providers/image/types";
import type {
  NormalizedProviderVideoStatus,
  QueryVideoTaskResult,
  SubmitVideoTaskRequest,
  SubmitVideoTaskResult,
  VideoProvider,
} from "./types";

export interface KlingAuthCredentials {
  apiKey?: string;
}

export type KlingCloudHistorySource =
  | "modern_unified"
  | "v1_image2video"
  | "v1_text2video"
  | "v1_effects"
  | "v1_motion_control"
  | "v1_omni_video"
  | "v1_multi_elements"
  | "v1_lip_sync"
  | "v1_extend"
  | "v1_images"
  | "v1_multi_image"
  | "v1_omni_image"
  | "v1_try_on";

export interface KlingCloudMediaOutput {
  id: string;
  type: "video" | "image";
  url: string;
  watermarkUrl?: string;
  durationSeconds?: number;
  index: number;
}

export interface KlingCloudHistoryTask {
  taskId: string;
  externalTaskId?: string;
  source: KlingCloudHistorySource;
  sourceLabel: string;
  sourcesMatched: KlingCloudHistorySource[];
  mediaKind: "video" | "image" | "mixed";
  status: NormalizedProviderVideoStatus;
  rawStatus: string;
  statusMessage?: string;
  createdAt: string;
  createdAtMs: number;
  updatedAt?: string;
  durationSeconds?: number;
  prompt?: string;
  modelName?: string;
  effectScene?: string;
  outputs: KlingCloudMediaOutput[];
}

export interface KlingCloudHistoryOptions {
  deep?: boolean;
  maxPagesPerEndpoint?: number;
  maxModernWindows?: number;
}

export interface KlingCloudHistoryResult {
  items: KlingCloudHistoryTask[];
  summary: {
    totalTasks: number;
    totalVideos: number;
    totalImages: number;
    completedTasks: number;
    processingTasks: number;
    failedTasks: number;
    sourcesQueried: number;
    sourcesWithData: string[];
    deepScan: boolean;
  };
}

const V1_HISTORY_ENDPOINTS: Array<{
  source: KlingCloudHistorySource;
  label: string;
  path: string;
  defaultKind: "video" | "image";
}> = [
  {
    source: "v1_image2video",
    label: "Image-to-Video",
    path: "/v1/videos/image2video",
    defaultKind: "video",
  },
  {
    source: "v1_text2video",
    label: "Text-to-Video",
    path: "/v1/videos/text2video",
    defaultKind: "video",
  },
  {
    source: "v1_effects",
    label: `Video Effects (${getKlingEffectsCatalogStats().activeCount} mẫu)`,
    path: "/v1/videos/effects",
    defaultKind: "video",
  },
  {
    source: "v1_motion_control",
    label: "Motion Control",
    path: "/v1/videos/motion-control",
    defaultKind: "video",
  },
  {
    source: "v1_omni_video",
    label: "Omni Video",
    path: "/v1/videos/omni-video",
    defaultKind: "video",
  },
  {
    source: "v1_multi_elements",
    label: "Multi-Elements Video",
    path: "/v1/videos/multi-elements",
    defaultKind: "video",
  },
  {
    source: "v1_lip_sync",
    label: "Lip-Sync Video",
    path: "/v1/videos/lip-sync",
    defaultKind: "video",
  },
  {
    source: "v1_extend",
    label: "Video Extend",
    path: "/v1/videos/video-extend",
    defaultKind: "video",
  },
  {
    source: "v1_images",
    label: "Image Generation",
    path: "/v1/images/generations",
    defaultKind: "image",
  },
  {
    source: "v1_multi_image",
    label: "Multi-Image Reference",
    path: "/v1/images/multi-image2image",
    defaultKind: "image",
  },
  {
    source: "v1_omni_image",
    label: "Omni Image",
    path: "/v1/images/omni-image",
    defaultKind: "image",
  },
  {
    source: "v1_try_on",
    label: "Virtual Try-On (Kolors)",
    path: "/v1/images/kolors-virtual-try-on",
    defaultKind: "image",
  },
];

function normalizeKlingTimestamp(raw: unknown): { iso: string; ms: number } {
  if (typeof raw === "number" && Number.isFinite(raw) && raw > 0) {
    const ms = raw < 1e11 ? Math.round(raw * 1000) : Math.round(raw);
    return { iso: new Date(ms).toISOString(), ms };
  }
  if (typeof raw === "string" && raw.trim()) {
    const trimmed = raw.trim();
    if (/^\d+(\.\d+)?$/.test(trimmed)) {
      const num = Number(trimmed);
      if (Number.isFinite(num) && num > 0) {
        const ms = num < 1e11 ? Math.round(num * 1000) : Math.round(num);
        return { iso: new Date(ms).toISOString(), ms };
      }
    }
    const parsed = Date.parse(trimmed);
    if (Number.isFinite(parsed) && parsed > 0) {
      return { iso: new Date(parsed).toISOString(), ms: parsed };
    }
  }
  return { iso: new Date(0).toISOString(), ms: 0 };
}

function inferOutputMediaType(
  rawType: unknown,
  url: string,
  fallback: "video" | "image"
): "video" | "image" | null {
  const t = typeof rawType === "string" ? rawType.trim().toLowerCase() : "";
  if (t === "voice" || t === "audio" || t === "element") {
    return null;
  }
  if (t.includes("video")) return "video";
  if (t.includes("image") || t.includes("img") || t === "try_on") return "image";

  const cleanPath = url.split("?")[0]?.toLowerCase() ?? "";
  if (/\.(mp4|webm|mov|m4v)$/.test(cleanPath)) return "video";
  if (/\.(png|jpe?g|webp|gif|avif)$/.test(cleanPath)) return "image";
  return fallback;
}

function stripUrlQuery(rawUrl: string): string {
  const idx = rawUrl.indexOf("?");
  return idx === -1 ? rawUrl : rawUrl.slice(0, idx);
}

const VALID_KLING_CAMERA_PRESETS = new Set([
  "down_back",
  "forward_up",
  "right_turn_forward",
  "left_turn_forward",
]);

const CAMERA_PROMPT_CUE_MAP: Record<string, string> = {
  push_in: "Smooth commercial dolly push-in toward the subject.",
  pull_out: "Smooth cinematic camera pull-out reveal.",
  pan_left: "Steady fluid horizontal camera pan to the left.",
  pan_right: "Steady fluid horizontal camera pan to the right.",
  orbit: "Gentle stabilized orbital arc around the subject.",
  static: "Locked-off tripod static frame with zero camera shake.",
  forward_up: "Smooth forward push-in combined with subtle upward crane motion.",
  down_back: "Smooth downward descend and backward pull-out motion.",
  left_turn_forward: "Smooth left-curving forward tracking shot.",
  right_turn_forward: "Smooth right-curving forward tracking shot.",
};

export function describeKlingCameraMovement(cameraControl?: string): string {
  if (!cameraControl) return "";
  const key = cameraControl.trim().toLowerCase();
  if (!key || key === "none") return "";
  return CAMERA_PROMPT_CUE_MAP[key] ?? `Camera movement: ${cameraControl.trim()}.`;
}

function stripImageDataUriPrefix(input: string): string {
  const trimmed = input.trim();
  if (trimmed.startsWith("data:image/")) {
    const commaIdx = trimmed.indexOf(",");
    if (commaIdx !== -1) {
      return trimmed.slice(commaIdx + 1).trim();
    }
  }
  return trimmed;
}

export type KlingErrorCategory =
  | "auth"
  | "not_found"
  | "rate_limit"
  | "quota"
  | "safety"
  | "validation"
  | "provider";

export interface ClassifiedKlingError {
  category: KlingErrorCategory;
  httpStatus: number;
  klingCode?: number;
  retryable: boolean;
  message: string;
}

export function classifyKlingApiError(
  httpStatus: number,
  klingCode: number | undefined,
  rawMessage: string | undefined,
  operation: string
): ClassifiedKlingError {
  const msg = (rawMessage ?? "").trim() || "Request rejected";
  const codeTag = klingCode !== undefined ? `, code=${klingCode}` : "";

  if (
    httpStatus === 401 ||
    httpStatus === 403 ||
    (klingCode !== undefined && klingCode >= 1000 && klingCode <= 1004)
  ) {
    const label = httpStatus === 403 ? "Forbidden (403)" : "Unauthorized (401)";
    return {
      category: "auth",
      httpStatus,
      klingCode,
      retryable: false,
      message: `${operation} [${label}${codeTag}]: ${msg} — Check KLING_API_KEY permissions and KLING_API_BASE_URL.`,
    };
  }

  if (
    httpStatus === 402 ||
    (klingCode !== undefined && klingCode >= 1100 && klingCode <= 1105) ||
    /account balance|resource pack|insufficient|credit|quota/i.test(msg)
  ) {
    return {
      category: "quota",
      httpStatus,
      klingCode,
      retryable: false,
      message: `${operation} [Quota / Credits Exhausted (${httpStatus}${codeTag})]: ${msg} — Top up Kling API Resource Pack units.`,
    };
  }

  if (
    httpStatus === 429 ||
    (klingCode !== undefined && klingCode >= 1302 && klingCode <= 1304) ||
    /rate[\s_-]*limit|too many|parallel task|concurrent/i.test(msg)
  ) {
    return {
      category: "rate_limit",
      httpStatus,
      klingCode,
      retryable: true,
      message: `${operation} [Rate Limit (429${codeTag})]: ${msg} — Wait briefly or reduce concurrent variations.`,
    };
  }

  if (httpStatus === 404 || httpStatus === 405) {
    return {
      category: "not_found",
      httpStatus,
      klingCode,
      retryable: false,
      message: `${operation} [Endpoint/Model Unavailable (${httpStatus}${codeTag})]: ${msg} — Selected model or endpoint is not enabled on this Kling region/account.`,
    };
  }

  if (
    (klingCode !== undefined && (klingCode === 1300 || klingCode === 1301)) ||
    /content security|risk control|safety|sensitive/i.test(msg)
  ) {
    return {
      category: "safety",
      httpStatus,
      klingCode,
      retryable: false,
      message: `${operation} [Content Safety Policy (${httpStatus}${codeTag})]: ${msg} — Adjust reference image or prompt wording.`,
    };
  }

  if (
    httpStatus === 400 ||
    httpStatus === 422 ||
    (klingCode !== undefined && klingCode >= 1200 && klingCode <= 1299)
  ) {
    return {
      category: "validation",
      httpStatus,
      klingCode,
      retryable: false,
      message: `${operation} [Validation Error (${httpStatus}${codeTag})]: ${msg} — Verify image dimensions/format, duration, and model settings.`,
    };
  }

  return {
    category: "provider",
    httpStatus,
    klingCode,
    retryable: httpStatus >= 500 || httpStatus === 0,
    message: `${operation} [Provider Error (${httpStatus}${codeTag})]: ${msg}`,
  };
}

function mapKlingStatus(raw: string | undefined): NormalizedProviderVideoStatus {
  const s = (raw ?? "").toLowerCase();
  if (s === "succeed" || s === "succeeded" || s === "completed") return "completed";
  if (s === "failed" || s === "error" || s === "cancelled") return "failed";
  if (s === "submitted" || s === "queued" || s === "pending") return "queued";
  return "processing";
}

function composeFinalPrompt(
  req: SubmitVideoTaskRequest,
  targetDurationSeconds?: number
): string {
  const cameraCue = describeKlingCameraMovement(req.cameraControl);
  const parts: string[] = [];
  if (
    typeof targetDurationSeconds === "number" &&
    Number.isFinite(targetDurationSeconds) &&
    targetDurationSeconds >= 3
  ) {
    parts.push(`Generate a ${Math.round(targetDurationSeconds)}-second continuous video.`);
  }
  if (req.prompt.trim()) {
    parts.push(req.prompt.trim());
  }
  if (req.firstFrameUrl) {
    parts.push(
      "Preserve exact tall adult fashion-model body stature (7.5–8 heads tall), slender leg length, small natural head-to-shoulder ratio, and native aspect ratio from the starting frame without vertical compression or foreshortening."
    );
  } else {
    parts.push(
      "Tall, slender adult fashion model stature (175 cm, 7.5–8 heads tall, long proportional legs, natural head-to-shoulder scale, level waist-height camera perspective)."
    );
  }
  if (cameraCue && !req.prompt.toLowerCase().includes(cameraCue.toLowerCase())) {
    parts.push(cameraCue);
  }
  const antiSquashNeg =
    "short stature, stubby legs, oversized head, vertical compression, squashed aspect ratio";
  const mergedNeg = [req.negativePrompt?.trim(), antiSquashNeg]
    .filter(Boolean)
    .join(", ");
  parts.push(`Avoid: ${mergedNeg}.`);
  return parts.filter(Boolean).join(" ").slice(0, 12_000);
}

export class KlingVideoProvider implements VideoProvider {
  readonly name = "kling";
  private readonly baseUrl: string;
  private readonly apiKey?: string;

  constructor(
    baseUrl: string = DEFAULT_KLING_API_BASE_URL,
    apiKeyOrCreds?: string | KlingAuthCredentials,
    private readonly fetchImpl: typeof fetch = fetch
  ) {
    this.baseUrl = normalizeKlingApiBaseUrl(baseUrl);
    const rawKey =
      typeof apiKeyOrCreds === "string" ? apiKeyOrCreds : apiKeyOrCreds?.apiKey;
    const cleaned = rawKey?.replace(/^Bearer\s+/i, "").trim();
    this.apiKey = cleaned || undefined;
  }

  private isConfigured(): boolean {
    return Boolean(this.apiKey);
  }

  private isLegacyAkSkCredential(): boolean {
    if (!this.apiKey || !this.apiKey.includes(":")) return false;
    const [ak, sk] = this.apiKey.split(":", 2);
    return Boolean(ak?.trim() && sk?.trim());
  }

  async resolveAuthToken(): Promise<string> {
    if (this.apiKey) {
      if (this.isLegacyAkSkCredential()) {
        const [ak, sk] = this.apiKey.split(":", 2);
        const now = Math.floor(Date.now() / 1000);
        return signJwtHs256(
          {
            iss: ak.trim(),
            exp: now + 1800,
            nbf: now - 5,
          },
          sk.trim()
        );
      }
      return this.apiKey;
    }

    throw new Error(
      "Kling API key is not configured (set KLING_API_KEY in server environment)."
    );
  }

  /**
   * Builds payload for the Modern Kling Open Platform path-versioned endpoints:
   * - POST /image-to-video/{slug}
   * - POST /text-to-video/{slug}
   * - POST /omni-video/{slug}
   */
  buildModernPayload(req: SubmitVideoTaskRequest): {
    endpointPath: string;
    body: Record<string, unknown>;
  } {
    const cap = getVideoModelCapability(req.model);
    const slug = cap.modernSlug || "kling-4.0";
    const safeDuration = Math.round(
      clampToSupportedVideoDuration(req.durationSeconds, req.model)
    );
    const safeResolution = cap.supportedResolutions.includes(req.resolution)
      ? req.resolution
      : cap.supportedResolutions[cap.supportedResolutions.length - 1];

    // Dedicated Motion Control endpoint: POST /motion-control/{slug}
    if (req.mode === "motion_control") {
      if (!req.firstFrameUrl) {
        throw new Error(
          "Character reference image (firstFrameUrl) is required for Motion Control mode."
        );
      }
      if (!req.motionVideoUrl?.trim()) {
        throw new Error(
          "Reference motion video URL (motionVideoUrl) is required for Motion Control mode."
        );
      }
      const mcOptions: Record<string, unknown> = {
        watermark_info: { enabled: false },
      };
      if (req.callbackUrl) {
        mcOptions.callback_url = req.callbackUrl;
      }
      const orientation = req.characterOrientation === "image" ? "image" : "video";
      const keepSound = req.keepOriginalSound === false ? "no" : "yes";
      const mcResolution = safeResolution === "4k" ? "1080p" : safeResolution;
      const mcPrompt =
        composeFinalPrompt(req, safeDuration) ||
        "Preserve the character's exact facial identity and outfit from the reference image while performing the exact choreography and movements of the reference video.";

      return {
        endpointPath: `/motion-control/${slug}`,
        body: {
          contents: [
            { type: "prompt", text: mcPrompt },
            {
              type: "image",
              url: stripImageDataUriPrefix(req.firstFrameUrl),
            },
            {
              type: "video",
              url: req.motionVideoUrl.trim(),
            },
          ],
          settings: {
            resolution: mcResolution,
            character_orientation: orientation,
            keep_original_sound: keepSound,
          },
          options: mcOptions,
        },
      };
    }

    // Never silently hijack image2video or text2video into /omni-video/* unless explicitly in omni mode or an Omni-only model
    const useOmniEndpoint =
      req.mode === "omni" ||
      slug === "kling-3.0-omni" ||
      slug === "kling-o1";

    if (useOmniEndpoint && !cap.supportedModes.includes("omni")) {
      throw new Error(
        `Model '${cap.id}' (${slug}) does not support Omni Video (/omni-video/*). Choose Kling 4.0, Kling 4.0 Flash, Kling 3.0 Omni, or Kling O1 Omni.`
      );
    }

    const options: Record<string, unknown> = {
      watermark_info: { enabled: false },
    };
    if (req.callbackUrl) {
      options.callback_url = req.callbackUrl;
    }

    const settings: Record<string, unknown> = {
      resolution: safeResolution,
      duration: safeDuration,
    };

    if (
      req.dynamicRange === "hdr" &&
      cap.supportsHdr &&
      (safeResolution === "1080p" || safeResolution === "4k")
    ) {
      settings.dynamic_range = "hdr";
    }

    // Audio & multi_shot settings per official Kling model specification
    if (
      slug === "kling-3.0" ||
      slug === "kling-3.0-omni" ||
      slug === "kling-3.0-turbo" ||
      slug === "kling-2.6"
    ) {
      if (req.nativeAudio !== undefined && cap.supportsNativeAudio) {
        settings.audio = req.nativeAudio ? "native" : "off";
      }
      if (cap.supportsMultiShot && slug !== "kling-2.6") {
        // Kling 3.0 official API default for multi_shot is true; required for smooth >10s (11..15s) generation
        if (safeDuration > 10 || req.multiShot) {
          settings.multi_shot = true;
        } else if (req.multiShot !== undefined) {
          settings.multi_shot = Boolean(req.multiShot);
        }
      }
    } else if (useOmniEndpoint && (slug === "kling-4.0" || slug === "kling-4.0-flash")) {
      // /omni-video/kling-4.0 audio enum: "native" | "original" (default "native")
      if (req.nativeAudio) {
        settings.audio = "native";
      }
    }

    if (useOmniEndpoint) {
      const contents: Array<Record<string, unknown>> = [];
      const refNotes: string[] = [];

      if (req.firstFrameUrl) {
        contents.push({
          type: "first_frame",
          url: stripImageDataUriPrefix(req.firstFrameUrl),
          id: "frame_start",
        });
        refNotes.push("Start seamlessly from @frame_start.");
      }

      if (cap.supportsMiddleFrames && req.middleFrameUrls?.length) {
        req.middleFrameUrls.slice(0, 6).forEach((midUrl, i) => {
          const id = `frame_mid_${i + 1}`;
          contents.push({
            type: "middle_frame",
            url: stripImageDataUriPrefix(midUrl),
            id,
          });
          refNotes.push(`Transition smoothly through keyframe @${id}.`);
        });
      }

      if (req.referImageUrls?.length) {
        req.referImageUrls.slice(0, 8).forEach((refItem, i) => {
          const id = refItem.id || `ref_${i + 1}`;
          contents.push({
            type: "refer_image",
            url: stripImageDataUriPrefix(refItem.url),
            id,
          });
          if (refItem.roleLabel) {
            refNotes.push(`Preserve ${refItem.roleLabel} strictly from @${id}.`);
          }
        });
      }

      if (req.lastFrameUrl && cap.supportsTailFrame) {
        contents.push({
          type: "last_frame",
          url: stripImageDataUriPrefix(req.lastFrameUrl),
          id: "frame_end",
        });
        refNotes.push("Conclude smoothly on @frame_end.");
      }

      const fullPrompt = [composeFinalPrompt(req, safeDuration), ...refNotes]
        .filter(Boolean)
        .join(" ");
      contents.unshift({ type: "prompt", text: fullPrompt });

      // When a first_frame is attached on /omni-video/*, lock aspect_ratio to "adaptive"
      // so Kling matches the exact pixel dimensions of first_frame and NEVER squashes a
      // vertical 9:16 or 3:4 model frame into a mismatched 16:9 or 1:1 canvas.
      if (req.firstFrameUrl) {
        settings.aspect_ratio = "adaptive";
      } else {
        settings.aspect_ratio = cap.supportedAspectRatios.includes(req.aspectRatio)
          ? req.aspectRatio
          : "adaptive";
      }

      return {
        endpointPath: `/omni-video/${slug}`,
        body: { contents, settings, options },
      };
    }

    if (req.mode === "text2video") {
      settings.aspect_ratio = cap.supportedAspectRatios.includes(req.aspectRatio)
        ? req.aspectRatio
        : "16:9";
      return {
        endpointPath: `/text-to-video/${slug}`,
        body: {
          prompt: composeFinalPrompt(req, safeDuration),
          settings,
          options,
        },
      };
    }

    // Standard Image-to-Video (/image-to-video/{slug})
    if (!req.firstFrameUrl) {
      throw new Error("firstFrameUrl is required for image2video mode.");
    }

    const contents: Array<Record<string, unknown>> = [];
    const frameCues: string[] = [];

    contents.push({
      type: "first_frame",
      url: stripImageDataUriPrefix(req.firstFrameUrl),
      id: "image_1",
    });

    if (cap.supportsMiddleFrames && req.middleFrameUrls?.length) {
      req.middleFrameUrls.slice(0, 8).forEach((midUrl, idx) => {
        const id = `image_mid_${idx + 1}`;
        contents.push({
          type: "middle_frame",
          url: stripImageDataUriPrefix(midUrl),
          id,
        });
        frameCues.push(`Transition smoothly through @${id}.`);
      });
    }

    if (req.lastFrameUrl && cap.supportsTailFrame) {
      contents.push({
        type: "last_frame",
        url: stripImageDataUriPrefix(req.lastFrameUrl),
        id: "image_end",
      });
      frameCues.push("Start from @image_1 and transition seamlessly to @image_end.");
    }

    const promptText = [composeFinalPrompt(req, safeDuration), ...frameCues]
      .filter(Boolean)
      .join(" ");
    contents.unshift({ type: "prompt", text: promptText });

    return {
      endpointPath: `/image-to-video/${slug}`,
      body: { contents, settings, options },
    };
  }

  /**
   * Builds payload for Kling Video Effects Center:
   * POST /v1/videos/effects
   */
  buildEffectsPayload(req: SubmitVideoTaskRequest): Record<string, unknown> {
    const scene = (req.effectScene ?? "").trim();
    if (!scene) {
      throw new Error("effectScene is required for Kling Video Effects mode.");
    }
    if (!req.firstFrameUrl) {
      throw new Error("An input image is required for Kling Video Effects.");
    }

    const tpl = getKlingEffectTemplate(scene);
    if (tpl && (!tpl.isActive || tpl.deprecated)) {
      throw new Error(
        `Kling Effect Template "${tpl.title}" (${scene}) is deprecated and no longer active.`
      );
    }

    const primaryImg = stripImageDataUriPrefix(req.firstFrameUrl);
    const isDual = tpl?.inputType === "dual";
    const explicitSecondImg = req.secondImageUrl || req.lastFrameUrl;

    if (isDual && !explicitSecondImg && !req.allowSelfPairDualEffect) {
      throw new Error(
        `Dual-image effect template "${tpl?.title ?? scene}" (${scene}) requires secondImageUrl (2 portrait images), or explicit allowSelfPairDualEffect=true.`
      );
    }

    const input: Record<string, unknown> = isDual
      ? {
          images: [
            primaryImg,
            stripImageDataUriPrefix(explicitSecondImg || req.firstFrameUrl),
          ],
        }
      : {
          image: primaryImg,
        };

    const body: Record<string, unknown> = {
      effect_scene: scene,
      input,
    };
    if (req.callbackUrl) {
      body.callback_url = req.callbackUrl;
    }
    return body;
  }

  /**
   * Builds official Kling Motion Control v1 payload:
   * POST /v1/videos/motion-control
   */
  buildMotionControlPayload(req: SubmitVideoTaskRequest): Record<string, unknown> {
    if (!req.firstFrameUrl) {
      throw new Error(
        "Character reference image (firstFrameUrl) is required for Motion Control mode."
      );
    }
    if (!req.motionVideoUrl?.trim()) {
      throw new Error(
        "Reference motion video URL (motionVideoUrl) is required for Motion Control mode."
      );
    }
    const cap = getVideoModelCapability(req.model);
    const resolvedMode =
      req.qualityMode ??
      cap.legacyImpliedMode ??
      (req.resolution === "720p" || req.resolution === "480p" ? "std" : "pro");
    const orientation = req.characterOrientation === "image" ? "image" : "video";
    const keepSound = req.keepOriginalSound === false ? "no" : "yes";
    const promptText =
      req.prompt.trim().slice(0, 2500) ||
      "Transfer the exact motion, posture, and choreography from the reference video onto the character in the reference image while preserving facial identity and outfit.";

    const body: Record<string, unknown> = {
      model_name: cap.legacyModelName || "kling-v3",
      prompt: promptText,
      image_url: stripImageDataUriPrefix(req.firstFrameUrl),
      video_url: req.motionVideoUrl.trim(),
      character_orientation: orientation,
      mode: resolvedMode,
      keep_original_sound: keepSound,
    };
    if (req.callbackUrl) {
      body.callback_url = req.callbackUrl;
    }
    return body;
  }

  /**
   * Builds legacy v1 payload for POST /v1/videos/image2video & /v1/videos/text2video
   * (used for legacy v2.6 presets, ak:sk credentials, and backward-compatibility fallback).
   */
  buildSubmitPayload(req: SubmitVideoTaskRequest): Record<string, unknown> {
    const cap = getVideoModelCapability(req.model);
    const allow = new Set(
      cap.apiProtocol === "legacy_v1"
        ? cap.allowedPayloadFields
        : [
            "model_name",
            "prompt",
            "negative_prompt",
            "image",
            "image_tail",
            "duration",
            "aspect_ratio",
            "mode",
            "sound",
            "multi_shot",
            "shot_type",
            "cfg_scale",
            "callback_url",
          ]
    );
    const payload: Record<string, unknown> = {};

    const put = (field: string, value: unknown) => {
      if (value !== undefined && value !== "" && allow.has(field)) {
        payload[field] = value;
      }
    };

    const apiModelName = cap.legacyModelName || "kling-v3";
    const legacyMaxDur = apiModelName === "kling-v3" ? 15 : 10;
    const clampedLegacyDur =
      apiModelName === "kling-v3"
        ? Math.max(3, Math.min(15, Math.round(req.durationSeconds)))
        : req.durationSeconds >= 8
          ? 10
          : 5;

    const finalDurationInt = Math.min(legacyMaxDur, clampedLegacyDur);
    const wantsNativeAudio = Boolean(
      req.nativeAudio && cap.supportsNativeAudio && allow.has("sound")
    );
    const wantsMultiShot = Boolean(
      (req.multiShot || (apiModelName === "kling-v3" && finalDurationInt > 10)) &&
        cap.supportsMultiShot &&
        allow.has("multi_shot")
    );

    const resolvedMode = wantsNativeAudio
      ? "pro"
      : req.qualityMode ??
        cap.legacyImpliedMode ??
        (req.resolution === "720p" || req.resolution === "480p" ? "std" : "pro");

    const cameraPromptCue = describeKlingCameraMovement(req.cameraControl);
    const finalPrompt =
      cameraPromptCue && !req.prompt.toLowerCase().includes(cameraPromptCue.toLowerCase())
        ? `${req.prompt.trim()} ${cameraPromptCue}`.slice(0, 2500)
        : req.prompt.trim().slice(0, 2500);

    put("model_name", apiModelName);
    put("prompt", finalPrompt);
    put("negative_prompt", req.negativePrompt);
    put("duration", String(finalDurationInt));
    put("mode", resolvedMode);
    if (req.cfgScale !== undefined) {
      put("cfg_scale", req.cfgScale);
    }

    if (req.mode !== "text2video") {
      if (!req.firstFrameUrl) {
        throw new Error("firstFrameUrl is required for image2video mode.");
      }
      put("image", stripImageDataUriPrefix(req.firstFrameUrl));
      if (req.lastFrameUrl && cap.supportsTailFrame) {
        put("image_tail", stripImageDataUriPrefix(req.lastFrameUrl));
      }
    } else {
      const safeT2VRatio = ["16:9", "9:16", "1:1"].includes(req.aspectRatio)
        ? req.aspectRatio
        : "9:16";
      put("aspect_ratio", safeT2VRatio);
    }

    if (wantsNativeAudio) {
      put("sound", "on");
    }
    if (wantsMultiShot) {
      put("multi_shot", true);
      put("shot_type", "intelligence");
    }
    if (
      req.cameraControl &&
      cap.supportsCameraControl &&
      VALID_KLING_CAMERA_PRESETS.has(req.cameraControl) &&
      !req.lastFrameUrl &&
      !wantsMultiShot &&
      !wantsNativeAudio &&
      apiModelName !== "kling-v3" &&
      apiModelName !== "kling-v2-6"
    ) {
      put("camera_control", { type: req.cameraControl });
    }
    if (req.callbackUrl) {
      put("callback_url", req.callbackUrl);
    }

    return payload;
  }

  private async postJson(
    token: string,
    endpointPath: string,
    body: Record<string, unknown>
  ) {
    const res = await this.fetchImpl(`${this.baseUrl}${endpointPath}`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${token}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(35_000),
    });

    const json = (await res.json().catch(() => ({}))) as {
      code?: number;
      message?: string;
      task_id?: string;
      id?: string;
      data?: {
        id?: string;
        status?: string;
        task_id?: string;
        task_status?: string;
      };
    };
    return { res, json };
  }

  async submitVideoTask(req: SubmitVideoTaskRequest): Promise<SubmitVideoTaskResult> {
    const token = await this.resolveAuthToken();

    // 1. Kling Video Effects Center (POST /v1/videos/effects)
    if (req.mode === "effects" || req.effectScene) {
      const fxPayload = this.buildEffectsPayload(req);
      logEvent("info", "kling.submit_request", {
        protocol: "effects",
        endpointPath: "/v1/videos/effects",
        effectScene: req.effectScene ?? null,
        requestedDurationSeconds: req.durationSeconds,
      });
      const { res, json } = await this.postJson(token, "/v1/videos/effects", fxPayload);
      if (!res.ok || (typeof json.code === "number" && json.code !== 0)) {
        const classified = classifyKlingApiError(
          res.status,
          json.code,
          json.message || "Effect request rejected",
          "Kling Effects API submit error"
        );
        throw new Error(classified.message);
      }
      const rawId = json.data?.task_id ?? json.task_id ?? json.data?.id;
      if (!rawId) {
        throw new Error("Kling Effects API did not return a task_id.");
      }
      logEvent("info", "kling.submit_ok", {
        protocol: "effects",
        endpointPath: "/v1/videos/effects",
        taskId: `fx:${rawId}`,
      });
      return {
        taskId: `fx:${rawId}`,
        rawStatus: json.data?.task_status ?? json.data?.status ?? "submitted",
      };
    }

    const cap = getVideoModelCapability(req.model);
    const preferModern =
      cap.apiProtocol === "modern" && !this.isLegacyAkSkCredential();

    // 1b. Kling Motion Control (POST /motion-control/{slug} with seamless 404/405 fallback to POST /v1/videos/motion-control)
    if (req.mode === "motion_control") {
      if (preferModern) {
        const { endpointPath, body } = this.buildModernPayload(req);
        logEvent("info", "kling.submit_request", {
          protocol: "modern_motion_control",
          endpointPath,
          model: req.model,
          characterOrientation: req.characterOrientation ?? "video",
        });
        const { res, json } = await this.postJson(token, endpointPath, body);
        if (res.ok && (!json.code || json.code === 0)) {
          const modernId =
            json.data?.id ?? json.data?.task_id ?? json.id ?? json.task_id;
          if (!modernId) {
            throw new Error("Kling Motion Control API did not return a task id.");
          }
          return {
            taskId: `v4:${modernId}`,
            rawStatus: json.data?.status ?? json.data?.task_status ?? "submitted",
          };
        }
        if (res.status !== 404 && res.status !== 405) {
          const classified = classifyKlingApiError(
            res.status,
            json.code,
            json.message || "Motion Control request rejected",
            "Kling Motion Control submit error"
          );
          throw new Error(classified.message);
        }
      }

      const mcPayload = this.buildMotionControlPayload(req);
      logEvent("info", "kling.submit_request", {
        protocol: "v1_motion_control",
        endpointPath: "/v1/videos/motion-control",
        model: req.model,
        characterOrientation: mcPayload.character_orientation ?? "video",
      });
      const { res, json } = await this.postJson(
        token,
        "/v1/videos/motion-control",
        mcPayload
      );
      if (!res.ok || (typeof json.code === "number" && json.code !== 0)) {
        const classified = classifyKlingApiError(
          res.status,
          json.code,
          json.message || "Motion Control request rejected",
          "Kling Motion Control submit error"
        );
        throw new Error(classified.message);
      }
      const mcId = json.data?.task_id ?? json.task_id ?? json.data?.id;
      if (!mcId) {
        throw new Error("Kling Motion Control API did not return a task_id.");
      }
      return {
        taskId: `mc:${mcId}`,
        rawStatus: json.data?.task_status ?? json.data?.status ?? "submitted",
      };
    }

    // 2. Modern Path-Versioned Protocol (/image-to-video/kling-4.0, /image-to-video/kling-4.5-preview, /omni-video/kling-4.0, etc.)
    if (preferModern) {
      const { endpointPath, body } = this.buildModernPayload(req);
      const sentSettings = (body.settings ?? {}) as Record<string, unknown>;
      logEvent("info", "kling.submit_request", {
        protocol: "modern",
        endpointPath,
        model: req.model,
        mode: req.mode,
        requestedDurationSeconds: req.durationSeconds,
        sentDurationSeconds: sentSettings.duration ?? null,
        sentResolution: sentSettings.resolution ?? null,
      });
      const { res, json } = await this.postJson(token, endpointPath, body);

      if (res.ok && (!json.code || json.code === 0)) {
        const modernId = json.data?.id ?? json.data?.task_id ?? json.id ?? json.task_id;
        if (!modernId) {
          throw new Error("Kling API did not return a task id.");
        }
        logEvent("info", "kling.submit_ok", {
          protocol: "modern",
          endpointPath,
          taskId: `v4:${modernId}`,
          sentDurationSeconds: sentSettings.duration ?? null,
        });
        return {
          taskId: `v4:${modernId}`,
          rawStatus: json.data?.status ?? json.data?.task_status ?? "submitted",
        };
      }

      // Never fall back to legacy /v1/videos/* on auth, quota, rate-limit, safety, validation,
      // or when modern-only capabilities (omni, >15s/>10s, middleFrames, 4k, hdr) were requested.
      const legacyMaxDur = cap.legacyModelName === "kling-v3" ? 15 : 10;
      const usesModernOnlyFeatures =
        !cap.legacyModelName ||
        req.mode === "omni" ||
        req.durationSeconds > legacyMaxDur ||
        Boolean(req.middleFrameUrls && req.middleFrameUrls.length > 0) ||
        Boolean(req.referImageUrls && req.referImageUrls.length > 0) ||
        req.dynamicRange === "hdr" ||
        req.resolution === "4k";

      const canFallbackToLegacy =
        (res.status === 404 || res.status === 405) && !usesModernOnlyFeatures;

      logEvent("warn", "kling.modern_submit_rejected", {
        endpointPath,
        httpStatus: res.status,
        klingCode: json.code ?? null,
        klingMessage: json.message ?? null,
        fallingBackToLegacy: canFallbackToLegacy,
      });

      if (!canFallbackToLegacy) {
        const classified = classifyKlingApiError(
          res.status,
          json.code,
          json.message || "Request rejected",
          "Kling API submit error"
        );
        throw new Error(classified.message);
      }
    }

    // 3. Legacy v1 Protocol (POST /v1/videos/image2video or /v1/videos/text2video)
    const legacyPath =
      req.mode === "text2video"
        ? "/v1/videos/text2video"
        : "/v1/videos/image2video";
    const legacyPayload = this.buildSubmitPayload(req);
    logEvent("info", "kling.submit_request", {
      protocol: "legacy_v1",
      endpointPath: legacyPath,
      model: req.model,
      legacyModelName: legacyPayload.model_name ?? null,
      requestedDurationSeconds: req.durationSeconds,
      sentDurationSeconds: legacyPayload.duration ?? null,
      multiShot: legacyPayload.multi_shot ?? false,
    });
    const { res, json } = await this.postJson(token, legacyPath, legacyPayload);

    if (!res.ok || (typeof json.code === "number" && json.code !== 0)) {
      const classified = classifyKlingApiError(
        res.status,
        json.code,
        json.message || "Request rejected",
        "Kling API submit error"
      );
      throw new Error(classified.message);
    }

    const legacyId = json.data?.task_id ?? json.task_id ?? json.data?.id;
    if (!legacyId) {
      throw new Error("Kling API did not return a task_id.");
    }

    return {
      taskId: legacyId,
      rawStatus: json.data?.task_status ?? "submitted",
    };
  }

  async queryVideoTask(
    mode: VideoMode,
    taskId: string
  ): Promise<QueryVideoTaskResult> {
    const token = await this.resolveAuthToken();

    // 1. Modern Unified Task Query: GET /tasks?task_ids={id}
    if (taskId.startsWith("v4:")) {
      const rawId = taskId.slice(3);
      const res = await this.fetchImpl(
        `${this.baseUrl}/tasks?task_ids=${encodeURIComponent(rawId)}`,
        {
          method: "GET",
          headers: {
            Authorization: `Bearer ${token}`,
            "Content-Type": "application/json",
          },
          signal: AbortSignal.timeout(20_000),
        }
      );

      const json = (await res.json().catch(() => ({}))) as Record<string, unknown>;
      if (!res.ok || (typeof json.code === "number" && json.code !== 0)) {
        const classified = classifyKlingApiError(
          res.status,
          typeof json.code === "number" ? json.code : undefined,
          typeof json.message === "string" ? json.message : "Unknown error",
          "Kling task query failed"
        );
        throw new Error(classified.message);
      }

      return this.extractModernTaskResult(taskId, rawId, json);
    }

    // 2. Video Effects Query: GET /v1/videos/effects/{id}
    if (taskId.startsWith("fx:") || mode === "effects") {
      const rawId = taskId.startsWith("fx:") ? taskId.slice(3) : taskId;
      const res = await this.fetchImpl(
        `${this.baseUrl}/v1/videos/effects/${encodeURIComponent(rawId)}`,
        {
          method: "GET",
          headers: {
            Authorization: `Bearer ${token}`,
            "Content-Type": "application/json",
          },
          signal: AbortSignal.timeout(20_000),
        }
      );

      const json = (await res.json().catch(() => ({}))) as Record<string, unknown>;
      if (!res.ok || (typeof json.code === "number" && json.code !== 0)) {
        const classified = classifyKlingApiError(
          res.status,
          typeof json.code === "number" ? json.code : undefined,
          typeof json.message === "string" ? json.message : "Unknown error",
          "Kling effects status query failed"
        );
        throw new Error(classified.message);
      }

      const extracted = this.extractLegacyTaskResult(rawId, json);
      return { ...extracted, taskId };
    }

    // 2b. Motion Control Query: GET /v1/videos/motion-control/{id}
    if (taskId.startsWith("mc:") || mode === "motion_control") {
      const rawId = taskId.startsWith("mc:") ? taskId.slice(3) : taskId;
      const res = await this.fetchImpl(
        `${this.baseUrl}/v1/videos/motion-control/${encodeURIComponent(rawId)}`,
        {
          method: "GET",
          headers: {
            Authorization: `Bearer ${token}`,
            "Content-Type": "application/json",
          },
          signal: AbortSignal.timeout(20_000),
        }
      );

      const json = (await res.json().catch(() => ({}))) as Record<string, unknown>;
      if (!res.ok || (typeof json.code === "number" && json.code !== 0)) {
        const classified = classifyKlingApiError(
          res.status,
          typeof json.code === "number" ? json.code : undefined,
          typeof json.message === "string" ? json.message : "Unknown error",
          "Kling Motion Control status query failed"
        );
        throw new Error(classified.message);
      }

      const extracted = this.extractLegacyTaskResult(rawId, json);
      return { ...extracted, taskId };
    }

    // 3. Legacy v1 Query: GET /v1/videos/{image2video|text2video}/{id}
    const rawId = taskId.startsWith("v1:") ? taskId.slice(3) : taskId;
    const endpointPath =
      mode === "text2video"
        ? `/v1/videos/text2video/${encodeURIComponent(rawId)}`
        : `/v1/videos/image2video/${encodeURIComponent(rawId)}`;

    const res = await this.fetchImpl(`${this.baseUrl}${endpointPath}`, {
      method: "GET",
      headers: {
        Authorization: `Bearer ${token}`,
        "Content-Type": "application/json",
      },
      signal: AbortSignal.timeout(20_000),
    });

    const json = (await res.json().catch(() => ({}))) as Record<string, unknown>;
    if (!res.ok || (typeof json.code === "number" && json.code !== 0)) {
      const classified = classifyKlingApiError(
        res.status,
        typeof json.code === "number" ? json.code : undefined,
        typeof json.message === "string" ? json.message : "Unknown error",
        "Kling status query failed"
      );
      throw new Error(classified.message);
    }

    return this.extractLegacyTaskResult(taskId, json);
  }

  parseWebhookPayload(body: unknown): QueryVideoTaskResult | null {
    if (!body || typeof body !== "object") return null;
    const obj = body as Record<string, unknown>;
    const data = obj.data;

    // Modern v4 webhook / task item format
    if (Array.isArray(data) && data[0] && typeof data[0] === "object") {
      const first = data[0] as Record<string, unknown>;
      const id = String(first.id ?? "");
      if (!id) return null;
      return this.extractModernTaskResult(`v4:${id}`, id, obj);
    }
    if (data && typeof data === "object" && "outputs" in (data as Record<string, unknown>)) {
      const d = data as Record<string, unknown>;
      const id = String(d.id ?? obj.id ?? "");
      if (!id) return null;
      return this.extractModernTaskResult(`v4:${id}`, id, { data: [d] });
    }

    // Legacy v1 / Effects webhook format
    const dObj = (data as Record<string, unknown> | undefined) ?? obj;
    const taskId = String(dObj.task_id ?? obj.task_id ?? dObj.id ?? "");
    if (!taskId) return null;
    return this.extractLegacyTaskResult(taskId, obj);
  }

  private extractModernTaskResult(
    compositeTaskId: string,
    rawId: string,
    payload: Record<string, unknown>
  ): QueryVideoTaskResult {
    const dataArr = Array.isArray(payload.data)
      ? (payload.data as Array<Record<string, unknown>>)
      : payload.data &&
          typeof payload.data === "object" &&
          Array.isArray((payload.data as Record<string, unknown>).result)
        ? ((payload.data as Record<string, unknown>).result as Array<Record<string, unknown>>)
        : [];

    const entry =
      dataArr.find((item) => String(item.id ?? "") === rawId) ?? dataArr[0];
    if (!entry) {
      return {
        taskId: compositeTaskId,
        status: "processing",
        rawStatus: "processing",
      };
    }

    const rawStatus = String(entry.status ?? "processing");
    const status = mapKlingStatus(rawStatus);
    const outputs = Array.isArray(entry.outputs)
      ? (entry.outputs as Array<Record<string, unknown>>)
      : [];
    const videoOut =
      outputs.find((o) => o.type === "video" && typeof o.url === "string") ??
      outputs.find((o) => typeof o.url === "string");

    const usage = entry.usage as { output_duration?: string | number } | undefined;
    const durRaw = videoOut?.duration ?? usage?.output_duration;
    const durNum = durRaw !== undefined ? Number(durRaw) : undefined;

    return {
      taskId: compositeTaskId,
      status,
      rawStatus,
      videoUrl: typeof videoOut?.url === "string" ? videoOut.url : undefined,
      providerVideoId: typeof videoOut?.id === "string" ? videoOut.id : undefined,
      durationSeconds: Number.isFinite(durNum) ? durNum : undefined,
      errorMessage:
        status === "failed"
          ? String(entry.message ?? payload.message ?? "Kling task failed")
          : undefined,
    };
  }

  private extractLegacyTaskResult(
    fallbackTaskId: string,
    payload: Record<string, unknown>
  ): QueryVideoTaskResult {
    const data = (payload.data as Record<string, unknown> | undefined) ?? payload;
    const rawStatus = String(
      data.task_status ?? payload.task_status ?? data.status ?? "processing"
    );
    const status = mapKlingStatus(rawStatus);

    const taskResult = data.task_result as
      | { videos?: Array<{ id?: string; url?: string; duration?: string | number }> }
      | undefined;
    const firstVideo = taskResult?.videos?.[0];
    const durationNum = firstVideo?.duration
      ? Number(firstVideo.duration)
      : undefined;

    return {
      taskId: String(data.task_id ?? fallbackTaskId),
      status,
      rawStatus,
      videoUrl: firstVideo?.url,
      providerVideoId: firstVideo?.id,
      durationSeconds: Number.isFinite(durationNum) ? durationNum : undefined,
      errorMessage: data.task_status_msg
        ? String(data.task_status_msg)
        : status === "failed"
          ? String(payload.message ?? "Kling task failed")
          : undefined,
    };
  }

  async testConnection(): Promise<ProviderHealthResult> {
    const start = Date.now();
    if (!this.isConfigured()) {
      return {
        configured: false,
        ok: false,
        latencyMs: 0,
        message: "KLING_API_KEY is not configured in server environment.",
      };
    }

    try {
      const token = await this.resolveAuthToken();
      const res = await this.fetchImpl(
        `${this.baseUrl}/v1/videos/text2video?pageNum=1&pageSize=1`,
        {
          method: "GET",
          headers: {
            Authorization: `Bearer ${token}`,
            "Content-Type": "application/json",
          },
          signal: AbortSignal.timeout(15_000),
        }
      );

      const json = (await res.json().catch(() => ({}))) as {
        code?: number;
        message?: string;
      };

      if (
        res.status === 401 ||
        res.status === 403 ||
        (typeof json.code === "number" && json.code >= 1000 && json.code <= 1004)
      ) {
        return {
          configured: true,
          ok: false,
          latencyMs: Date.now() - start,
          message: `Kling API rejected KLING_API_KEY (HTTP ${res.status}${
            json.code !== undefined ? `, code=${json.code}` : ""
          }): ${json.message || "Unauthorized"}`,
        };
      }

      if (!res.ok || (typeof json.code === "number" && json.code !== 0)) {
        return {
          configured: true,
          ok: false,
          latencyMs: Date.now() - start,
          message: `Kling API error (HTTP ${res.status}${
            json.code !== undefined ? `, code=${json.code}` : ""
          }): ${(json.message || "Unexpected response").slice(0, 180)}`,
        };
      }

      const fxStats = getKlingEffectsCatalogStats();
      const modelCount = Object.keys(VIDEO_MODEL_CAPABILITIES).length;
      return {
        configured: true,
        ok: true,
        latencyMs: Date.now() - start,
        message: `Connected to Kling API (${this.baseUrl}) — ${modelCount} Video Models & ${fxStats.activeCount} Effect Templates (${fxStats.schemaVerifiedCount} schema-verified) ready.`,
        details: {
          baseUrl: this.baseUrl,
          videoModels: modelCount,
          effectTemplatesActive: fxStats.activeCount,
          effectTemplatesSchemaVerified: fxStats.schemaVerifiedCount,
        },
      };
    } catch (err) {
      return {
        configured: true,
        ok: false,
        latencyMs: Date.now() - start,
        message: err instanceof Error ? err.message : "Kling connection failed",
      };
    }
  }

  private parseModernHistoryEntry(
    entry: Record<string, unknown>
  ): KlingCloudHistoryTask | null {
    const rawId = String(entry.id ?? entry.task_id ?? "")
      .replace(/^(v4:|fx:|v1:)/, "")
      .trim();
    if (!rawId) return null;

    const productTypeRaw = String(
      entry.product_type ?? entry.type ?? ""
    ).toLowerCase();
    if (
      (productTypeRaw === "voice" || productTypeRaw === "element") &&
      !Array.isArray(entry.outputs)
    ) {
      return null;
    }

    const defaultKind: "video" | "image" =
      productTypeRaw.includes("image") || productTypeRaw.includes("try_on")
        ? "image"
        : "video";

    const outputs: KlingCloudMediaOutput[] = [];
    const rawOutputs = Array.isArray(entry.outputs)
      ? (entry.outputs as Array<Record<string, unknown>>)
      : [];

    rawOutputs.forEach((out, idx) => {
      const url = typeof out.url === "string" ? out.url.trim() : "";
      if (!url) return;
      const mediaType = inferOutputMediaType(out.type, url, defaultKind);
      if (!mediaType) return;
      const durNum =
        out.duration !== undefined && out.duration !== null
          ? Number(out.duration)
          : undefined;
      outputs.push({
        id:
          typeof out.id === "string" && out.id.trim()
            ? out.id.trim()
            : `${rawId}-${mediaType}-${idx}`,
        type: mediaType,
        url,
        watermarkUrl:
          typeof out.watermark_url === "string" && out.watermark_url.trim()
            ? out.watermark_url.trim()
            : undefined,
        durationSeconds:
          durNum !== undefined && Number.isFinite(durNum) && durNum > 0
            ? durNum
            : undefined,
        index: outputs.length,
      });
    });

    // Also inspect legacy-style task_result if embedded inside unified payload
    const taskResult =
      entry.task_result && typeof entry.task_result === "object"
        ? (entry.task_result as Record<string, unknown>)
        : null;
    if (taskResult && outputs.length === 0) {
      const vids = Array.isArray(taskResult.videos)
        ? (taskResult.videos as Array<Record<string, unknown>>)
        : [];
      vids.forEach((v, idx) => {
        const url = typeof v.url === "string" ? v.url.trim() : "";
        if (!url) return;
        const durNum = v.duration !== undefined ? Number(v.duration) : undefined;
        outputs.push({
          id: typeof v.id === "string" && v.id.trim() ? v.id.trim() : `${rawId}-v-${idx}`,
          type: "video",
          url,
          watermarkUrl:
            typeof v.watermark_url === "string" ? v.watermark_url : undefined,
          durationSeconds:
            durNum !== undefined && Number.isFinite(durNum) && durNum > 0
              ? durNum
              : undefined,
          index: outputs.length,
        });
      });
      const imgs = Array.isArray(taskResult.images)
        ? (taskResult.images as Array<Record<string, unknown>>)
        : [];
      imgs.forEach((im, idx) => {
        const url = typeof im.url === "string" ? im.url.trim() : "";
        if (!url) return;
        outputs.push({
          id:
            typeof im.id === "string" && im.id.trim()
              ? im.id.trim()
              : `${rawId}-img-${im.index ?? idx}`,
          type: "image",
          url,
          watermarkUrl:
            typeof im.watermark_url === "string" ? im.watermark_url : undefined,
          index: outputs.length,
        });
      });
    }

    // Skip pure voice/element entries that yielded zero image/video outputs
    if (
      outputs.length === 0 &&
      (productTypeRaw === "voice" || productTypeRaw === "element")
    ) {
      return null;
    }

    const rawStatus = String(
      entry.status ?? entry.task_status ?? "processing"
    ).trim();
    const status = mapKlingStatus(rawStatus);
    const created = normalizeKlingTimestamp(
      entry.create_time ?? entry.created_at
    );
    const updated = normalizeKlingTimestamp(
      entry.update_time ?? entry.updated_at
    );

    const usage =
      entry.usage && typeof entry.usage === "object"
        ? (entry.usage as Record<string, unknown>)
        : undefined;
    const usageDur =
      usage?.output_duration !== undefined
        ? Number(usage.output_duration)
        : undefined;
    const firstVideoDur = outputs.find(
      (o) => o.type === "video" && o.durationSeconds
    )?.durationSeconds;
    const durationSeconds =
      firstVideoDur ??
      (usageDur !== undefined && Number.isFinite(usageDur) && usageDur > 0
        ? usageDur
        : undefined);

    // Extract prompt if echoed in entry, input, or contents
    let prompt: string | undefined =
      typeof entry.prompt === "string" && entry.prompt.trim()
        ? entry.prompt.trim()
        : undefined;
    const inputObj =
      entry.input && typeof entry.input === "object"
        ? (entry.input as Record<string, unknown>)
        : undefined;
    if (!prompt && typeof inputObj?.prompt === "string" && inputObj.prompt.trim()) {
      prompt = inputObj.prompt.trim();
    }
    const contentsArr = Array.isArray(entry.contents)
      ? (entry.contents as Array<Record<string, unknown>>)
      : Array.isArray(inputObj?.contents)
        ? (inputObj.contents as Array<Record<string, unknown>>)
        : [];
    if (!prompt && contentsArr.length > 0) {
      const promptPart = contentsArr.find(
        (c) => c.type === "prompt" && typeof c.text === "string"
      );
      if (promptPart && typeof promptPart.text === "string") {
        prompt = promptPart.text.trim();
      }
    }

    const modelNameRaw =
      entry.model ??
      entry.model_name ??
      inputObj?.model ??
      inputObj?.model_name ??
      entry.product_version;
    const modelName =
      typeof modelNameRaw === "string" && modelNameRaw.trim()
        ? modelNameRaw.trim()
        : undefined;

    const hasVideo = outputs.some((o) => o.type === "video");
    const hasImage = outputs.some((o) => o.type === "image");
    const mediaKind: "video" | "image" | "mixed" =
      hasVideo && hasImage
        ? "mixed"
        : hasImage
          ? "image"
          : hasVideo
            ? "video"
            : defaultKind;

    const statusMessageRaw = entry.message ?? entry.task_status_msg;
    const statusMessage =
      typeof statusMessageRaw === "string" && statusMessageRaw.trim()
        ? statusMessageRaw.trim()
        : undefined;

    return {
      taskId: rawId,
      externalTaskId:
        typeof entry.external_task_id === "string" && entry.external_task_id.trim()
          ? entry.external_task_id.trim()
          : undefined,
      source: "modern_unified",
      sourceLabel:
        mediaKind === "image"
          ? "Kling 4.0 / Unified Image"
          : "Kling 4.0 / Unified Video",
      sourcesMatched: ["modern_unified"],
      mediaKind,
      status,
      rawStatus,
      statusMessage,
      createdAt: created.ms > 0 ? created.iso : new Date().toISOString(),
      createdAtMs: created.ms,
      updatedAt: updated.ms > 0 ? updated.iso : undefined,
      durationSeconds,
      prompt,
      modelName,
      outputs,
    };
  }

  private parseLegacyV1HistoryEntry(
    entry: Record<string, unknown>,
    ep: {
      source: KlingCloudHistorySource;
      label: string;
      defaultKind: "video" | "image";
    }
  ): KlingCloudHistoryTask | null {
    const rawId = String(entry.task_id ?? entry.id ?? "")
      .replace(/^(v4:|fx:|v1:)/, "")
      .trim();
    if (!rawId) return null;

    const taskInfo =
      entry.task_info && typeof entry.task_info === "object"
        ? (entry.task_info as Record<string, unknown>)
        : {};
    const taskResult =
      entry.task_result && typeof entry.task_result === "object"
        ? (entry.task_result as Record<string, unknown>)
        : {};

    const outputs: KlingCloudMediaOutput[] = [];
    const videos = Array.isArray(taskResult.videos)
      ? (taskResult.videos as Array<Record<string, unknown>>)
      : [];
    videos.forEach((v, idx) => {
      const url = typeof v.url === "string" ? v.url.trim() : "";
      if (!url) return;
      const durNum =
        v.duration !== undefined && v.duration !== null
          ? Number(v.duration)
          : undefined;
      outputs.push({
        id:
          typeof v.id === "string" && v.id.trim()
            ? v.id.trim()
            : `${rawId}-video-${idx}`,
        type: "video",
        url,
        watermarkUrl:
          typeof v.watermark_url === "string" && v.watermark_url.trim()
            ? v.watermark_url.trim()
            : undefined,
        durationSeconds:
          durNum !== undefined && Number.isFinite(durNum) && durNum > 0
            ? durNum
            : undefined,
        index: outputs.length,
      });
    });

    const images = Array.isArray(taskResult.images)
      ? (taskResult.images as Array<Record<string, unknown>>)
      : [];
    images.forEach((im, idx) => {
      const url = typeof im.url === "string" ? im.url.trim() : "";
      if (!url) return;
      outputs.push({
        id:
          typeof im.id === "string" && im.id.trim()
            ? im.id.trim()
            : `${rawId}-image-${im.index ?? idx}`,
        type: "image",
        url,
        watermarkUrl:
          typeof im.watermark_url === "string" && im.watermark_url.trim()
            ? im.watermark_url.trim()
            : undefined,
        index: outputs.length,
      });
    });

    if (outputs.length === 0 && Array.isArray(entry.outputs)) {
      (entry.outputs as Array<Record<string, unknown>>).forEach((out, idx) => {
        const url = typeof out.url === "string" ? out.url.trim() : "";
        if (!url) return;
        const mediaType = inferOutputMediaType(out.type, url, ep.defaultKind);
        if (!mediaType) return;
        const durNum = out.duration !== undefined ? Number(out.duration) : undefined;
        outputs.push({
          id:
            typeof out.id === "string" && out.id.trim()
              ? out.id.trim()
              : `${rawId}-${mediaType}-${idx}`,
          type: mediaType,
          url,
          watermarkUrl:
            typeof out.watermark_url === "string" ? out.watermark_url : undefined,
          durationSeconds:
            durNum !== undefined && Number.isFinite(durNum) && durNum > 0
              ? durNum
              : undefined,
          index: outputs.length,
        });
      });
    }

    const rawStatus = String(
      entry.task_status ?? entry.status ?? "processing"
    ).trim();
    const status = mapKlingStatus(rawStatus);
    const created = normalizeKlingTimestamp(
      entry.created_at ?? entry.create_time
    );
    const updated = normalizeKlingTimestamp(
      entry.updated_at ?? entry.update_time
    );

    const effectSceneRaw =
      entry.effect_scene ??
      taskInfo.effect_scene ??
      taskInfo.scene ??
      entry.scene;
    const effectScene =
      typeof effectSceneRaw === "string" && effectSceneRaw.trim()
        ? effectSceneRaw.trim()
        : undefined;
    const effectTemplate = effectScene
      ? getKlingEffectTemplate(effectScene)
      : undefined;

    const promptRaw = entry.prompt ?? taskInfo.prompt;
    const prompt =
      typeof promptRaw === "string" && promptRaw.trim()
        ? promptRaw.trim()
        : undefined;

    const modelRaw =
      entry.model_name ?? entry.model ?? taskInfo.model_name ?? taskInfo.model;
    const modelName =
      typeof modelRaw === "string" && modelRaw.trim()
        ? modelRaw.trim()
        : undefined;

    const externalIdRaw = entry.external_task_id ?? taskInfo.external_task_id;
    const externalTaskId =
      typeof externalIdRaw === "string" && externalIdRaw.trim()
        ? externalIdRaw.trim()
        : undefined;

    const firstVideoDur = outputs.find(
      (o) => o.type === "video" && o.durationSeconds
    )?.durationSeconds;
    const infoDurRaw = entry.duration ?? taskInfo.duration;
    const infoDur =
      infoDurRaw !== undefined ? Number(infoDurRaw) : undefined;
    const durationSeconds =
      firstVideoDur ??
      (infoDur !== undefined && Number.isFinite(infoDur) && infoDur > 0
        ? infoDur
        : undefined);

    const hasVideo = outputs.some((o) => o.type === "video");
    const hasImage = outputs.some((o) => o.type === "image");
    const mediaKind: "video" | "image" | "mixed" =
      hasVideo && hasImage
        ? "mixed"
        : hasImage
          ? "image"
          : hasVideo
            ? "video"
            : ep.defaultKind;

    const statusMsgRaw = entry.task_status_msg ?? entry.message;
    const statusMessage =
      typeof statusMsgRaw === "string" && statusMsgRaw.trim()
        ? statusMsgRaw.trim()
        : undefined;

    return {
      taskId: rawId,
      externalTaskId,
      source: ep.source,
      sourceLabel: effectTemplate
        ? `${ep.label} · ${effectTemplate.title}`
        : ep.label,
      sourcesMatched: [ep.source],
      mediaKind,
      status,
      rawStatus,
      statusMessage,
      createdAt: created.ms > 0 ? created.iso : new Date().toISOString(),
      createdAtMs: created.ms,
      updatedAt: updated.ms > 0 ? updated.iso : undefined,
      durationSeconds,
      prompt,
      modelName,
      effectScene,
      outputs,
    };
  }

  /**
   * Fetches all historical video and image tasks directly from the Kling Open Platform API,
   * combining Modern Unified Task List (`POST /tasks` with cursor + 29-day sliding windows)
   * and all `/v1/videos/*` + `/v1/images/*` all-time paginated task lists, deduplicating by task ID.
   */
  async listAccountMediaHistory(
    options: KlingCloudHistoryOptions = {}
  ): Promise<KlingCloudHistoryResult> {
    if (!this.isConfigured()) {
      throw new Error(
        "KLING_API_KEY is not configured in server environment."
      );
    }

    const deep = Boolean(options.deep);
    const maxPagesPerEndpoint = Math.max(
      1,
      Math.min(25, options.maxPagesPerEndpoint ?? (deep ? 15 : 3))
    );
    const maxModernWindows = Math.max(
      1,
      Math.min(24, options.maxModernWindows ?? (deep ? 12 : 3))
    );
    const token = await this.resolveAuthToken();

    const collected: KlingCloudHistoryTask[] = [];
    const sourcesWithData = new Set<string>();
    const authErrors: string[] = [];
    let sourcesQueried = 0;
    let anyEndpointSucceeded = false;

    const headers = {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json",
    };

    const isAuthFailure = (status: number, code?: unknown): boolean =>
      status === 401 ||
      status === 403 ||
      (typeof code === "number" && code >= 1000 && code <= 1004);

    // 1. Modern Unified Task List (POST /tasks) — available for modern API_KEY accounts
    const fetchModernUnifiedHistory = async () => {
      if (this.isLegacyAkSkCredential()) return;

      const DAY_MS = 86_400_000;
      const WINDOW_MS = 29 * DAY_MS;
      const nowMs = Date.now();
      let consecutiveEmptyHistoricalWindows = 0;

      for (let w = 0; w < maxModernWindows; w += 1) {
        const maxCursorPages = w === 0 ? (deep ? 8 : 3) : deep ? 4 : 1;
        let cursor: string | undefined;
        let windowCount = 0;
        let stopOlderWindows = false;

        for (let p = 0; p < maxCursorPages; p += 1) {
          sourcesQueried += 1;
          const body: Record<string, unknown> = {
            limit: 200,
          };
          if (w > 0) {
            const endTime = nowMs - w * WINDOW_MS;
            const startTime = endTime - WINDOW_MS;
            body.start_time = String(startTime);
            body.end_time = String(endTime);
          }
          if (cursor) {
            body.cursor = cursor;
          }

          try {
            const res = await this.fetchImpl(`${this.baseUrl}/tasks`, {
              method: "POST",
              headers,
              body: JSON.stringify(body),
              signal: AbortSignal.timeout(10_000),
            });
            const json = (await res.json().catch(() => ({}))) as Record<
              string,
              unknown
            >;
            if (isAuthFailure(res.status, json.code)) {
              authErrors.push(
                `Kling API rejected KLING_API_KEY (${res.status}, code=${String(
                  json.code ?? "n/a"
                )}): ${String(json.message ?? "Unauthorized")}`
              );
              stopOlderWindows = true;
              break;
            }
            if (!res.ok || (typeof json.code === "number" && json.code !== 0)) {
              // Historical window beyond Kling's retention for POST /tasks -> stop sliding windows
              stopOlderWindows = true;
              break;
            }

            anyEndpointSucceeded = true;
            const dataObj =
              json.data && typeof json.data === "object"
                ? (json.data as Record<string, unknown>)
                : {};
            const rawList = Array.isArray(json.data)
              ? (json.data as Array<Record<string, unknown>>)
              : Array.isArray(dataObj.result)
                ? (dataObj.result as Array<Record<string, unknown>>)
                : Array.isArray(dataObj.list)
                  ? (dataObj.list as Array<Record<string, unknown>>)
                  : [];

            for (const item of rawList) {
              if (!item || typeof item !== "object") continue;
              const parsed = this.parseModernHistoryEntry(item);
              if (parsed) {
                collected.push(parsed);
                sourcesWithData.add("modern_unified");
                windowCount += 1;
              }
            }

            const hasMore = Boolean(dataObj.has_more);
            const nextCursor =
              typeof dataObj.next_cursor === "string" &&
              dataObj.next_cursor.trim()
                ? dataObj.next_cursor.trim()
                : undefined;

            if (!hasMore || !nextCursor || rawList.length === 0) {
              break;
            }
            cursor = nextCursor;
          } catch (err) {
            logEvent("warn", "kling.history.modern_window_error", {
              windowIndex: w,
              message: err instanceof Error ? err.message : "unknown",
            });
            stopOlderWindows = true;
            break;
          }
        }

        if (stopOlderWindows) break;
        if (w > 0) {
          if (windowCount === 0) {
            consecutiveEmptyHistoricalWindows += 1;
            if (!deep || consecutiveEmptyHistoricalWindows >= 2) {
              break;
            }
          } else {
            consecutiveEmptyHistoricalWindows = 0;
          }
        }
      }
    };

    // 2. All /v1/* Paginated Task Lists (no 30-day date cap — walks all-time history via pageNum)
    const fetchLegacyEndpointHistory = async (
      ep: (typeof V1_HISTORY_ENDPOINTS)[number]
    ) => {
      const pageSize = 100;
      for (let page = 1; page <= maxPagesPerEndpoint; page += 1) {
        sourcesQueried += 1;
        try {
          const res = await this.fetchImpl(
            `${this.baseUrl}${ep.path}?pageNum=${page}&pageSize=${pageSize}`,
            {
              method: "GET",
              headers,
              signal: AbortSignal.timeout(10_000),
            }
          );
          const json = (await res.json().catch(() => ({}))) as Record<
            string,
            unknown
          >;
          if (isAuthFailure(res.status, json.code)) {
            authErrors.push(
              `Kling API rejected KLING_API_KEY (${res.status}, code=${String(
                json.code ?? "n/a"
              )}): ${String(json.message ?? "Unauthorized")}`
            );
            break;
          }
          if (!res.ok || (typeof json.code === "number" && json.code !== 0)) {
            break;
          }

          anyEndpointSucceeded = true;
          const dataObj =
            json.data && typeof json.data === "object"
              ? (json.data as Record<string, unknown>)
              : {};
          const rawList = Array.isArray(json.data)
            ? (json.data as Array<Record<string, unknown>>)
            : Array.isArray(dataObj.list)
              ? (dataObj.list as Array<Record<string, unknown>>)
              : Array.isArray(dataObj.result)
                ? (dataObj.result as Array<Record<string, unknown>>)
                : Array.isArray(dataObj.tasks)
                  ? (dataObj.tasks as Array<Record<string, unknown>>)
                  : [];

          for (const item of rawList) {
            if (!item || typeof item !== "object") continue;
            const parsed = this.parseLegacyV1HistoryEntry(item, ep);
            if (parsed) {
              collected.push(parsed);
              sourcesWithData.add(ep.source);
            }
          }

          if (rawList.length < pageSize) {
            break;
          }
        } catch {
          break;
        }
      }
    };

    await Promise.allSettled([
      fetchModernUnifiedHistory(),
      ...V1_HISTORY_ENDPOINTS.map((ep) => fetchLegacyEndpointHistory(ep)),
    ]);

    if (!anyEndpointSucceeded && authErrors.length > 0) {
      throw new Error(authErrors[0]);
    }

    // 3. Deduplicate & merge across modern POST /tasks and /v1/* lists by normalized raw taskId
    const byId = new Map<string, KlingCloudHistoryTask>();
    for (const item of collected) {
      const existing = byId.get(item.taskId);
      if (!existing) {
        byId.set(item.taskId, {
          ...item,
          sourcesMatched: [...item.sourcesMatched],
          outputs: item.outputs.map((o, idx) => ({ ...o, index: idx })),
        });
        continue;
      }

      // Merge matched sources
      for (const s of item.sourcesMatched) {
        if (!existing.sourcesMatched.includes(s)) {
          existing.sourcesMatched.push(s);
        }
      }

      // Prefer specific /v1/* endpoint classification over generic modern_unified
      if (
        existing.source === "modern_unified" &&
        item.source !== "modern_unified"
      ) {
        existing.source = item.source;
        existing.sourceLabel = item.sourceLabel;
      }

      // Enrich metadata fields
      if (!existing.prompt && item.prompt) existing.prompt = item.prompt;
      if (!existing.modelName && item.modelName) {
        existing.modelName = item.modelName;
      }
      if (!existing.effectScene && item.effectScene) {
        existing.effectScene = item.effectScene;
        const tpl = getKlingEffectTemplate(item.effectScene);
        if (tpl && !existing.sourceLabel.includes(tpl.title)) {
          existing.sourceLabel = `${existing.sourceLabel} · ${tpl.title}`;
        }
      }
      if (!existing.externalTaskId && item.externalTaskId) {
        existing.externalTaskId = item.externalTaskId;
      }
      if (!existing.durationSeconds && item.durationSeconds) {
        existing.durationSeconds = item.durationSeconds;
      }
      if (!existing.statusMessage && item.statusMessage) {
        existing.statusMessage = item.statusMessage;
      }
      if (existing.createdAtMs <= 0 && item.createdAtMs > 0) {
        existing.createdAtMs = item.createdAtMs;
        existing.createdAt = item.createdAt;
      }
      if (!existing.updatedAt && item.updatedAt) {
        existing.updatedAt = item.updatedAt;
      }
      if (existing.status !== "completed" && item.status === "completed") {
        existing.status = item.status;
        existing.rawStatus = item.rawStatus;
      }

      // Merge unique outputs by output ID or canonical path without query string
      const seenKeys = new Set<string>();
      for (const out of existing.outputs) {
        seenKeys.add(`url:${stripUrlQuery(out.url)}`);
        if (out.id && !out.id.startsWith(`${existing.taskId}-`)) {
          seenKeys.add(`id:${out.id}`);
        }
      }
      for (const out of item.outputs) {
        const urlKey = `url:${stripUrlQuery(out.url)}`;
        const idKey =
          out.id && !out.id.startsWith(`${item.taskId}-`)
            ? `id:${out.id}`
            : null;
        if (seenKeys.has(urlKey) || (idKey && seenKeys.has(idKey))) {
          continue;
        }
        seenKeys.add(urlKey);
        if (idKey) seenKeys.add(idKey);
        existing.outputs.push({
          ...out,
          index: existing.outputs.length,
        });
      }

      const hasVideo = existing.outputs.some((o) => o.type === "video");
      const hasImage = existing.outputs.some((o) => o.type === "image");
      if (hasVideo && hasImage) {
        existing.mediaKind = "mixed";
      } else if (hasImage) {
        existing.mediaKind = "image";
      } else if (hasVideo) {
        existing.mediaKind = "video";
      }
    }

    const mergedItems = Array.from(byId.values()).sort((a, b) => {
      if (b.createdAtMs !== a.createdAtMs) {
        return b.createdAtMs - a.createdAtMs;
      }
      return b.taskId.localeCompare(a.taskId);
    });

    let totalVideos = 0;
    let totalImages = 0;
    let completedTasks = 0;
    let processingTasks = 0;
    let failedTasks = 0;

    for (const task of mergedItems) {
      for (const out of task.outputs) {
        if (out.type === "video") totalVideos += 1;
        else if (out.type === "image") totalImages += 1;
      }
      if (task.status === "completed") completedTasks += 1;
      else if (task.status === "failed") failedTasks += 1;
      else processingTasks += 1;
    }

    return {
      items: mergedItems,
      summary: {
        totalTasks: mergedItems.length,
        totalVideos,
        totalImages,
        completedTasks,
        processingTasks,
        failedTasks,
        sourcesQueried,
        sourcesWithData: Array.from(sourcesWithData),
        deepScan: deep,
      },
    };
  }
}
