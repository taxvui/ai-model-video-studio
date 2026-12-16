"use client";

import React, { useCallback, useEffect, useState } from "react";
import {
  AlertTriangle,
  Crop,
  Download,
  Film,
  Loader2,
  Upload,
  XCircle,
} from "lucide-react";
import { StudioShell } from "@/components/layout/StudioShell";
import { useStudio } from "@/components/providers/StudioProvider";
import { AspectRatioSelector } from "@/components/studio/AspectRatioSelector";
import { BatchConfirmDialog } from "@/components/studio/BatchConfirmDialog";
import { SmartCropPadModal } from "@/components/studio/SmartCropPadModal";
import { readApiJson, uploadStudioAsset } from "@/lib/client/upload-asset";
import {
  clampToSupportedVideoDuration,
  estimateVideoJobCostUsd,
  getVideoModelCapability,
  KLING_EXTENDED_DURATIONS,
  VIDEO_MODEL_CAPABILITIES,
  type VideoAspectRatio,
  type VideoDuration,
  type VideoMode,
  type VideoResolution,
} from "@/lib/capabilities/matrix";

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
  };
  items: Array<{
    id: string;
    itemIndex: number;
    status: string;
    signedUrl: string | null;
    errorMessage: string | null;
    durationSeconds: number | null;
  }>;
}

