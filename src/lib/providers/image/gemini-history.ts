import { normalizeGeminiApiBaseUrl } from "@/lib/platform/env";
import { base64ToBytes } from "@/lib/security/crypto";
import { isAllowedGeminiDownloadUrl } from "@/lib/security/ssrf";
import { normalizeGeminiProviderError } from "./gemini-image-provider";

export type GeminiCloudSourceKind =
  | "files_api"
  | "interactions_api"
  | "studio_archive";

export type GeminiMediaLocator =
  | {
      kind: "file";
      fileId: string;
      fileName: string;
    }
  | {
      kind: "interaction";
      interactionId: string;
      outputIndex: number;
    }
  | {
      kind: "studio_asset";
      assetId: string;
    };

export interface GeminiCloudMediaOutput {
  id: string;
  type: "video" | "image";
  mimeType: string;
  index: number;
  locator: GeminiMediaLocator;
  sizeBytes?: number;
  durationSeconds?: number;
  width?: number | null;
  height?: number | null;
  sha256?: string;
  uri?: string;
}

export interface GeminiCloudHistoryItem {
  itemId: string;
  rawId: string;
  source: GeminiCloudSourceKind;
  sourceLabel: string;
  mediaKind: "video" | "image" | "mixed";
  status: "queued" | "processing" | "completed" | "failed";
  rawStatus: string;
  statusMessage?: string;
  createdAt: string;
  createdAtMs: number;
  updatedAt?: string;
  expirationTime?: string;
  durationSeconds?: number;
  sizeBytes?: number;
  displayName?: string;
  prompt?: string;
  modelName?: string;
  aspectRatio?: string;
  fileSource?: string;
  studioJobId: string | null;
  outputs: GeminiCloudMediaOutput[];
}

export interface GeminiCloudHistorySummary {
  totalItems: number;
  totalVideos: number;
  totalImages: number;
  completedItems: number;
  processingItems: number;
  failedItems: number;
  filesApiCount: number;
  interactionsCount: number;
  studioArchiveCount: number;
  pagesQueried: number;
  deepScan: boolean;
}

interface RawGeminiFileResource {
  name?: string;
  displayName?: string;
  mimeType?: string;
  sizeBytes?: string | number;
  createTime?: string;
  updateTime?: string;
  expirationTime?: string;
  sha256Hash?: string;
  uri?: string;
  downloadUri?: string;
  state?: string;
  source?: string;
  videoMetadata?: {
    videoDuration?: string | number;
  };
  error?: {
    code?: number;
    message?: string;
  };
}

interface RawGeminiInteractionMediaPart {
  type?: string;
  text?: string;
  data?: string;
  uri?: string;
  mime_type?: string;
  mimeType?: string;
}

interface RawGeminiInteractionResource {
  id?: string;
  model?: string;
  status?: string;
  created?: string | number;
  created_at?: string | number;
  create_time?: string | number;
  updated?: string | number;
  updated_at?: string | number;
  errors?: Array<{
    code?: string | number;
    message?: string;
  }>;
  error?: {
    code?: string | number;
    message?: string;
  };
  input?: unknown;
  output_image?: RawGeminiInteractionMediaPart | null;
  output_video?: RawGeminiInteractionMediaPart | null;
  outputs?: RawGeminiInteractionMediaPart[];
  steps?: Array<{
    type?: string;
    role?: string;
    content?: RawGeminiInteractionMediaPart[];
  }>;
}

export interface ExtractedInteractionMediaPayload {
  index: number;
  type: "video" | "image";
  mimeType: string;
  base64Data?: string;
  fileId?: string;
  uri?: string;
}

const SAFE_FILE_ID_RE = /^[a-zA-Z0-9][a-zA-Z0-9._-]{0,127}$/;
const SAFE_INTERACTION_ID_RE = /^[a-zA-Z0-9][a-zA-Z0-9._:-]{1,200}$/;

export function extractGeminiFileId(raw: string | undefined | null): string | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;

  // Match ".../files/<id>" or "files/<id>" with optional ":download" or query string
  const filesMatch = /(?:^|\/)files\/([a-zA-Z0-9][a-zA-Z0-9._-]{0,127})(?:[:/?#]|$)/.exec(
    trimmed
  );
  if (filesMatch?.[1] && SAFE_FILE_ID_RE.test(filesMatch[1])) {
    return filesMatch[1];
  }

  if (SAFE_FILE_ID_RE.test(trimmed) && !trimmed.startsWith("v1_")) {
    return trimmed;
  }

  return null;
}

