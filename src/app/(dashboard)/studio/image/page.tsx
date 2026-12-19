"use client";

import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  CheckCircle2,
  Download,
  Lightbulb,
  Loader2,
  Lock,
  Maximize2,
  RefreshCw,
  Sparkles,
  Upload,
  Video,
  Wand2,
  X,
  ZoomIn,
} from "lucide-react";
import { StudioShell } from "@/components/layout/StudioShell";
import { useStudio } from "@/components/providers/StudioProvider";
import { AspectRatioSelector } from "@/components/studio/AspectRatioSelector";
import { BatchConfirmDialog } from "@/components/studio/BatchConfirmDialog";
import {
  estimateImageJobCostUsd,
  getImageModelCapability,
  IMAGE_MODEL_CAPABILITIES,
  type ImageAspectRatio,
  type ImageResolution,
} from "@/lib/capabilities/matrix";
import {
  formatAtlasReference,
  parseAtlasReference,
} from "@/lib/media/atlas-urls";
import {
  buildDownloadHref,
  collectVaultInlineAssets,
  saveVaultJobSnapshot,
} from "@/lib/client/local-history-vault";
import { readApiJson, uploadStudioAsset } from "@/lib/client/upload-asset";
import { composeStructuredImagePrompt } from "@/lib/prompt/composer";

interface JobPollItem {
  id: string;
  itemIndex: number;
  status: string;
  outputAssetId: string | null;
  mimeType: string | null;
  actualWidth: number | null;
  actualHeight: number | null;
  signedUrl: string | null;
  errorMessage: string | null;
}

interface JobPollRecord {
  id: string;
  status: string;
  progressPct: number;
  model: string;
  aspectRatio: string;
  requestedResolution: string;
  actualResolution: string | null;
  errorCode?: string | null;
  errorMessage: string | null;
  options?: {
    completionState?: string;
  };
}

