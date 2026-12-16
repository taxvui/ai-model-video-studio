import { getKlingEffectTemplate } from "@/lib/capabilities/kling-effects";
import {
  clampToSupportedVideoDuration,
  getVideoModelCapability,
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
  if (cameraCue && !req.prompt.toLowerCase().includes(cameraCue.toLowerCase())) {
    parts.push(cameraCue);
  }
  if (req.negativePrompt?.trim()) {
    parts.push(`Avoid: ${req.negativePrompt.trim()}.`);
  }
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

    // Never silently hijack image2video or text2video into /omni-video/* unless explicitly in omni mode or an Omni-only model
    const useOmniEndpoint =
      req.mode === "omni" ||
      slug === "kling-3.0-omni" ||
      slug === "kling-o1";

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

      settings.aspect_ratio = cap.supportedAspectRatios.includes(req.aspectRatio)
        ? req.aspectRatio
        : "adaptive";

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
    const primaryImg = stripImageDataUriPrefix(req.firstFrameUrl);
    const isDual = tpl?.inputType === "dual";

    const input: Record<string, unknown> = isDual
      ? {
          images: [
            primaryImg,
            stripImageDataUriPrefix(
              req.secondImageUrl || req.lastFrameUrl || req.firstFrameUrl
            ),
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

    // 1. Kling Video Effects Center (228 Official Templates: POST /v1/videos/effects)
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
        throw new Error(
          `Kling Effects API submit error (${res.status}, code=${json.code ?? "n/a"}): ${
            json.message || "Effect request rejected"
          }`
        );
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

      // If this account/endpoint returned 404 or legacy-only auth rejection, fall back gracefully to legacy /v1/videos/*
      const canFallbackToLegacy =
        res.status === 404 ||
        res.status === 405 ||
        (json.code !== undefined && [1002, 1200].includes(json.code));

      logEvent("warn", "kling.modern_submit_rejected", {
        endpointPath,
        httpStatus: res.status,
        klingCode: json.code ?? null,
        klingMessage: json.message ?? null,
        fallingBackToLegacy: canFallbackToLegacy,
      });

      if (!canFallbackToLegacy) {
        throw new Error(
          `Kling API submit error (${res.status}, code=${json.code ?? "n/a"}): ${
            json.message || "Request rejected"
          }`
        );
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
      throw new Error(
        `Kling API submit error (${res.status}, code=${json.code ?? "n/a"}): ${
          json.message || "Request rejected"
        }`
      );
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
        throw new Error(
          `Kling task query failed (${res.status}, code=${String(json.code ?? "n/a")}): ${String(
            json.message ?? "Unknown error"
          )}`
        );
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
        throw new Error(
          `Kling effects status query failed (${res.status}, code=${String(
            json.code ?? "n/a"
          )}): ${String(json.message ?? "Unknown error")}`
        );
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
      throw new Error(
        `Kling status query failed (${res.status}, code=${String(json.code ?? "n/a")}): ${String(
          json.message ?? "Unknown error"
        )}`
      );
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

      return {
        configured: true,
        ok: true,
        latencyMs: Date.now() - start,
        message: `Connected to Kling Singapore API (${this.baseUrl}) — All 9 Video Models & 228 Effect Templates ready.`,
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
}