export function isValidGeminiInteractionId(raw: string | undefined | null): boolean {
  if (!raw) return false;
  return SAFE_INTERACTION_ID_RE.test(raw.trim());
}

export function parseGeminiDurationSeconds(
  raw: string | number | undefined | null
): number | undefined {
  if (typeof raw === "number" && Number.isFinite(raw) && raw > 0) {
    return Math.round(raw * 10) / 10;
  }
  if (typeof raw !== "string") return undefined;
  const trimmed = raw.trim();
  if (!trimmed) return undefined;
  const secMatch = /^(\d+(?:\.\d+)?)\s*s?$/i.exec(trimmed);
  if (secMatch) {
    const val = Number.parseFloat(secMatch[1]);
    if (Number.isFinite(val) && val > 0) {
      return Math.round(val * 10) / 10;
    }
  }
  return undefined;
}

export function inferGeminiMediaType(
  mimeType?: string | null,
  displayNameOrUri?: string | null
): { type: "video" | "image"; mimeType: string } | null {
  const cleanMime = (mimeType ?? "").split(";")[0]?.trim().toLowerCase() ?? "";
  if (cleanMime.startsWith("video/")) {
    return { type: "video", mimeType: cleanMime };
  }
  if (cleanMime.startsWith("image/")) {
    return { type: "image", mimeType: cleanMime };
  }

  if (!cleanMime || cleanMime === "application/octet-stream") {
    const name = (displayNameOrUri ?? "").split("?")[0]?.trim().toLowerCase() ?? "";
    if (name.endsWith(".mp4")) return { type: "video", mimeType: "video/mp4" };
    if (name.endsWith(".webm")) return { type: "video", mimeType: "video/webm" };
    if (name.endsWith(".mov")) return { type: "video", mimeType: "video/quicktime" };
    if (name.endsWith(".png")) return { type: "image", mimeType: "image/png" };
    if (name.endsWith(".jpg") || name.endsWith(".jpeg")) {
      return { type: "image", mimeType: "image/jpeg" };
    }
    if (name.endsWith(".webp")) return { type: "image", mimeType: "image/webp" };
    if (name.endsWith(".gif")) return { type: "image", mimeType: "image/gif" };
  }

  return null;
}

function parseTimestamp(raw: string | number | undefined | null): {
  iso: string;
  ms: number;
} {
  if (typeof raw === "number" && Number.isFinite(raw) && raw > 0) {
    const ms = raw < 10_000_000_000 ? raw * 1000 : raw;
    return { iso: new Date(ms).toISOString(), ms };
  }
  if (typeof raw === "string" && raw.trim()) {
    const asNum = Number(raw);
    if (Number.isFinite(asNum) && asNum > 0 && /^\d+$/.test(raw.trim())) {
      const ms = asNum < 10_000_000_000 ? asNum * 1000 : asNum;
      return { iso: new Date(ms).toISOString(), ms };
    }
    const parsed = Date.parse(raw);
    if (!Number.isNaN(parsed) && parsed > 0) {
      return { iso: new Date(parsed).toISOString(), ms: parsed };
    }
  }
  return { iso: new Date(0).toISOString(), ms: 0 };
}

function extractInteractionPrompt(raw: RawGeminiInteractionResource): string | undefined {
  if (typeof raw.input === "string" && raw.input.trim()) {
    return raw.input.trim();
  }
  if (Array.isArray(raw.input)) {
    const texts = raw.input
      .map((item) => {
        if (typeof item === "string") return item;
        if (item && typeof item === "object" && typeof (item as { text?: unknown }).text === "string") {
          return (item as { text: string }).text;
        }
        return "";
      })
      .filter(Boolean);
    if (texts.length > 0) return texts.join("\n").trim();
  }
  if (Array.isArray(raw.steps)) {
    const userTexts: string[] = [];
    for (const step of raw.steps) {
      const isUser =
        step.type === "user_input" ||
        step.role === "user";
      if (!isUser || !Array.isArray(step.content)) continue;
      for (const part of step.content) {
        if (
          (part.type === "text" || !part.type) &&
          typeof part.text === "string" &&
          part.text.trim()
        ) {
          userTexts.push(part.text.trim());
        }
      }
    }
    if (userTexts.length > 0) {
      return userTexts.join("\n").trim();
    }
  }
  return undefined;
}