export default function ImageStudioPage() {
  const router = useRouter();
  const { locale, user, t, draft, updateDraft, pushToast } = useStudio();

  const [activeStep, setActiveStep] = useState(0);
  const [characters, setCharacters] = useState<
    Array<{
      id: string;
      characterCode: string;
      name: string;
      primaryFaceRef: string;
      fullBodyRef?: string | null;
      identityDescription: string;
      hairStyle: string;
      hairColor: string;
    }>
  >([]);
  const [products, setProducts] = useState<
    Array<{
      id: string;
      name: string;
      description: string;
      exactColors: string;
      exactMaterials: string;
      preservePackaging: boolean;
      preserveLogoText: boolean;
      referenceAssetIds: string[];
      previewUrl: string | null;
    }>
  >([]);

  // Step 5 & 6 parameters (default 4K Ultra-Sharp so full-body faces & fabric weave render at ~3072x5504 / 4096x4096)
  const [model, setModel] = useState("gemini-3-pro-image");
  const [aspectRatio, setAspectRatio] = useState<ImageAspectRatio>("9:16");
  const [resolution, setResolution] = useState<ImageResolution>("4K");
  const [outputCount, setOutputCount] = useState<number>(1);
  const [seriesMode, setSeriesMode] = useState(false);
  const [zoomLightboxItem, setZoomLightboxItem] = useState<{
    url: string;
    index: number;
    width: number | null;
    height: number | null;
    mimeType: string | null;
  } | null>(null);
  const [zoomActualPixels, setZoomActualPixels] = useState(false);

  const [scene, setScene] = useState(
    "Modern sunlit architectural studio with warm limestone textures"
  );
  const [background, setBackground] = useState("Soft minimalist architectural backdrop");
  const [style, setStyle] = useState<
    "studio" | "editorial" | "lifestyle" | "commercial" | "cinematic"
  >("commercial");
  const [realismLevel, setRealismLevel] = useState<
    "photorealistic" | "hyperreal" | "editorial_film"
  >("photorealistic");
  const [lighting, setLighting] = useState(
    "Crisp commercial studio strobe key light + subtle rim light (zero motion blur)"
  );
  const [cameraAngle, setCameraAngle] = useState("match_pose_reference");
  const [lens, setLens] = useState("auto_by_pose");
  const [depthOfField, setDepthOfField] = useState(
    "f/8 tack-sharp full-subject commercial focus, subtle clean background separation"
  );
  const [negativePrompt, setNegativePrompt] = useState(
    "blurry, out-of-focus subject, soft focus, motion blur, low resolution, JPEG artifacts, waxy airbrushed plastic skin, smudged facial details, blurred fabric weave, short stature, stubby legs, short legs, oversized head, chibi proportions, squat body, extra fingers, deformed hands, distorted product label, watermarks, mannequin joints, sketch lines"
  );
  const [autoVariations, setAutoVariations] = useState(false);
  const [poseLock, setPoseLock] = useState(true);
  const [layerOutfitUpload, setLayerOutfitUpload] = useState(false);
  const [outfitDescription, setOutfitDescription] = useState("");
  const [poseDescription, setPoseDescription] = useState("");

  const [manualOverride, setManualOverride] = useState("");
  const [useManualPrompt, setUseManualPrompt] = useState(false);
  const [showBatchConfirm, setShowBatchConfirm] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [retryingImageJob, setRetryingImageJob] = useState(false);
  const [uploadingKind, setUploadingKind] = useState<string | null>(null);
  const inFlightImageSubmitRef = useRef(false);
  const imageIdempotencyKeyRef = useRef<string | null>(null);

  useEffect(() => {
    imageIdempotencyKeyRef.current = null;
  }, [
    model,
    aspectRatio,
    resolution,
    outputCount,
    seriesMode,
    draft,
    scene,
    background,
    style,
    realismLevel,
    lighting,
    cameraAngle,
    lens,
    depthOfField,
    negativePrompt,
    autoVariations,
    outfitDescription,
    poseDescription,
    useManualPrompt,
    manualOverride,
  ]);

  const [activeJob, setActiveJob] = useState<{
    job: JobPollRecord;
    items: JobPollItem[];
  } | null>(null);

  const cap = getImageModelCapability(model);
  const activeEngine = cap.provider;
  const engineImageModels = useMemo(
    () =>
      Object.values(IMAGE_MODEL_CAPABILITIES).filter(
        (m) => m.provider === activeEngine
      ),
    [activeEngine]
  );

  const handleSelectImageEngine = useCallback(
    (nextEngine: "gemini" | "kling") => {
      if (nextEngine === activeEngine) return;
      if (nextEngine === "kling") {
        setModel("kling-image-4.0");
      } else {
        setModel("gemini-3-pro-image");
      }
    },
    [activeEngine]
  );

  useEffect(() => {
    if (!cap.supportedResolutions.includes(resolution)) {
      setResolution("2K");
    }
  }, [cap, resolution]);

  useEffect(() => {
    if (!user) return;
    Promise.all([
      fetch("/api/characters").then((r) => (r.ok ? r.json() : { items: [] })),
      fetch("/api/products").then((r) => (r.ok ? r.json() : { items: [] })),
    ]).then(([cData, pData]) => {
      setCharacters(cData.items ?? []);
      setProducts(pData.items ?? []);
    });
  }, [user]);

  const composedPreview = useMemo(() => {
    const selectedChar = characters.find((c) => c.id === draft.characterProfileId);
    return composeStructuredImagePrompt({
      model,
      character:
        draft.faceRef || draft.modelRef || selectedChar
          ? {
              profileId: selectedChar?.id,
              characterCode: selectedChar?.characterCode,
              referenceImage:
                draft.faceRef?.ref ||
                selectedChar?.primaryFaceRef ||
                draft.modelRef?.ref,
              modelBodyRef:
                draft.modelRef?.ref || selectedChar?.fullBodyRef || undefined,
              identityDescription: selectedChar?.identityDescription,
              hair: selectedChar
                ? `${selectedChar.hairStyle} ${selectedChar.hairColor}`.trim()
                : undefined,
              identityLock: draft.identityLock,
            }
          : undefined,
      outfit: {
        referenceImages: draft.outfitRefs.map((o) => o.ref),
        accessories: draft.accessoryRefs.map((a) => a.ref),
        description: outfitDescription,
        outfitLock: draft.outfitLock,
      },
      pose: {
        referenceImages: draft.poseRefs.map((p) => p.ref),
        description:
          poseDescription ||
          draft.poseRefs
            .map((p) => p.label.replace(/\s*\([^)]+\)\s*$/, ""))
            .filter(Boolean)
            .join("; "),
        cameraAngle:
          draft.poseRefs[0]?.angle ||
          (draft.poseRefs[0]?.ref
            ? parseAtlasReference(draft.poseRefs[0].ref).angle
            : undefined) ||
          draft.poseAngle,
        poseLock,
      },
      product:
        draft.productName || draft.productRef
          ? {
              productId: draft.productId,
              referenceImages: draft.productRef ? [draft.productRef.ref] : [],
              name: draft.productName,
              description: draft.productDescription,
              exactColors: draft.productColors,
              exactMaterials: draft.productMaterials,
              preservePackaging: draft.preservePackaging,
              preserveLogoText: draft.preserveLogoText,
            }
          : undefined,
      scene,
      background,
      style,
      realismLevel,
      lighting,
      cameraAngle,
      lens,
      depthOfField,
      aspectRatio,
      resolution,
      negativePrompt,
      autoVariations,
      manualPromptOverride: useManualPrompt ? manualOverride : undefined,
    });
  }, [
    model,
    characters,
    draft,
    outfitDescription,
    poseDescription,
    poseLock,
    cameraAngle,
    scene,
    background,
    style,
    realismLevel,
    lighting,
    lens,
    depthOfField,
    aspectRatio,
    resolution,
    negativePrompt,
    autoVariations,
    useManualPrompt,
    manualOverride,
  ]);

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
            jobType: seriesMode ? "image_series" : "image",
            provider: getImageModelCapability(data.job.model || model).provider,
            promptText: useManualPrompt
              ? manualOverride
              : composedPreview.finalPromptText,
          }
        );
      }
      return data.job?.status as string | undefined;
    },
    [
      user,
      seriesMode,
      useManualPrompt,
      manualOverride,
      composedPreview.finalPromptText,
    ]
  );

  const activeJobId = activeJob?.job.id;
  const activeJobStatus = activeJob?.job.status;

  useEffect(() => {
    if (!activeJobId || !activeJobStatus) return;
    if (["completed", "failed", "cancelled"].includes(activeJobStatus)) return;
    let disposed = false;
    let timer: ReturnType<typeof setTimeout> | null = null;

    const loop = async () => {
      if (disposed) return;
      const nextStatus = await pollJob(activeJobId);
      if (
        !disposed &&
        (!nextStatus || !["completed", "failed", "cancelled"].includes(nextStatus))
      ) {
        timer = setTimeout(() => {
          void loop();
        }, 2500);
      }
    };

    timer = setTimeout(() => {
      void loop();
    }, 2500);

    return () => {
      disposed = true;
      if (timer) clearTimeout(timer);
    };
  }, [activeJobId, activeJobStatus, pollJob]);

  async function handleQuickUpload(
    kind: "face" | "outfit" | "pose" | "product",
    e: React.ChangeEvent<HTMLInputElement>
  ) {
    const file = e.target.files?.[0];
    if (!file) return;
    setUploadingKind(kind);
    try {
      const asset = await uploadStudioAsset({
        file,
        kind,
        label: file.name,
        locale,
      });
      const chip = {
        ref: `asset:${asset.id}`,
        label: asset.label,
        thumbUrl: asset.signedUrl,
      };
      if (kind === "face") {
        updateDraft({
          faceRef: chip,
          ...(draft.modelRef?.ref.startsWith("atlas:model:")
            ? { modelRef: undefined }
            : {}),
        });
      }
      if (kind === "outfit") {
        updateDraft({
          outfitRefs: layerOutfitUpload ? [...draft.outfitRefs, chip] : [chip],
        });
      }
      if (kind === "pose") updateDraft({ poseRefs: [...draft.poseRefs, chip] });
      if (kind === "product") {
        updateDraft({
          productRef: chip,
          productName: draft.productName || file.name,
        });
      }
      pushToast({
        kind: "success",
        title: locale === "vi" ? "Tải ảnh thành công" : "Upload succeeded",
        description: asset.label,
      });
    } catch (err) {
      pushToast({
        kind: "error",
        title: locale === "vi" ? "Lỗi tải lên" : "Upload failed",
        description: err instanceof Error ? err.message : "Upload failed",
      });
    } finally {
      setUploadingKind(null);
      e.target.value = "";
    }
  }

  async function submitImageGeneration() {
    if (inFlightImageSubmitRef.current) return;
    inFlightImageSubmitRef.current = true;
    setSubmitting(true);
    if (!imageIdempotencyKeyRef.current) {
      imageIdempotencyKeyRef.current = `img-${crypto.randomUUID()}`;
    }
    const idempotencyKey = imageIdempotencyKeyRef.current;
    try {
      const effectiveCount = seriesMode
        ? Math.max(4, Math.min(10, Math.max(outputCount, draft.poseRefs.length || 4)))
        : outputCount;

      const cycleAngles = ["front", "diagonal", "side", "low", "high"] as const;
      const seriesVariants = seriesMode
        ? Array.from({ length: effectiveCount }, (_, i) => {
            const chosenChip = draft.poseRefs[i % Math.max(1, draft.poseRefs.length)];
            if (chosenChip && draft.poseRefs.length === 1 && chosenChip.ref.startsWith("atlas:pose:")) {
              const parsed = parseAtlasReference(chosenChip.ref);
              const variantAngle = cycleAngles[i % cycleAngles.length];
              return {
                poseRef: formatAtlasReference(parsed.atlasId, variantAngle),
                cameraAngle: variantAngle,
              };
            }
            const parsedAngle = chosenChip?.ref
              ? parseAtlasReference(chosenChip.ref).angle
              : undefined;
            return {
              poseRef: chosenChip?.ref,
              cameraAngle: chosenChip?.angle || parsedAngle || draft.poseAngle,
            };
          })
        : undefined;

      const inlineAssets = await collectVaultInlineAssets(user?.id, [
        draft.faceRef?.ref,
        draft.modelRef?.ref,
        ...draft.outfitRefs.map((o) => o.ref),
        ...draft.accessoryRefs.map((a) => a.ref),
        ...draft.poseRefs.map((p) => p.ref),
        draft.productRef?.ref,
      ]);

      const res = await fetch("/api/jobs/image", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          idempotencyKey,
          jobType: seriesMode ? "image_series" : "image",
          model,
          outputCount: effectiveCount,
          character:
            draft.faceRef || draft.modelRef || draft.characterProfileId
              ? {
                  profileId: draft.characterProfileId,
                  referenceImage: draft.faceRef?.ref || draft.modelRef?.ref,
                  modelBodyRef: draft.modelRef?.ref,
                  identityLock: draft.identityLock,
                }
              : undefined,
          outfit: {
            referenceImages: draft.outfitRefs.map((o) => o.ref),
            accessories: draft.accessoryRefs.map((a) => a.ref),
            description: outfitDescription,
            outfitLock: draft.outfitLock,
          },
          pose: {
            referenceImages: draft.poseRefs.map((p) => p.ref),
            description: poseDescription,
            cameraAngle:
              draft.poseRefs[0]?.angle ||
              (draft.poseRefs[0]?.ref
                ? parseAtlasReference(draft.poseRefs[0].ref).angle
                : undefined) ||
              draft.poseAngle,
            poseLock,
          },
          product:
            draft.productName || draft.productRef
              ? {
                  productId: draft.productId,
                  referenceImages: draft.productRef ? [draft.productRef.ref] : [],
                  name: draft.productName,
                  description: draft.productDescription,
                  exactColors: draft.productColors,
                  exactMaterials: draft.productMaterials,
                  preservePackaging: draft.preservePackaging,
                  preserveLogoText: draft.preserveLogoText,
                }
              : undefined,
          scene,
          background,
          style,
          realismLevel,
          lighting,
          cameraAngle,
          lens,
          depthOfField,
          aspectRatio,
          resolution,
          negativePrompt,
          autoVariations,
          manualPromptOverride: useManualPrompt ? manualOverride : undefined,
          seriesVariants,
          ...(inlineAssets ? { inlineAssets } : {}),
        }),
      });
      const parsedRes = await readApiJson<{
        job: JobPollRecord & { outputCount: number };
        items?: JobPollItem[];
      }>(res, locale);
      if (!parsedRes.ok || !parsedRes.data) {
        throw new Error(parsedRes.errorMessage || "Image generation request failed");
      }
      const data = parsedRes.data;
      imageIdempotencyKeyRef.current = null;
      setActiveJob({ job: data.job, items: data.items ?? [] });
      if (user) {
        void saveVaultJobSnapshot(
          user.id,
          { job: data.job, items: data.items ?? [] },
          {
            jobType: seriesMode ? "image_series" : "image",
            provider: cap.provider,
            promptText: useManualPrompt
              ? manualOverride
              : composedPreview.finalPromptText,
          }
        );
      }
      const engineName = cap.provider === "kling" ? "Kling AI" : "Gemini";
      if (data.job.status === "failed") {
        pushToast({
          kind: "error",
          title:
            locale === "vi"
              ? `Tác vụ ${engineName} gặp lỗi`
              : `${engineName} image job failed`,
          description: data.job.errorMessage || undefined,
        });
      } else {
        pushToast({
          kind: "success",
          title:
            data.job.status === "completed"
              ? locale === "vi"
                ? `Đã tạo ảnh ${engineName} thành công!`
                : `${engineName} image generated!`
              : locale === "vi"
                ? `Đã khởi tạo tác vụ ${engineName}`
                : `${engineName} image job queued`,
          description: `${data.job.model} · ${data.job.outputCount} image(s)`,
        });
      }
    } catch (err) {
      pushToast({
        kind: "error",
        title: locale === "vi" ? "Không thể tạo ảnh" : "Generation failed",
        description: err instanceof Error ? err.message : "Error",
      });
    } finally {
      setSubmitting(false);
      inFlightImageSubmitRef.current = false;
    }
  }

  async function handleRetryImageJob() {
    if (!activeJob || retryingImageJob) return;
    setRetryingImageJob(true);
    try {
      const res = await fetch(`/api/jobs/${activeJob.job.id}/retry`, {
        method: "POST",
      });
      const parsed = await readApiJson<{
        job: JobPollRecord;
        items?: JobPollItem[];
      }>(res, locale);
      if (!parsed.ok || !parsed.data) {
        throw new Error(parsed.errorMessage || "Retry failed");
      }
      setActiveJob({
        job: parsed.data.job,
        items: parsed.data.items ?? activeJob.items,
      });
      pushToast({
        kind: "success",
        title:
          locale === "vi"
            ? "Đang thử lại các ảnh bị lỗi"
            : "Retrying failed image items",
      });
    } catch (err) {
      pushToast({
        kind: "error",
        title: locale === "vi" ? "Lỗi thử lại" : "Retry failed",
        description: err instanceof Error ? err.message : "Retry failed",
      });
    } finally {
      setRetryingImageJob(false);
    }
  }

  function handleRunClick() {
    if (outputCount >= 4 || seriesMode) {
      setShowBatchConfirm(true);
      return;
    }
    void submitImageGeneration();
  }

  const rightPreview = (
    <div className="space-y-4">
      <div className="flex items-center justify-between">
        <h3 className="text-sm font-bold">{t.common.preview}</h3>
        {activeJob && (
          <span
            className={`rounded-full px-2.5 py-0.5 text-[11px] font-semibold ${
              activeJob.job.errorCode === "PARTIAL_RESULT" ||
              activeJob.job.options?.completionState === "partial"
                ? "bg-amber-500/15 text-amber-300"
                : "bg-indigo-500/15 text-indigo-300"
            }`}
          >
            {activeJob.job.errorCode === "PARTIAL_RESULT" ||
            activeJob.job.options?.completionState === "partial"
              ? `${locale === "vi" ? "Một phần" : "Partial"} (${activeJob.job.progressPct}%)`
              : `${activeJob.job.status} (${activeJob.job.progressPct}%)`}
          </span>
        )}
      </div>

      {!activeJob ? (
        <div className="rounded-xl border border-dashed border-[var(--border-subtle)] p-6 text-center text-xs text-[var(--text-secondary)]">
          <Sparkles className="mx-auto mb-2 h-6 w-6 text-indigo-400" />
          {locale === "vi"
            ? "Kết quả ảnh Gemini và độ phân giải pixel thực tế sẽ hiển thị tại đây."
            : "Generated Gemini images and actual pixel dimensions will appear here."}
        </div>
      ) : (
        <div className="space-y-3">
          {activeJob.job.errorMessage && (
            <div
              className={`rounded-xl border p-3 text-xs ${
                activeJob.job.errorCode === "PARTIAL_RESULT" ||
                activeJob.job.options?.completionState === "partial"
                  ? "border-amber-500/40 bg-amber-500/10 text-amber-200"
                  : "border-rose-500/30 bg-rose-500/10 text-rose-200"
              }`}
            >
              <div>{activeJob.job.errorMessage}</div>
              {activeJob.job.status === "failed" && (
                <button
                  type="button"
                  disabled={retryingImageJob}
                  onClick={() => void handleRetryImageJob()}
                  className="mt-2 inline-flex items-center gap-1 rounded-lg border border-amber-500/40 bg-amber-500/15 px-2.5 py-1 text-[11px] font-semibold text-amber-200 hover:bg-amber-500/25 disabled:opacity-50"
                >
                  <RefreshCw
                    className={`h-3 w-3 ${retryingImageJob ? "animate-spin" : ""}`}
                  />
                  {locale === "vi"
                    ? "Thử lại ảnh lỗi (giữ ảnh đã tạo)"
                    : "Retry Failed Images"}
                </button>
              )}
            </div>
          )}

          {activeJob.items.map((item) => (
            <div
              key={item.id}
              className="overflow-hidden rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-2"
            >
              {item.signedUrl ? (
                <div className="group relative">
                  <img
                    src={item.signedUrl}
                    alt={`Result ${item.itemIndex + 1}`}
                    onClick={() => {
                      setZoomActualPixels(false);
                      setZoomLightboxItem({
                        url: item.signedUrl!,
                        index: item.itemIndex + 1,
                        width: item.actualWidth,
                        height: item.actualHeight,
                        mimeType: item.mimeType,
                      });
                    }}
                    className="w-full cursor-zoom-in rounded-lg bg-black/25 object-contain"
                  />
                  <button
                    type="button"
                    onClick={() => {
                      setZoomActualPixels(true);
                      setZoomLightboxItem({
                        url: item.signedUrl!,
                        index: item.itemIndex + 1,
                        width: item.actualWidth,
                        height: item.actualHeight,
                        mimeType: item.mimeType,
                      });
                    }}
                    className="absolute right-2 bottom-2 inline-flex items-center gap-1 rounded-lg border border-white/20 bg-black/75 px-2 py-1 text-[10px] font-semibold text-white backdrop-blur hover:bg-indigo-600"
                  >
                    <ZoomIn className="h-3 w-3" />
                    {locale === "vi" ? "Soi nét 1:1" : "Zoom 1:1"}
                  </button>
                </div>
              ) : (
                <div className="flex h-40 items-center justify-center text-xs text-[var(--text-secondary)]">
                  {item.status === "failed" ? (
                    <span className="px-3 text-center text-rose-300">
                      {item.errorMessage || "Failed"}
                    </span>
                  ) : (
                    <Loader2 className="h-5 w-5 animate-spin text-indigo-400" />
                  )}
                </div>
              )}

              <div className="mt-2 space-y-1.5 px-1 text-[11px]">
                <div className="flex items-center justify-between">
                  <span className="font-semibold">#{item.itemIndex + 1}</span>
                  <span className="text-[var(--text-secondary)]">
                    {item.actualWidth && item.actualHeight
                      ? `${item.actualWidth}×${item.actualHeight}px`
                      : item.status}
                  </span>
                </div>

                {item.signedUrl && item.outputAssetId && (
                  <div className="grid grid-cols-2 gap-1.5 pt-1">
                    <button
                      type="button"
                      onClick={() => {
                        updateDraft({
                          videoFirstFrameAssetId: item.outputAssetId!,
                          videoFirstFrameUrl: item.signedUrl,
                          videoAspectRatio: activeJob.job.aspectRatio,
                        });
                        router.push("/studio/video");
                      }}
                      className="inline-flex items-center justify-center gap-1 rounded-lg bg-indigo-600 px-2 py-1.5 text-[11px] font-semibold text-white hover:bg-indigo-500"
                    >
                      <Video className="h-3 w-3" />
                      {locale === "vi" ? "Tạo video" : "To Video"}
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        updateDraft({
                          videoFirstFrameAssetId: item.outputAssetId!,
                          videoFirstFrameUrl: item.signedUrl,
                        });
                        router.push("/studio/ideas");
                      }}
                      className="inline-flex items-center justify-center gap-1 rounded-lg border border-[var(--border-subtle)] px-2 py-1.5 text-[11px] font-semibold hover:bg-[var(--bg-surface)]"
                    >
                      <Lightbulb className="h-3 w-3 text-amber-400" />
                      {locale === "vi" ? "Ý tưởng" : "Ideas"}
                    </button>
                    <a
                      href={buildDownloadHref(item.signedUrl)}
                      download={`${activeEngine}-${activeJob.job.id.slice(0, 8)}-${item.itemIndex + 1}.${
                        item.mimeType === "image/jpeg" ? "jpg" : "png"
                      }`}
                      className="col-span-2 inline-flex items-center justify-center gap-1 rounded-lg border border-[var(--border-subtle)] px-2 py-1 text-[11px] hover:bg-[var(--bg-surface)]"
                    >
                      <Download className="h-3 w-3" />
                      {t.common.download}
                    </a>
                  </div>
                )}
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );

  return (
    <StudioShell rightPanel={rightPreview}>
      <div className="space-y-6">
        <div>
          <h1 className="text-2xl font-bold">{t.imageWizard.title}</h1>
          <p className="mt-1 text-sm text-[var(--text-secondary)]">
            {t.imageWizard.subtitle}
          </p>
        </div>

        {/* Live Active Reference Visual Strip (1:1 Face, 1:1 Outfit, Pose, Product) */}
        {(draft.faceRef ||
          draft.modelRef ||
          draft.outfitRefs.length > 0 ||
          draft.poseRefs.length > 0 ||
          draft.productRef) && (
          <div className="studio-card space-y-2.5 p-4">
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
              <span className="font-bold text-indigo-300">
                {locale === "vi"
                  ? "Bộ ảnh tham chiếu gốc đang khóa cho Gemini (1:1 Khuôn mặt & 1:1 Trang phục):"
                  : "Active Locked Reference Blueprints for Gemini (1:1 Face & 1:1 Outfit):"}
              </span>
              {draft.outfitRefs.length > 1 && (
                <button
                  type="button"
                  onClick={() =>
                    updateDraft({
                      outfitRefs: [draft.outfitRefs[draft.outfitRefs.length - 1]],
                    })
                  }
                  className="rounded-lg border border-amber-500/40 bg-amber-500/15 px-2.5 py-1 text-[11px] font-semibold text-amber-200 hover:bg-amber-500/25"
                >
                  {locale === "vi"
                    ? `Đang có ${draft.outfitRefs.length} trang phục — Chỉ giữ mẫu mới nhất`
                    : `${draft.outfitRefs.length} outfits active — Keep latest only`}
                </button>
              )}
            </div>
            <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4">
              {/* Face Chip */}
              {(draft.faceRef || draft.modelRef) && (
                <div className="flex items-center gap-2.5 rounded-xl border border-emerald-500/35 bg-emerald-500/10 p-2 text-xs">
                  <img
                    src={
                      draft.faceRef?.thumbUrl ||
                      (draft.faceRef?.ref.startsWith("atlas:")
                        ? `/api/atlas/preview?id=${encodeURIComponent(draft.faceRef.ref)}&variant=thumb`
                        : draft.modelRef?.thumbUrl ||
                          (draft.modelRef?.ref.startsWith("atlas:")
                            ? `/api/atlas/preview?id=${encodeURIComponent(draft.modelRef.ref)}&variant=thumb`
                            : ""))
                    }
                    alt="Face Ref"
                    className="h-12 w-10 shrink-0 rounded-lg bg-black/30 object-cover"
                  />
                  <div className="min-w-0 flex-1">
                    <div className="text-[10px] font-bold text-emerald-300">
                      {locale === "vi" ? "KHUÔN MẶT 1:1" : "1:1 FACE LOCK"}
                    </div>
                    <div className="truncate font-medium">
                      {draft.faceRef?.label || draft.modelRef?.label}
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() =>
                      updateDraft({ faceRef: undefined, modelRef: undefined })
                    }
                    className="text-rose-300 hover:text-rose-200"
                  >
                    ✕
                  </button>
                </div>
              )}

              {/* Outfit Chips */}
              {draft.outfitRefs.map((o) => (
                <div
                  key={o.ref}
                  className="flex items-center gap-2.5 rounded-xl border border-fuchsia-500/35 bg-fuchsia-500/10 p-2 text-xs"
                >
                  <img
                    src={
                      o.thumbUrl ||
                      (o.ref.startsWith("atlas:")
                        ? `/api/atlas/preview?id=${encodeURIComponent(o.ref)}&variant=thumb`
                        : "")
                    }
                    alt={o.label}
                    className="h-12 w-10 shrink-0 rounded-lg bg-black/30 object-cover"
                  />
                  <div className="min-w-0 flex-1">
                    <div className="text-[10px] font-bold text-fuchsia-300">
                      {locale === "vi" ? "TRANG PHỤC 1:1" : "1:1 OUTFIT LOCK"}
                    </div>
                    <div className="truncate font-medium">{o.label}</div>
                  </div>
                  <button
                    type="button"
                    onClick={() =>
                      updateDraft({
                        outfitRefs: draft.outfitRefs.filter((x) => x.ref !== o.ref),
                      })
                    }
                    className="text-rose-300 hover:text-rose-200"
                  >
                    ✕
                  </button>
                </div>
              ))}

              {/* Primary Pose Chip */}
              {draft.poseRefs[0] && (
                <div className="flex items-center gap-2.5 rounded-xl border border-sky-500/35 bg-sky-500/10 p-2 text-xs">
                  <img
                    src={
                      draft.poseRefs[0].thumbUrl ||
                      (draft.poseRefs[0].ref.startsWith("atlas:")
                        ? `/api/atlas/preview?id=${encodeURIComponent(draft.poseRefs[0].ref)}&variant=thumb`
                        : "")
                    }
                    alt={draft.poseRefs[0].label}
                    className="h-12 w-10 shrink-0 rounded-lg bg-black/30 object-cover"
                  />
                  <div className="min-w-0 flex-1">
                    <div className="text-[10px] font-bold text-sky-300">
                      {locale === "vi"
                        ? `TƯ THẾ (${draft.poseRefs.length})`
                        : `POSE (${draft.poseRefs.length})`}
                    </div>
                    <div className="truncate font-medium">
                      {draft.poseRefs[0].label}
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => updateDraft({ poseRefs: [] })}
                    className="text-rose-300 hover:text-rose-200"
                  >
                    ✕
                  </button>
                </div>
              )}

              {/* Product Chip */}
              {draft.productRef && (
                <div className="flex items-center gap-2.5 rounded-xl border border-amber-500/35 bg-amber-500/10 p-2 text-xs">
                  {draft.productRef.thumbUrl && (
                    <img
                      src={draft.productRef.thumbUrl}
                      alt={draft.productRef.label}
                      className="h-12 w-10 shrink-0 rounded-lg bg-black/30 object-cover"
                    />
                  )}
                  <div className="min-w-0 flex-1">
                    <div className="text-[10px] font-bold text-amber-300">
                      {locale === "vi" ? "SẢN PHẨM 1:1" : "1:1 PRODUCT"}
                    </div>
                    <div className="truncate font-medium">
                      {draft.productName || draft.productRef.label}
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => updateDraft({ productRef: undefined })}
                    className="text-rose-300 hover:text-rose-200"
                  >
                    ✕
                  </button>
                </div>
              )}
            </div>
          </div>
        )}

        {/* AI Image Engine Switcher (Google Gemini vs Kling AI) */}
        <div className="studio-card flex flex-wrap items-center justify-between gap-3 p-3.5">
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-xs font-bold text-[var(--text-secondary)]">
              {locale === "vi" ? "Nền tảng tạo ảnh AI:" : "AI Image Engine:"}
            </span>
            <button
              type="button"
              onClick={() => handleSelectImageEngine("gemini")}
              className={`rounded-xl border px-3.5 py-1.5 text-xs font-bold transition ${
                activeEngine === "gemini"
                  ? "border-indigo-500 bg-indigo-500/20 text-indigo-300"
                  : "border-[var(--border-subtle)] bg-[var(--bg-elevated)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
              }`}
            >
              Google Gemini (Nano Banana Pro / 3)
            </button>
            <button
              type="button"
              onClick={() => handleSelectImageEngine("kling")}
              className={`rounded-xl border px-3.5 py-1.5 text-xs font-bold transition ${
                activeEngine === "kling"
                  ? "border-fuchsia-500 bg-fuchsia-500/20 text-fuchsia-200"
                  : "border-[var(--border-subtle)] bg-[var(--bg-elevated)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
              }`}
            >
              Kling AI Image (4.0 Omni / 3.0 / 2.1 / 1.5)
            </button>
          </div>
          <div className="flex flex-wrap items-center gap-2 text-xs">
            <span className="text-[var(--text-secondary)]">Model:</span>
            <select
              value={model}
              onChange={(e) => setModel(e.target.value)}
              className="studio-input px-2.5 py-1.5 text-xs font-semibold"
            >
              {engineImageModels.map((m) => (
                <option key={m.id} value={m.id}>
                  {m.displayName}
                </option>
              ))}
            </select>

            <div className="flex items-center gap-1 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-0.5">
              {(["2K", "4K", "8K"] as const)
                .filter((r) => cap.supportedResolutions.includes(r))
                .map((rOpt) => (
                  <button
                    key={rOpt}
                    type="button"
                    onClick={() => setResolution(rOpt)}
                    className={`rounded-lg px-2.5 py-1 text-[11px] font-bold transition ${
                      resolution === rOpt
                        ? "bg-emerald-600 text-white shadow-sm"
                        : "text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
                    }`}
                    title={
                      rOpt === "4K"
                        ? locale === "vi"
                          ? "4K Siêu Nét (~3072×5504px / 4096×4096px) — Khuyên dùng cho ảnh người mẫu toàn thân"
                          : "4K Ultra-Sharp (~3072×5504px) — Recommended for full-body models"
                        : undefined
                    }
                  >
                    {rOpt === "4K"
                      ? locale === "vi"
                        ? "4K Siêu Nét"
                        : "4K Ultra"
                      : rOpt === "2K"
                        ? "2K HD"
                        : "8K"}
                  </button>
                ))}
            </div>
          </div>
        </div>

        {/* 6-Step Progress Bar */}
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-6">
          {t.imageWizard.steps.map((label, idx) => (
            <button
              key={label}
              type="button"
              onClick={() => setActiveStep(idx)}
              className={`rounded-xl border px-3 py-2 text-left text-xs font-semibold transition ${
                activeStep === idx
                  ? "border-indigo-500 bg-indigo-500/15 text-indigo-300"
                  : "border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--text-secondary)] hover:bg-[var(--bg-elevated)]"
              }`}
            >
              {label}
            </button>
          ))}
        </div>

        {/* Step 1: Character / Face */}
        {activeStep === 0 && (
          <div className="studio-card space-y-4 p-5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="text-base font-bold">{t.imageWizard.steps[0]}</h2>
              <div className="flex gap-2">
                <Link
                  href="/library/faces"
                  className="rounded-lg border border-[var(--border-subtle)] px-3 py-1.5 text-xs font-semibold hover:bg-[var(--bg-elevated)]"
                >
                  {t.nav.facesLibrary}
                </Link>
                <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg bg-indigo-600 px-3 py-1.5 text-xs font-semibold text-white">
                  <Upload className="h-3.5 w-3.5" />
                  {uploadingKind === "face"
                    ? locale === "vi"
                      ? "Đang tải..."
                      : "Uploading..."
                    : t.common.upload}
                  <input
                    type="file"
                    accept="image/png,image/jpeg,image/webp,image/avif,image/*"
                    disabled={uploadingKind !== null}
                    className="hidden"
                    onChange={(e) => handleQuickUpload("face", e)}
                  />
                </label>
              </div>
            </div>

            <div className="grid gap-4 md:grid-cols-2">
              <div>
                <label className="mb-1 block text-xs font-semibold">
                  {locale === "vi" ? "Chọn Character Profile đã lưu" : "Saved Character Profile"}
                </label>
                <select
                  value={draft.characterProfileId ?? ""}
                  onChange={(e) => {
                    const id = e.target.value || undefined;
                    const found = characters.find((c) => c.id === id);
                    updateDraft({
                      characterProfileId: id,
                      ...(found
                        ? {
                            faceRef: {
                              ref: found.primaryFaceRef,
                              label: `${found.name} (${found.characterCode})`,
                            },
                          }
                        : {}),
                    });
                  }}
                  className="studio-input w-full px-3 py-2 text-xs"
                >
                  <option value="">
                    {locale === "vi" ? "-- Chọn hồ sơ hoặc dùng ảnh mặt riêng --" : "-- Select profile or use face ref --"}
                  </option>
                  {characters.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.characterCode} · {c.name}
                    </option>
                  ))}
                </select>
              </div>

              <div className="flex items-end">
                <label className="flex items-center gap-2 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-3.5 py-2.5 text-xs font-semibold">
                  <input
                    type="checkbox"
                    checked={draft.identityLock}
                    onChange={(e) => updateDraft({ identityLock: e.target.checked })}
                  />
                  <Lock className="h-3.5 w-3.5 text-emerald-400" />
                  {t.imageWizard.identityLock}
                </label>
              </div>
            </div>

            <div className="space-y-1 text-xs text-[var(--text-secondary)]">
              <p>
                {locale === "vi" ? "Khuôn mặt đang chọn:" : "Active face reference:"}{" "}
                <strong className="text-[var(--text-primary)]">
                  {draft.faceRef?.label || (locale === "vi" ? "Chưa chọn" : "None")}
                </strong>
                {draft.faceRef?.fullInputUrl && (
                  <span className="ml-2 font-mono text-[10px] text-emerald-300">
                    (HD Input: {draft.faceRef.fullInputUrl})
                  </span>
                )}
              </p>
              {draft.modelRef && (
                <p>
                  {locale === "vi" ? "Người mẫu styling:" : "Styling model reference:"}{" "}
                  <strong className="text-[var(--text-primary)]">
                    {draft.modelRef.label}
                  </strong>
                  {draft.modelRef.fullInputUrl && (
                    <span className="ml-2 font-mono text-[10px] text-emerald-300">
                      (HD Input: {draft.modelRef.fullInputUrl})
                    </span>
                  )}
                </p>
              )}
            </div>
            <p className="text-[11px] text-amber-300">
              {t.imageWizard.consistencyDisclaimer}
            </p>
          </div>
        )}

        {/* Step 2: Outfit */}
        {activeStep === 1 && (
          <div className="studio-card space-y-4 p-5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="text-base font-bold">{t.imageWizard.steps[1]}</h2>
              <div className="flex gap-2">
                <Link
                  href="/library/outfits"
                  className="rounded-lg border border-[var(--border-subtle)] px-3 py-1.5 text-xs font-semibold hover:bg-[var(--bg-elevated)]"
                >
                  {t.nav.outfitsLibrary}
                </Link>
                <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg bg-indigo-600 px-3 py-1.5 text-xs font-semibold text-white">
                  <Upload className="h-3.5 w-3.5" />
                  {uploadingKind === "outfit"
                    ? locale === "vi"
                      ? "Đang tải..."
                      : "Uploading..."
                    : t.common.upload}
                  <input
                    type="file"
                    accept="image/png,image/jpeg,image/webp,image/avif,image/*"
                    disabled={uploadingKind !== null}
                    className="hidden"
                    onChange={(e) => handleQuickUpload("outfit", e)}
                  />
                </label>
              </div>
            </div>

            <div className="flex flex-wrap gap-3">
              <label className="flex w-fit items-center gap-2 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-3.5 py-2 text-xs font-semibold">
                <input
                  type="checkbox"
                  checked={draft.outfitLock}
                  onChange={(e) => updateDraft({ outfitLock: e.target.checked })}
                />
                {t.imageWizard.outfitLock}
              </label>

              <label className="flex w-fit items-center gap-2 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-3.5 py-2 text-xs font-semibold">
                <input
                  type="checkbox"
                  checked={layerOutfitUpload}
                  onChange={(e) => setLayerOutfitUpload(e.target.checked)}
                />
                {locale === "vi"
                  ? "Phối ghép nhiều món khi tải ảnh lên (Tắt = Thay thế đúng 1 mẫu trang phục 1:1)"
                  : "Layer multiple pieces on upload (Off = Replace with exact 1:1 single outfit)"}
              </label>
            </div>

            <div>
              <label className="mb-1 block text-xs font-semibold">
                {locale === "vi" ? "Mô tả chi tiết trang phục bổ sung" : "Additional Outfit Notes"}
              </label>
              <textarea
                rows={3}
                value={outfitDescription}
                onChange={(e) => setOutfitDescription(e.target.value)}
                placeholder={
                  locale === "vi"
                    ? "VD: Áo blazer linen màu kem, quần suông đồng bộ..."
                    : "e.g., Tailored ivory linen blazer with matching trousers..."
                }
                className="studio-input w-full px-3 py-2 text-xs"
              />
            </div>

            <div className="flex flex-wrap gap-2">
              {draft.outfitRefs.map((o) => (
                <span
                  key={o.ref}
                  title={o.fullInputUrl || o.ref}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-indigo-500/15 px-2.5 py-1 text-xs"
                >
                  <span>{o.label}</span>
                  {o.fullInputUrl && (
                    <span className="font-mono text-[10px] text-emerald-300">
                      [{o.fullInputUrl.split("/").pop()}]
                    </span>
                  )}
                  <button
                    type="button"
                    onClick={() =>
                      updateDraft({
                        outfitRefs: draft.outfitRefs.filter((x) => x.ref !== o.ref),
                      })
                    }
                    className="text-rose-300"
                  >
                    ✕
                  </button>
                </span>
              ))}
            </div>
          </div>
        )}

        {/* Step 3: Pose */}
        {activeStep === 2 && (
          <div className="studio-card space-y-4 p-5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="text-base font-bold">{t.imageWizard.steps[2]}</h2>
              <div className="flex gap-2">
                <Link
                  href="/library/poses"
                  className="rounded-lg border border-[var(--border-subtle)] px-3 py-1.5 text-xs font-semibold hover:bg-[var(--bg-elevated)]"
                >
                  {t.nav.posesLibrary}
                </Link>
                <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg bg-indigo-600 px-3 py-1.5 text-xs font-semibold text-white">
                  <Upload className="h-3.5 w-3.5" />
                  {uploadingKind === "pose"
                    ? locale === "vi"
                      ? "Đang tải..."
                      : "Uploading..."
                    : t.common.upload}
                  <input
                    type="file"
                    accept="image/png,image/jpeg,image/webp,image/avif,image/*"
                    disabled={uploadingKind !== null}
                    className="hidden"
                    onChange={(e) => handleQuickUpload("pose", e)}
                  />
                </label>
              </div>
            </div>

            <div className="grid gap-3 sm:grid-cols-3">
              <div>
                <label className="mb-1 block text-xs font-semibold">
                  {locale === "vi" ? "Góc nhìn tư thế" : "Pose View Angle"}
                </label>
                <select
                  value={draft.poseAngle}
                  onChange={(e) => {
                    const nextAngle = e.target.value;
                    const suffixForFile = nextAngle === "diagonal" ? "diag" : nextAngle;
                    updateDraft({
                      poseAngle: nextAngle,
                      ...(draft.poseRefs.length > 0
                        ? {
                            poseRefs: draft.poseRefs.map((chip) => {
                              if (!chip.ref.startsWith("atlas:pose:")) return chip;
                              const baseId = parseAtlasReference(chip.ref).atlasId;
                              const baseTitle = chip.label.replace(/\s*\([^)]+\)\s*$/, "");
                              const nextFullUrl = chip.fullInputUrl
                                ? chip.fullInputUrl.replace(
                                    /_(front|high|low|side|diag|diagonal)\.(png|webp|jpg)$/i,
                                    `_${suffixForFile}.$2`
                                  )
                                : chip.fullInputUrl;
                              return {
                                ...chip,
                                ref: formatAtlasReference(baseId, nextAngle),
                                label: `${baseTitle} (${nextAngle})`,
                                angle: nextAngle,
                                fullInputUrl: nextFullUrl,
                              };
                            }),
                          }
                        : {}),
                    });
                  }}
                  className="studio-input w-full px-3 py-2 text-xs"
                >
                  {["front", "diagonal", "side", "high", "low"].map((a) => (
                    <option key={a} value={a}>
                      {a === "front"
                        ? locale === "vi"
                          ? "front — Chính diện (0°)"
                          : "front — Frontal (0°)"
                        : a === "diagonal"
                          ? locale === "vi"
                            ? "diagonal — Góc chéo 3/4 (45°)"
                            : "diagonal — 3/4 Oblique (45°)"
                          : a === "side"
                            ? locale === "vi"
                              ? "side — Góc ngang (90°)"
                              : "side — Lateral Profile (90°)"
                            : a === "high"
                              ? locale === "vi"
                                ? "high — Góc cao từ trên xuống"
                                : "high — High-Angle Overhead"
                              : locale === "vi"
                                ? "low — Góc thấp từ dưới hất lên"
                                : "low — Low-Angle Upward"}
                    </option>
                  ))}
                </select>
              </div>
              <label className="flex items-center gap-2 self-end rounded-xl border border-emerald-500/30 bg-emerald-500/10 px-3.5 py-2 text-xs font-semibold text-emerald-200">
                <input
                  type="checkbox"
                  checked={poseLock}
                  onChange={(e) => setPoseLock(e.target.checked)}
                />
                <Lock className="h-3.5 w-3.5 text-emerald-400" />
                {locale === "vi"
                  ? "Khóa đúng tư thế & góc chụp"
                  : "Strict Pose & Camera Lock"}
              </label>
              <label className="flex items-center gap-2 self-end rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-3.5 py-2 text-xs font-semibold">
                <input
                  type="checkbox"
                  checked={seriesMode}
                  onChange={(e) => {
                    setSeriesMode(e.target.checked);
                    if (e.target.checked && outputCount < 4) setOutputCount(4);
                  }}
                />
                {t.imageWizard.seriesMode}
              </label>
            </div>

            {draft.poseRefs.length > 0 && (
              <div className="flex flex-wrap gap-2">
                {draft.poseRefs.map((p) => (
                  <span
                    key={p.ref}
                    title={p.fullInputUrl || p.ref}
                    className="inline-flex items-center gap-1.5 rounded-lg bg-sky-500/15 px-2.5 py-1 text-xs"
                  >
                    <span>{p.label}</span>
                    {p.fullInputUrl && (
                      <span className="font-mono text-[10px] text-emerald-300">
                        [{p.fullInputUrl.split("/").pop()}]
                      </span>
                    )}
                    <button
                      type="button"
                      onClick={() =>
                        updateDraft({
                          poseRefs: draft.poseRefs.filter((x) => x.ref !== p.ref),
                        })
                      }
                      className="text-rose-300"
                    >
                      ✕
                    </button>
                  </span>
                ))}
              </div>
            )}

            <textarea
              rows={2}
              value={poseDescription}
              onChange={(e) => setPoseDescription(e.target.value)}
              placeholder={
                locale === "vi"
                  ? "Mô tả thêm về dáng đứng, tay cầm sản phẩm, ánh mắt..."
                  : "Optional posture & hand placement cues..."
              }
              className="studio-input w-full px-3 py-2 text-xs"
            />
          </div>
        )}

        {/* Step 4: Product */}
        {activeStep === 3 && (
          <div className="studio-card space-y-4 p-5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="text-base font-bold">{t.imageWizard.steps[3]}</h2>
              <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg bg-indigo-600 px-3 py-1.5 text-xs font-semibold text-white">
                <Upload className="h-3.5 w-3.5" />
                {uploadingKind === "product"
                  ? locale === "vi"
                    ? "Đang tải..."
                    : "Uploading..."
                  : locale === "vi"
                    ? "Tải ảnh sản phẩm"
                    : "Upload Product"}
                <input
                  type="file"
                  accept="image/png,image/jpeg,image/webp,image/avif,image/*"
                  disabled={uploadingKind !== null}
                  className="hidden"
                  onChange={(e) => handleQuickUpload("product", e)}
                />
              </label>
            </div>

            <div>
              <label className="mb-1 block text-xs font-semibold">
                {locale === "vi" ? "Chọn từ thư viện sản phẩm" : "Saved Products"}
              </label>
              <select
                value={draft.productId ?? ""}
                onChange={(e) => {
                  const p = products.find((x) => x.id === e.target.value);
                  if (!p) {
                    updateDraft({
                      productId: undefined,
                      productRef: undefined,
                      productName: "",
                      productDescription: "",
                    });
                    return;
                  }
                  updateDraft({
                    productId: p.id,
                    productName: p.name,
                    productDescription: p.description,
                    productColors: p.exactColors,
                    productMaterials: p.exactMaterials,
                    preservePackaging: p.preservePackaging,
                    preserveLogoText: p.preserveLogoText,
                    productRef: p.referenceAssetIds[0]
                      ? {
                          ref: `asset:${p.referenceAssetIds[0]}`,
                          label: p.name,
                          thumbUrl: p.previewUrl,
                        }
                      : undefined,
                  });
                }}
                className="studio-input w-full px-3 py-2 text-xs"
              >
                <option value="">
                  {locale === "vi" ? "-- Không chọn sản phẩm --" : "-- No product --"}
                </option>
                {products.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))}
              </select>
            </div>

            <div className="grid gap-3 sm:grid-cols-2">
              <input
                value={draft.productName ?? ""}
                onChange={(e) => updateDraft({ productName: e.target.value })}
                placeholder={locale === "vi" ? "Tên sản phẩm" : "Product name"}
                className="studio-input px-3 py-2 text-xs"
              />
              <input
                value={draft.productColors ?? ""}
                onChange={(e) => updateDraft({ productColors: e.target.value })}
                placeholder={locale === "vi" ? "Màu sắc/chất liệu cần giữ chính xác" : "Exact colors & materials"}
                className="studio-input px-3 py-2 text-xs"
              />
            </div>

            <div className="flex flex-wrap gap-4 text-xs">
              <label className="flex items-center gap-2 font-semibold">
                <input
                  type="checkbox"
                  checked={draft.preservePackaging}
                  onChange={(e) => updateDraft({ preservePackaging: e.target.checked })}
                />
                {t.imageWizard.preservePackaging}
              </label>
              <label className="flex items-center gap-2 font-semibold">
                <input
                  type="checkbox"
                  checked={draft.preserveLogoText}
                  onChange={(e) => updateDraft({ preserveLogoText: e.target.checked })}
                />
                {t.imageWizard.preserveLogoText}
              </label>
            </div>
          </div>
        )}

        {/* Step 5: Scene & Photography */}
        {activeStep === 4 && (
          <div className="studio-card space-y-4 p-5">
            <h2 className="text-base font-bold">{t.imageWizard.steps[4]}</h2>
            <div className="grid gap-3 sm:grid-cols-2">
              <div>
                <label className="mb-1 block text-xs font-semibold">
                  {locale === "vi" ? "Bối cảnh (Scene)" : "Scene"}
                </label>
                <input
                  value={scene}
                  onChange={(e) => setScene(e.target.value)}
                  className="studio-input w-full px-3 py-2 text-xs"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-semibold">Background</label>
                <input
                  value={background}
                  onChange={(e) => setBackground(e.target.value)}
                  className="studio-input w-full px-3 py-2 text-xs"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-semibold">
                  {locale === "vi" ? "Phong cách" : "Style"}
                </label>
                <select
                  value={style}
                  onChange={(e) => setStyle(e.target.value as typeof style)}
                  className="studio-input w-full px-3 py-2 text-xs"
                >
                  {["studio", "editorial", "lifestyle", "commercial", "cinematic"].map(
                    (s) => (
                      <option key={s} value={s}>
                        {s}
                      </option>
                    )
                  )}
                </select>
              </div>
              <div>
                <label className="mb-1 block text-xs font-semibold">
                  {locale === "vi" ? "Mức độ chân thực" : "Realism Level"}
                </label>
                <select
                  value={realismLevel}
                  onChange={(e) => setRealismLevel(e.target.value as typeof realismLevel)}
                  className="studio-input w-full px-3 py-2 text-xs"
                >
                  <option value="photorealistic">Photorealistic Commercial</option>
                  <option value="hyperreal">Hyperreal Macro Detail</option>
                  <option value="editorial_film">Editorial 35mm Film</option>
                </select>
              </div>
              <div>
                <label className="mb-1 block text-xs font-semibold">
                  {locale === "vi" ? "Ánh sáng" : "Lighting"}
                </label>
                <input
                  value={lighting}
                  onChange={(e) => setLighting(e.target.value)}
                  className="studio-input w-full px-3 py-2 text-xs"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-semibold">
                  {locale === "vi" ? "Góc máy (Camera Angle)" : "Camera Angle"}
                </label>
                <select
                  value={cameraAngle}
                  onChange={(e) => setCameraAngle(e.target.value)}
                  className="studio-input w-full px-3 py-2 text-xs"
                >
                  <option value="match_pose_reference">
                    {locale === "vi"
                      ? "Tự động khớp 100% theo Ảnh Tư thế & Góc nhìn đã chọn (Khuyến nghị)"
                      : "Strictly match Pose Reference angle & framing 100% (Recommended)"}
                  </option>
                  <option value="full-body eye-level commercial shot">
                    {locale === "vi" ? "Toàn thân ngang tầm mắt (Full-body Eye-level)" : "Full-body Eye-level"}
                  </option>
                  <option value="low-angle upward heroic full-body perspective">
                    {locale === "vi" ? "Góc thấp hất lên (Low-angle Upward)" : "Low-angle Upward"}
                  </option>
                  <option value="high-angle overhead downward perspective">
                    {locale === "vi" ? "Góc cao từ trên xuống (High-angle Overhead)" : "High-angle Overhead"}
                  </option>
                  <option value="three-quarter 45-degree diagonal editorial perspective">
                    {locale === "vi" ? "Góc chéo 3/4 (45° Diagonal)" : "3/4 Diagonal (45°)"}
                  </option>
                  <option value="90-degree lateral side profile shot">
                    {locale === "vi" ? "Góc ngang 90° (Side Profile)" : "90° Side Profile"}
                  </option>
                </select>
              </div>
              <div>
                <label className="mb-1 block text-xs font-semibold">
                  {locale === "vi" ? "Ống kính (Lens)" : "Lens"}
                </label>
                <select
                  value={lens}
                  onChange={(e) => setLens(e.target.value)}
                  className="studio-input w-full px-3 py-2 text-xs"
                >
                  <option value="auto_by_pose">
                    {locale === "vi"
                      ? "Tự động Medium-Format f/8 siêu nét theo Tư thế (35mm–50mm toàn thân)"
                      : "Auto Medium-Format f/8 Tack-Sharp matched to Pose (35mm–50mm full-body)"}
                  </option>
                  <option value="35mm medium-format f/8 full-frame studio prime">
                    35mm f/8 Full-Body Tack-Sharp Studio Prime
                  </option>
                  <option value="50mm medium-format f/8 commercial studio prime">
                    50mm f/8 Commercial Ultra-Sharp Prime
                  </option>
                  <option value="85mm medium-format f/5.6 high-acuity portrait prime">
                    85mm f/5.6 High-Acuity Close-up Portrait Prime
                  </option>
                </select>
              </div>
              <div>
                <label className="mb-1 block text-xs font-semibold">
                  {locale === "vi" ? "Độ sâu trường ảnh" : "Depth of Field"}
                </label>
                <input
                  value={depthOfField}
                  onChange={(e) => setDepthOfField(e.target.value)}
                  className="studio-input w-full px-3 py-2 text-xs"
                />
              </div>
            </div>
            <div>
              <label className="mb-1 block text-xs font-semibold">Negative Prompt</label>
              <input
                value={negativePrompt}
                onChange={(e) => setNegativePrompt(e.target.value)}
                className="studio-input w-full px-3 py-2 text-xs"
              />
            </div>
          </div>
        )}

        {/* Step 6: Specs, Aspect Ratio, Resolution, Prompt Composer */}
        {activeStep === 5 && (
          <div className="space-y-5">
            <div className="studio-card space-y-4 p-5">
              <h2 className="text-base font-bold">{t.imageWizard.steps[5]}</h2>

              <div className="grid gap-3 md:grid-cols-2">
                <div>
                  <label className="mb-1 block text-xs font-semibold">
                    {activeEngine === "kling"
                      ? locale === "vi"
                        ? "Model tạo ảnh Kling AI"
                        : "Kling AI Image Model"
                      : "Google Gemini Image Model"}
                  </label>
                  <select
                    value={model}
                    onChange={(e) => setModel(e.target.value)}
                    className="studio-input w-full px-3 py-2 text-xs"
                  >
                    {engineImageModels.map((m) => (
                      <option key={m.id} value={m.id}>
                        {m.displayName}
                      </option>
                    ))}
                  </select>
                  <p className="mt-1 text-[11px] text-[var(--text-secondary)]">
                    {locale === "vi" ? cap.notesVi : cap.notesEn}
                  </p>
                </div>

                <div>
                  <label className="mb-1 block text-xs font-semibold">
                    {locale === "vi" ? "Số lượng ảnh đầu ra" : "Output Image Count"}
                  </label>
                  <div className="flex flex-wrap gap-1.5">
                    {[1, 2, 4, 6, 8, 10].map((cnt) => (
                      <button
                        key={cnt}
                        type="button"
                        onClick={() => setOutputCount(cnt)}
                        className={`rounded-lg px-3 py-1.5 text-xs font-bold ${
                          outputCount === cnt
                            ? "bg-indigo-600 text-white"
                            : "border border-[var(--border-subtle)] bg-[var(--bg-elevated)]"
                        }`}
                      >
                        {cnt}
                      </button>
                    ))}
                  </div>
                </div>
              </div>

              <div>
                <label className="mb-2 block text-xs font-semibold">
                  {locale === "vi" ? "Tỷ lệ khung hình" : "Aspect Ratio"}
                </label>
                <AspectRatioSelector
                  value={aspectRatio}
                  supported={cap.supportedAspectRatios}
                  onChange={(r) => setAspectRatio(r)}
                  locale={locale}
                />
              </div>

              <div>
                <label className="mb-2 block text-xs font-semibold">
                  {locale === "vi" ? "Độ phân giải (theo năng lực API thực tế)" : "Resolution (Model-Supported)"}
                </label>
                <div className="flex flex-wrap gap-2">
                  {(["Auto", "1K", "2K", "4K", "8K"] as const).map((resOpt) => {
                    const supported = cap.supportedResolutions.includes(resOpt);
                    return (
                      <button
                        key={resOpt}
                        type="button"
                        disabled={!supported}
                        onClick={() => supported && setResolution(resOpt)}
                        className={`rounded-xl border px-4 py-2 text-xs font-bold ${
                          !supported
                            ? "cursor-not-allowed border-[var(--border-subtle)] opacity-35"
                            : resolution === resOpt
                              ? "border-indigo-500 bg-indigo-500/20 text-indigo-300"
                              : "border-[var(--border-subtle)] bg-[var(--bg-elevated)]"
                        }`}
                      >
                        {resOpt}
                        {resOpt === "Auto" ? " (2K)" : ""}
                        {resOpt === "4K" && supported
                          ? locale === "vi"
                            ? " · Siêu nét ⭐"
                            : " · Ultra ⭐"
                          : ""}
                        {resOpt === "8K" && !supported ? " (Nano Banana 3 only)" : ""}
                      </button>
                    );
                  })}
                </div>
                <p className="mt-1.5 text-[11px] text-emerald-300/90">
                  {locale === "vi"
                    ? "Mẹo độ nét: Với ảnh người mẫu toàn thân (9:16 / 3:4), nên giữ mức 4K Siêu Nét (~3072×5504px) để khuôn mặt, mắt, tóc và chi tiết vải sắc nét gấp 4 lần so với 2K và gấp 16 lần so với 1K."
                    : "Sharpness tip: For full-body 9:16 / 3:4 shots, use 4K Ultra (~3072×5504px) for 4× sharper facial & garment micro-detail than 2K."}
                </p>
              </div>

              <label className="flex items-center gap-2 text-xs font-semibold">
                <input
                  type="checkbox"
                  checked={autoVariations}
                  onChange={(e) => setAutoVariations(e.target.checked)}
                />
                {t.imageWizard.autoVariations}
              </label>
            </div>

            {/* Prompt Composer Inspector */}
            <div className="studio-card space-y-3 p-5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h3 className="flex items-center gap-1.5 text-sm font-bold">
                  <Wand2 className="h-4 w-4 text-indigo-400" />
                  Prompt Composer
                </h3>
                <label className="flex items-center gap-1.5 text-xs">
                  <input
                    type="checkbox"
                    checked={useManualPrompt}
                    onChange={(e) => {
                      const next = e.target.checked;
                      setUseManualPrompt(next);
                      if (next && !manualOverride) {
                        setManualOverride(composedPreview.finalPromptText);
                      }
                    }}
                  />
                  {t.imageWizard.manualPromptLabel}
                </label>
              </div>

              {composedPreview.warnings.length > 0 && (
                <div className="rounded-xl border border-amber-500/30 bg-amber-500/10 p-2.5 text-xs text-amber-200">
                  {composedPreview.warnings.join(" ")}
                </div>
              )}

              <div>
                <p className="mb-1 text-[11px] font-semibold text-[var(--text-secondary)]">
                  {t.imageWizard.structuredJsonLabel}
                </p>
                <pre className="max-h-44 overflow-auto rounded-xl bg-black/40 p-3 font-mono text-[11px] text-sky-200">
                  {JSON.stringify(composedPreview.structuredJson, null, 2)}
                </pre>
              </div>

              <div>
                <p className="mb-1 text-[11px] font-semibold text-[var(--text-secondary)]">
                  Final Prompt ({composedPreview.orderedReferenceRefs.length} refs attached)
                </p>
                {draft.poseRefs.length > 0 && (
              <div className="flex flex-wrap gap-2">
                {draft.poseRefs.map((p) => (
                  <span
                    key={p.ref}
                    title={p.fullInputUrl || p.ref}
                    className="inline-flex items-center gap-1.5 rounded-lg bg-sky-500/15 px-2.5 py-1 text-xs"
                  >
                    <span>{p.label}</span>
                    {p.fullInputUrl && (
                      <span className="font-mono text-[10px] text-emerald-300">
                        [{p.fullInputUrl.split("/").pop()}]
                      </span>
                    )}
                    <button
                      type="button"
                      onClick={() =>
                        updateDraft({
                          poseRefs: draft.poseRefs.filter((x) => x.ref !== p.ref),
                        })
                      }
                      className="text-rose-300"
                    >
                      ✕
                    </button>
                  </span>
                ))}
              </div>
            )}

            <textarea
                  rows={6}
                  readOnly={!useManualPrompt}
                  value={useManualPrompt ? manualOverride : composedPreview.finalPromptText}
                  onChange={(e) => setManualOverride(e.target.value)}
                  className="studio-input w-full p-3 font-mono text-[11px]"
                />
              </div>
            </div>
          </div>
        )}

        {/* Navigation & Submit Footer */}
        <div className="flex flex-wrap items-center justify-between gap-3 pt-2">
          <div className="flex gap-2">
            <button
              type="button"
              disabled={activeStep === 0}
              onClick={() => setActiveStep((s) => Math.max(0, s - 1))}
              className="rounded-xl border border-[var(--border-subtle)] px-4 py-2 text-xs font-semibold disabled:opacity-40"
            >
              {t.common.prev}
            </button>
            <button
              type="button"
              disabled={activeStep === 5}
              onClick={() => setActiveStep((s) => Math.min(5, s + 1))}
              className="rounded-xl border border-[var(--border-subtle)] px-4 py-2 text-xs font-semibold disabled:opacity-40"
            >
              {t.common.next}
            </button>
          </div>

          <button
            type="button"
            disabled={submitting}
            onClick={handleRunClick}
            className={`inline-flex items-center gap-2 rounded-xl px-5 py-2.5 text-xs font-bold text-white shadow disabled:opacity-50 ${
              activeEngine === "kling"
                ? "bg-fuchsia-600 hover:bg-fuchsia-500"
                : "bg-indigo-600 hover:bg-indigo-500"
            }`}
          >
            {submitting ? (
              <Loader2 className="h-4 w-4 animate-spin" />
            ) : (
              <CheckCircle2 className="h-4 w-4" />
            )}
            {activeEngine === "kling"
              ? locale === "vi"
                ? "Tạo ảnh với Kling AI"
                : "Generate with Kling AI"
              : t.imageWizard.generateBtn}{" "}
            (~${estimateImageJobCostUsd(model, resolution, outputCount).toFixed(2)})
          </button>
        </div>
      </div>

      <BatchConfirmDialog
        open={showBatchConfirm}
        locale={locale}
        taskLabel={`${model} · ${outputCount} images`}
        count={outputCount}
        estimatedCostUsd={estimateImageJobCostUsd(model, resolution, outputCount)}
        submitting={submitting}
        breakdown={{
          model,
          resolution,
          subtasks: outputCount,
        }}
        onCancel={() => setShowBatchConfirm(false)}
        onConfirm={() => {
          setShowBatchConfirm(false);
          void submitImageGeneration();
        }}
      />

      {/* Full-Resolution 1:1 Actual-Pixel Zoom Lightbox */}
      {zoomLightboxItem && (
        <div
          className="fixed inset-0 z-50 flex flex-col bg-black/92 backdrop-blur-sm"
          onClick={() => setZoomLightboxItem(null)}
        >
          <div
            className="flex flex-wrap items-center justify-between gap-2 border-b border-white/15 bg-black/70 px-4 py-2.5 text-xs text-white"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex flex-wrap items-center gap-2">
              <span className="font-bold">
                {locale === "vi"
                  ? `Ảnh gốc độ phân giải cao #${zoomLightboxItem.index}`
                  : `Full-Resolution Output #${zoomLightboxItem.index}`}
              </span>
              {zoomLightboxItem.width && zoomLightboxItem.height && (
                <span className="rounded-md bg-emerald-500/20 px-2 py-0.5 font-mono text-[11px] font-bold text-emerald-300">
                  {zoomLightboxItem.width}×{zoomLightboxItem.height}px
                </span>
              )}
              {zoomLightboxItem.mimeType && (
                <span className="rounded-md bg-white/10 px-2 py-0.5 font-mono text-[10px] uppercase text-slate-300">
                  {zoomLightboxItem.mimeType.replace("image/", "")}
                </span>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => setZoomActualPixels((v) => !v)}
                className={`inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-bold transition ${
                  zoomActualPixels
                    ? "border-emerald-400 bg-emerald-600 text-white"
                    : "border-white/20 bg-white/10 text-white hover:bg-white/20"
                }`}
              >
                {zoomActualPixels ? (
                  <Maximize2 className="h-3.5 w-3.5" />
                ) : (
                  <ZoomIn className="h-3.5 w-3.5" />
                )}
                {zoomActualPixels
                  ? locale === "vi"
                    ? "Đang xem Pixel gốc 1:1 (100%) — Bấm để vừa khung"
                    : "Viewing 1:1 Actual Pixels (100%) — Fit Screen"
                  : locale === "vi"
                    ? "Phóng đại Pixel gốc 1:1 (100%)"
                    : "Zoom 1:1 Actual Pixels (100%)"}
              </button>

              <a
                href={buildDownloadHref(zoomLightboxItem.url)}
                download={`studio-hd-${zoomLightboxItem.index}.${
                  zoomLightboxItem.mimeType === "image/jpeg" ? "jpg" : "png"
                }`}
                className="inline-flex items-center gap-1.5 rounded-lg bg-indigo-600 px-3 py-1.5 text-xs font-bold text-white hover:bg-indigo-500"
              >
                <Download className="h-3.5 w-3.5" />
                {locale === "vi" ? "Tải file gốc không nén" : "Download Original"}
              </a>

              <button
                type="button"
                onClick={() => setZoomLightboxItem(null)}
                className="inline-flex items-center gap-1 rounded-lg border border-white/20 bg-white/10 px-2.5 py-1.5 text-xs font-semibold text-white hover:bg-rose-600"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
          </div>

          <div
            className="flex flex-1 items-start justify-center overflow-auto p-4"
            onClick={() => setZoomLightboxItem(null)}
          >
            <img
              src={zoomLightboxItem.url}
              alt={`Full resolution #${zoomLightboxItem.index}`}
              onClick={(e) => {
                e.stopPropagation();
                setZoomActualPixels((v) => !v);
              }}
              style={
                zoomActualPixels && zoomLightboxItem.width
                  ? {
                      width: `${zoomLightboxItem.width}px`,
                      maxWidth: "none",
                      height: "auto",
                    }
                  : undefined
              }
              className={
                zoomActualPixels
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
