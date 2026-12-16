"use client";

import React, { useCallback, useEffect, useMemo, useState } from "react";
import {
  AlertTriangle,
  Check,
  Crop,
  Film,
  Layers,
  Loader2,
  Plus,
  Search,
  Sparkles,
  Trash2,
  Upload,
  Wand2,
  XCircle,
} from "lucide-react";
import { StudioShell } from "@/components/layout/StudioShell";
import { useStudio } from "@/components/providers/StudioProvider";
import { AspectRatioSelector } from "@/components/studio/AspectRatioSelector";
import { BatchConfirmDialog } from "@/components/studio/BatchConfirmDialog";
import { SmartCropPadModal } from "@/components/studio/SmartCropPadModal";
import {
  StoryreelPlayer,
  type MergedFullVideoItem,
} from "@/components/studio/StoryreelPlayer";
import {
  getKlingEffectTemplate,
  KLING_EFFECT_CATEGORIES,
  KLING_EFFECT_TEMPLATES,
  type KlingEffectCategory,
} from "@/lib/capabilities/kling-effects";
import {
  clampTotalVideoDuration,
  estimateVideoJobCostUsd,
  getVideoModelCapability,
  planVideoSequenceSegments,
  QUICK_VIDEO_DURATION_PRESETS,
  VIDEO_MODEL_CAPABILITIES,
  type VideoAspectRatio,
  type VideoDuration,
  type VideoMode,
  type VideoResolution,
} from "@/lib/capabilities/matrix";
import { readApiJson, uploadStudioAsset } from "@/lib/client/upload-asset";

interface AssetChoice {
  id: string;
  label: string;
  mimeType?: string;
  signedUrl: string;
  width: number | null;
  height: number | null;
  metadata?: { aspectRatioLabel?: string | null };
}

interface VideoJobStatus {
  job: {
    id: string;
    status: string;
    progressPct: number;
    model: string;
    aspectRatio: string;
    requestedResolution: string;
    errorMessage: string | null;
    estimatedCostUsd: number | null;
    options?: {
      itemPlans?: Array<{ label?: string; durationSeconds?: number }>;
    };
  };
  items: Array<{
    id: string;
    itemIndex: number;
    status: string;
    signedUrl: string | null;
    errorMessage: string | null;
    durationSeconds: number | null;
  }>;
  mergedVideos?: MergedFullVideoItem[];
}