export class GeminiMediaHistoryService {
  private readonly resolvedBaseUrl: string;
  private readonly fetchImpl: typeof fetch;

  constructor(
    private readonly apiKey: string | undefined,
    baseUrl?: string,
    customFetch?: typeof fetch
  ) {
    this.resolvedBaseUrl = normalizeGeminiApiBaseUrl(baseUrl);
    this.fetchImpl = customFetch ?? fetch;
  }

  private assertConfigured(): string {
    if (!this.apiKey || !this.apiKey.trim()) {
      throw new Error("GEMINI_API_KEY is not configured on the server.");
    }
    return this.apiKey.trim();
  }

  private async requestJson<T>(
    pathnameWithQuery: string,
    timeoutMs = 25_000
  ): Promise<{ status: number; data: T | null; errorText?: string }> {
    const key = this.assertConfigured();
    const url = `${this.resolvedBaseUrl}${pathnameWithQuery}`;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);

    try {
      const res = await this.fetchImpl(url, {
        method: "GET",
        headers: {
          "x-goog-api-key": key,
          Accept: "application/json",
        },
        signal: controller.signal,
      });

      const text = await res.text();
      if (!res.ok) {
        return {
          status: res.status,
          data: null,
          errorText: text.slice(0, 600),
        };
      }

      if (!text.trim()) {
        return { status: res.status, data: {} as T };
      }

      return {
        status: res.status,
        data: JSON.parse(text) as T,
      };
    } catch (err) {
      throw normalizeGeminiProviderError(
        err,
        "gemini-files-history",
        "interactions",
        timeoutMs,
        key
      );
    } finally {
      clearTimeout(timer);
    }
  }

  private mapRawFileToHistoryItem(
    file: RawGeminiFileResource
  ): GeminiCloudHistoryItem | null {
    const fileId =
      extractGeminiFileId(file.name) ??
      extractGeminiFileId(file.uri) ??
      extractGeminiFileId(file.downloadUri);
    if (!fileId) return null;

    const media = inferGeminiMediaType(
      file.mimeType,
      file.displayName || file.uri || file.downloadUri
    );
    if (!media) return null;

    const rawState = String(file.state ?? "ACTIVE").toUpperCase();
    const status: GeminiCloudHistoryItem["status"] =
      rawState === "FAILED"
        ? "failed"
        : rawState === "PROCESSING" || rawState === "STATE_UNSPECIFIED"
          ? "processing"
          : "completed";

    const created = parseTimestamp(file.createTime ?? file.updateTime);
    const updated = file.updateTime ? parseTimestamp(file.updateTime).iso : undefined;
    const sizeNum =
      file.sizeBytes !== undefined && file.sizeBytes !== null
        ? Number(file.sizeBytes)
        : undefined;
    const sizeBytes =
      sizeNum !== undefined && Number.isFinite(sizeNum) && sizeNum >= 0
        ? sizeNum
        : undefined;
    const durationSeconds = parseGeminiDurationSeconds(
      file.videoMetadata?.videoDuration
    );

    const fileName = `files/${fileId}`;
    const rawSource = file.source ? String(file.source).toUpperCase() : undefined;
    const sourceSuffix =
      rawSource === "GENERATED"
        ? "Generated"
        : rawSource === "UPLOADED"
          ? "Uploaded"
          : media.type === "video"
            ? "Cloud Video"
            : "Cloud Image";

    const outputs: GeminiCloudMediaOutput[] =
      status === "failed"
        ? []
        : [
            {
              id: fileName,
              type: media.type,
              mimeType: media.mimeType,
              index: 0,
              locator: {
                kind: "file",
                fileId,
                fileName,
              },
              sizeBytes,
              durationSeconds,
              sha256: file.sha256Hash || undefined,
              uri: file.downloadUri || file.uri || undefined,
            },
          ];

    return {
      itemId: `file:${fileId}`,
      rawId: fileName,
      source: "files_api",
      sourceLabel: `Gemini Files API · ${sourceSuffix}`,
      mediaKind: media.type,
      status,
      rawStatus: rawState,
      statusMessage: file.error?.message || undefined,
      createdAt: created.iso,
      createdAtMs: created.ms,
      updatedAt: updated,
      expirationTime: file.expirationTime || undefined,
      durationSeconds,
      sizeBytes,
      displayName: file.displayName || fileName,
      prompt: file.displayName || undefined,
      fileSource: rawSource,
      studioJobId: null,
      outputs,
    };
  }

  /**
   * Lists all image & video files owned by the current GEMINI_API_KEY project
   * via Google's official `GET /v1beta/files` (falling back to `/v1/files`).
   */
  async listFilesApiMedia(opts?: {
    deep?: boolean;
  }): Promise<{ items: GeminiCloudHistoryItem[]; pagesQueried: number }> {
    const key = this.assertConfigured();
    const maxPages = opts?.deep ? 15 : 3;
    const seenFileIds = new Set<string>();
    const items: GeminiCloudHistoryItem[] = [];
    let pagesQueried = 0;
    let pageToken: string | undefined;
    let apiVersion: "v1beta" | "v1" = "v1beta";

    for (let page = 0; page < maxPages; page += 1) {
      const qs = new URLSearchParams({ pageSize: "100" });
      if (pageToken) qs.set("pageToken", pageToken);

      let resp = await this.requestJson<{
        files?: RawGeminiFileResource[];
        nextPageToken?: string;
      }>(`/${apiVersion}/files?${qs.toString()}`);
      pagesQueried += 1;

      if (resp.status === 404 && page === 0 && apiVersion === "v1beta") {
        apiVersion = "v1";
        resp = await this.requestJson<{
          files?: RawGeminiFileResource[];
          nextPageToken?: string;
        }>(`/v1/files?${qs.toString()}`);
        pagesQueried += 1;
      }

      if (resp.status === 401 || resp.status === 403 || resp.status === 429) {
        const err = Object.assign(
          new Error(resp.errorText || `Gemini Files API HTTP ${resp.status}`),
          { status: resp.status }
        );
        throw normalizeGeminiProviderError(
          err,
          "files.list",
          "interactions",
          25_000,
          key
        );
      }

      if (!resp.data) {
        // Non-fatal unsupported endpoint on custom proxy
        break;
      }

      const rawFiles = Array.isArray(resp.data.files) ? resp.data.files : [];
      for (const f of rawFiles) {
        const mapped = this.mapRawFileToHistoryItem(f);
        if (!mapped) continue;
        if (seenFileIds.has(mapped.itemId)) continue;
        seenFileIds.add(mapped.itemId);
        items.push(mapped);
      }

      const nextToken =
        typeof resp.data.nextPageToken === "string"
          ? resp.data.nextPageToken.trim()
          : "";
      if (!nextToken || rawFiles.length === 0) {
        break;
      }
      pageToken = nextToken;
    }

    items.sort((a, b) => b.createdAtMs - a.createdAtMs);
    return { items, pagesQueried };
  }

  /**
   * Fetches a single Gemini File resource by `files/<id>` or `<id>`.
   */
  async getFileMediaById(
    fileIdOrName: string
  ): Promise<GeminiCloudHistoryItem | null> {
    const fileId = extractGeminiFileId(fileIdOrName);
    if (!fileId) return null;

    let resp = await this.requestJson<RawGeminiFileResource>(
      `/v1beta/files/${encodeURIComponent(fileId)}`
    );
    if (resp.status === 404) {
      resp = await this.requestJson<RawGeminiFileResource>(
        `/v1/files/${encodeURIComponent(fileId)}`
      );
    }
    if (!resp.data || resp.status >= 400) {
      return null;
    }
    return this.mapRawFileToHistoryItem(resp.data);
  }

  /**
   * Retrieves a stored Gemini Interaction (`GET /v1beta/interactions/{id}`)
   * and extracts all generated image & video outputs (inline base64 or file URI).
   */
  async getInteractionMediaById(interactionId: string): Promise<{
    item: GeminiCloudHistoryItem;
    payloads: ExtractedInteractionMediaPayload[];
  } | null> {
    const cleanId = interactionId.trim();
    if (!isValidGeminiInteractionId(cleanId)) {
      return null;
    }

    let resp = await this.requestJson<RawGeminiInteractionResource>(
      `/v1beta/interactions/${encodeURIComponent(cleanId)}`,
      35_000
    );
    if (resp.status === 404) {
      resp = await this.requestJson<RawGeminiInteractionResource>(
        `/v1/interactions/${encodeURIComponent(cleanId)}`,
        35_000
      );
    }
    if (!resp.data || resp.status >= 400) {
      return null;
    }

    const raw = resp.data;
    const resolvedId = (raw.id ?? cleanId).trim();
    const rawStatus = String(raw.status ?? "completed").toLowerCase();
    const diagErrorsMsg = Array.isArray(raw.errors)
      ? raw.errors
          .map((e) =>
            e?.message
              ? e.code
                ? `[${e.code}] ${e.message}`
                : e.message
              : ""
          )
          .filter(Boolean)
          .join("; ")
      : "";
    const status: GeminiCloudHistoryItem["status"] =
      rawStatus === "failed" ||
      rawStatus === "cancelled" ||
      Boolean(raw.error) ||
      Boolean(diagErrorsMsg)
        ? "failed"
        : rawStatus === "in_progress" ||
            rawStatus === "processing" ||
            rawStatus === "queued" ||
            rawStatus === "requires_action"
          ? "processing"
          : "completed";

    const candidateParts: Array<{
      part: RawGeminiInteractionMediaPart;
      forcedType?: "video" | "image";
    }> = [];

    if (raw.output_video) {
      candidateParts.push({ part: raw.output_video, forcedType: "video" });
    }
    if (raw.output_image) {
      candidateParts.push({ part: raw.output_image, forcedType: "image" });
    }
    if (Array.isArray(raw.outputs)) {
      for (const out of raw.outputs) {
        if (out) candidateParts.push({ part: out });
      }
    }
    if (Array.isArray(raw.steps)) {
      for (const step of raw.steps) {
        if (step.type === "user_input" || step.role === "user") {
          continue;
        }
        if (!Array.isArray(step.content)) continue;
        for (const c of step.content) {
          if (c) candidateParts.push({ part: c });
        }
      }
    }

    const dedupeKeys = new Set<string>();
    const payloads: ExtractedInteractionMediaPayload[] = [];

    for (const entry of candidateParts) {
      const part = entry.part;
      const rawMime = part.mime_type || part.mimeType || undefined;
      const partType = (entry.forcedType || part.type || "").toLowerCase();

      let media = inferGeminiMediaType(rawMime, part.uri);
      if (!media) {
        if (partType === "video") {
          media = { type: "video", mimeType: "video/mp4" };
        } else if (partType === "image") {
          media = { type: "image", mimeType: "image/png" };
        }
      }
      if (!media) continue;

      const base64Data =
        typeof part.data === "string" && part.data.trim()
          ? part.data.trim()
          : undefined;
      const fileId = extractGeminiFileId(part.uri);
      if (!base64Data && !fileId) continue;

      const fingerprint = fileId
        ? `file:${fileId}`
        : `b64:${media.type}:${base64Data!.slice(0, 64)}:${base64Data!.length}`;
      if (dedupeKeys.has(fingerprint)) continue;
      dedupeKeys.add(fingerprint);

      const index = payloads.length;
      payloads.push({
        index,
        type: media.type,
        mimeType: media.mimeType,
        base64Data,
        fileId: fileId ?? undefined,
        uri: part.uri || undefined,
      });
    }

    const outputs: GeminiCloudMediaOutput[] = payloads.map((p) => {
      const approxBytes = p.base64Data
        ? Math.floor((p.base64Data.length * 3) / 4)
        : undefined;
      return {
        id: `${resolvedId}:${p.index}`,
        type: p.type,
        mimeType: p.mimeType,
        index: p.index,
        locator: p.fileId
          ? {
              kind: "file",
              fileId: p.fileId,
              fileName: `files/${p.fileId}`,
            }
          : {
              kind: "interaction",
              interactionId: resolvedId,
              outputIndex: p.index,
            },
        sizeBytes: approxBytes,
        uri: p.uri,
      };
    });

    const hasVideo = outputs.some((o) => o.type === "video");
    const hasImage = outputs.some((o) => o.type === "image");
    const mediaKind: GeminiCloudHistoryItem["mediaKind"] =
      hasVideo && hasImage ? "mixed" : hasVideo ? "video" : "image";

    const created = parseTimestamp(
      raw.created ?? raw.create_time ?? raw.created_at
    );
    const updatedRaw = raw.updated ?? raw.updated_at;
    const updated = updatedRaw ? parseTimestamp(updatedRaw).iso : undefined;

    return {
      item: {
        itemId: `interaction:${resolvedId}`,
        rawId: resolvedId,
        source: "interactions_api",
        sourceLabel: "Gemini Interactions API · Cloud Stored",
        mediaKind,
        status,
        rawStatus,
        statusMessage: diagErrorsMsg || raw.error?.message || undefined,
        createdAt: created.iso,
        createdAtMs: created.ms,
        updatedAt: updated,
        prompt: extractInteractionPrompt(raw),
        modelName: raw.model || undefined,
        studioJobId: null,
        outputs,
      },
      payloads,
    };
  }

  /**
   * Streams raw media from Gemini Files API (`GET /v1beta/files/{id}:download?alt=media`)
   * while validating redirects against SSRF and stripping `x-goog-api-key` on cross-host redirects.
   */
  async fetchFileMediaResponse(
    fileIdOrName: string,
    opts?: {
      rangeHeader?: string | null;
      timeoutMs?: number;
    }
  ): Promise<Response> {
    const key = this.assertConfigured();
    const fileId = extractGeminiFileId(fileIdOrName);
    if (!fileId) {
      throw new Error("Invalid Gemini file identifier");
    }

    const baseOrigin = new URL(this.resolvedBaseUrl).origin;
    const timeoutMs = opts?.timeoutMs ?? 60_000;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);

    try {
      let currentUrl = `${this.resolvedBaseUrl}/v1beta/files/${encodeURIComponent(
        fileId
      )}:download?alt=media`;

      for (let hop = 0; hop <= 3; hop += 1) {
        if (!isAllowedGeminiDownloadUrl(currentUrl, this.resolvedBaseUrl)) {
          throw new Error("Blocked disallowed Gemini media redirect host");
        }

        const targetOrigin = new URL(currentUrl).origin;
        const headers: Record<string, string> = {};
        // Only send GEMINI_API_KEY to the configured Gemini API origin, never to external CDN redirect hosts
        if (targetOrigin === baseOrigin) {
          headers["x-goog-api-key"] = key;
        }
        if (opts?.rangeHeader) {
          headers.Range = opts.rangeHeader;
        }

        const res = await this.fetchImpl(currentUrl, {
          method: "GET",
          headers,
          redirect: "manual",
          referrerPolicy: "no-referrer",
          signal: controller.signal,
        });

        if (res.status >= 300 && res.status < 400) {
          const loc = res.headers.get("location");
          if (!loc) {
            throw new Error("Gemini file download redirect missing Location header");
          }
          currentUrl = new URL(loc, currentUrl).toString();
          continue;
        }

        return res;
      }

      throw new Error("Too many redirects while downloading Gemini file");
    } finally {
      clearTimeout(timer);
    }
  }

  /**
   * Downloads complete binary bytes for either a Gemini Files API resource
   * or a stored Gemini Interaction output index.
   */
  async downloadMediaBytes(
    locator:
      | { kind: "file"; fileId: string }
      | { kind: "interaction"; interactionId: string; outputIndex: number }
  ): Promise<{
    bytes: Uint8Array;
    mimeType: string;
    modelName?: string;
    prompt?: string;
  }> {
    if (locator.kind === "file") {
      const res = await this.fetchFileMediaResponse(locator.fileId);
      if (!res.ok) {
        throw new Error(
          `Gemini Files API download returned HTTP ${res.status} (files expire after 48h on Gemini Files API unless archived to Studio)`
        );
      }
      const bytes = new Uint8Array(await res.arrayBuffer());
      const contentType =
        res.headers.get("content-type")?.split(";")[0]?.trim() ||
        "application/octet-stream";
      return {
        bytes,
        mimeType: contentType,
      };
    }

    const interactionData = await this.getInteractionMediaById(
      locator.interactionId
    );
    if (!interactionData) {
      throw new Error(
        `Gemini Interaction '${locator.interactionId}' was not found or has expired on Google servers.`
      );
    }

    const target = interactionData.payloads[locator.outputIndex];
    if (!target) {
      throw new Error(
        `Output #${locator.outputIndex + 1} was not found in Gemini Interaction '${locator.interactionId}'.`
      );
    }

    if (target.base64Data) {
      return {
        bytes: base64ToBytes(target.base64Data),
        mimeType: target.mimeType,
        modelName: interactionData.item.modelName,
        prompt: interactionData.item.prompt,
      };
    }

    if (target.fileId) {
      const downloaded = await this.downloadMediaBytes({
        kind: "file",
        fileId: target.fileId,
      });
      return {
        bytes: downloaded.bytes,
        mimeType:
          downloaded.mimeType !== "application/octet-stream"
            ? downloaded.mimeType
            : target.mimeType,
        modelName: interactionData.item.modelName,
        prompt: interactionData.item.prompt,
      };
    }

    throw new Error("Gemini Interaction output contains neither inline data nor file URI.");
  }
}
