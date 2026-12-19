"use client";

import React, { useCallback, useEffect, useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import {
  Archive,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  CloudDownload,
  Copy,
  Database,
  Download,
  History,
  Image as ImageIcon,
  Loader2,
  Maximize2,
  RefreshCw,
  Search,
  Shirt,
  Sparkles,
  Trash2,
  UserCheck,
  Video,
  X,
  ZoomIn,
} from "lucide-react";
import { StudioShell } from "@/components/layout/StudioShell";
import { useStudio } from "@/components/providers/StudioProvider";
import {
  StoryreelPlayer,
  type MergedFullVideoItem,
} from "@/components/studio/StoryreelPlayer";
import { getKlingEffectsCatalogStats } from "@/lib/capabilities/kling-effects";
import {
  buildDownloadHref,
  deleteVaultJobs,
  listVaultAssets,
  listVaultJobs,
  saveVaultJobSnapshot,
} from "@/lib/client/local-history-vault";
import { readApiJson } from "@/lib/client/upload-asset";

interface HistoryJobDTO {
  id: string;
  jobType: string;
  provider: string;
  model: string;
  promptText: string;
  aspectRatio: string;
  requestedResolution: string;
  actualResolution: string | null;
  outputCount: number;
  status: string;
  estimatedCostUsd: number | null;
  actualCostUsd: number | null;
  errorCode?: string | null;
  errorMessage: string | null;
  createdAt: string;
  completedAt: string | null;
  options?: {
    completionState?: string;
    durationSeconds?: number;
    itemPlans?: Array<{
      label?: string;
      durationSeconds?: number;
      variationIndex?: number;
    }>;
  };
  items: Array<{
    id: string;
    itemIndex: number;
    status: string;
    outputAssetId: string | null;
    mimeType: string | null;
    actualWidth: number | null;
    actualHeight: number | null;
    durationSeconds: number | null;
    signedUrl: string | null;
    errorMessage: string | null;
  }>;
  mergedVideos?: MergedFullVideoItem[];
}

interface KlingCloudOutputDTO {
  id: string;
  type: "video" | "image";
  url: string;
  watermarkUrl?: string;
  durationSeconds?: number;
  index: number;
  proxyUrl: string;
  downloadUrl: string;
  savedAssetId: string | null;
  savedSignedUrl: string | null;
}

interface KlingCloudTaskDTO {
  taskId: string;
  externalTaskId?: string;
  source: string;
  sourceLabel: string;
  sourcesMatched: string[];
  mediaKind: "video" | "image" | "mixed";
  status: "queued" | "processing" | "completed" | "failed";
  rawStatus: string;
  statusMessage?: string;
  createdAt: string;
  createdAtMs: number;
  updatedAt?: string;
  durationSeconds?: number;
  prompt?: string;
  modelName?: string;
  effectScene?: string;
  studioJobId: string | null;
  outputs: KlingCloudOutputDTO[];
}

interface KlingCloudSummaryDTO {
  totalTasks: number;
  totalVideos: number;
  totalImages: number;
  completedTasks: number;
  processingTasks: number;
  failedTasks: number;
  sourcesQueried: number;
  sourcesWithData: string[];
  deepScan: boolean;
}

type GeminiMediaLocatorDTO =
  | { kind: "file"; fileId: string; fileName: string }
  | { kind: "interaction"; interactionId: string; outputIndex: number }
  | { kind: "studio_asset"; assetId: string };

interface GeminiCloudOutputDTO {
  id: string;
  type: "video" | "image";
  mimeType: string;
  index: number;
  locator: GeminiMediaLocatorDTO;
  sizeBytes?: number;
  durationSeconds?: number;
  width?: number | null;
  height?: number | null;
  proxyUrl: string;
  downloadUrl: string;
  savedAssetId: string | null;
  savedSignedUrl: string | null;
}

interface GeminiCloudItemDTO {
  itemId: string;
  rawId: string;
  source: "files_api" | "interactions_api" | "studio_archive";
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
  outputs: GeminiCloudOutputDTO[];
}

interface GeminiCloudSummaryDTO {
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

const KLING_PAGE_SIZE = 12;
const GEMINI_PAGE_SIZE = 12;

function formatByteSize(bytes?: number): string | null {
  if (typeof bytes !== "number" || !Number.isFinite(bytes) || bytes <= 0) {
    return null;
  }
  if (bytes >= 1024 * 1024) {
    return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  }
  return `${Math.max(1, Math.round(bytes / 1024))} KB`;
}

export default function HistoryPage() {
  const router = useRouter();
  const { locale, user, t, draft, updateDraft, pushToast } = useStudio();

  const [activeTab, setActiveTab] = useState<
    "studio" | "gemini_cloud" | "kling_cloud"
  >("studio");
  const [historyZoomItem, setHistoryZoomItem] = useState<{
    url: string;
    label: string;
    width?: number | null;
    height?: number | null;
    mimeType?: string | null;
  } | null>(null);
  const [historyZoomActualPixels, setHistoryZoomActualPixels] = useState(false);

  // Studio DB Job History state
  const [jobs, setJobs] = useState<HistoryJobDTO[]>([]);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);
  const [loading, setLoading] = useState(true);

  const [jobType, setJobType] = useState("");
  const [status, setStatus] = useState("");
  const [model, setModel] = useState("");
  const [dateFrom, setDateFrom] = useState("");
  const [selectedIds, setSelectedIds] = useState<string[]>([]);

  // Kling Cloud API All-Time History state
  const [klingTasks, setKlingTasks] = useState<KlingCloudTaskDTO[]>([]);
  const [klingSummary, setKlingSummary] = useState<KlingCloudSummaryDTO | null>(
    null
  );
  const [klingLoadedOnce, setKlingLoadedOnce] = useState(false);
  const [klingLoading, setKlingLoading] = useState(false);
  const [klingDeepScanning, setKlingDeepScanning] = useState(false);
  const [klingError, setKlingError] = useState<string | null>(null);

  const [klingKindFilter, setKlingKindFilter] = useState<
    "all" | "video" | "image"
  >("all");
  const [klingStatusFilter, setKlingStatusFilter] = useState<string>("all");
  const [klingSourceFilter, setKlingSourceFilter] = useState<string>("all");
  const [klingSearch, setKlingSearch] = useState("");
  const [klingPage, setKlingPage] = useState(1);
  const [importingKeys, setImportingKeys] = useState<Record<string, boolean>>(
    {}
  );
  const [batchArchiving, setBatchArchiving] = useState(false);

  // Gemini Cloud API Media History state
  const [geminiItems, setGeminiItems] = useState<GeminiCloudItemDTO[]>([]);
  const [geminiSummary, setGeminiSummary] =
    useState<GeminiCloudSummaryDTO | null>(null);
  const [geminiLoadedOnce, setGeminiLoadedOnce] = useState(false);
  const [geminiLoading, setGeminiLoading] = useState(false);
  const [geminiDeepScanning, setGeminiDeepScanning] = useState(false);
  const [geminiError, setGeminiError] = useState<string | null>(null);
  const [geminiKindFilter, setGeminiKindFilter] = useState<
    "all" | "video" | "image"
  >("all");
  const [geminiStatusFilter, setGeminiStatusFilter] = useState<string>("all");
  const [geminiSourceFilter, setGeminiSourceFilter] = useState<string>("all");
  const [geminiSearch, setGeminiSearch] = useState("");
  const [geminiLookupId, setGeminiLookupId] = useState("");
  const [geminiPage, setGeminiPage] = useState(1);
  const [geminiBatchArchiving, setGeminiBatchArchiving] = useState(false);

  const [brokenImageKeys, setBrokenImageKeys] = useState<
    Record<string, boolean>
  >({});

  const loadJobs = useCallback(async () => {
    setLoading(true);
    try {
      const qs = new URLSearchParams({ page: String(page), pageSize: "12" });
      if (jobType) qs.set("jobType", jobType);
      if (status) qs.set("status", status);
      if (model.trim()) qs.set("model", model.trim());
      if (dateFrom) qs.set("dateFrom", new Date(dateFrom).toISOString());

      const [res, vaultJobs, vaultAssets] = await Promise.all([
        fetch(`/api/jobs?${qs.toString()}`, { cache: "no-store" }).catch(
          () => null
        ),
        user ? listVaultJobs(user.id) : Promise.resolve([]),
        user ? listVaultAssets(user.id) : Promise.resolve([]),
      ]);

      const vaultAssetById = new Map(vaultAssets.map((a) => [a.id, a]));
      const vaultJobById = new Map(vaultJobs.map((vj) => [vj.id, vj]));

      let serverItems: HistoryJobDTO[] = [];
      let serverTotal = 0;
      if (res && res.ok) {
        const d = await res.json().catch(() => ({}));
        serverItems = Array.isArray(d.items) ? (d.items as HistoryJobDTO[]) : [];
        serverTotal = typeof d.total === "number" ? d.total : serverItems.length;
      }

      // Enrich server items with browser vault fallback if ephemeral /tmp lost a file
      const hydratedServerItems: HistoryJobDTO[] = serverItems.map((sj) => {
        const vj = vaultJobById.get(sj.id);
        return {
          ...sj,
          items: sj.items.map((it) => {
            const vaultAssetUrl = it.outputAssetId
              ? vaultAssetById.get(it.outputAssetId)?.dataUrl
              : undefined;
            const vaultItemUrl = vj?.items.find(
              (vi) => vi.itemIndex === it.itemIndex
            )?.signedUrl;
            return {
              ...it,
              signedUrl: it.signedUrl || vaultAssetUrl || vaultItemUrl || null,
            };
          }),
        };
      });

      const serverIdSet = new Set(hydratedServerItems.map((j) => j.id));
      const dateFromMs = dateFrom ? new Date(dateFrom).getTime() : 0;

      // Merge any jobs saved in browser vault (e.g. zero-DB Vercel Free Tier across Lambda containers)
      const extraVaultJobs: HistoryJobDTO[] = vaultJobs
        .filter((vj) => {
          if (serverIdSet.has(vj.id)) return false;
          if (jobType && vj.jobType !== jobType) return false;
          if (status && vj.status !== status) return false;
          if (
            model.trim() &&
            !vj.model.toLowerCase().includes(model.trim().toLowerCase())
          ) {
            return false;
          }
          if (dateFromMs > 0) {
            const createdMs = Date.parse(vj.createdAt) || vj.savedAtMs || 0;
            if (createdMs < dateFromMs) return false;
          }
          return true;
        })
        .map((vj) => ({
          id: vj.id,
          jobType: vj.jobType,
          provider: vj.provider,
          model: vj.model,
          promptText: vj.promptText,
          aspectRatio: vj.aspectRatio,
          requestedResolution: vj.requestedResolution,
          actualResolution: vj.actualResolution,
          outputCount: vj.outputCount,
          status: vj.status,
          estimatedCostUsd: vj.estimatedCostUsd,
          actualCostUsd: vj.actualCostUsd,
          errorCode: vj.errorCode ?? null,
          errorMessage: vj.errorMessage,
          createdAt: vj.createdAt,
          completedAt: vj.completedAt,
          options: vj.options as HistoryJobDTO["options"],
          items: vj.items,
        }));

      if (page === 1 && extraVaultJobs.length > 0) {
        const combined = [...hydratedServerItems, ...extraVaultJobs].sort(
          (a, b) =>
            (Date.parse(b.createdAt) || 0) - (Date.parse(a.createdAt) || 0)
        );
        setJobs(combined.slice(0, 12));
        setTotal(Math.max(serverTotal + extraVaultJobs.length, combined.length));
      } else {
        setJobs(hydratedServerItems);
        setTotal(serverTotal + extraVaultJobs.length);
      }
    } finally {
      setLoading(false);
    }
  }, [page, jobType, status, model, dateFrom, user]);

  useEffect(() => {
    if (user) void loadJobs();
  }, [user, loadJobs]);

  useEffect(() => {
    const activeIds = jobs
      .filter((j) => !["completed", "failed", "cancelled"].includes(j.status))
      .map((j) => j.id);
    if (activeIds.length === 0) return;

    let disposed = false;
    const timer = setTimeout(async () => {
      for (const id of activeIds.slice(0, 3)) {
        if (disposed) return;
        await fetch(`/api/jobs/${id}`, { cache: "no-store" }).catch(() => null);
      }
      if (!disposed) {
        await loadJobs();
      }
    }, 3500);

    return () => {
      disposed = true;
      clearTimeout(timer);
    };
  }, [jobs, loadJobs]);

  const loadKlingCloudHistory = useCallback(
    async (deep = false) => {
      if (deep) {
        setKlingDeepScanning(true);
      } else {
        setKlingLoading(true);
      }
      setKlingError(null);
      try {
        const res = await fetch(
          `/api/kling/history?deep=${deep ? "1" : "0"}`,
          { cache: "no-store" }
        );
        const data = await res.json().catch(() => ({}));
        if (!res.ok) {
          const msg =
            data.error ||
            (locale === "vi"
              ? "Không thể tải lịch sử trực tiếp từ Kling API."
              : "Failed to load history from Kling API.");
          setKlingError(msg);
          pushToast({ kind: "error", title: msg });
          return;
        }
        setKlingTasks(data.items ?? []);
        setKlingSummary(data.summary ?? null);
        setKlingLoadedOnce(true);
        setKlingPage(1);
        if (deep) {
          pushToast({
            kind: "success",
            title:
              locale === "vi"
                ? `Đã quét toàn bộ lịch sử Kling (${data.summary?.totalTasks ?? 0} tác vụ: ${data.summary?.totalVideos ?? 0} video, ${data.summary?.totalImages ?? 0} ảnh)`
                : `Deep scan complete (${data.summary?.totalTasks ?? 0} tasks)`,
          });
        }
      } catch (err) {
        const msg =
          err instanceof Error
            ? err.message
            : "Failed to query Kling Cloud API";
        setKlingError(msg);
      } finally {
        setKlingLoading(false);
        setKlingDeepScanning(false);
      }
    },
    [locale, pushToast]
  );

  useEffect(() => {
    if (
      user &&
      activeTab === "kling_cloud" &&
      !klingLoadedOnce &&
      !klingLoading
    ) {
      void loadKlingCloudHistory(false);
    }
  }, [user, activeTab, klingLoadedOnce, klingLoading, loadKlingCloudHistory]);

  const loadGeminiCloudHistory = useCallback(
    async (deep = false, explicitLookupId?: string) => {
      if (deep) {
        setGeminiDeepScanning(true);
      } else {
        setGeminiLoading(true);
      }
      setGeminiError(null);
      try {
        const qs = new URLSearchParams({ deep: deep ? "1" : "0" });
        const cleanLookup = (explicitLookupId ?? "").trim();
        if (cleanLookup) {
          qs.set("lookupId", cleanLookup);
        }
        const res = await fetch(`/api/gemini/history?${qs.toString()}`, {
          cache: "no-store",
        });
        const parsed = await readApiJson<{
          items?: GeminiCloudItemDTO[];
          summary?: GeminiCloudSummaryDTO;
          lookupFound?: boolean;
          error?: string;
        }>(res, locale);

        if (!parsed.ok || !parsed.data) {
          const msg =
            parsed.errorMessage ||
            (locale === "vi"
              ? "Không thể tải lịch sử ảnh/video từ Gemini API."
              : "Failed to load media history from Gemini API.");
          setGeminiError(msg);
          pushToast({ kind: "error", title: msg });
          return;
        }

        const serverGeminiItems = parsed.data.items ?? [];
        const vaultJobs = user ? await listVaultJobs(user.id) : [];
        const existingStudioJobIds = new Set(
          serverGeminiItems
            .map((it) => it.studioJobId)
            .filter((v): v is string => Boolean(v))
        );
        const existingItemIds = new Set(serverGeminiItems.map((it) => it.itemId));

        const vaultGeminiExtras: GeminiCloudItemDTO[] = vaultJobs
          .filter((vj) => {
            const isGemini =
              vj.provider.toLowerCase() === "gemini" ||
              vj.model.toLowerCase().includes("gemini") ||
              vj.model.toLowerCase().includes("imagen") ||
              vj.model.toLowerCase().includes("nano-banana");
            if (!isGemini) return false;
            if (existingStudioJobIds.has(vj.id)) return false;
            if (existingItemIds.has(`studio:${vj.id}`)) return false;
            return true;
          })
          .map((vj) => {
            const createdMs = Date.parse(vj.createdAt) || vj.savedAtMs || 0;
            const outputs: GeminiCloudOutputDTO[] = vj.items
              .filter((it) => Boolean(it.signedUrl))
              .map((it, idx) => {
                const isVid = Boolean(it.mimeType?.startsWith("video/"));
                const url = it.signedUrl!;
                return {
                  id: it.outputAssetId || it.id,
                  type: isVid ? "video" : "image",
                  mimeType: it.mimeType || (isVid ? "video/mp4" : "image/png"),
                  index: idx,
                  locator: {
                    kind: "studio_asset",
                    assetId: it.outputAssetId || it.id,
                  },
                  width: it.actualWidth,
                  height: it.actualHeight,
                  durationSeconds: it.durationSeconds ?? undefined,
                  proxyUrl: url,
                  downloadUrl: buildDownloadHref(url),
                  savedAssetId: it.outputAssetId,
                  savedSignedUrl: url,
                };
              });

            const mappedStatus: GeminiCloudItemDTO["status"] =
              vj.status === "completed"
                ? "completed"
                : vj.status === "failed" || vj.status === "cancelled"
                  ? "failed"
                  : vj.status === "queued"
                    ? "queued"
                    : "processing";

            return {
              itemId: `studio:${vj.id}`,
              rawId: vj.id,
              source: "studio_archive",
              sourceLabel: "Gemini GenerateContent · Studio Archive",
              mediaKind: "image",
              status: mappedStatus,
              rawStatus: vj.status,
              statusMessage: vj.errorMessage ?? undefined,
              createdAt: vj.createdAt,
              createdAtMs: createdMs,
              prompt: vj.promptText,
              modelName: vj.model,
              aspectRatio: vj.aspectRatio,
              studioJobId: vj.id,
              outputs,
            };
          });

        const mergedGeminiItems = [
          ...serverGeminiItems,
          ...vaultGeminiExtras,
        ].sort((a, b) => b.createdAtMs - a.createdAtMs);

        let extraImages = 0;
        let extraVideos = 0;
        let extraCompleted = 0;
        let extraFailed = 0;
        let extraProcessing = 0;
        for (const ex of vaultGeminiExtras) {
          if (ex.status === "completed") extraCompleted += 1;
          else if (ex.status === "failed") extraFailed += 1;
          else extraProcessing += 1;
          for (const o of ex.outputs) {
            if (o.type === "video") extraVideos += 1;
            else extraImages += 1;
          }
        }

        const baseSummary = parsed.data.summary;
        const mergedSummary: GeminiCloudSummaryDTO | null = baseSummary
          ? {
              ...baseSummary,
              totalItems: baseSummary.totalItems + vaultGeminiExtras.length,
              totalImages: baseSummary.totalImages + extraImages,
              totalVideos: baseSummary.totalVideos + extraVideos,
              completedItems: baseSummary.completedItems + extraCompleted,
              failedItems: baseSummary.failedItems + extraFailed,
              processingItems: baseSummary.processingItems + extraProcessing,
              studioArchiveCount:
                baseSummary.studioArchiveCount + vaultGeminiExtras.length,
            }
          : null;

        setGeminiItems(mergedGeminiItems);
        setGeminiSummary(mergedSummary);
        setGeminiLoadedOnce(true);
        setGeminiPage(1);

        if (cleanLookup) {
          pushToast({
            kind: parsed.data.lookupFound ? "success" : "error",
            title: parsed.data.lookupFound
              ? locale === "vi"
                ? `Đã tìm thấy và nạp dữ liệu Gemini cho ID: ${cleanLookup}`
                : `Found Gemini media for ID: ${cleanLookup}`
              : locale === "vi"
                ? `Không tìm thấy File ID / Interaction ID "${cleanLookup}" trên Gemini API (hoặc file đã hết hạn lưu trữ).`
                : `Gemini ID "${cleanLookup}" was not found or has expired.`,
          });
        } else if (deep) {
          pushToast({
            kind: "success",
            title:
              locale === "vi"
                ? `Đã đồng bộ kho Gemini API (${parsed.data.summary?.totalImages ?? 0} ảnh, ${parsed.data.summary?.totalVideos ?? 0} video)`
                : `Gemini deep sync complete (${parsed.data.summary?.totalImages ?? 0} images, ${parsed.data.summary?.totalVideos ?? 0} videos)`,
          });
        }
      } catch (err) {
        const msg =
          err instanceof Error
            ? err.message
            : "Failed to query Gemini Cloud API";
        setGeminiError(msg);
      } finally {
        setGeminiLoading(false);
        setGeminiDeepScanning(false);
      }
    },
    [locale, pushToast, user]
  );

  useEffect(() => {
    if (
      user &&
      activeTab === "gemini_cloud" &&
      !geminiLoadedOnce &&
      !geminiLoading
    ) {
      void loadGeminiCloudHistory(false);
    }
  }, [
    user,
    activeTab,
    geminiLoadedOnce,
    geminiLoading,
    loadGeminiCloudHistory,
  ]);

  const filteredGeminiItems = useMemo(() => {
    const q = geminiSearch.trim().toLowerCase();
    return geminiItems.filter((item) => {
      if (geminiKindFilter === "video") {
        const hasVideo =
          item.mediaKind === "video" ||
          item.mediaKind === "mixed" ||
          item.outputs.some((o) => o.type === "video");
        if (!hasVideo) return false;
      } else if (geminiKindFilter === "image") {
        const hasImage =
          item.mediaKind === "image" ||
          item.mediaKind === "mixed" ||
          item.outputs.some((o) => o.type === "image");
        if (!hasImage) return false;
      }

      if (geminiStatusFilter !== "all") {
        if (geminiStatusFilter === "processing") {
          if (item.status !== "processing" && item.status !== "queued") {
            return false;
          }
        } else if (item.status !== geminiStatusFilter) {
          return false;
        }
      }

      if (geminiSourceFilter !== "all" && item.source !== geminiSourceFilter) {
        return false;
      }

      if (q) {
        const haystack = [
          item.rawId,
          item.itemId,
          item.displayName,
          item.sourceLabel,
          item.modelName,
          item.prompt,
          item.statusMessage,
        ]
          .filter(Boolean)
          .join(" ")
          .toLowerCase();
        if (!haystack.includes(q)) return false;
      }

      return true;
    });
  }, [
    geminiItems,
    geminiKindFilter,
    geminiStatusFilter,
    geminiSourceFilter,
    geminiSearch,
  ]);

  const totalGeminiPages = Math.max(
    1,
    Math.ceil(filteredGeminiItems.length / GEMINI_PAGE_SIZE)
  );
  const pagedGeminiItems = useMemo(() => {
    const safePage = Math.min(geminiPage, totalGeminiPages);
    const start = (safePage - 1) * GEMINI_PAGE_SIZE;
    return filteredGeminiItems.slice(start, start + GEMINI_PAGE_SIZE);
  }, [filteredGeminiItems, geminiPage, totalGeminiPages]);

  async function importGeminiOutputToStudio(
    item: GeminiCloudItemDTO,
    out: GeminiCloudOutputDTO,
    targetKind?:
      | "generated_video"
      | "generated_image"
      | "face"
      | "outfit"
      | "model",
    silent = false
  ): Promise<{ assetId: string; signedUrl: string } | null> {
    if (out.savedAssetId && out.savedSignedUrl) {
      if (
        out.locator.kind === "studio_asset" ||
        !targetKind ||
        targetKind === "generated_video" ||
        targetKind === "generated_image"
      ) {
        return { assetId: out.savedAssetId, signedUrl: out.savedSignedUrl };
      }
    }

    if (out.locator.kind === "studio_asset") {
      return null;
    }

    const key = `gemini:${item.itemId}:${out.index}:${targetKind ?? "default"}`;
    setImportingKeys((prev) => ({ ...prev, [key]: true }));
    try {
      const payload =
        out.locator.kind === "file"
          ? {
              source: "file" as const,
              fileId: out.locator.fileId,
              outputIndex: out.index,
              mediaType: out.type,
              targetKind,
              label: item.displayName,
              durationSeconds: out.durationSeconds ?? item.durationSeconds,
              modelName: item.modelName ?? item.sourceLabel,
              prompt: item.prompt,
            }
          : {
              source: "interaction" as const,
              interactionId: out.locator.interactionId,
              outputIndex: out.locator.outputIndex,
              mediaType: out.type,
              targetKind,
              label: item.displayName,
              durationSeconds: out.durationSeconds ?? item.durationSeconds,
              modelName: item.modelName ?? item.sourceLabel,
              prompt: item.prompt,
            };

      const res = await fetch("/api/gemini/history/import", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const parsed = await readApiJson<{
        asset?: { id?: string };
        signedUrl?: string;
      }>(res, locale);

      if (!parsed.ok || !parsed.data) {
        if (!silent) {
          pushToast({
            kind: "error",
            title:
              parsed.errorMessage ||
              (locale === "vi"
                ? "Không thể lưu file từ Gemini API về Studio."
                : "Failed to archive Gemini file to Studio."),
          });
        }
        return null;
      }

      const savedAssetId = parsed.data.asset?.id;
      const savedSignedUrl = parsed.data.signedUrl;
      if (!savedAssetId || !savedSignedUrl) return null;

      setGeminiItems((prev) =>
        prev.map((gItem) => {
          if (gItem.itemId !== item.itemId) return gItem;
          return {
            ...gItem,
            outputs: gItem.outputs.map((oItem) =>
              oItem.index === out.index
                ? {
                    ...oItem,
                    savedAssetId,
                    savedSignedUrl,
                    downloadUrl: savedSignedUrl.includes("/api/media/")
                      ? `${savedSignedUrl}${savedSignedUrl.includes("?") ? "&" : "?"}download=1`
                      : savedSignedUrl,
                  }
                : oItem
            ),
          };
        })
      );

      if (!silent) {
        pushToast({
          kind: "success",
          title:
            locale === "vi"
              ? "Đã lưu vĩnh viễn ảnh/video Gemini vào kho Studio!"
              : "Archived Gemini media permanently to Studio storage!",
        });
      }
      return { assetId: savedAssetId, signedUrl: savedSignedUrl };
    } finally {
      setImportingKeys((prev) => ({ ...prev, [key]: false }));
    }
  }

  async function handleBatchArchiveGeminiPage() {
    const pending: Array<{
      item: GeminiCloudItemDTO;
      out: GeminiCloudOutputDTO;
    }> = [];
    for (const item of pagedGeminiItems) {
      for (const out of item.outputs) {
        if (!out.savedAssetId && out.locator.kind !== "studio_asset") {
          pending.push({ item, out });
        }
      }
    }
    if (pending.length === 0) {
      pushToast({
        kind: "info",
        title:
          locale === "vi"
            ? "Tất cả ảnh/video Gemini trên trang này đã được lưu trong Studio."
            : "All Gemini items on this page are already saved in Studio.",
      });
      return;
    }

    setGeminiBatchArchiving(true);
    let okCount = 0;
    try {
      for (const entry of pending) {
        const saved = await importGeminiOutputToStudio(
          entry.item,
          entry.out,
          undefined,
          true
        );
        if (saved) okCount += 1;
      }
      pushToast({
        kind: okCount > 0 ? "success" : "error",
        title:
          locale === "vi"
            ? `Đã lưu vĩnh viễn ${okCount}/${pending.length} file Gemini về Studio`
            : `Archived ${okCount}/${pending.length} Gemini files to Studio`,
      });
    } finally {
      setGeminiBatchArchiving(false);
    }
  }

  async function handleUseGeminiImageAs(
    item: GeminiCloudItemDTO,
    out: GeminiCloudOutputDTO,
    role: "face" | "outfit" | "video_frame"
  ) {
    const targetKind =
      role === "face"
        ? "face"
        : role === "outfit"
          ? "outfit"
          : "generated_image";
    const imported = await importGeminiOutputToStudio(item, out, targetKind);
    if (!imported) return;

    if (role === "face") {
      const clearConflictingAtlasModel =
        draft.modelRef?.ref.startsWith("atlas:model:");
      updateDraft({
        faceRef: {
          ref: `asset:${imported.assetId}`,
          label: `Gemini Face ${item.rawId.slice(-6)}`,
          thumbUrl: imported.signedUrl,
          fullInputUrl: imported.signedUrl,
        },
        identityLock: true,
        ...(clearConflictingAtlasModel ? { modelRef: undefined } : {}),
      });
      router.push("/studio/image");
      return;
    }

    if (role === "outfit") {
      updateDraft({
        outfitRefs: [
          {
            ref: `asset:${imported.assetId}`,
            label: `Gemini Outfit ${item.rawId.slice(-6)}`,
            thumbUrl: imported.signedUrl,
            fullInputUrl: imported.signedUrl,
          },
        ],
        outfitLock: true,
      });
      router.push("/studio/image");
      return;
    }

    updateDraft({
      videoFirstFrameAssetId: imported.assetId,
      videoFirstFrameUrl: imported.signedUrl,
      ...(item.aspectRatio ? { videoAspectRatio: item.aspectRatio } : {}),
    });
    router.push("/studio/video");
  }

  const availableKlingSources = useMemo(() => {
    const map = new Map<string, string>();
    for (const item of klingTasks) {
      if (!map.has(item.source)) {
        const baseLabel = item.sourceLabel.split(" · ")[0] ?? item.sourceLabel;
        map.set(item.source, baseLabel);
      }
    }
    return Array.from(map.entries());
  }, [klingTasks]);

  const filteredKlingTasks = useMemo(() => {
    const q = klingSearch.trim().toLowerCase();
    return klingTasks.filter((task) => {
      if (klingKindFilter === "video") {
        const hasVideo =
          task.mediaKind === "video" ||
          task.mediaKind === "mixed" ||
          task.outputs.some((o) => o.type === "video");
        if (!hasVideo) return false;
      } else if (klingKindFilter === "image") {
        const hasImage =
          task.mediaKind === "image" ||
          task.mediaKind === "mixed" ||
          task.outputs.some((o) => o.type === "image");
        if (!hasImage) return false;
      }

      if (klingStatusFilter !== "all") {
        if (klingStatusFilter === "processing") {
          if (task.status !== "processing" && task.status !== "queued") {
            return false;
          }
        } else if (task.status !== klingStatusFilter) {
          return false;
        }
      }

      if (klingSourceFilter !== "all" && task.source !== klingSourceFilter) {
        return false;
      }

      if (q) {
        const haystack = [
          task.taskId,
          task.externalTaskId,
          task.sourceLabel,
          task.modelName,
          task.effectScene,
          task.prompt,
          task.statusMessage,
        ]
          .filter(Boolean)
          .join(" ")
          .toLowerCase();
        if (!haystack.includes(q)) return false;
      }

      return true;
    });
  }, [
    klingTasks,
    klingKindFilter,
    klingStatusFilter,
    klingSourceFilter,
    klingSearch,
  ]);

  const totalKlingPages = Math.max(
    1,
    Math.ceil(filteredKlingTasks.length / KLING_PAGE_SIZE)
  );
  const pagedKlingTasks = useMemo(() => {
    const safePage = Math.min(klingPage, totalKlingPages);
    const start = (safePage - 1) * KLING_PAGE_SIZE;
    return filteredKlingTasks.slice(start, start + KLING_PAGE_SIZE);
  }, [filteredKlingTasks, klingPage, totalKlingPages]);

  async function importKlingOutputToStudio(
    task: KlingCloudTaskDTO,
    out: KlingCloudOutputDTO,
    targetKind?:
      | "generated_video"
      | "generated_image"
      | "face"
      | "outfit"
      | "model",
    silent = false
  ): Promise<{ assetId: string; signedUrl: string } | null> {
    const key = `${task.taskId}:${out.index}:${targetKind ?? "default"}`;
    if (
      out.savedAssetId &&
      out.savedSignedUrl &&
      (!targetKind ||
        targetKind === "generated_video" ||
        targetKind === "generated_image")
    ) {
      return { assetId: out.savedAssetId, signedUrl: out.savedSignedUrl };
    }

    setImportingKeys((prev) => ({ ...prev, [key]: true }));
    try {
      const res = await fetch("/api/kling/history/import", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          taskId: task.taskId,
          outputId: out.id,
          outputIndex: out.index,
          mediaType: out.type,
          url: out.url,
          targetKind,
          durationSeconds: out.durationSeconds ?? task.durationSeconds,
          modelName: task.modelName ?? task.sourceLabel,
          prompt: task.prompt,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        if (!silent) {
          pushToast({
            kind: "error",
            title:
              data.error ||
              (locale === "vi"
                ? "Không thể lưu file từ Kling về Studio."
                : "Failed to archive Kling file to Studio."),
          });
        }
        return null;
      }

      const savedAssetId = data.asset?.id as string | undefined;
      const savedSignedUrl = data.signedUrl as string | undefined;
      if (!savedAssetId || !savedSignedUrl) return null;

      setKlingTasks((prev) =>
        prev.map((tItem) => {
          if (tItem.taskId !== task.taskId) return tItem;
          return {
            ...tItem,
            outputs: tItem.outputs.map((oItem) =>
              oItem.index === out.index
                ? {
                    ...oItem,
                    savedAssetId,
                    savedSignedUrl,
                    downloadUrl: savedSignedUrl.includes("/api/media/")
                      ? `${savedSignedUrl}${savedSignedUrl.includes("?") ? "&" : "?"}download=1`
                      : savedSignedUrl,
                  }
                : oItem
            ),
          };
        })
      );

      if (!silent) {
        pushToast({
          kind: "success",
          title:
            locale === "vi"
              ? "Đã lưu vĩnh viễn vào kho lưu trữ Studio!"
              : "Archived permanently to Studio storage!",
        });
      }
      return { assetId: savedAssetId, signedUrl: savedSignedUrl };
    } finally {
      setImportingKeys((prev) => ({ ...prev, [key]: false }));
    }
  }

  async function handleBatchArchivePage() {
    const pending: Array<{ task: KlingCloudTaskDTO; out: KlingCloudOutputDTO }> =
      [];
    for (const task of pagedKlingTasks) {
      for (const out of task.outputs) {
        if (!out.savedAssetId) {
          pending.push({ task, out });
        }
      }
    }
    if (pending.length === 0) {
      pushToast({
        kind: "info",
        title:
          locale === "vi"
            ? "Tất cả ảnh/video trên trang này đã được lưu trong Studio."
            : "All items on this page are already saved in Studio.",
      });
      return;
    }

    setBatchArchiving(true);
    let okCount = 0;
    try {
      for (const entry of pending) {
        const saved = await importKlingOutputToStudio(
          entry.task,
          entry.out,
          undefined,
          true
        );
        if (saved) okCount += 1;
      }
      pushToast({
        kind: okCount > 0 ? "success" : "error",
        title:
          locale === "vi"
            ? `Đã lưu vĩnh viễn ${okCount}/${pending.length} file về Studio`
            : `Archived ${okCount}/${pending.length} files to Studio`,
      });
    } finally {
      setBatchArchiving(false);
    }
  }

  async function handleUseKlingImageAs(
    task: KlingCloudTaskDTO,
    out: KlingCloudOutputDTO,
    role: "face" | "outfit" | "video_frame"
  ) {
    const targetKind =
      role === "face"
        ? "face"
        : role === "outfit"
          ? "outfit"
          : "generated_image";
    const imported = await importKlingOutputToStudio(task, out, targetKind);
    if (!imported) return;

    if (role === "face") {
      const clearConflictingAtlasModel =
        draft.modelRef?.ref.startsWith("atlas:model:");
      updateDraft({
        faceRef: {
          ref: `asset:${imported.assetId}`,
          label: `Kling Face ${task.taskId.slice(-6)}`,
          thumbUrl: imported.signedUrl,
          fullInputUrl: imported.signedUrl,
        },
        identityLock: true,
        ...(clearConflictingAtlasModel ? { modelRef: undefined } : {}),
      });
      router.push("/studio/image");
      return;
    }

    if (role === "outfit") {
      updateDraft({
        outfitRefs: [
          {
            ref: `asset:${imported.assetId}`,
            label: `Kling Outfit ${task.taskId.slice(-6)}`,
            thumbUrl: imported.signedUrl,
            fullInputUrl: imported.signedUrl,
          },
        ],
        outfitLock: true,
      });
      router.push("/studio/image");
      return;
    }

    updateDraft({
      videoFirstFrameAssetId: imported.assetId,
      videoFirstFrameUrl: imported.signedUrl,
    });
    router.push("/studio/video");
  }

  async function handleBulkDelete() {
    if (selectedIds.length === 0) return;
    const idsToDelete = [...selectedIds];
    await Promise.all([
      fetch("/api/jobs/bulk-delete", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ids: idsToDelete }),
      }).catch(() => null),
      deleteVaultJobs(idsToDelete),
    ]);
    setSelectedIds([]);
    await loadJobs();
    pushToast({
      kind: "success",
      title:
        locale === "vi"
          ? "Đã xóa các tác vụ đã chọn"
          : "Selected jobs deleted",
    });
  }

  async function handleRetry(id: string, clone = false) {
    const endpoint = clone
      ? `/api/jobs/${id}/retry?clone=1`
      : `/api/jobs/${id}/retry`;
    const res = await fetch(endpoint, { method: "POST" });
    const parsed = await readApiJson<{
      job?: HistoryJobDTO;
      items?: HistoryJobDTO["items"];
    }>(res, locale);
    if (!parsed.ok) {
      pushToast({
        kind: "error",
        title: parsed.errorMessage || "Retry failed",
      });
      return;
    }
    if (user && parsed.data?.job) {
      await saveVaultJobSnapshot(user.id, {
        job: parsed.data.job,
        items: parsed.data.items ?? [],
      });
    }
    pushToast({
      kind: "success",
      title: locale === "vi" ? "Đã tạo lại tác vụ" : "Job re-queued",
    });
    await loadJobs();
  }

  async function handleDeleteSingle(id: string) {
    await Promise.all([
      fetch(`/api/jobs/${id}`, { method: "DELETE" }).catch(() => null),
      deleteVaultJobs([id]),
    ]);
    await loadJobs();
  }

  const totalPages = Math.max(1, Math.ceil(total / 12));

  return (
    <StudioShell>
      <div className="space-y-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h1 className="text-2xl font-bold">{t.nav.history}</h1>
            <p className="mt-1 text-sm text-[var(--text-secondary)]">
              {locale === "vi"
                ? "Quản lý toàn bộ tác vụ Studio và đồng bộ trực tiếp toàn bộ ảnh, video từ cả hai kho Gemini API & Kling API."
                : "Inspect all Studio jobs and sync all images & videos directly from your Gemini API and Kling API accounts."}
            </p>
          </div>
          {activeTab === "studio" && selectedIds.length > 0 && (
            <button
              type="button"
              onClick={handleBulkDelete}
              className="inline-flex items-center gap-1.5 rounded-xl bg-rose-600 px-4 py-2 text-xs font-semibold text-white"
            >
              <Trash2 className="h-3.5 w-3.5" />
              {locale === "vi"
                ? `Xóa ${selectedIds.length} mục`
                : `Delete ${selectedIds.length}`}
            </button>
          )}
        </div>

        {/* Mode Switcher Tabs */}
        <div className="flex flex-wrap gap-2 rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-1.5">
          <button
            type="button"
            onClick={() => setActiveTab("studio")}
            className={`inline-flex items-center gap-2 rounded-xl px-4 py-2.5 text-xs font-semibold transition ${
              activeTab === "studio"
                ? "bg-indigo-600 text-white shadow-sm"
                : "text-[var(--text-secondary)] hover:bg-[var(--bg-elevated)] hover:text-[var(--text-primary)]"
            }`}
          >
            <Database className="h-4 w-4" />
            {locale === "vi"
              ? `Lịch sử tác vụ Studio (${total})`
              : `Studio Job History (${total})`}
          </button>

          <button
            type="button"
            onClick={() => setActiveTab("gemini_cloud")}
            className={`inline-flex items-center gap-2 rounded-xl px-4 py-2.5 text-xs font-semibold transition ${
              activeTab === "gemini_cloud"
                ? "bg-gradient-to-r from-sky-600 via-indigo-600 to-emerald-600 text-white shadow-sm"
                : "text-[var(--text-secondary)] hover:bg-[var(--bg-elevated)] hover:text-[var(--text-primary)]"
            }`}
          >
            <Sparkles className="h-4 w-4" />
            {locale === "vi"
              ? "Toàn bộ Ảnh & Video từ Gemini API"
              : "All Gemini API Images & Videos"}
            {geminiSummary && (
              <span className="rounded-full bg-white/20 px-2 py-0.5 text-[10px] font-bold">
                {geminiSummary.totalVideos + geminiSummary.totalImages}
              </span>
            )}
          </button>

          <button
            type="button"
            onClick={() => setActiveTab("kling_cloud")}
            className={`inline-flex items-center gap-2 rounded-xl px-4 py-2.5 text-xs font-semibold transition ${
              activeTab === "kling_cloud"
                ? "bg-gradient-to-r from-indigo-600 to-fuchsia-600 text-white shadow-sm"
                : "text-[var(--text-secondary)] hover:bg-[var(--bg-elevated)] hover:text-[var(--text-primary)]"
            }`}
          >
            <CloudDownload className="h-4 w-4" />
            {locale === "vi"
              ? "Toàn bộ Ảnh & Video từ Kling API (Từ trước tới nay)"
              : "All-Time Kling API Cloud Images & Videos"}
            {klingSummary && (
              <span className="rounded-full bg-white/20 px-2 py-0.5 text-[10px] font-bold">
                {klingSummary.totalVideos + klingSummary.totalImages}
              </span>
            )}
          </button>
        </div>

        {activeTab === "studio" ? (
          <>
            {/* Studio Jobs Filters */}
            <div className="studio-card grid gap-3 p-4 sm:grid-cols-2 lg:grid-cols-4">
              <select
                value={jobType}
                onChange={(e) => {
                  setJobType(e.target.value);
                  setPage(1);
                }}
                className="studio-input px-3 py-2 text-xs"
              >
                <option value="">
                  {locale === "vi" ? "Tất cả loại tác vụ" : "All job types"}
                </option>
                <option value="image">Image (Gemini / Kling)</option>
                <option value="image_series">Image Series (Gemini / Kling)</option>
                <option value="video_i2v">Video I2V / Omni (Kling / Gemini / Veo)</option>
                <option value="video_t2v">Video T2V (Kling / Gemini / Veo)</option>
              </select>

              <select
                value={status}
                onChange={(e) => {
                  setStatus(e.target.value);
                  setPage(1);
                }}
                className="studio-input px-3 py-2 text-xs"
              >
                <option value="">
                  {locale === "vi" ? "Tất cả trạng thái" : "All statuses"}
                </option>
                {Object.keys(t.jobs.statuses).map((st) => (
                  <option key={st} value={st}>
                    {st}
                  </option>
                ))}
              </select>

              <input
                value={model}
                onChange={(e) => {
                  setModel(e.target.value);
                  setPage(1);
                }}
                placeholder={
                  locale === "vi" ? "Lọc theo model..." : "Filter by model..."
                }
                className="studio-input px-3 py-2 text-xs"
              />

              <input
                type="date"
                value={dateFrom}
                onChange={(e) => {
                  setDateFrom(e.target.value);
                  setPage(1);
                }}
                className="studio-input px-3 py-2 text-xs"
              />
            </div>

            {loading ? (
              <div className="space-y-3">
                {Array.from({ length: 4 }).map((_, i) => (
                  <div key={i} className="studio-card h-28 animate-pulse" />
                ))}
              </div>
            ) : jobs.length === 0 ? (
              <div className="studio-card p-10 text-center text-xs text-[var(--text-secondary)]">
                {t.common.noResults}
              </div>
            ) : (
              <div className="space-y-4">
                {jobs.map((job) => {
                  const checked = selectedIds.includes(job.id);
                  return (
                    <div key={job.id} className="studio-card space-y-3 p-4">
                      <div className="flex flex-wrap items-start justify-between gap-2">
                        <div className="flex items-start gap-2.5">
                          <input
                            type="checkbox"
                            checked={checked}
                            onChange={(e) =>
                              setSelectedIds((prev) =>
                                e.target.checked
                                  ? [...prev, job.id]
                                  : prev.filter((x) => x !== job.id)
                              )
                            }
                            className="mt-1"
                          />
                          <div>
                            <div className="flex flex-wrap items-center gap-2 text-xs">
                              <span className="font-bold">{job.jobType}</span>
                              <span className="rounded bg-[var(--bg-elevated)] px-2 py-0.5 font-mono">
                                {job.model}
                              </span>
                              <span
                                className={`rounded-full px-2 py-0.5 font-semibold ${
                                  job.errorCode === "PARTIAL_RESULT" ||
                                  job.options?.completionState === "partial"
                                    ? "bg-amber-500/15 text-amber-300"
                                    : job.status === "completed"
                                      ? "bg-emerald-500/15 text-emerald-300"
                                      : job.status === "failed"
                                        ? "bg-rose-500/15 text-rose-300"
                                        : "bg-indigo-500/15 text-indigo-300"
                                }`}
                              >
                                {job.errorCode === "PARTIAL_RESULT" ||
                                job.options?.completionState === "partial"
                                  ? locale === "vi"
                                    ? "một phần (partial)"
                                    : "partial"
                                  : job.status}
                              </span>
                            </div>
                            <p className="mt-1 line-clamp-2 text-xs text-[var(--text-secondary)]">
                              {job.promptText}
                            </p>
                          </div>
                        </div>

                        <div className="flex flex-wrap gap-1.5 text-xs">
                          <button
                            type="button"
                            onClick={() => handleRetry(job.id)}
                            className="inline-flex items-center gap-1 rounded-lg border border-[var(--border-subtle)] px-2.5 py-1 hover:bg-[var(--bg-elevated)]"
                          >
                            <RefreshCw className="h-3 w-3" />
                            {locale === "vi" ? "Tạo lại" : "Retry"}
                          </button>
                          <button
                            type="button"
                            onClick={() => handleDeleteSingle(job.id)}
                            className="rounded-lg border border-[var(--border-subtle)] px-2.5 py-1 text-rose-400 hover:bg-rose-500/15"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        </div>
                      </div>

                      <div className="flex flex-wrap gap-4 text-[11px] text-[var(--text-secondary)]">
                        <span>Ratio: {job.aspectRatio}</span>
                        <span>Req: {job.requestedResolution}</span>
                        <span>Actual: {job.actualResolution || "N/A"}</span>
                        <span>
                          Cost:{" "}
                          {job.actualCostUsd !== null
                            ? `$${job.actualCostUsd.toFixed(3)}`
                            : job.estimatedCostUsd !== null
                              ? `~$${job.estimatedCostUsd.toFixed(3)}`
                              : locale === "vi"
                                ? "Chưa có dữ liệu giá chính xác"
                                : "Pricing unavailable"}
                        </span>
                        <span>{new Date(job.createdAt).toLocaleString()}</span>
                      </div>

                      {job.errorMessage && (
                        <div
                          className={`rounded-lg border p-2 text-xs ${
                            job.errorCode === "PARTIAL_RESULT" ||
                            job.options?.completionState === "partial"
                              ? "border-amber-500/40 bg-amber-500/10 text-amber-200"
                              : "border-rose-500/30 bg-rose-500/10 text-rose-200"
                          }`}
                        >
                          {job.errorMessage}
                        </div>
                      )}

                      {(job.jobType === "video_i2v" ||
                        job.jobType === "video_t2v") &&
                      job.items.some((i) => i.signedUrl) ? (
                        <StoryreelPlayer
                          items={job.items.map((it) => ({
                            id: it.id,
                            itemIndex: it.itemIndex,
                            variationIndex:
                              job.options?.itemPlans?.[it.itemIndex]
                                ?.variationIndex ?? 0,
                            status: it.status,
                            signedUrl: it.signedUrl,
                            errorMessage: it.errorMessage,
                            durationSeconds: it.durationSeconds,
                            label:
                              job.options?.itemPlans?.[it.itemIndex]?.label,
                          }))}
                          mergedVideos={job.mergedVideos}
                          locale={locale}
                          downloadLabel={t.common.download}
                        />
                      ) : (
                        job.items.some((i) => i.signedUrl) && (
                          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                            {job.items
                              .filter((i) => i.signedUrl)
                              .map((item) => (
                                <div
                                  key={item.id}
                                  className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-2 text-[11px]"
                                >
                                  {item.mimeType?.startsWith("video/") ? (
                                    <video
                                      src={item.signedUrl!}
                                      controls
                                      className="max-h-80 w-full rounded-lg bg-black object-contain"
                                    />
                                  ) : brokenImageKeys[item.id] ? (
                                    <div className="flex min-h-40 flex-col items-center justify-center gap-2 rounded-lg border border-dashed border-amber-500/35 bg-amber-500/5 p-3 text-center text-[11px] text-amber-200">
                                      <span>
                                        {locale === "vi"
                                          ? "File ảnh cũ lưu trên bộ nhớ tạm /tmp đã hết phiên Lambda. Bấm Tạo lại để lưu bền vững."
                                          : "Legacy ephemeral /tmp image expired across Lambda rotation. Click Re-run to regenerate."}
                                      </span>
                                      <button
                                        type="button"
                                        onClick={() =>
                                          void handleRetry(
                                            job.id,
                                            job.status === "completed"
                                          )
                                        }
                                        className="inline-flex items-center gap-1 rounded-lg bg-amber-500/20 px-2.5 py-1 text-[10px] font-semibold text-amber-200 hover:bg-amber-500/30"
                                      >
                                        <RefreshCw className="h-3 w-3" />
                                        {locale === "vi" ? "Tạo lại" : "Re-run"}
                                      </button>
                                    </div>
                                  ) : (
                                    <div className="group relative">
                                      <img
                                        src={item.signedUrl!}
                                        alt="Output"
                                        onClick={() => {
                                          setHistoryZoomActualPixels(false);
                                          setHistoryZoomItem({
                                            url: item.signedUrl!,
                                            label: `${job.model} #${item.itemIndex + 1}`,
                                            width: item.actualWidth,
                                            height: item.actualHeight,
                                            mimeType: item.mimeType,
                                          });
                                        }}
                                        onError={() =>
                                          setBrokenImageKeys((prev) => ({
                                            ...prev,
                                            [item.id]: true,
                                          }))
                                        }
                                        className="max-h-96 w-full cursor-zoom-in rounded-lg bg-black/35 object-contain"
                                      />
                                      <button
                                        type="button"
                                        onClick={() => {
                                          setHistoryZoomActualPixels(true);
                                          setHistoryZoomItem({
                                            url: item.signedUrl!,
                                            label: `${job.model} #${item.itemIndex + 1}`,
                                            width: item.actualWidth,
                                            height: item.actualHeight,
                                            mimeType: item.mimeType,
                                          });
                                        }}
                                        className="absolute right-1.5 bottom-1.5 inline-flex items-center gap-1 rounded-md border border-white/20 bg-black/75 px-2 py-0.5 text-[10px] font-semibold text-white backdrop-blur hover:bg-indigo-600"
                                      >
                                        <ZoomIn className="h-3 w-3" />
                                        {item.actualWidth && item.actualHeight
                                          ? `${item.actualWidth}×${item.actualHeight}`
                                          : locale === "vi"
                                            ? "Soi nét 1:1"
                                            : "Zoom 1:1"}
                                      </button>
                                    </div>
                                  )}
                                  <div className="mt-1.5 flex flex-wrap gap-1">
                                    <a
                                      href={buildDownloadHref(item.signedUrl!)}
                                      download={`studio-${job.id.slice(0, 8)}-${item.itemIndex + 1}.${
                                        item.mimeType?.startsWith("video/")
                                          ? "mp4"
                                          : item.mimeType === "image/jpeg"
                                            ? "jpg"
                                            : "png"
                                      }`}
                                      className="inline-flex items-center gap-1 rounded border border-[var(--border-subtle)] px-1.5 py-0.5"
                                    >
                                      <Download className="h-3 w-3" />
                                    </a>
                                    {item.outputAssetId &&
                                      !item.mimeType?.startsWith("video/") && (
                                        <>
                                          <button
                                            type="button"
                                            onClick={() => {
                                              const clearAtlasModel =
                                                draft.modelRef?.ref.startsWith(
                                                  "atlas:model:"
                                                );
                                              updateDraft({
                                                faceRef: {
                                                  ref: `asset:${item.outputAssetId!}`,
                                                  label: `Generated ${job.model}`,
                                                  thumbUrl: item.signedUrl,
                                                  fullInputUrl: item.signedUrl,
                                                },
                                                identityLock: true,
                                                ...(clearAtlasModel
                                                  ? { modelRef: undefined }
                                                  : {}),
                                              });
                                              router.push("/studio/image");
                                            }}
                                            title={
                                              locale === "vi"
                                                ? "Dùng làm Khuôn mặt 1:1"
                                                : "Use as 1:1 Face ref"
                                            }
                                            className="inline-flex items-center gap-1 rounded border border-[var(--border-subtle)] px-1.5 py-0.5"
                                          >
                                            <ImageIcon className="h-3 w-3" />
                                          </button>
                                          <button
                                            type="button"
                                            onClick={() => {
                                              updateDraft({
                                                outfitRefs: [
                                                  {
                                                    ref: `asset:${item.outputAssetId!}`,
                                                    label: `Outfit ${job.model}`,
                                                    thumbUrl: item.signedUrl,
                                                    fullInputUrl: item.signedUrl,
                                                  },
                                                ],
                                                outfitLock: true,
                                              });
                                              router.push("/studio/image");
                                            }}
                                            title={
                                              locale === "vi"
                                                ? "Dùng làm Trang phục 1:1"
                                                : "Use as 1:1 Outfit ref"
                                            }
                                            className="inline-flex items-center gap-1 rounded border border-[var(--border-subtle)] px-1.5 py-0.5"
                                          >
                                            <Shirt className="h-3 w-3" />
                                          </button>
                                          <button
                                            type="button"
                                            onClick={() => {
                                              updateDraft({
                                                videoFirstFrameAssetId:
                                                  item.outputAssetId!,
                                                videoFirstFrameUrl:
                                                  item.signedUrl,
                                                videoAspectRatio:
                                                  job.aspectRatio,
                                              });
                                              router.push("/studio/video");
                                            }}
                                            title={
                                              locale === "vi"
                                                ? "Tạo video từ ảnh"
                                                : "Create video from image"
                                            }
                                            className="inline-flex items-center gap-1 rounded bg-indigo-600 px-1.5 py-0.5 text-white"
                                          >
                                            <Video className="h-3 w-3" />
                                          </button>
                                        </>
                                      )}
                                  </div>
                                </div>
                              ))}
                          </div>
                        )
                      )}
                    </div>
                  );
                })}
              </div>
            )}

            <div className="flex items-center justify-between text-xs">
              <span className="text-[var(--text-secondary)]">
                {total} total · {page}/{totalPages}
              </span>
              <div className="flex gap-2">
                <button
                  type="button"
                  disabled={page <= 1}
                  onClick={() => setPage((p) => Math.max(1, p - 1))}
                  className="inline-flex items-center gap-1 rounded-lg border border-[var(--border-subtle)] px-3 py-1.5 disabled:opacity-40"
                >
                  <ChevronLeft className="h-3.5 w-3.5" />
                  {t.common.prev}
                </button>
                <button
                  type="button"
                  disabled={page >= totalPages}
                  onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                  className="inline-flex items-center gap-1 rounded-lg border border-[var(--border-subtle)] px-3 py-1.5 disabled:opacity-40"
                >
                  {t.common.next}
                  <ChevronRight className="h-3.5 w-3.5" />
                </button>
              </div>
            </div>
          </>
        ) : activeTab === "gemini_cloud" ? (
          /* ================= GEMINI API CLOUD MEDIA HISTORY TAB ================= */
          <div className="space-y-5">
            <div className="studio-card space-y-4 border border-sky-500/25 p-4">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="space-y-1">
                  <div className="flex items-center gap-2 text-sm font-bold">
                    <Sparkles className="h-4 w-4 text-sky-400" />
                    {locale === "vi"
                      ? "Kho dữ liệu Ảnh & Video trực tiếp từ Google Gemini API"
                      : "Direct Google Gemini API Images & Videos Archive"}
                  </div>
                  <p className="max-w-3xl text-xs text-[var(--text-secondary)]">
                    {locale === "vi"
                      ? "Tự động lấy toàn bộ Ảnh & Video từ Gemini Files API (files.list — bao gồm video Gemini Omni 1.2 Flash / Veo, ảnh đã tải lên & xuất ra), khôi phục các phiên Gemini Interactions API đã lưu trên Google Cloud, đồng thời hợp nhất kho ảnh Gemini GenerateContent (gemini-3-pro-image) tại Studio. Lưu ý: File trên Gemini Files API tự hết hạn sau 48 giờ — hãy bấm “Lưu vĩnh viễn về Studio” để giữ bản gốc lâu dài."
                      : "Fetches all images & videos from Google Gemini Files API (files.list, including Gemini Omni 1.2 Flash / Veo videos and cloud images), stored Gemini Interactions API sessions, and Studio's Gemini GenerateContent archive. Files on Gemini Files API expire after 48h — save items to Studio for permanent storage."}
                  </p>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    disabled={geminiLoading || geminiDeepScanning}
                    onClick={() => void loadGeminiCloudHistory(false)}
                    className="inline-flex items-center gap-1.5 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-3.5 py-2 text-xs font-semibold hover:border-sky-500/40 disabled:opacity-50"
                  >
                    <RefreshCw
                      className={`h-3.5 w-3.5 ${geminiLoading ? "animate-spin" : ""}`}
                    />
                    {locale === "vi" ? "Làm mới nhanh" : "Quick Refresh"}
                  </button>

                  <button
                    type="button"
                    disabled={geminiLoading || geminiDeepScanning}
                    onClick={() => void loadGeminiCloudHistory(true)}
                    className="inline-flex items-center gap-1.5 rounded-xl bg-gradient-to-r from-sky-600 via-indigo-600 to-emerald-600 px-3.5 py-2 text-xs font-semibold text-white shadow-sm hover:opacity-95 disabled:opacity-50"
                  >
                    {geminiDeepScanning ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    ) : (
                      <History className="h-3.5 w-3.5" />
                    )}
                    {locale === "vi"
                      ? "Quét toàn bộ kho Gemini (Deep Scan)"
                      : "Deep Scan All Gemini Media"}
                  </button>

                  {pagedGeminiItems.some((it) =>
                    it.outputs.some(
                      (o) => !o.savedAssetId && o.locator.kind !== "studio_asset"
                    )
                  ) && (
                    <button
                      type="button"
                      disabled={geminiBatchArchiving}
                      onClick={() => void handleBatchArchiveGeminiPage()}
                      className="inline-flex items-center gap-1.5 rounded-xl border border-emerald-500/40 bg-emerald-500/10 px-3.5 py-2 text-xs font-semibold text-emerald-300 hover:bg-emerald-500/20 disabled:opacity-50"
                    >
                      {geminiBatchArchiving ? (
                        <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      ) : (
                        <Archive className="h-3.5 w-3.5" />
                      )}
                      {locale === "vi"
                        ? "Lưu tất cả trang này về Studio"
                        : "Archive This Page to Studio"}
                    </button>
                  )}
                </div>
              </div>

              {/* Direct Lookup by Gemini File ID or Interaction ID */}
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  if (!geminiLookupId.trim()) return;
                  void loadGeminiCloudHistory(false, geminiLookupId.trim());
                }}
                className="flex flex-wrap items-center gap-2 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-2.5"
              >
                <input
                  value={geminiLookupId}
                  onChange={(e) => setGeminiLookupId(e.target.value)}
                  placeholder={
                    locale === "vi"
                      ? "Nhập trực tiếp Gemini File ID (files/abc-123) hoặc Interaction ID (v1_...) để lấy ảnh/video từ Google Cloud..."
                      : "Paste a Gemini File ID (files/abc-123) or Interaction ID (v1_...) to fetch directly from Google Cloud..."
                  }
                  className="studio-input min-w-[240px] flex-1 px-3 py-1.5 text-xs font-mono"
                />
                <button
                  type="submit"
                  disabled={
                    geminiLoading ||
                    geminiDeepScanning ||
                    !geminiLookupId.trim()
                  }
                  className="inline-flex items-center gap-1.5 rounded-lg bg-sky-600 px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-sky-500 disabled:opacity-50"
                >
                  <CloudDownload className="h-3.5 w-3.5" />
                  {locale === "vi" ? "Lấy từ Gemini API" : "Fetch by Gemini ID"}
                </button>
              </form>

              {/* Summary Metrics */}
              {geminiSummary && (
                <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                  <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-3">
                    <div className="text-[11px] text-[var(--text-secondary)]">
                      {locale === "vi"
                        ? "Tổng mục Gemini"
                        : "Total Gemini Items"}
                    </div>
                    <div className="mt-1 text-xl font-bold">
                      {geminiSummary.totalItems}
                    </div>
                    <div className="text-[10px] text-[var(--text-secondary)]">
                      Files API: {geminiSummary.filesApiCount} · Interactions:{" "}
                      {geminiSummary.interactionsCount} · Studio:{" "}
                      {geminiSummary.studioArchiveCount}
                    </div>
                  </div>

                  <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-3">
                    <div className="text-[11px] text-[var(--text-secondary)]">
                      {locale === "vi"
                        ? "Tổng Ảnh Gemini"
                        : "Total Gemini Images"}
                    </div>
                    <div className="mt-1 text-xl font-bold text-sky-400">
                      {geminiSummary.totalImages}
                    </div>
                    <div className="text-[10px] text-[var(--text-secondary)]">
                      Gemini 3 Pro Image · Nano Banana · Files API
                    </div>
                  </div>

                  <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-3">
                    <div className="text-[11px] text-[var(--text-secondary)]">
                      {locale === "vi"
                        ? "Tổng Video Gemini"
                        : "Total Gemini Videos"}
                    </div>
                    <div className="mt-1 text-xl font-bold text-emerald-400">
                      {geminiSummary.totalVideos}
                    </div>
                    <div className="text-[10px] text-[var(--text-secondary)]">
                      Gemini Omni 1.2 Flash · Veo · Files API
                    </div>
                  </div>

                  <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-3">
                    <div className="text-[11px] text-[var(--text-secondary)]">
                      {locale === "vi"
                        ? "Hoàn tất / Đang chạy / Lỗi"
                        : "Done / Active / Failed"}
                    </div>
                    <div className="mt-1 text-xl font-bold text-emerald-400">
                      {geminiSummary.completedItems}
                      <span className="mx-1 text-sm text-[var(--text-secondary)]">
                        /
                      </span>
                      <span className="text-base text-amber-400">
                        {geminiSummary.processingItems}
                      </span>
                      <span className="mx-1 text-sm text-[var(--text-secondary)]">
                        /
                      </span>
                      <span className="text-base text-rose-400">
                        {geminiSummary.failedItems}
                      </span>
                    </div>
                    <div className="text-[10px] text-[var(--text-secondary)]">
                      {locale === "vi"
                        ? `Đã truy vấn ${geminiSummary.pagesQueried} lượt Gemini API`
                        : `${geminiSummary.pagesQueried} Gemini API calls queried`}
                    </div>
                  </div>
                </div>
              )}
            </div>

            {/* Gemini Filters */}
            <div className="studio-card grid gap-3 p-4 sm:grid-cols-2 lg:grid-cols-4">
              <select
                value={geminiKindFilter}
                onChange={(e) => {
                  setGeminiKindFilter(
                    e.target.value as "all" | "video" | "image"
                  );
                  setGeminiPage(1);
                }}
                className="studio-input px-3 py-2 text-xs"
              >
                <option value="all">
                  {locale === "vi"
                    ? "Tất cả Ảnh & Video"
                    : "All Images & Videos"}
                </option>
                <option value="image">
                  {locale === "vi" ? "Chỉ Ảnh" : "Images Only"}
                </option>
                <option value="video">
                  {locale === "vi" ? "Chỉ Video" : "Videos Only"}
                </option>
              </select>

              <select
                value={geminiStatusFilter}
                onChange={(e) => {
                  setGeminiStatusFilter(e.target.value);
                  setGeminiPage(1);
                }}
                className="studio-input px-3 py-2 text-xs"
              >
                <option value="all">
                  {locale === "vi" ? "Tất cả trạng thái" : "All statuses"}
                </option>
                <option value="completed">
                  {locale === "vi" ? "Hoàn tất (Active / Completed)" : "Completed"}
                </option>
                <option value="processing">
                  {locale === "vi"
                    ? "Đang xử lý (Processing)"
                    : "Processing"}
                </option>
                <option value="failed">
                  {locale === "vi" ? "Thất bại (Failed)" : "Failed"}
                </option>
              </select>

              <select
                value={geminiSourceFilter}
                onChange={(e) => {
                  setGeminiSourceFilter(e.target.value);
                  setGeminiPage(1);
                }}
                className="studio-input px-3 py-2 text-xs"
              >
                <option value="all">
                  {locale === "vi"
                    ? "Tất cả nguồn Gemini"
                    : "All Gemini sources"}
                </option>
                <option value="files_api">
                  {locale === "vi"
                    ? "Gemini Files API (Google Cloud)"
                    : "Gemini Files API (Google Cloud)"}
                </option>
                <option value="interactions_api">
                  {locale === "vi"
                    ? "Gemini Interactions API (Google Cloud)"
                    : "Gemini Interactions API (Google Cloud)"}
                </option>
                <option value="studio_archive">
                  {locale === "vi"
                    ? "Gemini GenerateContent (Đã lưu tại Studio)"
                    : "Gemini GenerateContent (Studio Archive)"}
                </option>
              </select>

              <div className="relative">
                <Search className="pointer-events-none absolute left-3 top-2.5 h-3.5 w-3.5 text-[var(--text-secondary)]" />
                <input
                  value={geminiSearch}
                  onChange={(e) => {
                    setGeminiSearch(e.target.value);
                    setGeminiPage(1);
                  }}
                  placeholder={
                    locale === "vi"
                      ? "Tìm File ID, Interaction ID, tên file, prompt, model..."
                      : "Search File ID, Interaction ID, name, prompt, model..."
                  }
                  className="studio-input w-full pl-8 pr-3 py-2 text-xs"
                />
              </div>
            </div>

            {geminiError && (
              <div className="rounded-xl border border-rose-500/40 bg-rose-500/10 p-4 text-xs text-rose-200">
                {geminiError}
              </div>
            )}

            {geminiLoading ||
            (geminiDeepScanning && geminiItems.length === 0) ? (
              <div className="space-y-3">
                {Array.from({ length: 4 }).map((_, i) => (
                  <div key={i} className="studio-card h-44 animate-pulse" />
                ))}
              </div>
            ) : pagedGeminiItems.length === 0 ? (
              <div className="studio-card space-y-2 p-10 text-center text-xs text-[var(--text-secondary)]">
                <p>
                  {locale === "vi"
                    ? "Chưa tìm thấy ảnh hoặc video Gemini nào khớp bộ lọc hiện tại."
                    : "No Gemini images or videos matched the current filter."}
                </p>
                {!geminiSummary?.deepScan && (
                  <button
                    type="button"
                    onClick={() => void loadGeminiCloudHistory(true)}
                    className="mt-2 inline-flex items-center gap-1.5 rounded-xl bg-sky-600 px-3.5 py-2 text-xs font-semibold text-white"
                  >
                    <History className="h-3.5 w-3.5" />
                    {locale === "vi"
                      ? "Thử Quét toàn bộ kho Gemini (Deep Scan)"
                      : "Try Gemini Deep Scan"}
                  </button>
                )}
              </div>
            ) : (
              <div className="space-y-4">
                {pagedGeminiItems.map((item) => {
                  const statusColor =
                    item.status === "completed"
                      ? "bg-emerald-500/15 text-emerald-300"
                      : item.status === "failed"
                        ? "bg-rose-500/15 text-rose-300"
                        : "bg-amber-500/15 text-amber-300";
                  const formattedSize = formatByteSize(item.sizeBytes);

                  return (
                    <div
                      key={item.itemId}
                      className="studio-card space-y-3 p-4"
                    >
                      {/* Header */}
                      <div className="flex flex-wrap items-start justify-between gap-2">
                        <div className="space-y-1">
                          <div className="flex flex-wrap items-center gap-2 text-xs">
                            <span
                              className={`rounded-md px-2 py-0.5 text-[10px] font-bold uppercase ${
                                item.mediaKind === "video"
                                  ? "bg-emerald-500/20 text-emerald-300"
                                  : "bg-sky-500/20 text-sky-300"
                              }`}
                            >
                              {item.mediaKind}
                            </span>

                            <span className="font-semibold">
                              {item.sourceLabel}
                            </span>

                            {item.modelName && (
                              <span className="rounded bg-[var(--bg-elevated)] px-2 py-0.5 font-mono text-[11px]">
                                {item.modelName}
                              </span>
                            )}

                            <span
                              className={`rounded-full px-2 py-0.5 text-[11px] font-semibold ${statusColor}`}
                            >
                              {item.status}
                            </span>

                            {typeof item.durationSeconds === "number" &&
                              item.durationSeconds > 0 && (
                                <span className="rounded bg-emerald-500/10 px-2 py-0.5 font-mono text-[11px] text-emerald-300">
                                  {item.durationSeconds}s
                                </span>
                              )}

                            {formattedSize && (
                              <span className="rounded bg-[var(--bg-elevated)] px-2 py-0.5 font-mono text-[10px] text-[var(--text-secondary)]">
                                {formattedSize}
                              </span>
                            )}

                            {item.studioJobId && (
                              <span className="inline-flex items-center gap-1 rounded-full bg-emerald-500/15 px-2 py-0.5 text-[10px] font-semibold text-emerald-300">
                                <CheckCircle2 className="h-3 w-3" />
                                {locale === "vi"
                                  ? "Đồng bộ với Studio"
                                  : "Linked in Studio"}
                              </span>
                            )}
                          </div>

                          {item.displayName &&
                            item.displayName !== item.prompt && (
                              <p className="text-xs font-medium text-[var(--text-primary)]">
                                {item.displayName}
                              </p>
                            )}

                          {item.prompt && (
                            <p className="line-clamp-2 text-xs text-[var(--text-secondary)]">
                              {item.prompt}
                            </p>
                          )}

                          {item.expirationTime && (
                            <p className="text-[11px] text-amber-300/90">
                              {locale === "vi"
                                ? `Hết hạn trên Gemini Cloud: ${new Date(item.expirationTime).toLocaleString()} (Hãy lưu về Studio nếu cần giữ vĩnh viễn)`
                                : `Expires on Gemini Cloud: ${new Date(item.expirationTime).toLocaleString()}`}
                            </p>
                          )}
                        </div>

                        <div className="flex flex-wrap items-center gap-2 text-[11px] text-[var(--text-secondary)]">
                          <button
                            type="button"
                            onClick={() => {
                              void navigator.clipboard?.writeText(item.rawId);
                              pushToast({
                                kind: "info",
                                title:
                                  locale === "vi"
                                    ? `Đã copy Gemini ID: ${item.rawId}`
                                    : `Copied Gemini ID: ${item.rawId}`,
                              });
                            }}
                            className="inline-flex items-center gap-1 rounded-lg border border-[var(--border-subtle)] px-2 py-1 font-mono hover:bg-[var(--bg-elevated)]"
                            title="Copy Gemini Resource ID"
                          >
                            <Copy className="h-3 w-3" />
                            {item.rawId.length > 18
                              ? `${item.rawId.slice(0, 8)}…${item.rawId.slice(-8)}`
                              : item.rawId}
                          </button>

                          {item.createdAtMs > 0 && (
                            <span>
                              {new Date(item.createdAt).toLocaleString()}
                            </span>
                          )}
                        </div>
                      </div>

                      {item.status === "failed" && item.statusMessage && (
                        <div className="rounded-lg border border-rose-500/30 bg-rose-500/10 p-2 text-xs text-rose-200">
                          {item.statusMessage}
                        </div>
                      )}

                      {/* Media Grid */}
                      {item.outputs.length === 0 ? (
                        <div className="rounded-xl border border-dashed border-[var(--border-subtle)] p-4 text-xs text-[var(--text-secondary)]">
                          {item.status === "processing"
                            ? locale === "vi"
                              ? "File đang được xử lý trên máy chủ Google Gemini..."
                              : "Media is still processing on Google Gemini servers..."
                            : locale === "vi"
                              ? "Mục này không còn dữ liệu media khả dụng trên Gemini Cloud."
                              : "No media output available for this Gemini entry."}
                        </div>
                      ) : (
                        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
                          {item.outputs.map((out) => {
                            const mediaSrc =
                              out.savedSignedUrl || out.proxyUrl;
                            const defaultImportKey = `gemini:${item.itemId}:${out.index}:default`;
                            const isImporting = Boolean(
                              importingKeys[defaultImportKey]
                            );
                            const isAlreadyInStudio =
                              Boolean(out.savedAssetId) ||
                              out.locator.kind === "studio_asset";

                            return (
                              <div
                                key={`${item.itemId}-${out.id}-${out.index}`}
                                className="flex flex-col justify-between rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-2.5 text-xs"
                              >
                                <div>
                                  {out.type === "video" ? (
                                    <video
                                      src={mediaSrc}
                                      controls
                                      playsInline
                                      preload="metadata"
                                      className="aspect-video w-full rounded-lg bg-black object-contain"
                                    />
                                  ) : brokenImageKeys[
                                      `gem:${item.itemId}:${out.id}`
                                    ] ? (
                                    <div className="flex min-h-44 flex-col items-center justify-center gap-2 rounded-lg border border-dashed border-amber-500/35 bg-amber-500/5 p-3 text-center text-[11px] text-amber-200">
                                      <span>
                                        {locale === "vi"
                                          ? "File ảnh cũ lưu trên bộ nhớ tạm /tmp hoặc Gemini Cloud (48h) đã hết hạn. Các ảnh tạo mới hiện tự động lưu bền vững."
                                          : "Legacy /tmp or 48h Gemini Cloud media expired. Newly generated images are now persisted automatically."}
                                      </span>
                                      {item.studioJobId && (
                                        <button
                                          type="button"
                                          onClick={() =>
                                            void handleRetry(
                                              item.studioJobId!,
                                              item.status === "completed"
                                            )
                                          }
                                          className="inline-flex items-center gap-1 rounded-lg bg-amber-500/20 px-2.5 py-1 text-[10px] font-semibold text-amber-200 hover:bg-amber-500/30"
                                        >
                                          <RefreshCw className="h-3 w-3" />
                                          {locale === "vi"
                                            ? "Tạo lại ảnh"
                                            : "Regenerate"}
                                        </button>
                                      )}
                                    </div>
                                  ) : (
                                    <img
                                      src={mediaSrc}
                                      alt={`Gemini ${item.rawId}`}
                                      loading="lazy"
                                      onError={() =>
                                        setBrokenImageKeys((prev) => ({
                                          ...prev,
                                          [`gem:${item.itemId}:${out.id}`]: true,
                                        }))
                                      }
                                      className="aspect-[3/4] max-h-80 w-full rounded-lg bg-black/30 object-contain"
                                    />
                                  )}
                                </div>

                                <div className="mt-2.5 space-y-1.5">
                                  <div className="flex flex-wrap items-center justify-between gap-1.5">
                                    {out.downloadUrl && (
                                      <a
                                        href={out.downloadUrl}
                                        className="inline-flex items-center gap-1 rounded-lg border border-[var(--border-subtle)] px-2.5 py-1 text-[11px] font-medium hover:bg-[var(--bg-surface)]"
                                      >
                                        <Download className="h-3 w-3" />
                                        {locale === "vi"
                                          ? "Tải về"
                                          : "Download"}
                                      </a>
                                    )}

                                    {isAlreadyInStudio ? (
                                      <span className="inline-flex items-center gap-1 rounded-lg bg-emerald-500/15 px-2.5 py-1 text-[11px] font-semibold text-emerald-300">
                                        <CheckCircle2 className="h-3 w-3" />
                                        {locale === "vi"
                                          ? "Đã lưu Studio"
                                          : "Saved in Studio"}
                                      </span>
                                    ) : (
                                      <button
                                        type="button"
                                        disabled={isImporting}
                                        onClick={() =>
                                          void importGeminiOutputToStudio(
                                            item,
                                            out
                                          )
                                        }
                                        className="inline-flex items-center gap-1 rounded-lg bg-sky-600 px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-sky-500 disabled:opacity-50"
                                      >
                                        {isImporting ? (
                                          <Loader2 className="h-3 w-3 animate-spin" />
                                        ) : (
                                          <Archive className="h-3 w-3" />
                                        )}
                                        {locale === "vi"
                                          ? "Lưu vĩnh viễn về Studio"
                                          : "Save to Studio"}
                                      </button>
                                    )}
                                  </div>

                                  {out.type === "image" && (
                                    <div className="flex flex-wrap gap-1 border-t border-[var(--border-subtle)] pt-1">
                                      <button
                                        type="button"
                                        onClick={() =>
                                          void handleUseGeminiImageAs(
                                            item,
                                            out,
                                            "face"
                                          )
                                        }
                                        className="inline-flex items-center gap-1 rounded-md border border-[var(--border-subtle)] px-2 py-1 text-[10px] hover:bg-[var(--bg-surface)]"
                                      >
                                        <UserCheck className="h-3 w-3 text-sky-400" />
                                        {locale === "vi"
                                          ? "Khuôn mặt 1:1"
                                          : "1:1 Face"}
                                      </button>

                                      <button
                                        type="button"
                                        onClick={() =>
                                          void handleUseGeminiImageAs(
                                            item,
                                            out,
                                            "outfit"
                                          )
                                        }
                                        className="inline-flex items-center gap-1 rounded-md border border-[var(--border-subtle)] px-2 py-1 text-[10px] hover:bg-[var(--bg-surface)]"
                                      >
                                        <Shirt className="h-3 w-3 text-fuchsia-400" />
                                        {locale === "vi"
                                          ? "Trang phục 1:1"
                                          : "1:1 Outfit"}
                                      </button>

                                      <button
                                        type="button"
                                        onClick={() =>
                                          void handleUseGeminiImageAs(
                                            item,
                                            out,
                                            "video_frame"
                                          )
                                        }
                                        className="inline-flex items-center gap-1 rounded-md bg-indigo-600/20 px-2 py-1 text-[10px] font-semibold text-indigo-300 hover:bg-indigo-600/30"
                                      >
                                        <Video className="h-3 w-3" />
                                        {locale === "vi"
                                          ? "Tạo Video"
                                          : "Make Video"}
                                      </button>
                                    </div>
                                  )}
                                </div>
                              </div>
                            );
                          })}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            )}

            {/* Gemini Cloud Pagination */}
            <div className="flex items-center justify-between text-xs">
              <span className="text-[var(--text-secondary)]">
                {filteredGeminiItems.length}{" "}
                {locale === "vi" ? "mục Gemini" : "Gemini items"} ·{" "}
                {Math.min(geminiPage, totalGeminiPages)}/{totalGeminiPages}
              </span>
              <div className="flex gap-2">
                <button
                  type="button"
                  disabled={geminiPage <= 1}
                  onClick={() => setGeminiPage((p) => Math.max(1, p - 1))}
                  className="inline-flex items-center gap-1 rounded-lg border border-[var(--border-subtle)] px-3 py-1.5 disabled:opacity-40"
                >
                  <ChevronLeft className="h-3.5 w-3.5" />
                  {t.common.prev}
                </button>
                <button
                  type="button"
                  disabled={geminiPage >= totalGeminiPages}
                  onClick={() =>
                    setGeminiPage((p) => Math.min(totalGeminiPages, p + 1))
                  }
                  className="inline-flex items-center gap-1 rounded-lg border border-[var(--border-subtle)] px-3 py-1.5 disabled:opacity-40"
                >
                  {t.common.next}
                  <ChevronRight className="h-3.5 w-3.5" />
                </button>
              </div>
            </div>
          </div>
        ) : (
          /* ================= KLING API ALL-TIME CLOUD HISTORY TAB ================= */
          <div className="space-y-5">
            {/* Top Banner & Deep Scan Actions */}
            <div className="studio-card space-y-4 border border-indigo-500/25 p-4">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="space-y-1">
                  <div className="flex items-center gap-2 text-sm font-bold">
                    <Sparkles className="h-4 w-4 text-indigo-400" />
                    {locale === "vi"
                      ? "Kho dữ liệu trực tiếp từ Kling Open Platform API (Toàn thời gian)"
                      : "Direct Kling Open Platform API Media Archive (All-Time)"}
                  </div>
                  <p className="max-w-3xl text-xs text-[var(--text-secondary)]">
                    {locale === "vi"
                      ? `Tự động gộp và khử trùng lặp toàn bộ Video & Ảnh từ mọi endpoint Kling (Kling 4.0/4.5/3.0 Unified, Image-to-Video, Text-to-Video, ${getKlingEffectsCatalogStats().activeCount} Video Effects, Omni Video, Image Generation, Multi-Image, Kolors Virtual Try-On). Lưu ý: CDN gốc của Kling lưu file 30 ngày — hãy bấm “Lưu vĩnh viễn về Studio” để giữ bản gốc không giới hạn thời gian.`
                      : `Aggregates and deduplicates all videos & images across all Kling endpoints (Kling 4.0/3.0 Unified, I2V, T2V, ${getKlingEffectsCatalogStats().activeCount} Effects, Omni, Image Gen, Multi-Image, Virtual Try-On). Kling CDN links expire after 30 days — archive items to Studio storage for permanent retention.`}
                  </p>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    disabled={klingLoading || klingDeepScanning}
                    onClick={() => void loadKlingCloudHistory(false)}
                    className="inline-flex items-center gap-1.5 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-3.5 py-2 text-xs font-semibold hover:border-indigo-500/40 disabled:opacity-50"
                  >
                    <RefreshCw
                      className={`h-3.5 w-3.5 ${klingLoading ? "animate-spin" : ""}`}
                    />
                    {locale === "vi" ? "Làm mới nhanh" : "Quick Refresh"}
                  </button>

                  <button
                    type="button"
                    disabled={klingLoading || klingDeepScanning}
                    onClick={() => void loadKlingCloudHistory(true)}
                    className="inline-flex items-center gap-1.5 rounded-xl bg-gradient-to-r from-indigo-600 to-fuchsia-600 px-3.5 py-2 text-xs font-semibold text-white shadow-sm hover:opacity-95 disabled:opacity-50"
                  >
                    {klingDeepScanning ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    ) : (
                      <History className="h-3.5 w-3.5" />
                    )}
                    {locale === "vi"
                      ? "Quét toàn bộ lịch sử sâu (All-Time)"
                      : "All-Time Deep Scan"}
                  </button>

                  {pagedKlingTasks.length > 0 && (
                    <button
                      type="button"
                      disabled={batchArchiving}
                      onClick={() => void handleBatchArchivePage()}
                      className="inline-flex items-center gap-1.5 rounded-xl border border-emerald-500/40 bg-emerald-500/10 px-3.5 py-2 text-xs font-semibold text-emerald-300 hover:bg-emerald-500/20 disabled:opacity-50"
                    >
                      {batchArchiving ? (
                        <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      ) : (
                        <Archive className="h-3.5 w-3.5" />
                      )}
                      {locale === "vi"
                        ? "Lưu tất cả trang này về Studio"
                        : "Archive This Page to Studio"}
                    </button>
                  )}
                </div>
              </div>

              {/* Summary Metrics */}
              {klingSummary && (
                <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                  <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-3">
                    <div className="text-[11px] text-[var(--text-secondary)]">
                      {locale === "vi" ? "Tổng tác vụ Kling" : "Total Kling Tasks"}
                    </div>
                    <div className="mt-1 text-xl font-bold">
                      {klingSummary.totalTasks}
                    </div>
                    <div className="text-[10px] text-[var(--text-secondary)]">
                      {klingSummary.deepScan
                        ? locale === "vi"
                          ? "Chế độ quét sâu toàn thời gian"
                          : "All-time deep scan"
                        : locale === "vi"
                          ? `${klingSummary.sourcesWithData.length} nhóm endpoint có dữ liệu`
                          : `${klingSummary.sourcesWithData.length} active endpoints`}
                    </div>
                  </div>

                  <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-3">
                    <div className="text-[11px] text-[var(--text-secondary)]">
                      {locale === "vi" ? "Tổng Video đã tạo" : "Total Videos"}
                    </div>
                    <div className="mt-1 text-xl font-bold text-indigo-400">
                      {klingSummary.totalVideos}
                    </div>
                    <div className="text-[10px] text-[var(--text-secondary)]">
                      I2V · T2V · Omni · {getKlingEffectsCatalogStats().activeCount} Effects
                    </div>
                  </div>

                  <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-3">
                    <div className="text-[11px] text-[var(--text-secondary)]">
                      {locale === "vi" ? "Tổng Ảnh đã tạo" : "Total Images"}
                    </div>
                    <div className="mt-1 text-xl font-bold text-fuchsia-400">
                      {klingSummary.totalImages}
                    </div>
                    <div className="text-[10px] text-[var(--text-secondary)]">
                      Kling Image · Multi-Ref · Try-On
                    </div>
                  </div>

                  <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-3">
                    <div className="text-[11px] text-[var(--text-secondary)]">
                      {locale === "vi"
                        ? "Hoàn tất / Đang chạy / Lỗi"
                        : "Done / Active / Failed"}
                    </div>
                    <div className="mt-1 text-xl font-bold text-emerald-400">
                      {klingSummary.completedTasks}
                      <span className="mx-1 text-sm text-[var(--text-secondary)]">
                        /
                      </span>
                      <span className="text-base text-amber-400">
                        {klingSummary.processingTasks}
                      </span>
                      <span className="mx-1 text-sm text-[var(--text-secondary)]">
                        /
                      </span>
                      <span className="text-base text-rose-400">
                        {klingSummary.failedTasks}
                      </span>
                    </div>
                    <div className="text-[10px] text-[var(--text-secondary)]">
                      {locale === "vi"
                        ? `Đã kiểm tra ${klingSummary.sourcesQueried} trang API`
                        : `${klingSummary.sourcesQueried} API pages queried`}
                    </div>
                  </div>
                </div>
              )}
            </div>

            {/* Kling Filters */}
            <div className="studio-card grid gap-3 p-4 sm:grid-cols-2 lg:grid-cols-4">
              <select
                value={klingKindFilter}
                onChange={(e) => {
                  setKlingKindFilter(
                    e.target.value as "all" | "video" | "image"
                  );
                  setKlingPage(1);
                }}
                className="studio-input px-3 py-2 text-xs"
              >
                <option value="all">
                  {locale === "vi"
                    ? "Tất cả Ảnh & Video"
                    : "All Videos & Images"}
                </option>
                <option value="video">
                  {locale === "vi" ? "Chỉ Video" : "Videos Only"}
                </option>
                <option value="image">
                  {locale === "vi" ? "Chỉ Ảnh" : "Images Only"}
                </option>
              </select>

              <select
                value={klingStatusFilter}
                onChange={(e) => {
                  setKlingStatusFilter(e.target.value);
                  setKlingPage(1);
                }}
                className="studio-input px-3 py-2 text-xs"
              >
                <option value="all">
                  {locale === "vi" ? "Tất cả trạng thái" : "All statuses"}
                </option>
                <option value="completed">
                  {locale === "vi" ? "Hoàn tất (Completed)" : "Completed"}
                </option>
                <option value="processing">
                  {locale === "vi"
                    ? "Đang xử lý / Hàng đợi"
                    : "Processing / Queued"}
                </option>
                <option value="failed">
                  {locale === "vi" ? "Thất bại (Failed)" : "Failed"}
                </option>
              </select>

              <select
                value={klingSourceFilter}
                onChange={(e) => {
                  setKlingSourceFilter(e.target.value);
                  setKlingPage(1);
                }}
                className="studio-input px-3 py-2 text-xs"
              >
                <option value="all">
                  {locale === "vi"
                    ? "Tất cả nguồn / chế độ Kling"
                    : "All Kling endpoints"}
                </option>
                {availableKlingSources.map(([src, label]) => (
                  <option key={src} value={src}>
                    {label}
                  </option>
                ))}
              </select>

              <div className="relative">
                <Search className="pointer-events-none absolute left-3 top-2.5 h-3.5 w-3.5 text-[var(--text-secondary)]" />
                <input
                  value={klingSearch}
                  onChange={(e) => {
                    setKlingSearch(e.target.value);
                    setKlingPage(1);
                  }}
                  placeholder={
                    locale === "vi"
                      ? "Tìm Task ID, prompt, model, hiệu ứng..."
                      : "Search Task ID, prompt, model, effect..."
                  }
                  className="studio-input w-full pl-8 pr-3 py-2 text-xs"
                />
              </div>
            </div>

            {klingError && (
              <div className="rounded-xl border border-rose-500/40 bg-rose-500/10 p-4 text-xs text-rose-200">
                {klingError}
              </div>
            )}

            {klingLoading || (klingDeepScanning && klingTasks.length === 0) ? (
              <div className="space-y-3">
                {Array.from({ length: 4 }).map((_, i) => (
                  <div key={i} className="studio-card h-44 animate-pulse" />
                ))}
              </div>
            ) : pagedKlingTasks.length === 0 ? (
              <div className="studio-card space-y-2 p-10 text-center text-xs text-[var(--text-secondary)]">
                <p>
                  {locale === "vi"
                    ? "Không tìm thấy ảnh hoặc video Kling nào khớp bộ lọc hiện tại."
                    : "No Kling images or videos matched the current filter."}
                </p>
                {!klingSummary?.deepScan && (
                  <button
                    type="button"
                    onClick={() => void loadKlingCloudHistory(true)}
                    className="mt-2 inline-flex items-center gap-1.5 rounded-xl bg-indigo-600 px-3.5 py-2 text-xs font-semibold text-white"
                  >
                    <History className="h-3.5 w-3.5" />
                    {locale === "vi"
                      ? "Thử Quét toàn bộ lịch sử sâu (All-Time)"
                      : "Try All-Time Deep Scan"}
                  </button>
                )}
              </div>
            ) : (
              <div className="space-y-4">
                {pagedKlingTasks.map((task) => {
                  const statusColor =
                    task.status === "completed"
                      ? "bg-emerald-500/15 text-emerald-300"
                      : task.status === "failed"
                        ? "bg-rose-500/15 text-rose-300"
                        : "bg-amber-500/15 text-amber-300";

                  return (
                    <div key={task.taskId} className="studio-card space-y-3 p-4">
                      {/* Task Header */}
                      <div className="flex flex-wrap items-start justify-between gap-2">
                        <div className="space-y-1">
                          <div className="flex flex-wrap items-center gap-2 text-xs">
                            <span
                              className={`rounded-md px-2 py-0.5 text-[10px] font-bold uppercase ${
                                task.mediaKind === "image"
                                  ? "bg-fuchsia-500/20 text-fuchsia-300"
                                  : "bg-indigo-500/20 text-indigo-300"
                              }`}
                            >
                              {task.mediaKind}
                            </span>

                            <span className="font-semibold">
                              {task.sourceLabel}
                            </span>

                            {task.modelName && (
                              <span className="rounded bg-[var(--bg-elevated)] px-2 py-0.5 font-mono text-[11px]">
                                {task.modelName}
                              </span>
                            )}

                            <span
                              className={`rounded-full px-2 py-0.5 text-[11px] font-semibold ${statusColor}`}
                            >
                              {task.status}
                            </span>

                            {typeof task.durationSeconds === "number" &&
                              task.durationSeconds > 0 && (
                                <span className="rounded bg-indigo-500/10 px-2 py-0.5 font-mono text-[11px] text-indigo-300">
                                  {task.durationSeconds}s
                                </span>
                              )}

                            {task.studioJobId && (
                              <span className="inline-flex items-center gap-1 rounded-full bg-emerald-500/15 px-2 py-0.5 text-[10px] font-semibold text-emerald-300">
                                <CheckCircle2 className="h-3 w-3" />
                                {locale === "vi"
                                  ? "Tạo từ Studio"
                                  : "Created in Studio"}
                              </span>
                            )}
                          </div>

                          {task.prompt && (
                            <p className="line-clamp-2 text-xs text-[var(--text-secondary)]">
                              {task.prompt}
                            </p>
                          )}
                        </div>

                        <div className="flex flex-wrap items-center gap-2 text-[11px] text-[var(--text-secondary)]">
                          <button
                            type="button"
                            onClick={() => {
                              void navigator.clipboard?.writeText(task.taskId);
                              pushToast({
                                kind: "info",
                                title:
                                  locale === "vi"
                                    ? `Đã copy Task ID: ${task.taskId}`
                                    : `Copied Task ID: ${task.taskId}`,
                              });
                            }}
                            className="inline-flex items-center gap-1 rounded-lg border border-[var(--border-subtle)] px-2 py-1 font-mono hover:bg-[var(--bg-elevated)]"
                            title="Copy Kling Task ID"
                          >
                            <Copy className="h-3 w-3" />
                            #{task.taskId.slice(-10)}
                          </button>

                          {task.createdAtMs > 0 && (
                            <span>
                              {new Date(task.createdAt).toLocaleString()}
                            </span>
                          )}
                        </div>
                      </div>

                      {task.status === "failed" && task.statusMessage && (
                        <div className="rounded-lg border border-rose-500/30 bg-rose-500/10 p-2 text-xs text-rose-200">
                          {task.statusMessage}
                        </div>
                      )}

                      {/* Outputs Media Grid */}
                      {task.outputs.length === 0 ? (
                        <div className="rounded-xl border border-dashed border-[var(--border-subtle)] p-4 text-xs text-[var(--text-secondary)]">
                          {task.status === "completed"
                            ? locale === "vi"
                              ? "Tác vụ đã quá 30 ngày lưu trữ trên CDN Kling hoặc không còn URL tải xuống."
                              : "Media URL expired after Kling's 30-day CDN retention window."
                            : locale === "vi"
                              ? "Tác vụ đang xử lý hoặc không tạo ra file đầu ra."
                              : "Task is still processing or produced no media output."}
                        </div>
                      ) : (
                        <div
                          className={`grid gap-3 ${
                            task.outputs.length === 1
                              ? "grid-cols-1 sm:grid-cols-2 lg:grid-cols-3"
                              : "grid-cols-1 sm:grid-cols-2 lg:grid-cols-3"
                          }`}
                        >
                          {task.outputs.map((out) => {
                            const mediaSrc = out.savedSignedUrl || out.proxyUrl;
                            const defaultImportKey = `${task.taskId}:${out.index}:default`;
                            const isImporting = Boolean(
                              importingKeys[defaultImportKey]
                            );

                            return (
                              <div
                                key={`${task.taskId}-${out.id}-${out.index}`}
                                className="flex flex-col justify-between rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-2.5 text-xs"
                              >
                                <div>
                                  {out.type === "video" ? (
                                    <video
                                      src={mediaSrc}
                                      controls
                                      playsInline
                                      preload="metadata"
                                      className="aspect-video w-full rounded-lg bg-black object-contain"
                                    />
                                  ) : (
                                    <img
                                      src={mediaSrc}
                                      alt={`Kling ${task.taskId}`}
                                      loading="lazy"
                                      className="aspect-[3/4] max-h-80 w-full rounded-lg bg-black/30 object-contain"
                                    />
                                  )}
                                </div>

                                <div className="mt-2.5 space-y-1.5">
                                  <div className="flex flex-wrap items-center justify-between gap-1.5">
                                    <a
                                      href={out.downloadUrl}
                                      className="inline-flex items-center gap-1 rounded-lg border border-[var(--border-subtle)] px-2.5 py-1 text-[11px] font-medium hover:bg-[var(--bg-surface)]"
                                    >
                                      <Download className="h-3 w-3" />
                                      {locale === "vi" ? "Tải về" : "Download"}
                                    </a>

                                    {out.savedAssetId ? (
                                      <span className="inline-flex items-center gap-1 rounded-lg bg-emerald-500/15 px-2.5 py-1 text-[11px] font-semibold text-emerald-300">
                                        <CheckCircle2 className="h-3 w-3" />
                                        {locale === "vi"
                                          ? "Đã lưu Studio"
                                          : "Saved in Studio"}
                                      </span>
                                    ) : (
                                      <button
                                        type="button"
                                        disabled={isImporting}
                                        onClick={() =>
                                          void importKlingOutputToStudio(
                                            task,
                                            out
                                          )
                                        }
                                        className="inline-flex items-center gap-1 rounded-lg bg-indigo-600 px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-indigo-500 disabled:opacity-50"
                                      >
                                        {isImporting ? (
                                          <Loader2 className="h-3 w-3 animate-spin" />
                                        ) : (
                                          <Archive className="h-3 w-3" />
                                        )}
                                        {locale === "vi"
                                          ? "Lưu vĩnh viễn về Studio"
                                          : "Save to Studio"}
                                      </button>
                                    )}
                                  </div>

                                  {out.type === "image" && (
                                    <div className="flex flex-wrap gap-1 pt-1 border-t border-[var(--border-subtle)]">
                                      <button
                                        type="button"
                                        onClick={() =>
                                          void handleUseKlingImageAs(
                                            task,
                                            out,
                                            "face"
                                          )
                                        }
                                        className="inline-flex items-center gap-1 rounded-md border border-[var(--border-subtle)] px-2 py-1 text-[10px] hover:bg-[var(--bg-surface)]"
                                      >
                                        <UserCheck className="h-3 w-3 text-indigo-400" />
                                        {locale === "vi"
                                          ? "Khuôn mặt 1:1"
                                          : "1:1 Face"}
                                      </button>

                                      <button
                                        type="button"
                                        onClick={() =>
                                          void handleUseKlingImageAs(
                                            task,
                                            out,
                                            "outfit"
                                          )
                                        }
                                        className="inline-flex items-center gap-1 rounded-md border border-[var(--border-subtle)] px-2 py-1 text-[10px] hover:bg-[var(--bg-surface)]"
                                      >
                                        <Shirt className="h-3 w-3 text-fuchsia-400" />
                                        {locale === "vi"
                                          ? "Trang phục 1:1"
                                          : "1:1 Outfit"}
                                      </button>

                                      <button
                                        type="button"
                                        onClick={() =>
                                          void handleUseKlingImageAs(
                                            task,
                                            out,
                                            "video_frame"
                                          )
                                        }
                                        className="inline-flex items-center gap-1 rounded-md bg-indigo-600/20 px-2 py-1 text-[10px] font-semibold text-indigo-300 hover:bg-indigo-600/30"
                                      >
                                        <Video className="h-3 w-3" />
                                        {locale === "vi"
                                          ? "Tạo Video"
                                          : "Make Video"}
                                      </button>
                                    </div>
                                  )}
                                </div>
                              </div>
                            );
                          })}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            )}

            {/* Kling Cloud Pagination */}
            <div className="flex items-center justify-between text-xs">
              <span className="text-[var(--text-secondary)]">
                {filteredKlingTasks.length}{" "}
                {locale === "vi" ? "tác vụ Kling" : "Kling tasks"} ·{" "}
                {Math.min(klingPage, totalKlingPages)}/{totalKlingPages}
              </span>
              <div className="flex gap-2">
                <button
                  type="button"
                  disabled={klingPage <= 1}
                  onClick={() => setKlingPage((p) => Math.max(1, p - 1))}
                  className="inline-flex items-center gap-1 rounded-lg border border-[var(--border-subtle)] px-3 py-1.5 disabled:opacity-40"
                >
                  <ChevronLeft className="h-3.5 w-3.5" />
                  {t.common.prev}
                </button>
                <button
                  type="button"
                  disabled={klingPage >= totalKlingPages}
                  onClick={() =>
                    setKlingPage((p) => Math.min(totalKlingPages, p + 1))
                  }
                  className="inline-flex items-center gap-1 rounded-lg border border-[var(--border-subtle)] px-3 py-1.5 disabled:opacity-40"
                >
                  {t.common.next}
                  <ChevronRight className="h-3.5 w-3.5" />
                </button>
              </div>
            </div>
          </div>
        )}
      </div>

      {/* Full-Resolution 1:1 Actual-Pixel Zoom Lightbox for History Images */}
      {historyZoomItem && (
        <div
          className="fixed inset-0 z-50 flex flex-col bg-black/92 backdrop-blur-sm"
          onClick={() => setHistoryZoomItem(null)}
        >
          <div
            className="flex flex-wrap items-center justify-between gap-2 border-b border-white/15 bg-black/70 px-4 py-2.5 text-xs text-white"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex flex-wrap items-center gap-2">
              <span className="font-bold">{historyZoomItem.label}</span>
              {historyZoomItem.width && historyZoomItem.height && (
                <span className="rounded-md bg-emerald-500/20 px-2 py-0.5 font-mono text-[11px] font-bold text-emerald-300">
                  {historyZoomItem.width}×{historyZoomItem.height}px
                </span>
              )}
              {historyZoomItem.mimeType && (
                <span className="rounded-md bg-white/10 px-2 py-0.5 font-mono text-[10px] uppercase text-slate-300">
                  {historyZoomItem.mimeType.replace("image/", "")}
                </span>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => setHistoryZoomActualPixels((v) => !v)}
                className={`inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-bold transition ${
                  historyZoomActualPixels
                    ? "border-emerald-400 bg-emerald-600 text-white"
                    : "border-white/20 bg-white/10 text-white hover:bg-white/20"
                }`}
              >
                {historyZoomActualPixels ? (
                  <Maximize2 className="h-3.5 w-3.5" />
                ) : (
                  <ZoomIn className="h-3.5 w-3.5" />
                )}
                {historyZoomActualPixels
                  ? locale === "vi"
                    ? "Đang xem Pixel gốc 1:1 (100%) — Bấm để vừa khung"
                    : "Viewing 1:1 Actual Pixels (100%) — Fit Screen"
                  : locale === "vi"
                    ? "Phóng đại Pixel gốc 1:1 (100%)"
                    : "Zoom 1:1 Actual Pixels (100%)"}
              </button>

              <a
                href={buildDownloadHref(historyZoomItem.url)}
                download={`studio-hd.${
                  historyZoomItem.mimeType === "image/jpeg" ? "jpg" : "png"
                }`}
                className="inline-flex items-center gap-1.5 rounded-lg bg-indigo-600 px-3 py-1.5 text-xs font-bold text-white hover:bg-indigo-500"
              >
                <Download className="h-3.5 w-3.5" />
                {locale === "vi" ? "Tải file gốc không nén" : "Download Original"}
              </a>

              <button
                type="button"
                onClick={() => setHistoryZoomItem(null)}
                className="inline-flex items-center gap-1 rounded-lg border border-white/20 bg-white/10 px-2.5 py-1.5 text-xs font-semibold text-white hover:bg-rose-600"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
          </div>

          <div
            className="flex flex-1 items-start justify-center overflow-auto p-4"
            onClick={() => setHistoryZoomItem(null)}
          >
            <img
              src={historyZoomItem.url}
              alt={historyZoomItem.label}
              onClick={(e) => {
                e.stopPropagation();
                setHistoryZoomActualPixels((v) => !v);
              }}
              style={
                historyZoomActualPixels && historyZoomItem.width
                  ? {
                      width: `${historyZoomItem.width}px`,
                      maxWidth: "none",
                      height: "auto",
                    }
                  : undefined
              }
              className={
                historyZoomActualPixels
                  ? "cursor-zoom-out rounded shadow-2xl"
                  : "max-h-[86vh] max-w-[94vw] cursor-zoom-in rounded object-contain shadow-2xl"
              }
            />
          </div>
        </div>
      )}
    </StudioShell>
  );
}