export default function VideoStudioPage() {
  const { locale, user, t, draft, updateDraft, pushToast } = useStudio();

  const [mode, setMode] = useState<VideoMode>("image2video");
  const [model, setModel] = useState("kling-4.0");
  const [aspectRatio, setAspectRatio] = useState<VideoAspectRatio>(
    (draft.videoAspectRatio as VideoAspectRatio) || "9:16"
  );
  const [resolution, setResolution] = useState<VideoResolution>("1080p");
  const [dynamicRange, setDynamicRange] = useState<"sdr" | "hdr">("sdr");
  const [durationSeconds, setDurationSeconds] = useState<VideoDuration>(() =>
    clampTotalVideoDuration(draft.videoDurationSeconds || 10, "kling-4.0")
  );
  const [outputCount, setOutputCount] = useState(1);

  const [prompt, setPrompt] = useState(
    draft.videoPrompt ||
      "Smooth commercial camera push-in, natural subtle smile and posture shift, warm studio lighting, crisp fabric drape."
  );
  const [negativePrompt, setNegativePrompt] = useState(
    draft.videoNegativePrompt ||
      "blurry face, warped hands, distorted brand logo, flicker"
  );
  const [nativeAudio, setNativeAudio] = useState(true);
  const [multiShot, setMultiShot] = useState(false);
  const [cameraControl, setCameraControl] = useState(
    draft.videoCameraControl || "push_in"
  );
  const [modelMotion, setModelMotion] = useState(
    "Subtle natural breathing and gentle turn"
  );
  const [expression, setExpression] = useState(
    "Confident warm editorial smile"
  );
  const [productInteraction, setProductInteraction] = useState(
    "Hold product steadily toward camera lens"
  );
  const [motionSpeed, setMotionSpeed] = useState<"slow" | "normal" | "dynamic">(
    "normal"
  );
  const [filmingStyle, setFilmingStyle] = useState("Commercial cinema 24fps");
  const [audioPrompt, setAudioPrompt] = useState("");

  // Frames & Omni references
  const [firstFrameId, setFirstFrameId] = useState(
    draft.videoFirstFrameAssetId || ""
  );
  const [middleFrameIds, setMiddleFrameIds] = useState<string[]>([]);
  const [lastFrameId, setLastFrameId] = useState("");
  const [secondEffectImageId, setSecondEffectImageId] = useState("");
  const [useStudioOmniRefs, setUseStudioOmniRefs] = useState(true);
  const [availableFrames, setAvailableFrames] = useState<AssetChoice[]>([]);

  // Kling 228 Effect Templates Catalog & Combo Builder
  const [selectedEffects, setSelectedEffects] = useState<string[]>([
    "studio_look",
  ]);
  const [combineEffectsWithModel, setCombineEffectsWithModel] = useState(false);
  const [effectCategory, setEffectCategory] = useState<
    KlingEffectCategory | "all"
  >("ecommerce_fashion");
  const [effectSearch, setEffectSearch] = useState("");
  const [effectDualFilter, setEffectDualFilter] = useState<
    "all" | "single" | "dual"
  >("all");

  const [cropModalOpen, setCropModalOpen] = useState(false);
  const [showConfirm, setShowConfirm] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [activeJob, setActiveJob] = useState<VideoJobStatus | null>(null);

  const cap = getVideoModelCapability(model);

  const loadFrames = useCallback(async () => {
    const [genRes, upRes, cropRes] = await Promise.all([
      fetch("/api/uploads?kind=generated_image").then((r) =>
        r.ok ? r.json() : { items: [] }
      ),
      fetch("/api/uploads?kind=model").then((r) =>
        r.ok ? r.json() : { items: [] }
      ),
      fetch("/api/uploads?kind=cropped_frame").then((r) =>
        r.ok ? r.json() : { items: [] }
      ),
    ]);
    const list: AssetChoice[] = [
      ...(cropRes.items ?? []),
      ...(genRes.items ?? []),
      ...(upRes.items ?? []),
    ];
    setAvailableFrames(list);
    if (!firstFrameId && list.length > 0) {
      setFirstFrameId(list[0].id);
    }
  }, [firstFrameId]);

  useEffect(() => {
    if (user) void loadFrames();
  }, [user, loadFrames]);

  useEffect(() => {
    if (mode !== "effects" && !cap.supportedModes.includes(mode)) {
      setMode(cap.supportedModes[0]);
    }
    if (!cap.supportedAspectRatios.includes(aspectRatio)) {
      setAspectRatio(cap.supportedAspectRatios[0]);
    }
    if (!cap.supportedResolutions.includes(resolution)) {
      setResolution(
        cap.supportedResolutions[cap.supportedResolutions.length - 1]
      );
    }
    if (
      !cap.supportsHdr ||
      (resolution !== "1080p" && resolution !== "4k")
    ) {
      if (dynamicRange === "hdr") setDynamicRange("sdr");
    }
    if (
      durationSeconds < cap.minSinglePassDuration ||
      durationSeconds > cap.maxTotalDuration
    ) {
      setDurationSeconds(clampTotalVideoDuration(durationSeconds, model));
    }
    if (!cap.supportsNativeAudio && nativeAudio) setNativeAudio(false);
    if (!cap.supportsMultiShot && multiShot) setMultiShot(false);
    if (!cap.supportsTailFrame && lastFrameId) setLastFrameId("");
    if (!cap.supportsMiddleFrames && middleFrameIds.length > 0) {
      setMiddleFrameIds([]);
    }
  }, [
    cap,
    model,
    mode,
    aspectRatio,
    resolution,
    dynamicRange,
    durationSeconds,
    nativeAudio,
    multiShot,
    lastFrameId,
    middleFrameIds.length,
  ]);

  const filteredTemplates = useMemo(() => {
    const q = effectSearch.trim().toLowerCase();
    return KLING_EFFECT_TEMPLATES.filter((tpl) => {
      if (effectCategory !== "all" && tpl.category !== effectCategory) {
        return false;
      }
      if (effectDualFilter !== "all" && tpl.inputType !== effectDualFilter) {
        return false;
      }
      if (
        q &&
        !tpl.title.toLowerCase().includes(q) &&
        !tpl.scene.toLowerCase().includes(q)
      ) {
        return false;
      }
      return true;
    });
  }, [effectCategory, effectSearch, effectDualFilter]);

  const activeStudioOmniRefs = useMemo(() => {
    const refs: Array<{ ref: string; roleLabel: string; previewLabel: string }> =
      [];
    if (draft.faceRef?.ref) {
      refs.push({
        ref: draft.faceRef.ref,
        roleLabel: "character facial identity and hair",
        previewLabel: `Face: ${draft.faceRef.label}`,
      });
    } else if (draft.modelRef?.ref) {
      refs.push({
        ref: draft.modelRef.ref,
        roleLabel: "model styling and identity",
        previewLabel: `Model: ${draft.modelRef.label}`,
      });
    }
    for (const o of draft.outfitRefs.slice(0, 3)) {
      refs.push({
        ref: o.ref,
        roleLabel: "garment design, fabric, and color",
        previewLabel: `Outfit: ${o.label}`,
      });
    }
    if (draft.productRef?.ref) {
      refs.push({
        ref: draft.productRef.ref,
        roleLabel: `exact product packaging and brand logo (${draft.productName || "product"})`,
        previewLabel: `Product: ${draft.productName || draft.productRef.label}`,
      });
    }
    return refs;
  }, [draft]);

  const plannedSegments = useMemo(() => {
    return planVideoSequenceSegments({
      model,
      mode,
      totalDurationSeconds: durationSeconds,
      effectScenes: selectedEffects,
      combineEffectsWithModel: mode !== "effects" && combineEffectsWithModel,
    });
  }, [
    model,
    mode,
    durationSeconds,
    selectedEffects,
    combineEffectsWithModel,
  ]);

  const plannedTotalSeconds = useMemo(
    () => plannedSegments.reduce((s, seg) => s + seg.durationSeconds, 0),
    [plannedSegments]
  );

  const hasDualEffectSelected = useMemo(
    () =>
      (mode === "effects" || combineEffectsWithModel) &&
      selectedEffects.some(
        (s) => getKlingEffectTemplate(s)?.inputType === "dual"
      ),
    [mode, combineEffectsWithModel, selectedEffects]
  );

  const selectedFirstFrame = availableFrames.find((f) => f.id === firstFrameId);
  const firstFrameRatio = selectedFirstFrame?.metadata?.aspectRatioLabel;
  const ratioMismatch =
    mode === "image2video" &&
    Boolean(selectedFirstFrame) &&
    Boolean(firstFrameRatio) &&
    firstFrameRatio !== aspectRatio;

  const pollJob = useCallback(async (jobId: string) => {
    const res = await fetch(`/api/jobs/${jobId}`, { cache: "no-store" });
    if (!res.ok) return;
    const data = await res.json();
    setActiveJob(data);
  }, []);

  useEffect(() => {
    if (!activeJob) return;
    if (["completed", "failed", "cancelled"].includes(activeJob.job.status)) {
      return;
    }
    const timer = setInterval(() => {
      void pollJob(activeJob.job.id);
    }, 5000);
    return () => clearInterval(timer);
  }, [activeJob, pollJob]);

  async function handleUploadFrame(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const asset = await uploadStudioAsset({
        file,
        kind: "model",
        label: file.name,
        locale,
      });
      setFirstFrameId(asset.id);
      await loadFrames();
      pushToast({
        kind: "success",
        title:
          locale === "vi" ? "Đã tải ảnh khung hình" : "Frame image uploaded",
        description: asset.label,
      });
    } catch (err) {
      pushToast({
        kind: "error",
        title: locale === "vi" ? "Lỗi tải lên" : "Upload failed",
        description: err instanceof Error ? err.message : "Upload failed",
      });
    } finally {
      e.target.value = "";
    }
  }

  async function handleCroppedFrameUpload(
    blob: Blob,
    width: number,
    height: number
  ) {
    try {
      const ext = blob.type === "image/png" ? "png" : "jpg";
      const file = new File(
        [blob],
        `cropped-${aspectRatio.replace(":", "x")}.${ext}`,
        { type: blob.type || "image/jpeg" }
      );
      const asset = await uploadStudioAsset({
        file,
        kind: "cropped_frame",
        label: `Prepared ${aspectRatio} (${width}x${height})`,
        locale,
      });
      setFirstFrameId(asset.id);
      updateDraft({
        videoFirstFrameAssetId: asset.id,
        videoFirstFrameUrl: asset.signedUrl,
      });
      await loadFrames();
      setCropModalOpen(false);
      pushToast({
        kind: "success",
        title:
          locale === "vi"
            ? "Đã chuẩn hóa First Frame"
            : "First Frame prepared",
      });
    } catch (err) {
      pushToast({
        kind: "error",
        title: locale === "vi" ? "Lỗi tải lên" : "Upload failed",
        description: err instanceof Error ? err.message : "Upload failed",
      });
    }
  }

  async function ensureKlingCompatibleFrameId(
    assetId: string | undefined
  ): Promise<string | undefined> {
    if (!assetId) return undefined;
    const found = availableFrames.find((f) => f.id === assetId);
    if (!found || !found.mimeType || found.mimeType !== "image/webp") {
      return assetId;
    }

    const res = await fetch(found.signedUrl);
    if (!res.ok) return assetId;
    const rawBlob = await res.blob();
    const file = new File([rawBlob], `${found.label || "frame"}.webp`, {
      type: "image/webp",
    });
    const uploaded = await uploadStudioAsset({
      file,
      kind: "cropped_frame",
      label: `${found.label} (JPG)`,
      locale,
    });
    return uploaded.id;
  }

  function toggleEffectTemplate(scene: string) {
    setSelectedEffects((prev) => {
      if (prev.includes(scene)) {
        return prev.length > 1 ? prev.filter((s) => s !== scene) : prev;
      }
      if (prev.length >= 12) return prev;
      return [...prev, scene];
    });
  }

  async function submitVideoJob() {
    setSubmitting(true);
    try {
      const needsFirstFrame =
        mode === "image2video" ||
        mode === "effects" ||
        combineEffectsWithModel ||
        (mode === "omni" && Boolean(firstFrameId));

      const resolvedFirstFrameId = needsFirstFrame
        ? await ensureKlingCompatibleFrameId(firstFrameId)
        : undefined;
      const resolvedLastFrameId =
        mode !== "text2video" && lastFrameId
          ? await ensureKlingCompatibleFrameId(lastFrameId)
          : undefined;
      const resolvedSecondImgId =
        hasDualEffectSelected && secondEffectImageId
          ? await ensureKlingCompatibleFrameId(secondEffectImageId)
          : undefined;
      const resolvedMiddleIds: string[] = [];
      if (cap.supportsMiddleFrames && middleFrameIds.length > 0) {
        for (const mid of middleFrameIds) {
          const okId = await ensureKlingCompatibleFrameId(mid);
          if (okId) resolvedMiddleIds.push(okId);
        }
      }

      const omniRefsPayload =
        mode === "omni" && useStudioOmniRefs
          ? activeStudioOmniRefs.map((r) => ({
              ref: r.ref,
              roleLabel: r.roleLabel,
            }))
          : undefined;

      const res = await fetch("/api/jobs/video", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          mode,
          model,
          prompt,
          negativePrompt,
          firstFrameAssetId: resolvedFirstFrameId,
          middleFrameAssetIds:
            resolvedMiddleIds.length > 0 ? resolvedMiddleIds : undefined,
          lastFrameAssetId: resolvedLastFrameId,
          secondImageAssetId: resolvedSecondImgId,
          omniReferRefs:
            omniRefsPayload && omniRefsPayload.length > 0
              ? omniRefsPayload
              : undefined,
          effectScenes:
            mode === "effects" || combineEffectsWithModel
              ? selectedEffects
              : undefined,
          combineEffectsWithModel:
            mode !== "effects" && combineEffectsWithModel,
          aspectRatio,
          resolution,
          dynamicRange,
          durationSeconds: plannedTotalSeconds,
          outputCount,
          nativeAudio,
          multiShot,
          cameraControl: cap.supportsCameraControl ? cameraControl : undefined,
          motionSpeed,
          audioPrompt,
          modelMotion,
          expression,
          productInteraction,
          filmingStyle,
        }),
      });
      const parsedRes = await readApiJson<{
        job: VideoJobStatus["job"];
        items?: VideoJobStatus["items"];
        mergedVideos?: MergedFullVideoItem[];
      }>(res, locale);
      if (!parsedRes.ok || !parsedRes.data) {
        throw new Error(parsedRes.errorMessage || "Kling submission rejected");
      }
      const data = parsedRes.data;
      setActiveJob({
        job: data.job,
        items: data.items ?? [],
        mergedVideos: data.mergedVideos ?? [],
      });
      pushToast({
        kind: "success",
        title:
          locale === "vi"
            ? "Đã khởi tạo chuỗi Video Kling"
            : "Kling video sequence submitted",
        description: `${plannedSegments.length} segment(s) · ${plannedTotalSeconds}s`,
      });
    } catch (err) {
      pushToast({
        kind: "error",
        title: locale === "vi" ? "Lỗi tạo video" : "Video error",
        description: err instanceof Error ? err.message : "Failed",
      });
    } finally {
      setSubmitting(false);
    }
  }

  async function handleCancelJob() {
    if (!activeJob) return;
    const res = await fetch(`/api/jobs/${activeJob.job.id}/cancel`, {
      method: "POST",
    });
    if (res.ok) {
      await pollJob(activeJob.job.id);
    }
  }

  const estCost = estimateVideoJobCostUsd(
    model,
    resolution,
    plannedTotalSeconds,
    outputCount
  );

  const storyreelItems = useMemo(() => {
    if (!activeJob) return [];
    const itemPlans = activeJob.job.options?.itemPlans ?? [];
    return activeJob.items.map((it) => ({
      ...it,
      label: itemPlans[it.itemIndex]?.label,
    }));
  }, [activeJob]);

  const rightPreview = (
    <div className="space-y-4">
      <h3 className="text-sm font-bold">{t.common.preview}</h3>
      {!activeJob ? (
        <div className="rounded-xl border border-dashed border-[var(--border-subtle)] p-6 text-center text-xs text-[var(--text-secondary)]">
          <Film className="mx-auto mb-2 h-6 w-6 text-indigo-400" />
          {locale === "vi"
            ? "Trình phát Storyreel liền mạch (tới 60s), tiến độ từng phân cảnh Kling và nút ghép tải video hoàn chỉnh sẽ hiển thị tại đây."
            : "Continuous 60s Storyreel player, Kling segment progress, and merged video download will appear here."}
        </div>
      ) : (
        <div className="space-y-3">
          <div className="rounded-xl bg-[var(--bg-elevated)] p-3 text-xs">
            <div className="flex items-center justify-between font-semibold">
              <span>
                {t.jobs.statuses[
                  activeJob.job.status as keyof typeof t.jobs.statuses
                ] ?? activeJob.job.status}
              </span>
              <span>{activeJob.job.progressPct}%</span>
            </div>
            <div className="mt-2 h-1.5 w-full overflow-hidden rounded-full bg-black/40">
              <div
                className="h-full bg-indigo-500 transition-all"
                style={{ width: `${activeJob.job.progressPct}%` }}
              />
            </div>
            {!["completed", "failed", "cancelled"].includes(
              activeJob.job.status
            ) && (
              <button
                type="button"
                onClick={handleCancelJob}
                className="mt-2.5 inline-flex items-center gap-1 text-[11px] text-rose-400 hover:underline"
              >
                <XCircle className="h-3.5 w-3.5" />
                {t.common.cancel}
              </button>
            )}
          </div>

          {activeJob.job.errorMessage && (
            <div className="rounded-xl border border-rose-500/30 bg-rose-500/10 p-3 text-xs text-rose-200">
              {activeJob.job.errorMessage}
            </div>
          )}

          <StoryreelPlayer
            items={storyreelItems}
            mergedVideos={activeJob.mergedVideos}
            locale={locale}
            downloadLabel={t.common.download}
          />
        </div>
      )}
    </div>
  );

  return (
    <StudioShell rightPanel={rightPreview}>
      <div className="space-y-6">
        <div>
          <h1 className="text-2xl font-bold">{t.videoStudio.title}</h1>
          <p className="mt-1 text-sm text-[var(--text-secondary)]">
            {locale === "vi"
              ? "Tích hợp toàn bộ 9 Model Kling (4.5 Preview 45s, 4.0 30s 4K HDR, Omni đa tham chiếu, 3.0, O1, 2.6) kết hợp 228 Mẫu Hiệu Ứng Kling và chuỗi video dài tới 60 giây."
              : "Combines all 9 Kling Video Models (4.5 Preview 45s, 4.0 30s 4K HDR, Omni multi-reference, 3.0, O1, 2.6) with 228 official Kling Effect Templates and sequences up to 60s."}
          </p>
        </div>

        {/* Mode & Model Selector */}
        <div className="studio-card space-y-4 p-5">
          <div className="grid gap-4 lg:grid-cols-2">
            <div>
              <label className="mb-1.5 block text-xs font-semibold">
                {locale === "vi"
                  ? "Chế độ & Cơ chế kết hợp Kling"
                  : "Kling Generation Mode"}
              </label>
              <div className="grid grid-cols-2 gap-2">
                {(
                  [
                    {
                      id: "image2video",
                      labelVi: "Image-to-Video (Keyframes)",
                      labelEn: "Image-to-Video (Keyframes)",
                    },
                    {
                      id: "omni",
                      labelVi: "Omni Đa Tham Chiếu",
                      labelEn: "Omni Multi-Reference",
                    },
                    {
                      id: "effects",
                      labelVi: "228 Mẫu Hiệu Ứng Kling",
                      labelEn: "228 Kling Effect Templates",
                    },
                    {
                      id: "text2video",
                      labelVi: "Text-to-Video",
                      labelEn: "Text-to-Video",
                    },
                  ] as const
                ).map((item) => {
                  const supported =
                    item.id === "effects" ||
                    cap.supportedModes.includes(item.id);
                  return (
                    <button
                      key={item.id}
                      type="button"
                      disabled={!supported}
                      onClick={() => supported && setMode(item.id)}
                      className={`rounded-xl border px-3 py-2 text-left text-xs font-semibold transition ${
                        !supported
                          ? "cursor-not-allowed opacity-35"
                          : mode === item.id
                            ? "border-indigo-500 bg-indigo-500/20 text-indigo-300"
                            : "border-[var(--border-subtle)] bg-[var(--bg-elevated)] hover:border-indigo-500/40"
                      }`}
                    >
                      {locale === "vi" ? item.labelVi : item.labelEn}
                    </button>
                  );
                })}
              </div>
            </div>

            <div>
              <label className="mb-1.5 block text-xs font-semibold">
                {locale === "vi"
                  ? "Model Kling AI (Tất cả phiên bản chính thức)"
                  : "Kling AI Model (All Official Versions)"}
              </label>
              <select
                value={model}
                onChange={(e) => setModel(e.target.value)}
                className="studio-input w-full px-3 py-2 text-xs"
              >
                {Object.values(VIDEO_MODEL_CAPABILITIES).map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.displayName}
                  </option>
                ))}
              </select>
              <p className="mt-1.5 text-[11px] text-[var(--text-secondary)]">
                {locale === "vi" ? cap.notesVi : cap.notesEn}
              </p>
            </div>
          </div>

          {mode !== "effects" && (
            <label className="flex flex-wrap items-center gap-2 rounded-xl border border-fuchsia-500/30 bg-fuchsia-500/10 px-3.5 py-2.5 text-xs font-semibold text-fuchsia-200">
              <input
                type="checkbox"
                checked={combineEffectsWithModel}
                onChange={(e) => setCombineEffectsWithModel(e.target.checked)}
              />
              <Wand2 className="h-4 w-4 text-fuchsia-400" />
              <span>
                {locale === "vi"
                  ? "Kết hợp Mẫu Hiệu Ứng Kling (Intro / Chuyển cảnh) + Video AI nối tiếp trong cùng chuỗi tới 60 giây"
                  : "Combine Kling Effect Templates (Intro / Transitions) + Extended AI Video Acts in one 60s sequence"}
              </span>
            </label>
          )}
        </div>

        {/* 228 Official Kling Effect Templates Browser (shown in Effects mode or Hybrid Combo mode) */}
        {(mode === "effects" || combineEffectsWithModel) && (
          <div className="studio-card space-y-4 p-5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h2 className="flex items-center gap-2 text-sm font-bold">
                  <Sparkles className="h-4 w-4 text-fuchsia-400" />
                  {locale === "vi"
                    ? `Trung tâm 228 Mẫu Hiệu Ứng Kling (Đã chọn ${selectedEffects.length} mẫu · ${selectedEffects.length * 5}s)`
                    : `Kling 228 Video Effect Templates (${selectedEffects.length} selected · ${selectedEffects.length * 5}s)`}
                </h2>
                <p className="text-xs text-[var(--text-secondary)]">
                  {locale === "vi"
                    ? "Chọn 1 hoặc kết hợp nhiều mẫu hiệu ứng liên tiếp (tối đa 12 mẫu = 60 giây). Hỗ trợ cả hiệu ứng 1 ảnh và hiệu ứng ghép đôi 2 ảnh."
                    : "Select 1 or stack up to 12 effect templates sequentially (up to 60s). Supports both single-image and dual-image composite templates."}
                </p>
              </div>
              <div className="flex items-center gap-2">
                <div className="relative">
                  <Search className="pointer-events-none absolute top-2.5 left-2.5 h-3.5 w-3.5 text-[var(--text-secondary)]" />
                  <input
                    value={effectSearch}
                    onChange={(e) => setEffectSearch(e.target.value)}
                    placeholder={
                      locale === "vi"
                        ? "Tìm mẫu (vd: studio_look, ootd...)"
                        : "Search 228 templates..."
                    }
                    className="studio-input py-1.5 pr-3 pl-8 text-xs"
                  />
                </div>
                <select
                  value={effectDualFilter}
                  onChange={(e) =>
                    setEffectDualFilter(
                      e.target.value as "all" | "single" | "dual"
                    )
                  }
                  className="studio-input px-2.5 py-1.5 text-xs"
                >
                  <option value="all">
                    {locale === "vi" ? "Tất cả (228)" : "All (228)"}
                  </option>
                  <option value="single">
                    {locale === "vi" ? "1 Ảnh (213)" : "Single Image (213)"}
                  </option>
                  <option value="dual">
                    {locale === "vi"
                      ? "2 Ảnh Ghép Đôi (15)"
                      : "Dual Composite (15)"}
                  </option>
                </select>
              </div>
            </div>

            {/* Selected Effect Queue Pills */}
            {selectedEffects.length > 0 && (
              <div className="flex flex-wrap items-center gap-1.5 rounded-xl bg-[var(--bg-elevated)] p-2.5">
                <span className="mr-1 text-[11px] font-bold text-fuchsia-300">
                  {locale === "vi" ? "Chuỗi hiệu ứng:" : "Effect Queue:"}
                </span>
                {selectedEffects.map((scene, idx) => {
                  const tpl = getKlingEffectTemplate(scene);
                  return (
                    <span
                      key={`${scene}-${idx}`}
                      className="inline-flex items-center gap-1.5 rounded-lg border border-fuchsia-500/40 bg-fuchsia-500/15 px-2.5 py-1 text-xs font-medium"
                    >
                      <span>
                        #{idx + 1} {tpl?.title ?? scene}
                        {tpl?.inputType === "dual" ? " (2 Ảnh)" : ""}
                      </span>
                      {selectedEffects.length > 1 && (
                        <button
                          type="button"
                          onClick={() =>
                            setSelectedEffects((prev) =>
                              prev.filter((_, i) => i !== idx)
                            )
                          }
                          className="text-rose-300 hover:text-rose-200"
                        >
                          <Trash2 className="h-3 w-3" />
                        </button>
                      )}
                    </span>
                  );
                })}
              </div>
            )}

            {/* Category Filter Tabs */}
            <div className="flex flex-wrap gap-1.5">
              {KLING_EFFECT_CATEGORIES.map((cat) => (
                <button
                  key={cat.id}
                  type="button"
                  onClick={() => setEffectCategory(cat.id)}
                  className={`rounded-lg border px-2.5 py-1 text-[11px] font-semibold transition ${
                    effectCategory === cat.id
                      ? "border-fuchsia-500 bg-fuchsia-500/20 text-fuchsia-200"
                      : "border-[var(--border-subtle)] bg-[var(--bg-elevated)] text-[var(--text-secondary)]"
                  }`}
                >
                  {locale === "vi" ? cat.labelVi : cat.labelEn}
                </button>
              ))}
            </div>

            {/* Scrollable Visual Template Grid */}
            <div className="grid max-h-80 grid-cols-2 gap-2.5 overflow-y-auto pr-1 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5">
              {filteredTemplates.map((tpl) => {
                const active = selectedEffects.includes(tpl.scene);
                return (
                  <button
                    key={tpl.scene}
                    type="button"
                    onClick={() => toggleEffectTemplate(tpl.scene)}
                    className={`group relative flex flex-col overflow-hidden rounded-xl border p-1.5 text-left transition ${
                      active
                        ? "border-fuchsia-500 bg-fuchsia-500/15 ring-1 ring-fuchsia-500/50"
                        : "border-[var(--border-subtle)] bg-[var(--bg-elevated)] hover:border-fuchsia-500/40"
                    }`}
                  >
                    <div className="relative aspect-square w-full overflow-hidden rounded-lg bg-black/40">
                      {tpl.coverUrl ? (
                        <img
                          src={tpl.coverUrl}
                          alt={tpl.title}
                          loading="lazy"
                          className="h-full w-full object-cover transition group-hover:scale-105"
                        />
                      ) : (
                        <div className="flex h-full items-center justify-center text-[10px] text-[var(--text-secondary)]">
                          {tpl.scene}
                        </div>
                      )}
                      {tpl.badge && (
                        <span
                          className={`absolute top-1 left-1 rounded px-1.5 py-0.5 text-[9px] font-extrabold text-white ${
                            tpl.badge === "HOT"
                              ? "bg-rose-600"
                              : "bg-emerald-600"
                          }`}
                        >
                          {tpl.badge}
                        </span>
                      )}
                      {tpl.inputType === "dual" && (
                        <span className="absolute right-1 bottom-1 rounded bg-indigo-600/90 px-1.5 py-0.5 text-[9px] font-bold text-white">
                          2 ẢNH
                        </span>
                      )}
                      {active && (
                        <span className="absolute top-1 right-1 flex h-5 w-5 items-center justify-center rounded-full bg-fuchsia-600 text-white">
                          <Check className="h-3 w-3" />
                        </span>
                      )}
                    </div>
                    <div className="mt-1.5 truncate text-[11px] font-semibold">
                      {tpl.title}
                    </div>
                    <div className="truncate font-mono text-[9px] text-[var(--text-secondary)]">
                      {tpl.scene}
                    </div>
                  </button>
                );
              })}
            </div>
          </div>
        )}

        {/* Omni Multi-Reference Studio Combiner */}
        {mode === "omni" && (
          <div className="studio-card space-y-3 p-5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h2 className="flex items-center gap-2 text-sm font-bold">
                  <Layers className="h-4 w-4 text-emerald-400" />
                  {locale === "vi"
                    ? "Kết hợp Đa Tham Chiếu Omni (Khuôn mặt + Trang phục + Sản phẩm)"
                    : "Omni Multi-Reference Combiner (Face + Outfit + Product)"}
                </h2>
                <p className="text-xs text-[var(--text-secondary)]">
                  {locale === "vi"
                    ? "Tự động đồng bộ các ảnh Người mẫu, Trang phục và Sản phẩm bạn đã chọn trong Studio vào Kling Omni để giữ nhận diện nhất quán xuyên suốt 60 giây."
                    : "Automatically binds your selected Studio Face, Outfit, and Product references into Kling Omni for consistent 60s storytelling."}
                </p>
              </div>
              <label className="flex items-center gap-2 text-xs font-semibold">
                <input
                  type="checkbox"
                  checked={useStudioOmniRefs}
                  onChange={(e) => setUseStudioOmniRefs(e.target.checked)}
                />
                {locale === "vi" ? "Đính kèm vào Kling Omni" : "Bind to Omni"}
              </label>
            </div>

            {activeStudioOmniRefs.length > 0 ? (
              <div className="flex flex-wrap gap-2">
                {activeStudioOmniRefs.map((item) => (
                  <span
                    key={item.ref}
                    className="rounded-lg border border-emerald-500/30 bg-emerald-500/10 px-2.5 py-1 text-xs text-emerald-200"
                  >
                    {item.previewLabel}
                  </span>
                ))}
              </div>
            ) : (
              <p className="text-xs text-[var(--text-secondary)]">
                {locale === "vi"
                  ? "Chưa có Khuôn mặt / Trang phục / Sản phẩm nào trong bản nháp Studio (bạn có thể chọn thêm ở Thư viện hoặc dùng trực tiếp First/Last Frame bên dưới)."
                  : "No Studio Face / Outfit / Product currently in draft (select them in Libraries or use First/Last Frames below)."}
              </p>
            )}
          </div>
        )}

        {/* Keyframes & Effect Input Images */}
        {mode !== "text2video" && (
          <div className="studio-card space-y-4 p-5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="text-sm font-bold">
                {mode === "effects"
                  ? locale === "vi"
                    ? "Ảnh đầu vào cho Mẫu Hiệu Ứng Kling"
                    : "Input Image(s) for Kling Effect Templates"
                  : t.videoStudio.firstFrame}
              </h2>
              <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg bg-indigo-600 px-3 py-1.5 text-xs font-semibold text-white">
                <Upload className="h-3.5 w-3.5" />
                {t.common.upload}
                <input
                  type="file"
                  accept="image/png,image/jpeg,image/webp,image/avif,image/*"
                  className="hidden"
                  onChange={handleUploadFrame}
                />
              </label>
            </div>

            <div className="grid gap-4 md:grid-cols-2">
              <div>
                <label className="mb-1 block text-xs font-semibold">
                  {locale === "vi"
                    ? "Ảnh chính / First Frame (@image_1)"
                    : "Primary Image / First Frame (@image_1)"}
                </label>
                <select
                  value={firstFrameId}
                  onChange={(e) => setFirstFrameId(e.target.value)}
                  className="studio-input w-full px-3 py-2 text-xs"
                >
                  <option value="">
                    {locale === "vi"
                      ? "-- Chọn ảnh First Frame --"
                      : "-- Select First Frame --"}
                  </option>
                  {availableFrames.map((f) => (
                    <option key={f.id} value={f.id}>
                      {f.label} ({f.width ?? "?"}×{f.height ?? "?"})
                    </option>
                  ))}
                </select>

                {selectedFirstFrame && (
                  <img
                    src={selectedFirstFrame.signedUrl}
                    alt={selectedFirstFrame.label}
                    className="mt-3 max-h-52 rounded-xl border border-[var(--border-subtle)] object-contain"
                  />
                )}
              </div>

              {hasDualEffectSelected && (
                <div>
                  <label className="mb-1 block text-xs font-semibold text-fuchsia-300">
                    {locale === "vi"
                      ? "Ảnh nhân vật thứ 2 (Cho mẫu Hiệu ứng Ghép Đôi 2 Ảnh)"
                      : "Second Portrait Image (For Dual-Image Composite Effect)"}
                  </label>
                  <select
                    value={secondEffectImageId}
                    onChange={(e) => setSecondEffectImageId(e.target.value)}
                    className="studio-input w-full px-3 py-2 text-xs"
                  >
                    <option value="">
                      {locale === "vi"
                        ? "-- Tự ghép đôi với First Frame nếu để trống --"
                        : "-- Pair with First Frame if left empty --"}
                    </option>
                    {availableFrames.map((f) => (
                      <option key={f.id} value={f.id}>
                        {f.label} ({f.width ?? "?"}×{f.height ?? "?"})
                      </option>
                    ))}
                  </select>
                </div>
              )}

              {mode !== "effects" && cap.supportsTailFrame && (
                <div>
                  <label className="mb-1 block text-xs font-semibold">
                    {t.videoStudio.lastFrame} (
                    {locale === "vi" ? "tùy chọn" : "optional"})
                  </label>
                  <select
                    value={lastFrameId}
                    onChange={(e) => setLastFrameId(e.target.value)}
                    className="studio-input w-full px-3 py-2 text-xs"
                  >
                    <option value="">
                      {locale === "vi"
                        ? "-- Không dùng Last Frame --"
                        : "-- None --"}
                    </option>
                    {availableFrames.map((f) => (
                      <option key={f.id} value={f.id}>
                        {f.label}
                      </option>
                    ))}
                  </select>
                </div>
              )}
            </div>

            {/* Multi-Keyframes (Middle Frames) on Kling 4.0 */}
            {mode !== "effects" && cap.supportsMiddleFrames && (
              <div className="space-y-2 border-t border-[var(--border-subtle)] pt-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-xs font-semibold">
                    {locale === "vi"
                      ? `Middle Keyframes cho Kling 4.0 (${middleFrameIds.length}/6 khung hình trung gian)`
                      : `Kling 4.0 Middle Keyframes (${middleFrameIds.length}/6 intermediate frames)`}
                  </span>
                  {availableFrames.length > 0 && middleFrameIds.length < 6 && (
                    <button
                      type="button"
                      onClick={() =>
                        setMiddleFrameIds((prev) => [
                          ...prev,
                          availableFrames[0].id,
                        ])
                      }
                      className="inline-flex items-center gap-1 rounded-lg border border-[var(--border-subtle)] px-2.5 py-1 text-xs font-semibold hover:bg-[var(--bg-elevated)]"
                    >
                      <Plus className="h-3 w-3" />
                      {locale === "vi"
                        ? "Thêm Middle Frame"
                        : "Add Middle Frame"}
                    </button>
                  )}
                </div>
                {middleFrameIds.map((midId, idx) => (
                  <div key={`${midId}-${idx}`} className="flex items-center gap-2">
                    <span className="text-xs text-[var(--text-secondary)]">
                      Mid #{idx + 1}:
                    </span>
                    <select
                      value={midId}
                      onChange={(e) =>
                        setMiddleFrameIds((prev) =>
                          prev.map((v, i) => (i === idx ? e.target.value : v))
                        )
                      }
                      className="studio-input flex-1 px-2.5 py-1.5 text-xs"
                    >
                      {availableFrames.map((f) => (
                        <option key={f.id} value={f.id}>
                          {f.label}
                        </option>
                      ))}
                    </select>
                    <button
                      type="button"
                      onClick={() =>
                        setMiddleFrameIds((prev) =>
                          prev.filter((_, i) => i !== idx)
                        )
                      }
                      className="rounded-lg p-1.5 text-rose-400 hover:bg-rose-500/10"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                ))}
              </div>
            )}

            {mode !== "effects" &&
              (ratioMismatch ||
                (cap.firstFrameLocksAspectRatioOnI2V && selectedFirstFrame)) && (
                <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-amber-500/40 bg-amber-500/10 p-3 text-xs text-amber-200">
                  <div className="flex items-start gap-2">
                    <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-400" />
                    <span>
                      {locale === "vi"
                        ? `Ảnh First Frame (${firstFrameRatio ?? "?"}) khác tỷ lệ đích ${aspectRatio}. Hãy dùng Smart Crop/Pad để chuẩn hóa trước khi gửi.`
                        : `First Frame (${firstFrameRatio ?? "?"}) differs from ${aspectRatio}. Use Smart Crop/Pad before submitting.`}
                    </span>
                  </div>
                  {selectedFirstFrame && (
                    <button
                      type="button"
                      onClick={() => setCropModalOpen(true)}
                      className="inline-flex items-center gap-1.5 rounded-lg bg-amber-500 px-3 py-1.5 font-bold text-black hover:bg-amber-400"
                    >
                      <Crop className="h-3.5 w-3.5" />
                      {t.videoStudio.smartCropBtn}
                    </button>
                  )}
                </div>
              )}
          </div>
        )}

        {/* Aspect Ratio, Resolution, HDR, Duration (Up to 60s!), Count */}
        <div className="studio-card space-y-5 p-5">
          {mode !== "effects" && (
            <div>
              <label className="mb-2 block text-xs font-semibold">
                {locale === "vi" ? "Tỷ lệ video" : "Video Aspect Ratio"}
              </label>
              <AspectRatioSelector
                value={aspectRatio}
                supported={cap.supportedAspectRatios}
                onChange={(r) => setAspectRatio(r as VideoAspectRatio)}
                locale={locale}
                visibleRatios={["9:16", "16:9", "1:1", "4:3", "3:4", "21:9"]}
              />
            </div>
          )}

          <div className="grid gap-4 lg:grid-cols-3">
            <div>
              <label className="mb-1.5 block text-xs font-semibold">
                {locale === "vi"
                  ? "Độ phân giải & Dải màu"
                  : "Resolution & Dynamic Range"}
              </label>
              <div className="flex flex-wrap gap-1.5">
                {(["480p", "720p", "1080p", "4k"] as const).map((r) => {
                  const ok = cap.supportedResolutions.includes(r);
                  return (
                    <button
                      key={r}
                      type="button"
                      disabled={!ok}
                      onClick={() => ok && setResolution(r)}
                      className={`rounded-lg border px-2.5 py-1.5 text-xs font-bold uppercase ${
                        !ok
                          ? "cursor-not-allowed opacity-35"
                          : resolution === r
                            ? "border-indigo-500 bg-indigo-500/20 text-indigo-300"
                            : "border-[var(--border-subtle)] bg-[var(--bg-elevated)]"
                      }`}
                    >
                      {r === "480p" ? "480p Draft" : r}
                    </button>
                  );
                })}
                {cap.supportsHdr &&
                  (resolution === "1080p" || resolution === "4k") && (
                    <button
                      type="button"
                      onClick={() =>
                        setDynamicRange((d) => (d === "hdr" ? "sdr" : "hdr"))
                      }
                      className={`rounded-lg border px-2.5 py-1.5 text-xs font-bold ${
                        dynamicRange === "hdr"
                          ? "border-amber-400 bg-amber-500/20 text-amber-200"
                          : "border-[var(--border-subtle)] bg-[var(--bg-elevated)]"
                      }`}
                    >
                      10-bit HDR
                    </button>
                  )}
              </div>
            </div>

            <div>
              <label className="mb-1.5 block text-xs font-semibold">
                {locale === "vi"
                  ? `Thời lượng Video: ${plannedTotalSeconds} giây (Hỗ trợ tới 60s)`
                  : `Video Duration: ${plannedTotalSeconds}s (Up to 60s)`}
              </label>
              <div className="flex flex-wrap gap-1.5">
                {QUICK_VIDEO_DURATION_PRESETS.map((d) => (
                  <button
                    key={d}
                    type="button"
                    onClick={() => {
                      setDurationSeconds(d);
                      updateDraft({ videoDurationSeconds: d });
                    }}
                    className={`rounded-lg border px-2.5 py-1.5 text-xs font-bold ${
                      durationSeconds === d
                        ? "border-indigo-500 bg-indigo-500/20 text-indigo-300"
                        : "border-[var(--border-subtle)] bg-[var(--bg-elevated)]"
                    }`}
                  >
                    {d}s
                  </button>
                ))}
              </div>
              {mode !== "effects" && (
                <input
                  type="range"
                  min={cap.minSinglePassDuration}
                  max={60}
                  step={1}
                  value={durationSeconds}
                  onChange={(e) => {
                    const nextDur = Number(e.target.value);
                    setDurationSeconds(nextDur);
                    updateDraft({ videoDurationSeconds: nextDur });
                  }}
                  className="mt-2 w-full accent-indigo-500"
                />
              )}
            </div>

            <div>
              <label className="mb-1.5 block text-xs font-semibold">
                {locale === "vi" ? "Số lượng biến thể" : "Variations Count"}
              </label>
              <div className="flex gap-1.5">
                {[1, 2, 3, 4].map((c) => (
                  <button
                    key={c}
                    type="button"
                    onClick={() => setOutputCount(c)}
                    className={`rounded-lg border px-3 py-1.5 text-xs font-bold ${
                      outputCount === c
                        ? "border-indigo-500 bg-indigo-500/20 text-indigo-300"
                        : "border-[var(--border-subtle)] bg-[var(--bg-elevated)]"
                    }`}
                  >
                    {c}
                  </button>
                ))}
              </div>
            </div>
          </div>

          {/* Live Multi-Segment / Effect Sequence Plan Summary */}
          <div className="rounded-xl border border-indigo-500/25 bg-indigo-500/10 p-3 text-xs">
            <div className="font-semibold text-indigo-200">
              {locale === "vi"
                ? `Kế hoạch render Kling (${plannedSegments.length} phân cảnh · Tổng ${plannedTotalSeconds} giây):`
                : `Kling Execution Plan (${plannedSegments.length} segment(s) · Total ${plannedTotalSeconds}s):`}
            </div>
            <div className="mt-1.5 flex flex-wrap gap-1.5">
              {plannedSegments.map((seg) => (
                <span
                  key={seg.segmentIndex}
                  className={`rounded-lg px-2.5 py-1 text-[11px] font-medium ${
                    seg.segmentKind === "effect_template"
                      ? "bg-fuchsia-500/20 text-fuchsia-200"
                      : "bg-indigo-500/20 text-indigo-200"
                  }`}
                >
                  {seg.label}
                </span>
              ))}
            </div>
          </div>
        </div>

        {/* Motion, Audio, Camera, Prompt */}
        {mode !== "effects" && (
          <div className="studio-card space-y-4 p-5">
            <div className="flex flex-wrap gap-4 text-xs">
              <label
                className={`flex items-center gap-2 font-semibold ${
                  !cap.supportsNativeAudio ? "opacity-40" : ""
                }`}
              >
                <input
                  type="checkbox"
                  disabled={!cap.supportsNativeAudio}
                  checked={nativeAudio}
                  onChange={(e) => setNativeAudio(e.target.checked)}
                />
                {t.videoStudio.nativeAudio}
              </label>

              <label
                className={`flex items-center gap-2 font-semibold ${
                  !cap.supportsMultiShot ? "opacity-40" : ""
                }`}
              >
                <input
                  type="checkbox"
                  disabled={!cap.supportsMultiShot}
                  checked={multiShot}
                  onChange={(e) => setMultiShot(e.target.checked)}
                />
                {t.videoStudio.multiShot}
              </label>
            </div>

            <div className="grid gap-3 sm:grid-cols-2">
              <div>
                <label className="mb-1 block text-xs font-semibold">
                  {locale === "vi"
                    ? "Chuyển động camera"
                    : "Camera Movement"}
                </label>
                <select
                  disabled={!cap.supportsCameraControl}
                  value={cameraControl}
                  onChange={(e) => setCameraControl(e.target.value)}
                  className="studio-input w-full px-3 py-2 text-xs disabled:opacity-40"
                >
                  <option value="push_in">Push-in (Dolly forward)</option>
                  <option value="pull_out">Pull-out (Reveal)</option>
                  <option value="pan_left">Smooth Pan Left</option>
                  <option value="pan_right">Smooth Pan Right</option>
                  <option value="orbit">Gentle Orbit</option>
                  <option value="static">Locked Tripod</option>
                </select>
              </div>
              <div>
                <label className="mb-1 block text-xs font-semibold">
                  {locale === "vi" ? "Tốc độ chuyển động" : "Motion Speed"}
                </label>
                <select
                  value={motionSpeed}
                  onChange={(e) =>
                    setMotionSpeed(e.target.value as typeof motionSpeed)
                  }
                  className="studio-input w-full px-3 py-2 text-xs"
                >
                  <option value="slow">Slow / Elegant</option>
                  <option value="normal">Natural Commercial</option>
                  <option value="dynamic">Dynamic / Energetic</option>
                </select>
              </div>
              <input
                value={modelMotion}
                onChange={(e) => setModelMotion(e.target.value)}
                placeholder={
                  locale === "vi" ? "Chuyển động người mẫu" : "Model motion"
                }
                className="studio-input px-3 py-2 text-xs"
              />
              <input
                value={expression}
                onChange={(e) => setExpression(e.target.value)}
                placeholder={
                  locale === "vi" ? "Biểu cảm khuôn mặt" : "Expression"
                }
                className="studio-input px-3 py-2 text-xs"
              />
              <input
                value={productInteraction}
                onChange={(e) => setProductInteraction(e.target.value)}
                placeholder={
                  locale === "vi"
                    ? "Tương tác với sản phẩm"
                    : "Product interaction"
                }
                className="studio-input px-3 py-2 text-xs"
              />
              <input
                value={filmingStyle}
                onChange={(e) => setFilmingStyle(e.target.value)}
                placeholder={
                  locale === "vi" ? "Phong cách quay" : "Filming style"
                }
                className="studio-input px-3 py-2 text-xs"
              />
            </div>

            {cap.supportsNativeAudio && nativeAudio && (
              <input
                value={audioPrompt}
                onChange={(e) => setAudioPrompt(e.target.value)}
                placeholder={
                  locale === "vi"
                    ? "Prompt âm thanh (SFX, giọng nói, nhạc nền)..."
                    : "Audio prompt (SFX, ambience, voice cues)..."
                }
                className="studio-input w-full px-3 py-2 text-xs"
              />
            )}

            <div>
              <label className="mb-1 block text-xs font-semibold">
                {locale === "vi"
                  ? "Prompt chuyển động & kịch bản video (English)"
                  : "Video Motion & Storyboard Prompt"}
              </label>
              <textarea
                rows={4}
                value={prompt}
                onChange={(e) => setPrompt(e.target.value)}
                className="studio-input w-full p-3 text-xs"
              />
            </div>

            <div>
              <label className="mb-1 block text-xs font-semibold">
                Negative Prompt
              </label>
              <input
                value={negativePrompt}
                onChange={(e) => setNegativePrompt(e.target.value)}
                className="studio-input w-full px-3 py-2 text-xs"
              />
            </div>
          </div>
        )}

        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="text-xs text-[var(--text-secondary)]">
            {t.videoStudio.estimatedCost}:{" "}
            <strong className="text-[var(--text-primary)]">
              ~${estCost.toFixed(2)} USD ({plannedTotalSeconds}s × {outputCount})
            </strong>
          </div>
          <button
            type="button"
            disabled={submitting}
            onClick={() =>
              outputCount >= 2 || plannedSegments.length >= 3
                ? setShowConfirm(true)
                : void submitVideoJob()
            }
            className="inline-flex items-center gap-2 rounded-xl bg-indigo-600 px-5 py-2.5 text-xs font-bold text-white shadow hover:bg-indigo-500 disabled:opacity-50"
          >
            {submitting ? (
              <Loader2 className="h-4 w-4 animate-spin" />
            ) : (
              <Film className="h-4 w-4" />
            )}
            {t.videoStudio.generateBtn} ({plannedTotalSeconds}s)
          </button>
        </div>
      </div>

      {selectedFirstFrame && (
        <SmartCropPadModal
          open={cropModalOpen}
          sourceImageUrl={selectedFirstFrame.signedUrl}
          targetAspectRatio={aspectRatio}
          locale={locale}
          onClose={() => setCropModalOpen(false)}
          onConfirmUpload={handleCroppedFrameUpload}
        />
      )}

      <BatchConfirmDialog
        open={showConfirm}
        locale={locale}
        taskLabel={`${model} · ${outputCount}×${plannedTotalSeconds}s (${plannedSegments.length} segments, ${resolution})`}
        count={outputCount * plannedSegments.length}
        estimatedCostUsd={estCost}
        onCancel={() => setShowConfirm(false)}
        onConfirm={() => {
          setShowConfirm(false);
          void submitVideoJob();
        }}
      />
    </StudioShell>
  );
}
