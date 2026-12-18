"use client";

import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import {
  AlertTriangle,
  Check,
  Crop,
  Film,
  Layers,
  Loader2,
  Play,
  Plus,
  RefreshCw,
  ScanSearch,
  Search,
  Sparkles,
  Trash2,
  Upload,
  Wand2,
  XCircle,
} from "lucide-react";
import {
  platformBadgeStyle,
  type SocialVideoDTO,
} from "@/components/library/SocialMediaScannerAndVideoLibrary";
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
  getKlingEffectsCatalogStats,
  getKlingEffectTemplate,
  KLING_EFFECTS_CATALOG_PROVENANCE,
  KLING_EFFECT_CATEGORIES,
  listActiveKlingEffectTemplates,
  type KlingEffectCategory,
} from "@/lib/capabilities/kling-effects";
import {
  buildVerifiedVideoRenderPlan,
  clampTotalVideoDuration,
  getVideoModelCapability,
  MAX_VIDEO_SUBTASKS_PER_JOB,
  QUICK_VIDEO_DURATION_PRESETS,
  VIDEO_MODEL_CAPABILITIES,
  type VideoAspectRatio,
  type VideoDuration,
  type VideoMode,
  type VideoResolution,
} from "@/lib/capabilities/matrix";
import {
  collectVaultInlineAssets,
  listVaultAssets,
  saveVaultJobSnapshot,
} from "@/lib/client/local-history-vault";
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
    errorCode?: string | null;
    errorMessage: string | null;
    estimatedCostUsd: number | null;
    options?: {
      completionState?: string;
      itemPlans?: Array<{
        label?: string;
        durationSeconds?: number;
        variationIndex?: number;
      }>;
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

  const [mode, setMode] = useState<VideoMode>(
    (draft.videoMode as VideoMode) ||
      (draft.motionSocialVideoId ? "motion_control" : "image2video")
  );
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
      "short stature, stubby legs, oversized head, squashed proportions, vertical compression, blurry face, warped hands, distorted brand logo, flicker"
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

  // Motion Control (Social Video + Selected Character Reference)
  const [socialMotionVideos, setSocialMotionVideos] = useState<SocialVideoDTO[]>(
    []
  );
  const [motionPlatformFilter, setMotionPlatformFilter] = useState<
    "all" | "tiktok" | "facebook" | "instagram"
  >("all");
  const [motionSocialVideoId, setMotionSocialVideoId] = useState(
    draft.motionSocialVideoId || ""
  );
  const [customMotionVideoUrl, setCustomMotionVideoUrl] = useState("");
  const [characterSourceKind, setCharacterSourceKind] = useState<
    "library_ref" | "uploaded_frame"
  >(() =>
    draft.faceRef?.ref || draft.modelRef?.ref ? "library_ref" : "uploaded_frame"
  );
  const [characterReferenceRef, setCharacterReferenceRef] = useState(
    draft.faceRef?.ref || draft.modelRef?.ref || ""
  );
  const [libraryModelOptions, setLibraryModelOptions] = useState<
    Array<{
      ref: string;
      label: string;
      sourceName: string;
      thumbUrl: string | null;
    }>
  >([]);
  const [characterOrientation, setCharacterOrientation] = useState<
    "video" | "image"
  >("video");
  const [keepOriginalSound, setKeepOriginalSound] = useState(true);

  // Kling Official Effect Templates Catalog & Combo Builder
  const fxStats = useMemo(() => getKlingEffectsCatalogStats(), []);
  const activeEffectTemplates = useMemo(
    () => listActiveKlingEffectTemplates(),
    []
  );
  const [selectedEffects, setSelectedEffects] = useState<string[]>([
    KLING_EFFECTS_CATALOG_PROVENANCE.defaultRecommendedScene,
  ]);
  const [allowSelfPairDualEffect, setAllowSelfPairDualEffect] = useState(false);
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
  const [retryingJob, setRetryingJob] = useState(false);
  const [activeJob, setActiveJob] = useState<VideoJobStatus | null>(null);
  const inFlightSubmitRef = useRef(false);
  const pendingIdempotencyKeyRef = useRef<string | null>(null);

  const cap = getVideoModelCapability(model);
  const activeVideoEngine = cap.provider;
  const engineVideoModels = useMemo(
    () =>
      Object.values(VIDEO_MODEL_CAPABILITIES).filter(
        (m) => m.provider === activeVideoEngine
      ),
    [activeVideoEngine]
  );

  const handleSelectVideoEngine = useCallback(
    (nextEngine: "kling" | "gemini") => {
      if (nextEngine === activeVideoEngine) return;
      if (nextEngine === "gemini") {
        setModel("gemini-omni-1.2-flash");
        // Default to native 720p on Gemini Omni 1.2 Flash for fastest render within 60s serverless timeouts
        setResolution("720p");
        if (mode === "effects") {
          setMode("image2video");
        }
        setCombineEffectsWithModel(false);
      } else {
        setModel("kling-4.0");
      }
    },
    [activeVideoEngine, mode]
  );

  const activeDurationPresets = useMemo(() => {
    if (cap.apiProtocol === "veo_lro") {
      return [4, 6, 8, 16, 24, 32, 48, 56] as const;
    }
    return QUICK_VIDEO_DURATION_PRESETS;
  }, [cap.apiProtocol]);

  const loadFrames = useCallback(async () => {
    const [genRes, upRes, cropRes, vaultAssets] = await Promise.all([
      fetch("/api/uploads?kind=generated_image").then((r) =>
        r.ok ? r.json() : { items: [] }
      ),
      fetch("/api/uploads?kind=model").then((r) =>
        r.ok ? r.json() : { items: [] }
      ),
      fetch("/api/uploads?kind=cropped_frame").then((r) =>
        r.ok ? r.json() : { items: [] }
      ),
      listVaultAssets(user?.id, [
        "cropped_frame",
        "generated_image",
        "model",
      ]),
    ]);
    const serverList: AssetChoice[] = [
      ...(cropRes.items ?? []),
      ...(genRes.items ?? []),
      ...(upRes.items ?? []),
    ];
    const seenIds = new Set(serverList.map((a) => a.id));
    const vaultChoices: AssetChoice[] = vaultAssets
      .filter((va) => !seenIds.has(va.id))
      .map((va) => ({
        id: va.id,
        label: va.label,
        mimeType: va.mimeType,
        signedUrl: va.dataUrl,
        width: va.width,
        height: va.height,
        metadata: {
          ...(va.aspectRatioLabel
            ? { aspectRatioLabel: va.aspectRatioLabel }
            : {}),
        },
      }));
    const list: AssetChoice[] = [...serverList, ...vaultChoices];
    setAvailableFrames(list);
    if (!firstFrameId && list.length > 0) {
      setFirstFrameId(list[0].id);
    }
  }, [firstFrameId, user?.id]);

  useEffect(() => {
    if (user) void loadFrames();
  }, [user, loadFrames]);

  const loadMotionResources = useCallback(async () => {
    try {
      const [vidRes, modelRes, faceRes] = await Promise.all([
        fetch("/api/social/videos?pageSize=48", { cache: "no-store" }),
        fetch("/api/atlas?kind=model&pageSize=36", { cache: "no-store" }),
        fetch("/api/atlas?kind=face&pageSize=24", { cache: "no-store" }),
      ]);
      if (vidRes.ok) {
        const vd = await vidRes.json();
        const items: SocialVideoDTO[] = vd.items ?? [];
        setSocialMotionVideos(items);
        if (!motionSocialVideoId && items.length > 0) {
          setMotionSocialVideoId(items[0].id);
        }
      }
      const opts: Array<{
        ref: string;
        label: string;
        sourceName: string;
        thumbUrl: string | null;
      }> = [];
      if (draft.faceRef?.ref) {
        opts.push({
          ref: draft.faceRef.ref,
          label: `★ Đang chọn (Khuôn mặt): ${draft.faceRef.label}`,
          sourceName: "draft",
          thumbUrl: draft.faceRef.thumbUrl ?? null,
        });
      }
      if (draft.modelRef?.ref && draft.modelRef.ref !== draft.faceRef?.ref) {
        opts.push({
          ref: draft.modelRef.ref,
          label: `★ Đang chọn (Người mẫu): ${draft.modelRef.label}`,
          sourceName: "draft",
          thumbUrl: draft.modelRef.thumbUrl ?? null,
        });
      }
      if (modelRes.ok) {
        const md = await modelRes.json();
        for (const item of md.items ?? []) {
          const ref = `atlas:${item.id}`;
          if (opts.some((o) => o.ref === ref)) continue;
          const srcTag = (item.sourceName || "PoseAtlas").toUpperCase();
          opts.push({
            ref,
            label: `[${srcTag}] ${item.title} (${item.externalCode})`,
            sourceName: item.sourceName || "RuiC-PoseAtlas",
            thumbUrl: item.thumbUrl ?? null,
          });
        }
      }
      if (faceRes.ok) {
        const fd = await faceRes.json();
        for (const item of fd.items ?? []) {
          const ref = `atlas:${item.id}`;
          if (opts.some((o) => o.ref === ref)) continue;
          opts.push({
            ref,
            label: `[FACE] ${item.title} (${item.externalCode})`,
            sourceName: "PortraitAtlas",
            thumbUrl: item.thumbUrl ?? null,
          });
        }
      }
      setLibraryModelOptions(opts);
      if (!characterReferenceRef && opts.length > 0) {
        setCharacterReferenceRef(opts[0].ref);
      }
    } catch {
      // ignore transient load error
    }
  }, [
    characterReferenceRef,
    draft.faceRef,
    draft.modelRef,
    motionSocialVideoId,
  ]);

  useEffect(() => {
    if (user) void loadMotionResources();
  }, [user, loadMotionResources]);

  useEffect(() => {
    if (draft.videoMode === "motion_control" && mode !== "motion_control") {
      setMode("motion_control");
      updateDraft({ videoMode: undefined });
    }
    if (draft.motionSocialVideoId && draft.motionSocialVideoId !== motionSocialVideoId) {
      setMotionSocialVideoId(draft.motionSocialVideoId);
    }
  }, [draft.motionSocialVideoId, draft.videoMode]);

  useEffect(() => {
    if (cap.provider !== "kling") {
      if (mode === "effects") {
        setMode(cap.supportedModes[0]);
      } else if (!cap.supportedModes.includes(mode)) {
        setMode(cap.supportedModes[0]);
      }
      if (combineEffectsWithModel) {
        setCombineEffectsWithModel(false);
      }
    } else if (mode !== "effects" && !cap.supportedModes.includes(mode)) {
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
    if (mode === "effects") {
      const snapped = clampTotalVideoDuration(
        durationSeconds,
        model,
        "effects",
        selectedEffects.length || 1
      );
      if (snapped !== durationSeconds) {
        setDurationSeconds(snapped);
      }
    } else if (
      durationSeconds < cap.minSinglePassDuration ||
      durationSeconds > cap.maxTotalDuration
    ) {
      setDurationSeconds(clampTotalVideoDuration(durationSeconds, model, mode));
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
    return activeEffectTemplates.filter((tpl) => {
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
  }, [activeEffectTemplates, effectCategory, effectSearch, effectDualFilter]);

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

  const verifiedPlan = useMemo(() => {
    return buildVerifiedVideoRenderPlan({
      model,
      mode,
      resolution,
      totalDurationSeconds: durationSeconds,
      outputCount,
      hasTailFrame: Boolean(lastFrameId),
      effectScenes: selectedEffects,
      combineEffectsWithModel:
        cap.provider === "kling" &&
        mode !== "effects" &&
        combineEffectsWithModel,
      maxSubtasksPerJob: MAX_VIDEO_SUBTASKS_PER_JOB,
    });
  }, [
    cap.provider,
    model,
    mode,
    resolution,
    durationSeconds,
    outputCount,
    lastFrameId,
    selectedEffects,
    combineEffectsWithModel,
  ]);

  const plannedSegments = verifiedPlan.segmentsPerVariation;
  const plannedTotalSeconds = verifiedPlan.plannedDurationPerVariationSeconds;

  // Keep outputCount within MAX_VIDEO_SUBTASKS_PER_JOB so variations are never silently truncated
  useEffect(() => {
    if (outputCount > verifiedPlan.maxAllowedVariationsForSegments) {
      setOutputCount(verifiedPlan.maxAllowedVariationsForSegments);
    }
  }, [outputCount, verifiedPlan.maxAllowedVariationsForSegments]);

  // Reset idempotency key whenever form configuration changes
  useEffect(() => {
    pendingIdempotencyKeyRef.current = null;
  }, [
    mode,
    model,
    aspectRatio,
    resolution,
    dynamicRange,
    durationSeconds,
    outputCount,
    prompt,
    negativePrompt,
    firstFrameId,
    lastFrameId,
    secondEffectImageId,
    allowSelfPairDualEffect,
    selectedEffects,
    combineEffectsWithModel,
    middleFrameIds,
    nativeAudio,
    multiShot,
    cameraControl,
    motionSocialVideoId,
    customMotionVideoUrl,
    characterSourceKind,
    characterReferenceRef,
    characterOrientation,
    keepOriginalSound,
  ]);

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

  // Automatically align Video Studio aspectRatio with the selected first frame's native ratio
  // so Omni/I2V previews and frame dimensions stay consistent without squashing
  useEffect(() => {
    if (!selectedFirstFrame || mode === "text2video") return;
    let detected: VideoAspectRatio | null = null;
    if (
      firstFrameRatio &&
      (["9:16", "16:9", "1:1", "4:3", "3:4", "21:9"] as string[]).includes(
        firstFrameRatio
      )
    ) {
      detected = firstFrameRatio as VideoAspectRatio;
    } else if (selectedFirstFrame.width && selectedFirstFrame.height) {
      const r = selectedFirstFrame.width / selectedFirstFrame.height;
      if (Math.abs(r - 9 / 16) < 0.08) detected = "9:16";
      else if (Math.abs(r - 3 / 4) < 0.08) detected = "3:4";
      else if (Math.abs(r - 1) < 0.08) detected = "1:1";
      else if (Math.abs(r - 4 / 3) < 0.08) detected = "4:3";
      else if (Math.abs(r - 16 / 9) < 0.1) detected = "16:9";
    }
    if (detected && cap.supportedAspectRatios.includes(detected) && detected !== aspectRatio) {
      setAspectRatio(detected);
    }
    // Only auto-sync when the user changes firstFrameId
  }, [firstFrameId, selectedFirstFrame?.id]);

  const ratioMismatch =
    mode === "image2video" &&
    Boolean(selectedFirstFrame) &&
    Boolean(firstFrameRatio) &&
    firstFrameRatio !== aspectRatio;

  const pollJob = useCallback(
    async (jobId: string) => {
      const res = await fetch(`/api/jobs/${jobId}`, { cache: "no-store" });
      if (!res.ok) return;
      const data = await res.json();
      setActiveJob(data);
      if (user && data?.job) {
        void saveVaultJobSnapshot(
          user.id,
          { job: data.job, items: data.items ?? [] },
          {
            jobType: mode === "text2video" ? "video_t2v" : "video_i2v",
            provider: getVideoModelCapability(data.job.model || model).provider,
            promptText: prompt,
          }
        );
      }
    },
    [mode, model, prompt, user]
  );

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
    if (cap.provider === "gemini") return assetId;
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
    if (inFlightSubmitRef.current) return;
    if (mode === "motion_control") {
      const hasChar =
        characterSourceKind === "library_ref"
          ? Boolean(characterReferenceRef.trim())
          : Boolean(firstFrameId);
      if (!hasChar) {
        pushToast({
          kind: "error",
          title:
            locale === "vi"
              ? "Chưa chọn ảnh Nhân vật tham chiếu"
              : "Missing Character Reference Image",
          description:
            locale === "vi"
              ? "Hãy chọn 1 người mẫu/khuôn mặt từ Thư viện hoặc tải ảnh nhân vật lên."
              : "Select a character from the library or upload a portrait/full-body image.",
        });
        return;
      }
      if (!motionSocialVideoId && !customMotionVideoUrl.trim()) {
        pushToast({
          kind: "error",
          title:
            locale === "vi"
              ? "Chưa chọn Video chuyển động mẫu"
              : "Missing Motion Reference Video",
          description:
            locale === "vi"
              ? "Hãy chọn 1 video mẫu từ thư viện TikTok/Facebook/Instagram hoặc dán link video mẫu HD."
              : "Select a scanned TikTok/Facebook/Instagram video or paste a direct video URL.",
        });
        return;
      }
    }
    if (
      hasDualEffectSelected &&
      !secondEffectImageId &&
      !lastFrameId &&
      !allowSelfPairDualEffect
    ) {
      pushToast({
        kind: "error",
        title:
          locale === "vi"
            ? "Thiếu ảnh thứ 2 cho mẫu Hiệu ứng 2 Ảnh"
            : "Missing Second Portrait Image",
        description:
          locale === "vi"
            ? "Hãy chọn Ảnh nhân vật thứ 2 hoặc bật tùy chọn tự ghép đôi bằng First Frame."
            : "Select a Second Portrait Image or enable explicit self-pairing.",
      });
      return;
    }

    inFlightSubmitRef.current = true;
    setSubmitting(true);
    if (!pendingIdempotencyKeyRef.current) {
      pendingIdempotencyKeyRef.current = `vid-${crypto.randomUUID()}`;
    }
    const idempotencyKey = pendingIdempotencyKeyRef.current;

    try {
      const useUploadedForMotion =
        mode === "motion_control" && characterSourceKind === "uploaded_frame";
      const needsFirstFrame =
        mode === "image2video" ||
        mode === "effects" ||
        useUploadedForMotion ||
        combineEffectsWithModel ||
        (mode === "omni" && Boolean(firstFrameId));

      const resolvedFirstFrameId = needsFirstFrame
        ? await ensureKlingCompatibleFrameId(firstFrameId)
        : undefined;
      const resolvedCharacterRef =
        mode === "motion_control" && characterSourceKind === "library_ref"
          ? characterReferenceRef.trim() || undefined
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

      const inlineAssets = await collectVaultInlineAssets(user?.id, [
        resolvedFirstFrameId,
        resolvedLastFrameId,
        resolvedSecondImgId,
        ...resolvedMiddleIds,
        ...(omniRefsPayload?.map((r) => r.ref) ?? []),
      ]);

      const res = await fetch("/api/jobs/video", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          idempotencyKey,
          mode,
          model,
          prompt,
          negativePrompt,
          firstFrameAssetId: resolvedFirstFrameId,
          characterReferenceRef: resolvedCharacterRef,
          ...(mode === "motion_control"
            ? {
                motionSocialVideoId: customMotionVideoUrl.trim()
                  ? undefined
                  : motionSocialVideoId || undefined,
                motionVideoUrl: customMotionVideoUrl.trim() || undefined,
                characterOrientation,
                keepOriginalSound,
              }
            : {}),
          middleFrameAssetIds:
            resolvedMiddleIds.length > 0 ? resolvedMiddleIds : undefined,
          lastFrameAssetId: resolvedLastFrameId,
          secondImageAssetId: resolvedSecondImgId,
          allowSelfPairDualEffect: hasDualEffectSelected
            ? allowSelfPairDualEffect
            : false,
          omniReferRefs:
            omniRefsPayload && omniRefsPayload.length > 0
              ? omniRefsPayload
              : undefined,
          ...(inlineAssets ? { inlineAssets } : {}),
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
        warnings?: string[];
      }>(res, locale);
      if (!parsedRes.ok || !parsedRes.data) {
        throw new Error(
          parsedRes.errorMessage ||
            (activeVideoEngine === "gemini"
              ? "Gemini / Veo video submission rejected"
              : "Kling submission rejected")
        );
      }
      const data = parsedRes.data;
      pendingIdempotencyKeyRef.current = null;
      setActiveJob({
        job: data.job,
        items: data.items ?? [],
        mergedVideos: data.mergedVideos ?? [],
      });
      if (user) {
        void saveVaultJobSnapshot(
          user.id,
          { job: data.job, items: data.items ?? [] },
          {
            jobType: mode === "text2video" ? "video_t2v" : "video_i2v",
            provider: activeVideoEngine,
            promptText: prompt,
          }
        );
      }
      pushToast({
        kind: "success",
        title:
          activeVideoEngine === "gemini"
            ? locale === "vi"
              ? "Đã khởi tạo chuỗi Video Google Gemini / Veo"
              : "Google Gemini / Veo video sequence submitted"
            : locale === "vi"
              ? "Đã khởi tạo chuỗi Video Kling"
              : "Kling video sequence submitted",
        description: `${verifiedPlan.totalSubtasks} task(s) · ${plannedTotalSeconds}s × ${outputCount}`,
      });
    } catch (err) {
      pushToast({
        kind: "error",
        title: locale === "vi" ? "Lỗi tạo video" : "Video error",
        description: err instanceof Error ? err.message : "Failed",
      });
    } finally {
      setSubmitting(false);
      inFlightSubmitRef.current = false;
    }
  }

  async function handleRetryActiveJob() {
    if (!activeJob || retryingJob) return;
    setRetryingJob(true);
    try {
      const res = await fetch(`/api/jobs/${activeJob.job.id}/retry`, {
        method: "POST",
      });
      const parsedRes = await readApiJson<{
        job: VideoJobStatus["job"];
        items?: VideoJobStatus["items"];
      }>(res, locale);
      if (!parsedRes.ok || !parsedRes.data) {
        throw new Error(parsedRes.errorMessage || "Retry failed");
      }
      setActiveJob((prev) => ({
        job: parsedRes.data!.job,
        items: parsedRes.data!.items ?? prev?.items ?? [],
        mergedVideos: [],
      }));
      pushToast({
        kind: "success",
        title:
          locale === "vi"
            ? "Đang thử lại các phân cảnh bị lỗi"
            : "Retrying failed video segments",
      });
    } catch (err) {
      pushToast({
        kind: "error",
        title: locale === "vi" ? "Lỗi thử lại" : "Retry error",
        description: err instanceof Error ? err.message : "Retry failed",
      });
    } finally {
      setRetryingJob(false);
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

  const planCost = verifiedPlan.cost;

  const storyreelItems = useMemo(() => {
    if (!activeJob) return [];
    const itemPlans = activeJob.job.options?.itemPlans ?? [];
    return activeJob.items.map((it) => ({
      ...it,
      label: itemPlans[it.itemIndex]?.label,
      variationIndex: itemPlans[it.itemIndex]?.variationIndex ?? 0,
    }));
  }, [activeJob]);

  const isActiveJobPartial =
    activeJob?.job.errorCode === "PARTIAL_RESULT" ||
    activeJob?.job.options?.completionState === "partial";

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
              <span
                className={
                  isActiveJobPartial ? "text-amber-300" : undefined
                }
              >
                {isActiveJobPartial
                  ? locale === "vi"
                    ? "Hoàn tất một phần (Partial)"
                    : "Partial Result"
                  : (t.jobs.statuses[
                      activeJob.job.status as keyof typeof t.jobs.statuses
                    ] ?? activeJob.job.status)}
              </span>
              <span>{activeJob.job.progressPct}%</span>
            </div>
            <div className="mt-2 h-1.5 w-full overflow-hidden rounded-full bg-black/40">
              <div
                className={`h-full transition-all ${
                  isActiveJobPartial ? "bg-amber-500" : "bg-indigo-500"
                }`}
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
            {(activeJob.job.status === "failed" ||
              activeJob.job.status === "cancelled") && (
              <button
                type="button"
                disabled={retryingJob}
                onClick={() => void handleRetryActiveJob()}
                className="mt-2.5 inline-flex items-center gap-1.5 rounded-lg border border-amber-500/40 bg-amber-500/15 px-2.5 py-1 text-[11px] font-semibold text-amber-200 hover:bg-amber-500/25 disabled:opacity-50"
              >
                <RefreshCw
                  className={`h-3 w-3 ${retryingJob ? "animate-spin" : ""}`}
                />
                {locale === "vi"
                  ? "Thử lại phân cảnh lỗi (giữ clip đã xong)"
                  : "Retry Failed Segments (preserve ready clips)"}
              </button>
            )}
          </div>

          {activeJob.job.errorMessage && (
            <div
              className={`rounded-xl border p-3 text-xs ${
                isActiveJobPartial
                  ? "border-amber-500/40 bg-amber-500/10 text-amber-200"
                  : "border-rose-500/30 bg-rose-500/10 text-rose-200"
              }`}
            >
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
              ? `Hỗ trợ song song Kling AI (4.5 Preview 45s, 4.0 30s 4K HDR, Omni, ${fxStats.activeCount} Mẫu Hiệu Ứng) VÀ Google Gemini Omni 1.2 Flash / Veo 3.1 (4K, âm thanh gốc, First+Last Frame, đa tham chiếu) với chuỗi Storyreel tới 60 giây.`
              : `Dual-engine video studio supporting Kling AI (4.5 Preview, 4.0 4K HDR, Omni, ${fxStats.activeCount} Effect Templates) AND Google Gemini Omni 1.2 Flash / Veo 3.1 (4K, native audio, First+Last frame, multi-reference) up to 60s Storyreels.`}
          </p>
        </div>

        {/* Engine, Mode & Model Selector */}
        <div className="studio-card space-y-4 p-5">
          {/* AI Video Engine Switcher */}
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[var(--border-subtle)] pb-3.5">
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-xs font-bold text-[var(--text-secondary)]">
                {locale === "vi" ? "Nền tảng tạo Video AI:" : "AI Video Engine:"}
              </span>
              <button
                type="button"
                onClick={() => handleSelectVideoEngine("kling")}
                className={`rounded-xl border px-3.5 py-1.5 text-xs font-bold transition ${
                  activeVideoEngine === "kling"
                    ? "border-indigo-500 bg-indigo-500/20 text-indigo-300"
                    : "border-[var(--border-subtle)] bg-[var(--bg-elevated)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
                }`}
              >
                Kling AI (4.5 / 4.0 / Omni / {fxStats.activeCount} Effects)
              </button>
              <button
                type="button"
                onClick={() => handleSelectVideoEngine("gemini")}
                className={`rounded-xl border px-3.5 py-1.5 text-xs font-bold transition ${
                  activeVideoEngine === "gemini"
                    ? "border-emerald-500 bg-emerald-500/20 text-emerald-200"
                    : "border-[var(--border-subtle)] bg-[var(--bg-elevated)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
                }`}
              >
                Google Gemini &amp; Veo (Omni 1.2 Flash / Veo 3.1)
              </button>
            </div>
            <span className="rounded-lg bg-[var(--bg-elevated)] px-2.5 py-1 font-mono text-[11px] text-[var(--text-secondary)]">
              {activeVideoEngine === "gemini"
                ? "ENV: GEMINI_API_KEY"
                : "ENV: KLING_API_KEY"}
            </span>
          </div>

          <div className="grid gap-4 lg:grid-cols-2">
            <div>
              <label className="mb-1.5 block text-xs font-semibold">
                {activeVideoEngine === "gemini"
                  ? locale === "vi"
                    ? "Chế độ tạo Video Gemini / Veo"
                    : "Gemini / Veo Generation Mode"
                  : locale === "vi"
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
                      id: "motion_control",
                      labelVi: "Chuyển động theo Video mẫu (TikTok/FB/IG)",
                      labelEn: "Motion Control (Social Video Ref)",
                    },
                    {
                      id: "omni",
                      labelVi: "Omni Đa Tham Chiếu",
                      labelEn: "Omni Multi-Reference",
                    },
                    {
                      id: "effects",
                      labelVi: `${fxStats.activeCount} Mẫu Hiệu Ứng Kling`,
                      labelEn: `${fxStats.activeCount} Kling Effect Templates`,
                    },
                    {
                      id: "text2video",
                      labelVi: "Text-to-Video",
                      labelEn: "Text-to-Video",
                    },
                  ] as const
                ).map((item) => {
                  const supported =
                    item.id === "effects"
                      ? activeVideoEngine === "kling"
                      : cap.supportedModes.includes(item.id);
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
                {activeVideoEngine === "gemini"
                  ? locale === "vi"
                    ? "Model Google Gemini & Veo"
                    : "Google Gemini & Veo Model"
                  : locale === "vi"
                    ? "Model Kling AI (Tất cả phiên bản chính thức)"
                    : "Kling AI Model (All Official Versions)"}
              </label>
              <select
                value={model}
                onChange={(e) => setModel(e.target.value)}
                className="studio-input w-full px-3 py-2 text-xs"
              >
                {engineVideoModels.map((m) => (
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

          {activeVideoEngine === "kling" &&
            mode !== "effects" &&
            mode !== "motion_control" && (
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

        {/* Motion Control Studio Panel (Social Reference Video + Selected Character Image) */}
        {mode === "motion_control" && (
          <div className="studio-card space-y-5 border-indigo-500/35 p-5">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div>
                <h2 className="flex items-center gap-2 text-base font-bold">
                  <Play className="h-4 w-4 text-indigo-400" />
                  {locale === "vi"
                    ? "Tạo Chuyển Động Theo Video Mẫu (TikTok · Facebook · Instagram)"
                    : "Motion Control — Animate Selected Character from Social Reference Video"}
                </h2>
                <p className="mt-0.5 text-xs text-[var(--text-secondary)]">
                  {locale === "vi"
                    ? "Kết hợp 1 Ảnh Nhân Vật Tham Chiếu (giữ 100% khuôn mặt & trang phục) với 1 Video Chuyển Động Mẫu lấy từ TikTok, Facebook hoặc Instagram mà không cần tải video về web."
                    : "Combines 1 Character Reference Image (preserving face & outfit) with 1 Reference Motion Video scanned from TikTok, Facebook, or Instagram without storing files on the web server."}
                </p>
              </div>
              <Link
                href="/library/models"
                className="inline-flex items-center gap-1.5 rounded-xl border border-indigo-500/40 bg-indigo-500/15 px-3 py-1.5 text-xs font-semibold text-indigo-200 hover:bg-indigo-500/25"
              >
                <ScanSearch className="h-3.5 w-3.5" />
                {locale === "vi"
                  ? "Quét thêm Ảnh/Video TikTok · FB · IG"
                  : "Scan More TikTok · FB · IG"}
              </Link>
            </div>

            <div className="grid gap-5 lg:grid-cols-2">
              {/* Column 1: Character Reference Selection */}
              <div className="space-y-3 rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h3 className="text-xs font-bold uppercase tracking-wide text-indigo-300">
                    {locale === "vi"
                      ? "1. Ảnh Nhân Vật Tham Chiếu"
                      : "1. Character Reference Image"}
                  </h3>
                  <div className="flex gap-1.5">
                    <button
                      type="button"
                      onClick={() => setCharacterSourceKind("library_ref")}
                      className={`rounded-lg px-2.5 py-1 text-[11px] font-semibold ${
                        characterSourceKind === "library_ref"
                          ? "bg-indigo-600 text-white"
                          : "bg-[var(--bg-surface)] text-[var(--text-secondary)]"
                      }`}
                    >
                      {locale === "vi"
                        ? "Thư viện Người mẫu / Social"
                        : "Model / Social Library"}
                    </button>
                    <button
                      type="button"
                      onClick={() => setCharacterSourceKind("uploaded_frame")}
                      className={`rounded-lg px-2.5 py-1 text-[11px] font-semibold ${
                        characterSourceKind === "uploaded_frame"
                          ? "bg-indigo-600 text-white"
                          : "bg-[var(--bg-surface)] text-[var(--text-secondary)]"
                      }`}
                    >
                      {locale === "vi"
                        ? "Ảnh AI đã tạo / Tải lên"
                        : "Generated / Uploaded"}
                    </button>
                  </div>
                </div>

                {characterSourceKind === "library_ref" ? (
                  <div className="space-y-2.5">
                    <select
                      value={characterReferenceRef}
                      onChange={(e) => setCharacterReferenceRef(e.target.value)}
                      className="studio-input w-full px-3 py-2 text-xs"
                    >
                      <option value="">
                        {locale === "vi"
                          ? "-- Chọn nhân vật từ Thư viện / TikTok / FB / IG --"
                          : "-- Select character from Library / TikTok / FB / IG --"}
                      </option>
                      {libraryModelOptions.map((opt) => (
                        <option key={opt.ref} value={opt.ref}>
                          {opt.label}
                        </option>
                      ))}
                    </select>

                    {(() => {
                      const activeOpt = libraryModelOptions.find(
                        (o) => o.ref === characterReferenceRef
                      );
                      const previewImg =
                        activeOpt?.thumbUrl ||
                        (characterReferenceRef.startsWith("atlas:")
                          ? `/api/atlas/preview?id=${encodeURIComponent(characterReferenceRef.slice("atlas:".length))}&variant=thumb`
                          : null);
                      return previewImg ? (
                        <div className="flex items-center gap-3 rounded-xl bg-[var(--bg-surface)] p-2.5">
                          <img
                            src={previewImg}
                            alt={activeOpt?.label || characterReferenceRef}
                            className="h-28 w-20 rounded-lg object-cover"
                          />
                          <div className="min-w-0 flex-1 text-xs">
                            <p className="font-semibold">
                              {activeOpt?.label || characterReferenceRef}
                            </p>
                            <p className="mt-1 text-[11px] text-[var(--text-secondary)]">
                              {locale === "vi"
                                ? "Hệ thống sẽ truyền ảnh gốc độ phân giải cao (HD Input) để giữ 100% khuôn mặt & thiết kế trang phục."
                                : "Full-resolution source image will be bound to preserve facial identity and outfit."}
                            </p>
                          </div>
                        </div>
                      ) : null;
                    })()}
                  </div>
                ) : (
                  <div className="space-y-2.5">
                    <div className="flex items-center gap-2">
                      <select
                        value={firstFrameId}
                        onChange={(e) => setFirstFrameId(e.target.value)}
                        className="studio-input flex-1 px-3 py-2 text-xs"
                      >
                        <option value="">
                          {locale === "vi"
                            ? "-- Chọn ảnh AI đã tạo hoặc tải lên --"
                            : "-- Select generated or uploaded image --"}
                        </option>
                        {availableFrames.map((f) => (
                          <option key={f.id} value={f.id}>
                            {f.label} ({f.width ?? "?"}×{f.height ?? "?"})
                          </option>
                        ))}
                      </select>
                      <label className="inline-flex shrink-0 cursor-pointer items-center gap-1 rounded-lg bg-indigo-600 px-3 py-2 text-xs font-semibold text-white">
                        <Upload className="h-3.5 w-3.5" />
                        {t.common.upload}
                        <input
                          type="file"
                          accept="image/png,image/jpeg,image/webp,image/*"
                          className="hidden"
                          onChange={handleUploadFrame}
                        />
                      </label>
                    </div>
                    {selectedFirstFrame && (
                      <img
                        src={selectedFirstFrame.signedUrl}
                        alt={selectedFirstFrame.label}
                        className="max-h-40 rounded-xl border border-[var(--border-subtle)] object-contain"
                      />
                    )}
                  </div>
                )}
              </div>

              {/* Column 2: Reference Motion Video from TikTok / Facebook / Instagram */}
              <div className="space-y-3 rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h3 className="text-xs font-bold uppercase tracking-wide text-emerald-300">
                    {locale === "vi"
                      ? "2. Video Chuyển Động Mẫu (TikTok · FB · IG)"
                      : "2. Reference Motion Video (TikTok · FB · IG)"}
                  </h3>
                  <div className="flex flex-wrap gap-1">
                    {(["all", "tiktok", "facebook", "instagram"] as const).map(
                      (pf) => (
                        <button
                          key={pf}
                          type="button"
                          onClick={() => setMotionPlatformFilter(pf)}
                          className={`rounded-md px-2 py-0.5 text-[10px] font-bold uppercase ${
                            motionPlatformFilter === pf
                              ? "bg-emerald-600 text-white"
                              : "bg-[var(--bg-surface)] text-[var(--text-secondary)]"
                          }`}
                        >
                          {pf === "all"
                            ? locale === "vi"
                              ? "Tất cả"
                              : "All"
                            : pf}
                        </button>
                      )
                    )}
                  </div>
                </div>

                {(() => {
                  const filteredVids = socialMotionVideos.filter(
                    (v) =>
                      motionPlatformFilter === "all" ||
                      v.platform === motionPlatformFilter
                  );
                  const activeVid =
                    socialMotionVideos.find((v) => v.id === motionSocialVideoId) ??
                    null;

                  return (
                    <div className="space-y-2.5">
                      <select
                        value={motionSocialVideoId}
                        onChange={(e) => {
                          setMotionSocialVideoId(e.target.value);
                          setCustomMotionVideoUrl("");
                        }}
                        className="studio-input w-full px-3 py-2 text-xs"
                      >
                        <option value="">
                          {filteredVids.length === 0
                            ? locale === "vi"
                              ? "-- Chưa có video mẫu đã quét (quét tại Thư viện người mẫu hoặc dán link bên dưới) --"
                              : "-- No scanned motion videos yet (scan in Model Library or paste URL below) --"
                            : locale === "vi"
                              ? "-- Chọn video chuyển động mẫu đã quét --"
                              : "-- Select scanned motion video --"}
                        </option>
                        {filteredVids.map((v) => (
                          <option key={v.id} value={v.id}>
                            [{v.platform.toUpperCase()}] {v.title}
                            {v.durationSeconds
                              ? ` (${Math.round(v.durationSeconds)}s)`
                              : ""}
                          </option>
                        ))}
                      </select>

                      {activeVid && !customMotionVideoUrl.trim() && (
                        <div className="flex items-start gap-3 rounded-xl bg-[var(--bg-surface)] p-2.5">
                          <video
                            src={activeVid.streamUrl}
                            poster={activeVid.thumbStreamUrl ?? undefined}
                            controls
                            preload="metadata"
                            playsInline
                            className="h-32 w-24 shrink-0 rounded-lg bg-black object-contain"
                          />
                          <div className="min-w-0 flex-1 text-xs">
                            <span
                              className={`inline-block rounded border px-1.5 py-0.5 text-[9px] font-bold uppercase ${platformBadgeStyle(activeVid.platform).className}`}
                            >
                              {activeVid.platform}
                            </span>
                            <p className="mt-1 line-clamp-2 font-semibold">
                              {activeVid.title}
                            </p>
                            <p className="mt-0.5 text-[11px] text-[var(--text-secondary)]">
                              @{activeVid.authorHandle}
                              {activeVid.durationSeconds
                                ? ` · ${Math.round(activeVid.durationSeconds)}s`
                                : ""}
                              {activeVid.width && activeVid.height
                                ? ` · ${activeVid.width}×${activeVid.height}`
                                : ""}
                            </p>
                          </div>
                        </div>
                      )}

                      <div>
                        <label className="mb-1 block text-[11px] text-[var(--text-secondary)]">
                          {locale === "vi"
                            ? "Hoặc dán trực tiếp link CDN video mẫu (.mp4 HD):"
                            : "Or paste direct HD motion video CDN URL (.mp4):"}
                        </label>
                        <input
                          type="url"
                          value={customMotionVideoUrl}
                          onChange={(e) => setCustomMotionVideoUrl(e.target.value)}
                          placeholder="https://... (TikTok / Facebook / Instagram CDN .mp4)"
                          className="studio-input w-full px-3 py-1.5 font-mono text-xs"
                        />
                      </div>
                    </div>
                  );
                })()}
              </div>
            </div>

            {/* Motion Control Alignment & Sound Controls */}
            <div className="grid gap-3 rounded-xl bg-[var(--bg-elevated)] p-3.5 sm:grid-cols-2">
              <div>
                <label className="mb-1 block text-xs font-semibold">
                  {locale === "vi"
                    ? "Hướng không gian & Khung hình Nhân vật (character_orientation)"
                    : "Character Spatial Orientation (character_orientation)"}
                </label>
                <select
                  value={characterOrientation}
                  onChange={(e) =>
                    setCharacterOrientation(
                      e.target.value === "image" ? "image" : "video"
                    )
                  }
                  className="studio-input w-full px-3 py-2 text-xs"
                >
                  <option value="video">
                    {locale === "vi"
                      ? "Theo Video Mẫu (video — hỗ trợ tới 30s, khớp vũ đạo/bước đi/góc xoay)"
                      : "Follow Reference Video (video — up to 30s, full body & camera motion)"}
                  </option>
                  <option value="image">
                    {locale === "vi"
                      ? "Theo Ảnh Nhân Vật (image — tối đa 10s, giữ góc đứng gốc của ảnh)"
                      : "Follow Character Image (image — up to 10s, anchor initial framing)"}
                  </option>
                </select>
              </div>

              <div className="flex items-end">
                <label className="flex w-full cursor-pointer items-center gap-2 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3 py-2.5 text-xs font-semibold">
                  <input
                    type="checkbox"
                    checked={keepOriginalSound}
                    onChange={(e) => setKeepOriginalSound(e.target.checked)}
                  />
                  <span>
                    {locale === "vi"
                      ? "Giữ âm thanh / nhạc nền gốc từ video mẫu (keep_original_sound)"
                      : "Keep original audio / beat from reference video"}
                  </span>
                </label>
              </div>
            </div>
          </div>
        )}

        {/* Official Kling Effect Templates Browser (shown in Effects mode or Hybrid Combo mode) */}
        {activeVideoEngine === "kling" && (mode === "effects" || combineEffectsWithModel) && (
          <div className="studio-card space-y-4 p-5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h2 className="flex items-center gap-2 text-sm font-bold">
                  <Sparkles className="h-4 w-4 text-fuchsia-400" />
                  {locale === "vi"
                    ? `Trung tâm ${fxStats.activeCount} Mẫu Hiệu Ứng Kling (Đã chọn ${selectedEffects.length} mẫu · Kế hoạch ${plannedTotalSeconds}s)`
                    : `Kling ${fxStats.activeCount} Video Effect Templates (${selectedEffects.length} selected · Planned ${plannedTotalSeconds}s)`}
                </h2>
                <p className="text-xs text-[var(--text-secondary)]">
                  {locale === "vi"
                    ? `Đã đối chiếu tài liệu Kling (${fxStats.schemaVerifiedCount} mẫu chuẩn enum API + ${fxStats.showcaseUnverifiedCount} mẫu Showcase mới). Mỗi task hiệu ứng dài 5s; chọn tổng thời lượng tới 60s sẽ lập đúng kế hoạch ${Math.round(plannedTotalSeconds / 5)} task 5s.`
                    : `Audited against Kling docs (${fxStats.schemaVerifiedCount} schema-verified + ${fxStats.showcaseUnverifiedCount} new Showcase templates). Each effect task renders 5s; choosing up to 60s schedules verified 5s tasks.`}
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
                        ? "Tìm mẫu (vd: glamour_photo_shoot, ootd...)"
                        : `Search ${fxStats.activeCount} templates...`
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
                    {locale === "vi"
                      ? `Tất cả (${fxStats.activeCount})`
                      : `All (${fxStats.activeCount})`}
                  </option>
                  <option value="single">
                    {locale === "vi"
                      ? `1 Ảnh (${fxStats.singleCount})`
                      : `Single Image (${fxStats.singleCount})`}
                  </option>
                  <option value="dual">
                    {locale === "vi"
                      ? `2 Ảnh Ghép Đôi (${fxStats.dualCount})`
                      : `Dual Composite (${fxStats.dualCount})`}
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
                      {tpl.verificationStatus === "showcase_unverified" && (
                        <span className="absolute bottom-1 left-1 rounded bg-amber-600/90 px-1 py-0.5 text-[8px] font-bold text-white">
                          SHOWCASE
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
        {mode !== "text2video" && mode !== "motion_control" && (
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
                <div className="space-y-2">
                  <label className="mb-1 block text-xs font-semibold text-fuchsia-300">
                    {locale === "vi"
                      ? "Ảnh nhân vật thứ 2 (Bắt buộc cho Hiệu ứng Ghép Đôi 2 Ảnh)"
                      : "Second Portrait Image (Required for Dual-Image Effect)"}
                  </label>
                  <select
                    value={secondEffectImageId}
                    onChange={(e) => setSecondEffectImageId(e.target.value)}
                    className="studio-input w-full px-3 py-2 text-xs"
                  >
                    <option value="">
                      {locale === "vi"
                        ? "-- Chọn ảnh nhân vật thứ 2 --"
                        : "-- Select Second Portrait Image --"}
                    </option>
                    {availableFrames.map((f) => (
                      <option key={f.id} value={f.id}>
                        {f.label} ({f.width ?? "?"}×{f.height ?? "?"})
                      </option>
                    ))}
                  </select>
                  {!secondEffectImageId && !lastFrameId && (
                    <label className="flex items-start gap-2 rounded-lg border border-amber-500/40 bg-amber-500/10 p-2 text-[11px] text-amber-200">
                      <input
                        type="checkbox"
                        checked={allowSelfPairDualEffect}
                        onChange={(e) =>
                          setAllowSelfPairDualEffect(e.target.checked)
                        }
                        className="mt-0.5"
                      />
                      <span>
                        {locale === "vi"
                          ? "Tôi chưa có ảnh thứ 2 — cho phép tự nhân đôi First Frame vào cả 2 vị trí của mẫu 2 ảnh."
                          : "No second portrait available — explicitly allow mirroring First Frame into both slots."}
                      </span>
                    </label>
                  )}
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
                {activeDurationPresets.map((d) => (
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
              <input
                type="range"
                min={mode === "effects" ? 5 : cap.minSinglePassDuration}
                max={60}
                step={mode === "effects" ? 5 : 1}
                value={durationSeconds}
                onChange={(e) => {
                  const nextDur = Number(e.target.value);
                  setDurationSeconds(nextDur);
                  updateDraft({ videoDurationSeconds: nextDur });
                }}
                className="mt-2 w-full accent-indigo-500"
              />
            </div>

            <div>
              <label className="mb-1.5 block text-xs font-semibold">
                {locale === "vi"
                  ? `Số lượng biến thể (tối đa ${MAX_VIDEO_SUBTASKS_PER_JOB} sub-task/lần)`
                  : `Variations (max ${MAX_VIDEO_SUBTASKS_PER_JOB} sub-tasks/job)`}
              </label>
              <div className="flex gap-1.5">
                {[1, 2, 3, 4].map((c) => {
                  const allowed =
                    c <= verifiedPlan.maxAllowedVariationsForSegments;
                  return (
                    <button
                      key={c}
                      type="button"
                      disabled={!allowed}
                      title={
                        !allowed
                          ? locale === "vi"
                            ? `${c} biến thể × ${plannedSegments.length} phân cảnh = ${c * plannedSegments.length} task (vượt giới hạn ${MAX_VIDEO_SUBTASKS_PER_JOB} task/lần)`
                            : `${c} variations × ${plannedSegments.length} segments exceeds ${MAX_VIDEO_SUBTASKS_PER_JOB} sub-tasks limit`
                          : undefined
                      }
                      onClick={() => allowed && setOutputCount(c)}
                      className={`rounded-lg border px-3 py-1.5 text-xs font-bold ${
                        !allowed
                          ? "cursor-not-allowed opacity-35"
                          : outputCount === c
                            ? "border-indigo-500 bg-indigo-500/20 text-indigo-300"
                            : "border-[var(--border-subtle)] bg-[var(--bg-elevated)]"
                      }`}
                    >
                      {c}
                    </button>
                  );
                })}
              </div>
            </div>
          </div>

          {/* Live Multi-Segment / Effect Sequence Plan Summary */}
          <div className="rounded-xl border border-indigo-500/25 bg-indigo-500/10 p-3 text-xs">
            <div className="flex flex-wrap items-center justify-between gap-2 font-semibold text-indigo-200">
              <span>
                {locale === "vi"
                  ? `Kế hoạch render ${activeVideoEngine === "gemini" ? "Gemini / Veo" : "Kling"} đã xác thực (${plannedSegments.length} phân cảnh × ${outputCount} biến thể = ${verifiedPlan.totalSubtasks} task API · ${plannedTotalSeconds}s/video):`
                  : `Verified ${activeVideoEngine === "gemini" ? "Gemini / Veo" : "Kling"} Plan (${plannedSegments.length} segment(s) × ${outputCount} variation(s) = ${verifiedPlan.totalSubtasks} API tasks · ${plannedTotalSeconds}s/video):`}
              </span>
              {verifiedPlan.repeatsEffects && (
                <span className="rounded bg-fuchsia-500/25 px-2 py-0.5 text-[10px] text-fuchsia-200">
                  {locale === "vi"
                    ? `Lặp chuỗi hiệu ứng 5s × ${plannedSegments.length} lần`
                    : `Cycling 5s effects × ${plannedSegments.length} passes`}
                </span>
              )}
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
              {planCost.estimatedCostUsd === null
                ? locale === "vi"
                  ? `Chưa có dữ liệu giá chính xác (${planCost.effectTaskCount} task Effects × 5s — trừ theo Kling Units)`
                  : `Exact USD pricing unavailable (${planCost.effectTaskCount} Effect tasks × 5s — billed in Kling Units)`
                : planCost.hasUnpricedEffects
                  ? locale === "vi"
                    ? `~$${planCost.estimatedCostUsd.toFixed(2)} USD (${planCost.modelGenerationSeconds}s model) + ${planCost.effectTaskCount} task Effects (chưa có dữ liệu giá chính xác)`
                    : `~$${planCost.estimatedCostUsd.toFixed(2)} USD (${planCost.modelGenerationSeconds}s model) + ${planCost.effectTaskCount} Effect tasks (unpriced Kling Units)`
                  : `~$${planCost.estimatedCostUsd.toFixed(2)} USD (${verifiedPlan.totalSubtasks} task · ${plannedTotalSeconds}s × ${outputCount} · ${resolution})`}
            </strong>
          </div>
          <button
            type="button"
            disabled={submitting}
            onClick={() =>
              outputCount >= 2 || verifiedPlan.totalSubtasks >= 2
                ? setShowConfirm(true)
                : void submitVideoJob()
            }
            className={`inline-flex items-center gap-2 rounded-xl px-5 py-2.5 text-xs font-bold text-white shadow disabled:opacity-50 ${
              activeVideoEngine === "gemini"
                ? "bg-emerald-600 hover:bg-emerald-500"
                : "bg-indigo-600 hover:bg-indigo-500"
            }`}
          >
            {submitting ? (
              <Loader2 className="h-4 w-4 animate-spin" />
            ) : (
              <Film className="h-4 w-4" />
            )}
            {activeVideoEngine === "gemini"
              ? locale === "vi"
                ? "Khởi tạo tác vụ Gemini / Veo Video"
                : "Submit Gemini / Veo Video Job"
              : t.videoStudio.generateBtn}{" "}
            ({plannedTotalSeconds}s · {verifiedPlan.totalSubtasks} task)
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
        taskLabel={`${mode === "effects" ? "Kling Video Effects" : model} · ${outputCount}×${plannedTotalSeconds}s`}
        count={verifiedPlan.totalSubtasks}
        estimatedCostUsd={planCost.estimatedCostUsd}
        submitting={submitting}
        breakdown={{
          model: mode === "effects" ? `Kling Effects (${selectedEffects.length} mẫu)` : model,
          resolution: mode === "effects" ? "Template Native" : resolution,
          durationSeconds: plannedTotalSeconds,
          subtasks: verifiedPlan.totalSubtasks,
          variations: outputCount,
        }}
        costNote={
          planCost.hasUnpricedEffects
            ? locale === "vi"
              ? "Các task Kling Effect Templates trừ theo gói Resource Pack Units của Kling (chưa có bảng quy đổi USD cố định mỗi template)."
              : "Kling Effect Templates deduct Kling Resource Pack Units per template (exact fixed USD rate unavailable)."
            : undefined
        }
        onCancel={() => setShowConfirm(false)}
        onConfirm={() => {
          setShowConfirm(false);
          void submitVideoJob();
        }}
      />
    </StudioShell>
  );
}
