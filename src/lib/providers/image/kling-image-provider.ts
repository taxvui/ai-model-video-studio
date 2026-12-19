import {
  estimateImageJobCostUsd,
  getImageModelCapability,
  type ImageResolution,
} from "@/lib/capabilities/matrix";
import { parseImageMetadata } from "@/lib/media/image-metadata";
import {
  DEFAULT_KLING_API_BASE_URL,
  normalizeKlingApiBaseUrl,
} from "@/lib/platform/env";
import { classifyKlingApiError, type KlingAuthCredentials } from "@/lib/providers/video/kling-video-provider";
import { base64ToBytes, signJwtHs256 } from "@/lib/security/crypto";
import { isAllowedKlingCdnUrl, ssrfSafeFetch } from "@/lib/security/ssrf";
import type {
  GeneratedImageResult,
  GenerateImageRequest,
  ImageProvider,
  ImageReferencePayload,
  ProviderHealthResult,
  TestConnectionOptions,
} from "./types";

export interface KlingImageProviderOptions {
  pollIntervalMs?: number;
  maxPollAttempts?: number;
  requestTimeoutMs?: number;
}

function stripDataUriPrefix(raw: string): string {
  const trimmed = raw.trim();
  if (trimmed.startsWith("data:")) {
    const commaIdx = trimmed.indexOf(",");
    if (commaIdx !== -1) {
      return trimmed.slice(commaIdx + 1).trim();
    }
  }
  return trimmed;
}

function mapKlingImageResolution(
  requested: ImageResolution,
  supports4k: boolean
): "1k" | "2k" | "4k" {
  if (requested === "4K" || requested === "8K") {
    return supports4k ? "4k" : "2k";
  }
  if (requested === "1K") {
    return "1k";
  }
  return "2k";
}

function describeRefRoleForKling(
  ref: ImageReferencePayload,
  tag: string
): string {
  const role = ref.role.trim().toLowerCase();
  switch (role) {
    case "primary_face":
    case "face":
    case "character":
    case "character_approved":
      return `Preserve exact facial identity, bone structure, eyes, nose, lips, skin tone, and hair from ${tag}.`;
    case "model":
    case "model_body":
      return `Match tall adult fashion-model stature (7.5–8 heads tall, slender legs) and physique from ${tag}.`;
    case "outfit":
    case "accessory":
      return `Dress the model in the exact 1:1 garment cut, fabric texture, seams, pattern, and color from ${tag} without altering design.`;
    case "product":
      return `Feature the exact commercial product, packaging geometry, logo, and typography from ${tag}.`;
    case "pose":
      return `Replicate the exact body pose, limb placement, head tilt, and camera framing angle from ${tag}.`;
    default:
      return ref.inlineInstruction
        ? `${ref.inlineInstruction} (reference ${tag})`
        : `Follow visual reference ${tag} (${ref.role}).`;
  }
}

function isPrimaryFaceRole(role: string): boolean {
  const clean = role.trim().toLowerCase();
  return (
    clean === "primary_face" ||
    clean === "face" ||
    clean === "character"
  );
}

