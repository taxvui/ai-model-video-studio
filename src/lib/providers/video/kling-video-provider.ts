import { getVideoModelCapability } from "@/lib/capabilities/matrix";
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

function normalizeUpstreamKlingModel(model: string): {
  apiModelName: string;
  impliedMode?: "std" | "pro";
} {
  if (model === "kling-v2.6-pro") {
    return { apiModelName: "kling-v2-6", impliedMode: "pro" };
  }
  if (model === "kling-v2.6-std") {
    return { apiModelName: "kling-v2-6", impliedMode: "std" };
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

    put("model_name", apiModelName);
    put("prompt", req.prompt);
    put("negative_prompt", req.negativePrompt);
    put("duration", String(req.durationSeconds));
    put(
      "mode",
      req.qualityMode ?? impliedMode ?? (req.resolution === "720p" ? "std" : "pro")
    );
    put("resolution", req.resolution);
    if (req.cfgScale !== undefined) {
      put("cfg_scale", req.cfgScale);
    }

    if (req.mode === "image2video") {
      if (!req.firstFrameUrl) {
        throw new Error("firstFrameUrl is required for image2video mode.");
      }
      put("image", req.firstFrameUrl);
      if (req.lastFrameUrl && cap.supportsTailFrame) {
        put("image_tail", req.lastFrameUrl);
      }
      if (!cap.firstFrameLocksAspectRatioOnI2V) {
        put("aspect_ratio", req.aspectRatio);
      }
    } else {
      put("aspect_ratio", req.aspectRatio);
    }

    if (req.nativeAudio !== undefined && cap.supportsNativeAudio) {
      put("sound", req.nativeAudio ? "on" : "off");
    }
    if (req.multiShot !== undefined && cap.supportsMultiShot) {
      put("multi_shot", req.multiShot);
    }
    if (req.cameraControl && cap.supportsCameraControl) {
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

    const payload = this.buildSubmitPayload(req);
    const res = await this.fetchImpl(`${this.baseUrl}${endpointPath}`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${token}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(30_000),
    });

    const json = (await res.json().catch(() => ({}))) as {
      code?: number;
      message?: string;
      task_id?: string;
      data?: { task_id?: string; task_status?: string };
    };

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
