import {
  clampToSupportedVideoDuration,
  getVideoModelCapability,
} from "@/lib/capabilities/matrix";
import {
  DEFAULT_KLING_API_BASE_URL,
  normalizeKlingApiBaseUrl,
} from "@/lib/platform/env";
import { signJwtHs256 } from "@/lib/security/crypto";
import type { VideoMode } from "@/lib/capabilities/matrix";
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

function normalizeUpstreamKlingModel(model: string): {
  apiModelName: string;
  fallbackApiModelName?: string;
  impliedMode?: "std" | "pro";
} {
  if (model === "kling-v2.6-pro") {
    return { apiModelName: "kling-v2-6", impliedMode: "pro" };
  }
  if (model === "kling-v2.6-std") {
    return { apiModelName: "kling-v2-6", impliedMode: "std" };
  }
  if (model === "kling-4.0") {
    return { apiModelName: "kling-4.0", fallbackApiModelName: "kling-v3" };
  }
  return { apiModelName: model };
}

function mapKlingStatus(raw: string | undefined): NormalizedProviderVideoStatus {
  const s = (raw ?? "").toLowerCase();
  if (s === "succeed" || s === "succeeded" || s === "completed") return "completed";
  if (s === "failed" || s === "error" || s === "cancelled") return "failed";
  if (s === "submitted" || s === "queued" || s === "pending") return "queued";
  return "processing";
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

  async resolveAuthToken(): Promise<string> {
    if (this.apiKey) {
      if (this.apiKey.includes(":")) {
        const [ak, sk] = this.apiKey.split(":", 2);
        if (ak?.trim() && sk?.trim()) {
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
      }
      return this.apiKey;
    }

    throw new Error(
      "Kling API key is not configured (set KLING_API_KEY in server environment)."
    );
  }

  buildSubmitPayload(req: SubmitVideoTaskRequest): Record<string, unknown> {
    const cap = getVideoModelCapability(req.model);
    const allow = new Set(cap.allowedPayloadFields);
    const payload: Record<string, unknown> = {};

    const put = (field: string, value: unknown) => {
      if (value !== undefined && value !== "" && allow.has(field)) {
        payload[field] = value;
      }
    };

    const { apiModelName, impliedMode } = normalizeUpstreamKlingModel(req.model);
    const safeDuration = clampToSupportedVideoDuration(req.durationSeconds, req.model);
    const wantsNativeAudio = Boolean(req.nativeAudio && cap.supportsNativeAudio);
    const wantsMultiShot = Boolean(req.multiShot && cap.supportsMultiShot);

    // Kling OpenAPI requires mode="pro" when sound="on"
    const resolvedMode = wantsNativeAudio
      ? "pro"
      : req.qualityMode ?? impliedMode ?? (req.resolution === "720p" ? "std" : "pro");

    const cameraPromptCue = describeKlingCameraMovement(req.cameraControl);
    const finalPrompt =
      cameraPromptCue && !req.prompt.toLowerCase().includes(cameraPromptCue.toLowerCase())
        ? `${req.prompt.trim()} ${cameraPromptCue}`.slice(0, 2500)
        : req.prompt.trim();

    put("model_name", apiModelName);
    put("prompt", finalPrompt);
    put("negative_prompt", req.negativePrompt);
    put("duration", String(safeDuration));
    put("mode", resolvedMode);
    if (req.cfgScale !== undefined) {
      put("cfg_scale", req.cfgScale);
    }

    if (req.mode === "image2video") {
      if (!req.firstFrameUrl) {
        throw new Error("firstFrameUrl is required for image2video mode.");
      }
      put("image", stripImageDataUriPrefix(req.firstFrameUrl));
      if (req.lastFrameUrl && cap.supportsTailFrame) {
        put("image_tail", stripImageDataUriPrefix(req.lastFrameUrl));
      }
      if (!cap.firstFrameLocksAspectRatioOnI2V) {
        put("aspect_ratio", req.aspectRatio);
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
    // Only send hardware camera_control struct when an official Kling preset ID is explicitly passed
    // and no conflicting v3/tail-frame/multi-shot features are active.
    if (
      req.cameraControl &&
      cap.supportsCameraControl &&
      VALID_KLING_CAMERA_PRESETS.has(req.cameraControl) &&
      !req.lastFrameUrl &&
      !wantsMultiShot &&
      !wantsNativeAudio &&
      apiModelName !== "kling-v3" &&
      apiModelName !== "kling-4.0" &&
      apiModelName !== "kling-v2-6"
    ) {
      put("camera_control", { type: req.cameraControl });
    }
    if (req.callbackUrl) {
      put("callback_url", req.callbackUrl);
    }

    return payload;
  }

  async submitVideoTask(req: SubmitVideoTaskRequest): Promise<SubmitVideoTaskResult> {
    const token = await this.resolveAuthToken();
    const endpointPath =
      req.mode === "image2video"
        ? "/v1/videos/image2video"
        : "/v1/videos/text2video";

    const { fallbackApiModelName } = normalizeUpstreamKlingModel(req.model);
    const payload = this.buildSubmitPayload(req);

    const postOnce = async (bodyObj: Record<string, unknown>) => {
      const res = await this.fetchImpl(`${this.baseUrl}${endpointPath}`, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${token}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify(bodyObj),
        signal: AbortSignal.timeout(30_000),
      });

      const json = (await res.json().catch(() => ({}))) as {
        code?: number;
        message?: string;
        task_id?: string;
        data?: { task_id?: string; task_status?: string };
      };
      return { res, json };
    };

    let { res, json } = await postOnce(payload);

    // If the user's Kling Singapore REST endpoint maps flagship v3/v4 under "kling-v3" instead of "kling-4.0",
    // retry cleanly before failing when code=1201 specifically reports model_name validation.
    if (
      fallbackApiModelName &&
      payload.model_name !== fallbackApiModelName &&
      (!res.ok || (typeof json.code === "number" && json.code !== 0)) &&
      json.code === 1201 &&
      typeof json.message === "string" &&
      /model_name/i.test(json.message)
    ) {
      ({ res, json } = await postOnce({
        ...payload,
        model_name: fallbackApiModelName,
      }));
    }

    if (!res.ok || (typeof json.code === "number" && json.code !== 0)) {
      throw new Error(
        `Kling API submit error (${res.status}, code=${json.code ?? "n/a"}): ${
          json.message || "Request rejected"
        }`
      );
    }

    const taskId = json.data?.task_id ?? json.task_id;
    if (!taskId) {
      throw new Error("Kling API did not return a task_id.");
    }

    return {
      taskId,
      rawStatus: json.data?.task_status ?? "submitted",
    };
  }

  async queryVideoTask(
    mode: VideoMode,
    taskId: string
  ): Promise<QueryVideoTaskResult> {
    const token = await this.resolveAuthToken();
    const endpointPath =
      mode === "image2video"
        ? `/v1/videos/image2video/${encodeURIComponent(taskId)}`
        : `/v1/videos/text2video/${encodeURIComponent(taskId)}`;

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

    return this.extractTaskResult(taskId, json);
  }

  parseWebhookPayload(body: unknown): QueryVideoTaskResult | null {
    if (!body || typeof body !== "object") return null;
    const obj = body as Record<string, unknown>;
    const data = (obj.data as Record<string, unknown> | undefined) ?? obj;
    const taskId = String(data.task_id ?? obj.task_id ?? "");
    if (!taskId) return null;
    return this.extractTaskResult(taskId, obj);
  }

  private extractTaskResult(
    fallbackTaskId: string,
    payload: Record<string, unknown>
  ): QueryVideoTaskResult {
    const data = (payload.data as Record<string, unknown> | undefined) ?? payload;
    const rawStatus = String(data.task_status ?? payload.task_status ?? "processing");
    const status = mapKlingStatus(rawStatus);

    const taskResult = data.task_result as
      | { videos?: Array<{ url?: string; duration?: string | number }> }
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
        message: `Connected to Kling Singapore API (${this.baseUrl}) successfully.`,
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