function sleepMs(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

interface KlingEnvelope {
  code?: number;
  message?: string;
  data?: Record<string, unknown> | Array<Record<string, unknown>>;
  id?: string;
  task_id?: string;
  status?: string;
  task_status?: string;
  task_status_msg?: string;
  outputs?: Array<Record<string, unknown>>;
  task_result?: {
    images?: Array<{
      index?: number;
      url?: string;
      b64_json?: string;
    }>;
  };
}

export class KlingImageProvider implements ImageProvider {
  readonly name = "kling";
  private readonly baseUrl: string;
  private readonly apiKey?: string;
  private readonly pollIntervalMs: number;
  private readonly maxPollAttempts: number;
  private readonly requestTimeoutMs: number;

  constructor(
    baseUrl: string = DEFAULT_KLING_API_BASE_URL,
    apiKeyOrCreds?: string | KlingAuthCredentials,
    private readonly fetchImpl: typeof fetch = fetch,
    options?: KlingImageProviderOptions
  ) {
    this.baseUrl = normalizeKlingApiBaseUrl(baseUrl);
    const rawKey =
      typeof apiKeyOrCreds === "string" ? apiKeyOrCreds : apiKeyOrCreds?.apiKey;
    const cleaned = rawKey?.replace(/^Bearer\s+/i, "").trim();
    this.apiKey = cleaned || undefined;
    this.pollIntervalMs = options?.pollIntervalMs ?? 2500;
    this.maxPollAttempts = options?.maxPollAttempts ?? 36;
    this.requestTimeoutMs = options?.requestTimeoutMs ?? 35_000;
  }

  private isLegacyAkSkCredential(): boolean {
    if (!this.apiKey || !this.apiKey.includes(":")) return false;
    const [ak, sk] = this.apiKey.split(":", 2);
    return Boolean(ak?.trim() && sk?.trim());
  }

  async resolveAuthToken(): Promise<string> {
    if (!this.apiKey) {
      throw new Error(
        "KLING_API_KEY is not configured on the server. Set KLING_API_KEY to use Kling AI Image models."
      );
    }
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

  private async requestKlingJson(
    method: "GET" | "POST",
    endpointPath: string,
    body?: Record<string, unknown>
  ): Promise<{ httpStatus: number; json: KlingEnvelope }> {
    const token = await this.resolveAuthToken();
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), this.requestTimeoutMs);

    try {
      const res = await this.fetchImpl(`${this.baseUrl}${endpointPath}`, {
        method,
        headers: {
          Authorization: `Bearer ${token}`,
          "Content-Type": "application/json",
          Accept: "application/json",
        },
        body: body ? JSON.stringify(body) : undefined,
        signal: controller.signal,
      });

      const rawText = await res.text();
      let parsed: KlingEnvelope = {};
      if (rawText.trim()) {
        try {
          parsed = JSON.parse(rawText) as KlingEnvelope;
        } catch {
          parsed = { message: rawText.slice(0, 400) };
        }
      }

      return { httpStatus: res.status, json: parsed };
    } finally {
      clearTimeout(timer);
    }
  }

  buildV1OmniImagePayload(
    req: GenerateImageRequest,
    modelName: string
  ): Record<string, unknown> {
    const cap = getImageModelCapability(req.model);
    const refs = req.references.slice(0, Math.min(10, cap.maxReferenceImages));
    const supports4k = cap.supportedResolutions.includes("4K");
    const resolution = mapKlingImageResolution(req.resolution, supports4k);

    const roleLines = refs.map((ref, idx) =>
      describeRefRoleForKling(ref, `<<<image_${idx + 1}>>>`)
    );
    const fullPrompt = [
      req.prompt.trim(),
      ...roleLines,
      "Tall adult fashion model stature (175 cm, 7.5–8 heads tall, proportional slender legs). Ultra-sharp 100MP medium-format commercial studio RAW photography, f/8 tack-sharp focus across entire face, crisp iris & eyelashes, natural micro skin pores, individually resolved hair strands, and crisp high-frequency garment fabric weave — zero blur.",
    ]
      .filter(Boolean)
      .join(" ")
      .slice(0, 2500);

    const payload: Record<string, unknown> = {
      model_name: modelName,
      prompt: fullPrompt,
      n: 1,
      aspect_ratio: req.aspectRatio,
      resolution,
    };

    if (refs.length > 0) {
      payload.image_list = refs.map((ref) => ({
        image: stripDataUriPrefix(ref.base64Data),
      }));
    }

    return payload;
  }

  buildModernOmniImagePayload(req: GenerateImageRequest): {
    endpointPath: string;
    body: Record<string, unknown>;
  } {
    const cap = getImageModelCapability(req.model);
    const slug = cap.klingModelName || "kling-4.0";
    const refs = req.references.slice(0, Math.min(10, cap.maxReferenceImages));
    const supports4k = cap.supportedResolutions.includes("4K");
    const resolution = mapKlingImageResolution(req.resolution, supports4k);

    const contents: Array<Record<string, unknown>> = [];
    const roleLines: string[] = [];

    refs.forEach((ref, idx) => {
      const id = `image_${idx + 1}`;
      contents.push({
        type: "refer_image",
        id,
        url: stripDataUriPrefix(ref.base64Data),
      });
      roleLines.push(describeRefRoleForKling(ref, `@${id}`));
    });

    const fullPrompt = [
      req.prompt.trim(),
      ...roleLines,
      "Tall adult fashion model stature (175 cm, 7.5–8 heads tall, proportional slender legs). Ultra-sharp 100MP medium-format commercial studio RAW photography, f/8 tack-sharp focus across entire face, crisp iris & eyelashes, natural micro skin pores, individually resolved hair strands, and crisp high-frequency garment fabric weave — zero blur.",
    ]
      .filter(Boolean)
      .join(" ")
      .slice(0, 4500);

    contents.unshift({
      type: "prompt",
      text: fullPrompt,
    });

    return {
      endpointPath: `/omni-image/${slug}`,
      body: {
        contents,
        settings: {
          aspect_ratio: req.aspectRatio,
          resolution,
        },
        options: {
          watermark_info: { enabled: false },
        },
      },
    };
  }

  buildV1GenerationsPayload(req: GenerateImageRequest): {
    endpointPath: string;
    body: Record<string, unknown>;
  } {
    const cap = getImageModelCapability(req.model);
    const refs = req.references.slice(0, cap.maxReferenceImages);
    const resolution = mapKlingImageResolution(req.resolution, false);
    const modelName = cap.klingModelName || "kling-v2-1";

    // Multi-subject reference path for Kling 2.x when >= 2 reference images are attached
    if (refs.length >= 2 && modelName !== "kling-v1-5") {
      const roleNotes = refs
        .slice(0, 4)
        .map((r, i) => `Subject #${i + 1}: ${r.role}`)
        .join("; ");
      return {
        endpointPath: "/v1/images/multi-image2image",
        body: {
          model_name: "kling-v2",
          prompt: `${req.prompt.trim()} (${roleNotes})`.slice(0, 2500),
          subject_image_list: refs.slice(0, 4).map((ref) => ({
            subject_image: stripDataUriPrefix(ref.base64Data),
          })),
          n: 1,
          aspect_ratio: req.aspectRatio,
        },
      };
    }

    const body: Record<string, unknown> = {
      model_name: modelName,
      prompt: req.prompt.trim().slice(0, 2500),
      n: 1,
      aspect_ratio: req.aspectRatio,
      resolution,
    };

    if (refs.length >= 1) {
      const primaryRef =
        refs.find((r) => isPrimaryFaceRole(r.role)) ?? refs[0];
      body.image = stripDataUriPrefix(primaryRef.base64Data);
      if (modelName === "kling-v1-5") {
        body.image_reference = isPrimaryFaceRole(primaryRef.role)
          ? "face"
          : "subject";
      }
    }

    return {
      endpointPath: "/v1/images/generations",
      body,
    };
  }

  private extractTaskInfo(json: KlingEnvelope): {
    taskId?: string;
    status?: string;
    statusMessage?: string;
    imageUrl?: string;
    imageBase64?: string;
  } {
    const dataNode =
      json.data && !Array.isArray(json.data)
        ? json.data
        : Array.isArray(json.data) && json.data[0]
          ? json.data[0]
          : (json as unknown as Record<string, unknown>);

    const taskId = String(
      dataNode.task_id ?? dataNode.id ?? json.task_id ?? json.id ?? ""
    ).trim();
    const status = String(
      dataNode.task_status ?? dataNode.status ?? json.task_status ?? json.status ?? ""
    )
      .trim()
      .toLowerCase();
    const statusMessage = String(
      dataNode.task_status_msg ??
        (dataNode.error as { message?: string } | undefined)?.message ??
        json.task_status_msg ??
        json.message ??
        ""
    ).trim();

    let imageUrl: string | undefined;
    let imageBase64: string | undefined;

    const outputs = Array.isArray(dataNode.outputs)
      ? (dataNode.outputs as Array<Record<string, unknown>>)
      : Array.isArray(json.outputs)
        ? json.outputs
        : [];
    for (const out of outputs) {
      if (typeof out.url === "string" && out.url.trim()) {
        imageUrl = out.url.trim();
        break;
      }
      if (typeof out.b64_json === "string" && out.b64_json.trim()) {
        imageBase64 = out.b64_json.trim();
        break;
      }
    }

    const taskResult = (dataNode.task_result ?? json.task_result) as
      | { images?: Array<{ url?: string; b64_json?: string }> }
      | undefined;
    if (!imageUrl && !imageBase64 && Array.isArray(taskResult?.images)) {
      const firstImg = taskResult.images[0];
      if (firstImg?.url?.trim()) {
        imageUrl = firstImg.url.trim();
      } else if (firstImg?.b64_json?.trim()) {
        imageBase64 = firstImg.b64_json.trim();
      }
    }

    return {
      taskId: taskId || undefined,
      status: status || undefined,
      statusMessage: statusMessage || undefined,
      imageUrl,
      imageBase64,
    };
  }

  private assertKlingOk(
    httpStatus: number,
    json: KlingEnvelope,
    operation: string
  ): void {
    const klingCode = typeof json.code === "number" ? json.code : undefined;
    if (httpStatus >= 200 && httpStatus < 300 && (!klingCode || klingCode === 0)) {
      return;
    }
    const classified = classifyKlingApiError(
      httpStatus,
      klingCode,
      json.message || json.task_status_msg,
      operation
    );
    const err = new Error(classified.message) as Error & {
      category?: string;
      httpStatus?: number;
      retryable?: boolean;
    };
    err.category = classified.category;
    err.httpStatus = classified.httpStatus;
    err.retryable = classified.retryable;
    throw err;
  }

  private async submitKlingImageTask(req: GenerateImageRequest): Promise<{
    taskId: string;
    pollMode: "modern_tasks" | "v1_path";
    pollBasePath: string;
    immediateUrl?: string;
    immediateBase64?: string;
  }> {
    const cap = getImageModelCapability(req.model);

    if (cap.klingEndpointMode === "omni_image") {
      // 1. For kling-image-4.0 with modern non-AK:SK Bearer key, try modern /omni-image/kling-4.0 first.
      // Only fall back to /v1/images/omni-image on 404/405 endpoint-not-found (never on 401/403/402/429).
      if (cap.id === "kling-image-4.0" && !this.isLegacyAkSkCredential()) {
        const modern = this.buildModernOmniImagePayload(req);
        const modernRes = await this.requestKlingJson(
          "POST",
          modern.endpointPath,
          modern.body
        );
        const modernCode =
          typeof modernRes.json.code === "number" ? modernRes.json.code : 0;

        if (
          modernRes.httpStatus >= 200 &&
          modernRes.httpStatus < 300 &&
          modernCode === 0
        ) {
          const info = this.extractTaskInfo(modernRes.json);
          if (info.taskId || info.imageUrl || info.imageBase64) {
            return {
              taskId: info.taskId || "immediate",
              pollMode: "modern_tasks",
              pollBasePath: "/tasks",
              immediateUrl: info.imageUrl,
              immediateBase64: info.imageBase64,
            };
          }
        } else if (
          modernRes.httpStatus !== 404 &&
          modernRes.httpStatus !== 405
        ) {
          this.assertKlingOk(
            modernRes.httpStatus,
            modernRes.json,
            "Kling Omni Image 4.0 submit"
          );
        }
      }

      // 2. Official /v1/images/omni-image endpoint (works across Bearer & AK:SK keys)
      const primaryV1Model =
        cap.klingModelName === "kling-4.0"
          ? "kling-v3-omni"
          : cap.klingModelName || "kling-v3-omni";
      let v1Res = await this.requestKlingJson(
        "POST",
        "/v1/images/omni-image",
        this.buildV1OmniImagePayload(req, primaryV1Model)
      );
      const v1Code = typeof v1Res.json.code === "number" ? v1Res.json.code : 0;

      // Some accounts register Omni Image under model_name "kling-image-o1"
      if (
        (v1Res.httpStatus === 400 || (v1Code >= 1200 && v1Code <= 1299)) &&
        primaryV1Model !== "kling-image-o1" &&
        /model_name|model/i.test(v1Res.json.message ?? "")
      ) {
        v1Res = await this.requestKlingJson(
          "POST",
          "/v1/images/omni-image",
          this.buildV1OmniImagePayload(req, "kling-image-o1")
        );
      }

      this.assertKlingOk(
        v1Res.httpStatus,
        v1Res.json,
        "Kling /v1/images/omni-image submit"
      );
      const info = this.extractTaskInfo(v1Res.json);
      if (!info.taskId && !info.imageUrl && !info.imageBase64) {
        throw new Error(
          "Kling /v1/images/omni-image accepted request but returned no task_id."
        );
      }
      return {
        taskId: info.taskId || "immediate",
        pollMode: "v1_path",
        pollBasePath: "/v1/images/omni-image",
        immediateUrl: info.imageUrl,
        immediateBase64: info.imageBase64,
      };
    }

    // Standard /v1/images/generations or /v1/images/multi-image2image
    const v1Gen = this.buildV1GenerationsPayload(req);
    const res = await this.requestKlingJson("POST", v1Gen.endpointPath, v1Gen.body);
    this.assertKlingOk(
      res.httpStatus,
      res.json,
      `Kling ${v1Gen.endpointPath} submit`
    );
    const info = this.extractTaskInfo(res.json);
    if (!info.taskId && !info.imageUrl && !info.imageBase64) {
      throw new Error(
        `Kling ${v1Gen.endpointPath} accepted request but returned no task_id.`
      );
    }
    return {
      taskId: info.taskId || "immediate",
      pollMode: "v1_path",
      pollBasePath: v1Gen.endpointPath,
      immediateUrl: info.imageUrl,
      immediateBase64: info.imageBase64,
    };
  }

  private async downloadResultImage(
    imageUrl?: string,
    imageBase64?: string
  ): Promise<{ bytes: Uint8Array; mimeType: string }> {
    if (imageBase64) {
      const bytes = base64ToBytes(stripDataUriPrefix(imageBase64));
      const meta = parseImageMetadata(bytes);
      return {
        bytes,
        mimeType: meta?.mimeType ?? "image/png",
      };
    }

    if (!imageUrl) {
      throw new Error("Kling image task completed without an output image URL.");
    }

    if (!isAllowedKlingCdnUrl(imageUrl)) {
      throw new Error(
        `Blocked non-Kling CDN image output URL for SSRF protection: ${new URL(imageUrl).hostname}`
      );
    }

    // Use custom fetchImpl in unit tests when injected; otherwise enforce ssrfSafeFetch
    const res =
      this.fetchImpl !== fetch
        ? await this.fetchImpl(imageUrl, { method: "GET" })
        : await ssrfSafeFetch(
            imageUrl,
            { method: "GET" },
            { maxBytes: 40 * 1024 * 1024, timeoutMs: 45_000 }
          );

    if (!res.ok) {
      throw new Error(
        `Failed to download generated Kling image (HTTP ${res.status}).`
      );
    }

    const bytes = new Uint8Array(await res.arrayBuffer());
    if (bytes.byteLength === 0) {
      throw new Error("Downloaded Kling image was empty (0 bytes).");
    }

    const meta = parseImageMetadata(bytes);
    const headerMime =
      res.headers.get("content-type")?.split(";")[0]?.trim().toLowerCase() ?? "";
    const mimeType =
      meta?.mimeType ??
      (headerMime.startsWith("image/") ? headerMime : "image/png");

    return { bytes, mimeType };
  }

  async generateSingleImage(
    req: GenerateImageRequest
  ): Promise<GeneratedImageResult> {
    const cap = getImageModelCapability(req.model);
    const submitted = await this.submitKlingImageTask(req);

    let finalUrl = submitted.immediateUrl;
    let finalBase64 = submitted.immediateBase64;

    if (!finalUrl && !finalBase64) {
      for (let attempt = 0; attempt < this.maxPollAttempts; attempt += 1) {
        if (attempt > 0 || this.pollIntervalMs <= 50) {
          await sleepMs(this.pollIntervalMs);
        }

        const pollPath =
          submitted.pollMode === "modern_tasks"
            ? `/tasks?task_ids=${encodeURIComponent(submitted.taskId)}`
            : `${submitted.pollBasePath}/${encodeURIComponent(submitted.taskId)}`;

        const pollRes = await this.requestKlingJson("GET", pollPath);
        this.assertKlingOk(
          pollRes.httpStatus,
          pollRes.json,
          "Kling Image task query"
        );

        const info = this.extractTaskInfo(pollRes.json);
        if (
          info.status === "failed" ||
          info.status === "error" ||
          info.status === "cancelled"
        ) {
          throw new Error(
            `Kling Image generation failed (${cap.id}): ${
              info.statusMessage || "Task rejected by Kling provider."
            }`
          );
        }

        if (
          info.imageUrl ||
          info.imageBase64 ||
          info.status === "succeed" ||
          info.status === "succeeded" ||
          info.status === "completed"
        ) {
          finalUrl = info.imageUrl;
          finalBase64 = info.imageBase64;
          if (!finalUrl && !finalBase64) {
            throw new Error(
              `Kling Image task ${submitted.taskId} reported '${info.status}' without returning any image output.`
            );
          }
          break;
        }
      }
    }

    if (!finalUrl && !finalBase64) {
      throw new Error(
        `Kling Image task ${submitted.taskId} timed out waiting for image completion after ${this.maxPollAttempts} polls.`
      );
    }

    const { bytes, mimeType } = await this.downloadResultImage(
      finalUrl,
      finalBase64
    );
    const parsedMeta = parseImageMetadata(bytes);

    return {
      bytes,
      mimeType,
      width: parsedMeta?.width,
      height: parsedMeta?.height,
      model: cap.id,
      interactionId: submitted.taskId,
      estimatedCostUsd: estimateImageJobCostUsd(cap.id, req.resolution, 1),
    };
  }

  async testConnection(
    options?: TestConnectionOptions
  ): Promise<ProviderHealthResult> {
    const start = Date.now();
    if (!this.apiKey) {
      return {
        configured: false,
        ok: false,
        latencyMs: 0,
        message: "KLING_API_KEY is not configured in server environment.",
      };
    }

    try {
      const res = await this.requestKlingJson(
        "GET",
        "/v1/images/generations?pageNum=1&pageSize=1"
      );
      const latencyMs = Date.now() - start;
      this.assertKlingOk(res.httpStatus, res.json, "Kling Image connectivity");
      return {
        configured: true,
        ok: true,
        latencyMs,
        message: `Connected to Kling Image API (${this.baseUrl})`,
        details: {
          imageModel: options?.imageModel ?? "kling-image-4.0",
        },
      };
    } catch (err) {
      return {
        configured: true,
        ok: false,
        latencyMs: Date.now() - start,
        message:
          err instanceof Error
            ? err.message
            : "Failed to verify Kling Image API connection.",
      };
    }
  }
}