export default function VideoStudioPage() {
  const { locale, user, t, draft, updateDraft, pushToast } = useStudio();

  const [mode, setMode] = useState<VideoMode>("image2video");
  const [model, setModel] = useState("kling-4.0");
  const [aspectRatio, setAspectRatio] = useState<VideoAspectRatio>(
    (draft.videoAspectRatio as VideoAspectRatio) || "9:16"
  );
  const [resolution, setResolution] = useState<VideoResolution>("1080p");
  const [durationSeconds, setDurationSeconds] = useState<VideoDuration>(() =>
    clampToSupportedVideoDuration(draft.videoDurationSeconds, "kling-4.0")
  );
  const [outputCount, setOutputCount] = useState(1);

  const [prompt, setPrompt] = useState(
    draft.videoPrompt ||
      "Smooth commercial camera push-in, natural subtle smile and posture shift, warm studio lighting, crisp fabric drape."
  );
  const [negativePrompt, setNegativePrompt] = useState(
    draft.videoNegativePrompt || "blurry face, warped hands, distorted brand logo, flicker"
  );
  const [nativeAudio, setNativeAudio] = useState(false);
  const [multiShot, setMultiShot] = useState(false);
  const [cameraControl, setCameraControl] = useState(draft.videoCameraControl || "push_in");
  const [modelMotion, setModelMotion] = useState("Subtle natural breathing and gentle turn");
  const [expression, setExpression] = useState("Confident warm editorial smile");
  const [productInteraction, setProductInteraction] = useState(
    "Hold product steadily toward camera lens"
  );
  const [motionSpeed, setMotionSpeed] = useState<"slow" | "normal" | "dynamic">("normal");
  const [filmingStyle, setFilmingStyle] = useState("Commercial cinema 24fps");
  const [audioPrompt, setAudioPrompt] = useState("");

  const [firstFrameId, setFirstFrameId] = useState(draft.videoFirstFrameAssetId || "");
  const [lastFrameId, setLastFrameId] = useState("");
  const [availableFrames, setAvailableFrames] = useState<AssetChoice[]>([]);

  const [cropModalOpen, setCropModalOpen] = useState(false);
  const [showConfirm, setShowConfirm] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [activeJob, setActiveJob] = useState<VideoJobStatus | null>(null);

  const cap = getVideoModelCapability(model);

  const loadFrames = useCallback(async () => {
    const [genRes, upRes, cropRes] = await Promise.all([
      fetch("/api/uploads?kind=generated_image").then((r) => (r.ok ? r.json() : { items: [] })),
      fetch("/api/uploads?kind=model").then((r) => (r.ok ? r.json() : { items: [] })),
      fetch("/api/uploads?kind=cropped_frame").then((r) => (r.ok ? r.json() : { items: [] })),
    ]);
    setAvailableFrames([
      ...(cropRes.items ?? []),
      ...(genRes.items ?? []),
      ...(upRes.items ?? []),
    ]);
  }, []);

  useEffect(() => {
    if (user) void loadFrames();
  }, [user, loadFrames]);

  useEffect(() => {
    if (!cap.supportedAspectRatios.includes(aspectRatio)) {
      setAspectRatio(cap.supportedAspectRatios[0]);
    }
    if (!cap.supportedResolutions.includes(resolution)) {
      setResolution(cap.supportedResolutions[0]);
    }
    if (!cap.supportedDurations.includes(durationSeconds)) {
      setDurationSeconds(clampToSupportedVideoDuration(durationSeconds, model));
    }
    if (!cap.supportsNativeAudio && nativeAudio) setNativeAudio(false);
    if (!cap.supportsMultiShot && multiShot) setMultiShot(false);
    if (!cap.supportsTailFrame && lastFrameId) setLastFrameId("");
  }, [cap, aspectRatio, resolution, durationSeconds, nativeAudio, multiShot, lastFrameId]);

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
    if (["completed", "failed", "cancelled"].includes(activeJob.job.status)) return;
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
        title: locale === "vi" ? "Đã tải First Frame" : "First Frame uploaded",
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

  async function handleCroppedFrameUpload(blob: Blob, width: number, height: number) {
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
        title: locale === "vi" ? "Đã chuẩn hóa First Frame" : "First Frame prepared",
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

    // Kling Image-to-Video accepts PNG/JPEG only; transcode WebP frames seamlessly in browser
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

  async function submitVideoJob() {
    setSubmitting(true);
    try {
      const resolvedFirstFrameId =
        mode === "image2video"
          ? await ensureKlingCompatibleFrameId(firstFrameId)
          : undefined;
      const resolvedLastFrameId =
        mode === "image2video" && lastFrameId
          ? await ensureKlingCompatibleFrameId(lastFrameId)
          : undefined;
      const safeDuration = clampToSupportedVideoDuration(durationSeconds, model);

      const res = await fetch("/api/jobs/video", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          mode,
          model,
          prompt,
          negativePrompt,
          firstFrameAssetId: resolvedFirstFrameId,
          lastFrameAssetId: resolvedLastFrameId,
          aspectRatio,
          resolution,
          durationSeconds: safeDuration,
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
      }>(res, locale);
      if (!parsedRes.ok || !parsedRes.data) {
        throw new Error(parsedRes.errorMessage || "Kling submission rejected");
      }
      const data = parsedRes.data;
      setActiveJob({ job: data.job, items: data.items ?? [] });
      pushToast({
        kind: "success",
        title: locale === "vi" ? "Đã gửi tác vụ Kling" : "Kling video task submitted",
        description: `Job ${data.job.id.slice(0, 8)} (${data.job.status})`,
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
    const res = await fetch(`/api/jobs/${activeJob.job.id}/cancel`, { method: "POST" });
    if (res.ok) {
      await pollJob(activeJob.job.id);
    }
  }

  const estCost = estimateVideoJobCostUsd(model, resolution, durationSeconds, outputCount);

  const rightPreview = (
    <div className="space-y-4">
      <h3 className="text-sm font-bold">{t.common.preview}</h3>
      {!activeJob ? (
        <div className="rounded-xl border border-dashed border-[var(--border-subtle)] p-6 text-center text-xs text-[var(--text-secondary)]">
          <Film className="mx-auto mb-2 h-6 w-6 text-indigo-400" />
          {locale === "vi"
            ? "Trạng thái render Kling (queued → processing → downloading → completed) và trình phát video sẽ hiển thị tại đây."
            : "Kling async progress and the final rendered video player will appear here."}
        </div>
      ) : (
        <div className="space-y-3">
          <div className="rounded-xl bg-[var(--bg-elevated)] p-3 text-xs">
            <div className="flex items-center justify-between font-semibold">
              <span>{t.jobs.statuses[activeJob.job.status as keyof typeof t.jobs.statuses] ?? activeJob.job.status}</span>
              <span>{activeJob.job.progressPct}%</span>
            </div>
            <div className="mt-2 h-1.5 w-full overflow-hidden rounded-full bg-black/40">
              <div
                className="h-full bg-indigo-500 transition-all"
                style={{ width: `${activeJob.job.progressPct}%` }}
              />
            </div>
            {!["completed", "failed", "cancelled"].includes(activeJob.job.status) && (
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

          {activeJob.items.map((item) => (
            <div
              key={item.id}
              className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-2.5 text-xs"
            >
              {item.signedUrl ? (
                <div className="space-y-2">
                  <video src={item.signedUrl} controls className="w-full rounded-lg" />
                  <a
                    href={`${item.signedUrl}&download=1`}
                    className="inline-flex w-full items-center justify-center gap-1.5 rounded-lg bg-indigo-600 px-3 py-1.5 font-semibold text-white"
                  >
                    <Download className="h-3.5 w-3.5" />
                    {t.common.download}
                  </a>
                </div>
              ) : (
                <p className="py-4 text-center text-[var(--text-secondary)]">
                  #{item.itemIndex + 1} · {item.status}
                  {item.errorMessage ? ` — ${item.errorMessage}` : ""}
                </p>
              )}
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
          <h1 className="text-2xl font-bold">{t.videoStudio.title}</h1>
          <p className="mt-1 text-sm text-[var(--text-secondary)]">
            {t.videoStudio.subtitle}
          </p>
        </div>

        {/* Mode & Model */}
        <div className="studio-card grid gap-4 p-5 md:grid-cols-2">
          <div>
            <label className="mb-1.5 block text-xs font-semibold">
              {locale === "vi" ? "Chế độ tạo video" : "Video Mode"}
            </label>
            <div className="grid grid-cols-2 gap-2">
              {(["image2video", "text2video"] as const).map((m) => {
                const supported = cap.supportedModes.includes(m);
                return (
                  <button
                    key={m}
                    type="button"
                    disabled={!supported}
                    onClick={() => setMode(m)}
                    className={`rounded-xl border px-3 py-2 text-xs font-semibold ${
                      mode === m
                        ? "border-indigo-500 bg-indigo-500/20 text-indigo-300"
                        : "border-[var(--border-subtle)] bg-[var(--bg-elevated)]"
                    }`}
                  >
                    {m === "image2video" ? t.videoStudio.modeI2V : t.videoStudio.modeT2V}
                  </button>
                );
              })}
            </div>
          </div>

          <div>
            <label className="mb-1.5 block text-xs font-semibold">Kling Model</label>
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
            <p className="mt-1 text-[11px] text-[var(--text-secondary)]">
              {locale === "vi" ? cap.notesVi : cap.notesEn}
            </p>
          </div>
        </div>

        {/* First & Last Frame (I2V) */}
        {mode === "image2video" && (
          <div className="studio-card space-y-4 p-5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="text-sm font-bold">{t.videoStudio.firstFrame}</h2>
              <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg bg-indigo-600 px-3 py-1.5 text-xs font-semibold text-white">
                <Upload className="h-3.5 w-3.5" />
                {t.common.upload}
                <input
                  type="file"
                  accept="image/png,image/jpeg,image/webp"
                  className="hidden"
                  onChange={handleUploadFrame}
                />
              </label>
            </div>

            <div className="grid gap-4 md:grid-cols-2">
              <div>
                <select
                  value={firstFrameId}
                  onChange={(e) => setFirstFrameId(e.target.value)}
                  className="studio-input w-full px-3 py-2 text-xs"
                >
                  <option value="">
                    {locale === "vi" ? "-- Chọn ảnh First Frame --" : "-- Select First Frame --"}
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
                    className="mt-3 max-h-56 rounded-xl border border-[var(--border-subtle)] object-contain"
                  />
                )}
              </div>

              {cap.supportsTailFrame && (
                <div>
                  <label className="mb-1 block text-xs font-semibold">
                    {t.videoStudio.lastFrame} ({locale === "vi" ? "tùy chọn" : "optional"})
                  </label>
                  <select
                    value={lastFrameId}
                    onChange={(e) => setLastFrameId(e.target.value)}
                    className="studio-input w-full px-3 py-2 text-xs"
                  >
                    <option value="">
                      {locale === "vi" ? "-- Không dùng Last Frame --" : "-- None --"}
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

            {(ratioMismatch || (cap.firstFrameLocksAspectRatioOnI2V && selectedFirstFrame)) && (
              <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-amber-500/40 bg-amber-500/10 p-3 text-xs text-amber-200">
                <div className="flex items-start gap-2">
                  <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-400" />
                  <span>
                    {locale === "vi"
                      ? `Ảnh First Frame (${firstFrameRatio ?? "?"}) khác hoặc bị khóa theo tỷ lệ video ${aspectRatio}. Hãy crop/pad trước khi gửi để tránh cắt mất sản phẩm.`
                      : `First Frame (${firstFrameRatio ?? "?"}) differs or locks aspect ratio to ${aspectRatio}. Use Smart Crop/Pad before submitting.`}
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

        {/* Aspect Ratio, Resolution, Duration, Count */}
        <div className="studio-card space-y-5 p-5">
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

          <div className="grid gap-4 sm:grid-cols-3">
            <div>
              <label className="mb-1.5 block text-xs font-semibold">
                {locale === "vi" ? "Độ phân giải" : "Resolution"}
              </label>
              <div className="flex flex-wrap gap-1.5">
                {(["720p", "1080p", "4k"] as const).map((r) => {
                  const ok = cap.supportedResolutions.includes(r);
                  return (
                    <button
                      key={r}
                      type="button"
                      disabled={!ok}
                      onClick={() => ok && setResolution(r)}
                      className={`rounded-lg border px-3 py-1.5 text-xs font-bold uppercase ${
                        !ok
                          ? "cursor-not-allowed opacity-35"
                          : resolution === r
                            ? "border-indigo-500 bg-indigo-500/20 text-indigo-300"
                            : "border-[var(--border-subtle)] bg-[var(--bg-elevated)]"
                      }`}
                    >
                      {r}
                    </button>
                  );
                })}
              </div>
            </div>

            <div>
              <label className="mb-1.5 block text-xs font-semibold">
                {locale === "vi"
                  ? `Thời lượng (tối đa ${cap.supportedDurations[cap.supportedDurations.length - 1]}s)`
                  : `Duration (max ${cap.supportedDurations[cap.supportedDurations.length - 1]}s)`}
              </label>
              <div className="flex flex-wrap gap-1.5">
                {KLING_EXTENDED_DURATIONS.map((d) => {
                  const ok = cap.supportedDurations.includes(d);
                  return (
                    <button
                      key={d}
                      type="button"
                      disabled={!ok}
                      onClick={() => ok && setDurationSeconds(d)}
                      className={`rounded-lg border px-2.5 py-1.5 text-xs font-bold ${
                        !ok
                          ? "cursor-not-allowed opacity-35"
                          : durationSeconds === d
                            ? "border-indigo-500 bg-indigo-500/20 text-indigo-300"
                            : "border-[var(--border-subtle)] bg-[var(--bg-elevated)]"
                      }`}
                    >
                      {d}s
                    </button>
                  );
                })}
              </div>
            </div>

            <div>
              <label className="mb-1.5 block text-xs font-semibold">
                {locale === "vi" ? "Số lượng video" : "Video Count"}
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
        </div>

        {/* Motion, Audio, Camera, Prompt */}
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
                {locale === "vi" ? "Chuyển động camera" : "Camera Movement"}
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
                onChange={(e) => setMotionSpeed(e.target.value as typeof motionSpeed)}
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
              placeholder={locale === "vi" ? "Chuyển động người mẫu" : "Model motion"}
              className="studio-input px-3 py-2 text-xs"
            />
            <input
              value={expression}
              onChange={(e) => setExpression(e.target.value)}
              placeholder={locale === "vi" ? "Biểu cảm khuôn mặt" : "Expression"}
              className="studio-input px-3 py-2 text-xs"
            />
            <input
              value={productInteraction}
              onChange={(e) => setProductInteraction(e.target.value)}
              placeholder={locale === "vi" ? "Tương tác với sản phẩm" : "Product interaction"}
              className="studio-input px-3 py-2 text-xs"
            />
            <input
              value={filmingStyle}
              onChange={(e) => setFilmingStyle(e.target.value)}
              placeholder={locale === "vi" ? "Phong cách quay" : "Filming style"}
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
              {locale === "vi" ? "Prompt chuyển động video (English)" : "Video Motion Prompt"}
            </label>
            <textarea
              rows={4}
              value={prompt}
              onChange={(e) => setPrompt(e.target.value)}
              className="studio-input w-full p-3 text-xs"
            />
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

        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="text-xs text-[var(--text-secondary)]">
            {t.videoStudio.estimatedCost}:{" "}
            <strong className="text-[var(--text-primary)]">~${estCost.toFixed(2)} USD</strong>
          </div>
          <button
            type="button"
            disabled={submitting}
            onClick={() => (outputCount >= 2 ? setShowConfirm(true) : void submitVideoJob())}
            className="inline-flex items-center gap-2 rounded-xl bg-indigo-600 px-5 py-2.5 text-xs font-bold text-white shadow hover:bg-indigo-500 disabled:opacity-50"
          >
            {submitting ? <Loader2 className="h-4 w-4 animate-spin" /> : <Film className="h-4 w-4" />}
            {t.videoStudio.generateBtn}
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
        taskLabel={`${model} · ${outputCount}×${durationSeconds}s (${resolution})`}
        count={outputCount}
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
