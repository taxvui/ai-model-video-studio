"use client";

import React, { useEffect, useMemo, useRef, useState } from "react";
import {
  AlertTriangle,
  CheckCircle2,
  Download,
  Film,
  Info,
  Layers,
  Loader2,
  Pause,
  Play,
  Volume2,
  VolumeX,
} from "lucide-react";

export interface StoryreelSegmentItem {
  id: string;
  itemIndex: number;
  variationIndex?: number;
  status: string;
  signedUrl: string | null;
  errorMessage: string | null;
  durationSeconds: number | null;
  label?: string;
}

export interface MergedFullVideoItem {
  variationIndex: number;
  assetId: string;
  durationSeconds: number;
  width: number | null;
  height: number | null;
  signedUrl: string;
}

interface StoryreelPlayerProps {
  items: StoryreelSegmentItem[];
  mergedVideos?: MergedFullVideoItem[];
  locale: "vi" | "en";
  downloadLabel: string;
}

function formatClock(seconds: number): string {
  const safe = Math.max(0, Math.floor(Number.isFinite(seconds) ? seconds : 0));
  const m = Math.floor(safe / 60);
  const s = safe % 60;
  return `${m}:${String(s).padStart(2, "0")}`;
}

function drawVideoFrameContain(
  ctx: CanvasRenderingContext2D,
  vid: HTMLVideoElement,
  canvasWidth: number,
  canvasHeight: number
) {
  const vw = vid.videoWidth || canvasWidth;
  const vh = vid.videoHeight || canvasHeight;
  ctx.fillStyle = "#07090f";
  ctx.fillRect(0, 0, canvasWidth, canvasHeight);
  const scale = Math.min(canvasWidth / vw, canvasHeight / vh);
  const dw = vw * scale;
  const dh = vh * scale;
  const dx = (canvasWidth - dw) / 2;
  const dy = (canvasHeight - dh) / 2;
  ctx.drawImage(vid, dx, dy, dw, dh);
}

export function StoryreelPlayer({
  items,
  mergedVideos = [],
  locale,
  downloadLabel,
}: StoryreelPlayerProps) {
  // 1. Always sort segments strictly by itemIndex so out-of-order completions play in story order
  const sortedItems = useMemo(
    () => [...items].sort((a, b) => a.itemIndex - b.itemIndex),
    [items]
  );

  // 2. Group segments by variationIndex so multi-variation batches never mix into one timeline
  const variationsMap = useMemo(() => {
    const map = new Map<number, StoryreelSegmentItem[]>();
    for (const item of sortedItems) {
      const vIdx = item.variationIndex ?? 0;
      const list = map.get(vIdx) ?? [];
      list.push(item);
      map.set(vIdx, list);
    }
    return map;
  }, [sortedItems]);

  const variationIndices = useMemo(
    () => Array.from(variationsMap.keys()).sort((a, b) => a - b),
    [variationsMap]
  );

  const [selectedVariation, setSelectedVariation] = useState<number>(0);
  const [activeIdx, setActiveIdx] = useState(0);
  const [isPlaying, setIsPlaying] = useState(false);
  const [isMuted, setIsMuted] = useState(false);
  const [segElapsed, setSegElapsed] = useState(0);
  const [measuredDurations, setMeasuredDurations] = useState<
    Record<string, number>
  >({});
  const [merging, setMerging] = useState(false);
  const [mergeProgress, setMergeProgress] = useState(0);
  const [mergeError, setMergeError] = useState<string | null>(null);
  const [playbackError, setPlaybackError] = useState<string | null>(null);
  const [browserMergeSupported, setBrowserMergeSupported] = useState(true);
  const videoRef = useRef<HTMLVideoElement | null>(null);

  useEffect(() => {
    const supported =
      typeof window !== "undefined" &&
      typeof MediaRecorder !== "undefined" &&
      typeof HTMLCanvasElement !== "undefined" &&
      typeof HTMLCanvasElement.prototype.captureStream === "function";
    setBrowserMergeSupported(supported);
  }, []);

  useEffect(() => {
    if (
      variationIndices.length > 0 &&
      !variationIndices.includes(selectedVariation)
    ) {
      setSelectedVariation(variationIndices[0]);
      setActiveIdx(0);
      setSegElapsed(0);
    }
  }, [variationIndices, selectedVariation]);

  const variationItems = useMemo(
    () => variationsMap.get(selectedVariation) ?? sortedItems,
    [variationsMap, selectedVariation, sortedItems]
  );

  const readyItems = useMemo(
    () =>
      variationItems.filter(
        (i) => i.status === "completed" && Boolean(i.signedUrl)
      ),
    [variationItems]
  );

  // Status counts for the active variation
  const statusSummary = useMemo(() => {
    let completed = 0;
    let failed = 0;
    let processing = 0;
    for (const it of variationItems) {
      if (it.status === "completed" && Boolean(it.signedUrl)) {
        completed += 1;
      } else if (it.status === "failed" || it.status === "cancelled") {
        failed += 1;
      } else {
        processing += 1;
      }
    }
    return {
      total: variationItems.length,
      completed,
      failed,
      processing,
      isComplete: variationItems.length > 0 && completed === variationItems.length,
      isPartial:
        completed > 0 &&
        completed < variationItems.length &&
        processing === 0,
    };
  }, [variationItems]);

  useEffect(() => {
    if (activeIdx >= readyItems.length && readyItems.length > 0) {
      setActiveIdx(0);
    }
  }, [activeIdx, readyItems.length]);

  const segmentDurations = useMemo(
    () =>
      readyItems.map(
        (item) => measuredDurations[item.id] ?? item.durationSeconds ?? 5
      ),
    [readyItems, measuredDurations]
  );

  const totalReadyDuration = useMemo(
    () =>
      Math.round(segmentDurations.reduce((sum, dur) => sum + dur, 0)),
    [segmentDurations]
  );

  const elapsedBeforeActive = useMemo(
    () =>
      segmentDurations
        .slice(0, activeIdx)
        .reduce((sum, dur) => sum + dur, 0),
    [segmentDurations, activeIdx]
  );

  const globalCurrentTime = Math.min(
    totalReadyDuration,
    elapsedBeforeActive + segElapsed
  );

  const globalProgressPct =
    totalReadyDuration > 0
      ? Math.min(100, (globalCurrentTime / totalReadyDuration) * 100)
      : 0;

  function handleVideoEnded() {
    if (readyItems.length <= 1) {
      setIsPlaying(false);
      return;
    }
    const next = (activeIdx + 1) % readyItems.length;
    setActiveIdx(next);
    setSegElapsed(0);
    setTimeout(() => {
      void videoRef.current
        ?.play()
        .then(() => setIsPlaying(true))
        .catch(() => setIsPlaying(false));
    }, 30);
  }

  function togglePlayPause() {
    const vid = videoRef.current;
    if (!vid) return;
    setPlaybackError(null);
    if (vid.paused) {
      void vid
        .play()
        .then(() => setIsPlaying(true))
        .catch((err) => {
          setIsPlaying(false);
          setPlaybackError(
            err instanceof Error
              ? err.message
              : locale === "vi"
                ? "Không thể phát video trong trình duyệt."
                : "Browser could not play video clip."
          );
        });
    } else {
      vid.pause();
      setIsPlaying(false);
    }
  }

  function handleTimelineSeek(e: React.MouseEvent<HTMLDivElement>) {
    if (readyItems.length === 0 || totalReadyDuration <= 0) return;
    const rect = e.currentTarget.getBoundingClientRect();
    const ratio = Math.max(
      0,
      Math.min(1, (e.clientX - rect.left) / Math.max(1, rect.width))
    );
    const targetSec = ratio * totalReadyDuration;

    let acc = 0;
    for (let i = 0; i < segmentDurations.length; i += 1) {
      const segDur = segmentDurations[i];
      if (targetSec <= acc + segDur || i === segmentDurations.length - 1) {
        const offsetInSeg = Math.max(0, targetSec - acc);
        if (i === activeIdx && videoRef.current) {
          videoRef.current.currentTime = offsetInSeg;
          setSegElapsed(offsetInSeg);
        } else {
          setActiveIdx(i);
          setSegElapsed(offsetInSeg);
          setTimeout(() => {
            if (videoRef.current) {
              videoRef.current.currentTime = offsetInSeg;
              if (isPlaying) {
                void videoRef.current.play().catch(() => undefined);
              }
            }
          }, 50);
        }
        return;
      }
      acc += segDur;
    }
  }

  async function handleMergeAndDownloadAll() {
    setMergeError(null);

    if (!statusSummary.isComplete || readyItems.length <= 1) {
      setMergeError(
        locale === "vi"
          ? `Chưa thể ghép Storyreel hoàn chỉnh vì mới chỉ có ${statusSummary.completed}/${statusSummary.total} phân cảnh hoàn tất. Bạn vẫn có thể tải từng clip lẻ bên dưới hoặc bấm Thử lại phân cảnh lỗi.`
          : `Cannot merge full Storyreel while only ${statusSummary.completed}/${statusSummary.total} required segments are ready. Download individual clips below or retry failed segments.`
      );
      return;
    }

    if (typeof window === "undefined" || !browserMergeSupported) {
      setMergeError(
        locale === "vi"
          ? "Trình duyệt hiện tại không hỗ trợ MediaRecorder / Canvas captureStream để ghép video trực tiếp. Vui lòng tải từng phân cảnh MP4 bên dưới."
          : "Your browser does not support MediaRecorder / Canvas captureStream. Please download the individual MP4 clips below."
      );
      return;
    }

    setMerging(true);
    setMergeProgress(5);
    let audioCtx: AudioContext | null = null;
    try {
      const canvas = document.createElement("canvas");
      canvas.width = 1080;
      canvas.height = 1920;
      const ctx = canvas.getContext("2d");
      if (!ctx) {
        throw new Error(
          locale === "vi"
            ? "Không khởi tạo được Canvas 2D để ghép khung hình."
            : "Canvas 2D context unavailable."
        );
      }

      const mimeCandidates = [
        "video/mp4;codecs=avc1.42E01E,mp4a.40.2",
        "video/mp4",
        "video/webm;codecs=vp9,opus",
        "video/webm;codecs=vp8,opus",
        "video/webm",
      ];
      const chosenMime =
        mimeCandidates.find((m) => {
          try {
            return MediaRecorder.isTypeSupported(m);
          } catch {
            return false;
          }
        }) || "";

      const canvasStream = canvas.captureStream(24);
      const AudioCtxCtor =
        typeof AudioContext !== "undefined"
          ? AudioContext
          : (window as unknown as { webkitAudioContext?: typeof AudioContext })
              .webkitAudioContext;
      if (AudioCtxCtor) {
        try {
          audioCtx = new AudioCtxCtor();
          const audioDest = audioCtx.createMediaStreamDestination();
          audioDest.stream.getAudioTracks().forEach((track) => {
            canvasStream.addTrack(track);
          });

          const chunks: BlobPart[] = [];
          const recorder = chosenMime
            ? new MediaRecorder(canvasStream, {
                mimeType: chosenMime,
                videoBitsPerSecond: 6_000_000,
              })
            : new MediaRecorder(canvasStream);

          recorder.ondataavailable = (e) => {
            if (e.data && e.data.size > 0) chunks.push(e.data);
          };

          const stoppedPromise = new Promise<Blob>((resolve, reject) => {
            recorder.onerror = () =>
              reject(
                new Error(
                  locale === "vi"
                    ? "MediaRecorder gặp lỗi khi ghi luồng video."
                    : "MediaRecorder failed during stream encoding."
                )
              );
            recorder.onstop = () => {
              const effectiveType =
                recorder.mimeType || chosenMime || "video/webm";
              resolve(new Blob(chunks, { type: effectiveType }));
            };
          });

          recorder.start(250);

          for (let i = 0; i < readyItems.length; i += 1) {
            const seg = readyItems[i];
            if (!seg.signedUrl) {
              throw new Error(`Missing URL for segment ${i + 1}`);
            }

            const vid = document.createElement("video");
            vid.crossOrigin = "anonymous";
            vid.playsInline = true;
            vid.preload = "auto";
            vid.src = seg.signedUrl;

            await new Promise<void>((resolve, reject) => {
              const timeout = setTimeout(
                () =>
                  reject(
                    new Error(
                      locale === "vi"
                        ? `Quá thời gian tải phân cảnh ${i + 1} (URL có thể đã hết hạn hoặc bị chặn CORS).`
                        : `Timed out loading segment ${i + 1} (URL may have expired or hit CORS).`
                    )
                  ),
                30_000
              );
              vid.onloadedmetadata = () => {
                clearTimeout(timeout);
                resolve();
              };
              vid.onerror = () => {
                clearTimeout(timeout);
                reject(
                  new Error(
                    locale === "vi"
                      ? `Không thể tải phân cảnh ${i + 1} (kiểm tra CORS hoặc tải lại trang để làm mới signed URL).`
                      : `Failed loading segment ${i + 1} (CORS or expired signed URL).`
                  )
                );
              };
            });

            if (i === 0 && vid.videoWidth && vid.videoHeight) {
              canvas.width = vid.videoWidth;
              canvas.height = vid.videoHeight;
            }

            let sourceNode: MediaElementAudioSourceNode | null = null;
            if (audioCtx) {
              try {
                if (audioCtx.state === "suspended") await audioCtx.resume();
                sourceNode = audioCtx.createMediaElementSource(vid);
                sourceNode.connect(audioDest);
              } catch {
                vid.muted = true;
              }
            } else {
              vid.muted = true;
            }

            // Verify canvas is not CORS-tainted on first frame draw (aspect-preserving contain, never squash/stretch)
            drawVideoFrameContain(ctx, vid, canvas.width, canvas.height);

            let rafId = 0;
            const renderFrame = () => {
              if (!vid.paused && !vid.ended) {
                drawVideoFrameContain(ctx, vid, canvas.width, canvas.height);
                rafId = requestAnimationFrame(renderFrame);
              }
            };

            await vid.play();
            renderFrame();

            await new Promise<void>((resolve, reject) => {
              vid.onended = () => resolve();
              vid.onerror = () =>
                reject(
                  new Error(
                    locale === "vi"
                      ? `Lỗi giải mã phân cảnh ${i + 1} khi ghép.`
                      : `Playback decode error on segment ${i + 1}.`
                  )
                );
            });
            cancelAnimationFrame(rafId);
            drawVideoFrameContain(ctx, vid, canvas.width, canvas.height);
            sourceNode?.disconnect();
            setMergeProgress(Math.round(((i + 1) / readyItems.length) * 95));
          }

          if (recorder.state !== "inactive") {
            recorder.stop();
          }
          const mergedBlob = await stoppedPromise;
          if (!mergedBlob || mergedBlob.size === 0) {
            throw new Error(
              locale === "vi"
                ? "File video ghép tạo ra rỗng. Hãy tải từng clip MP4 riêng lẻ bên dưới."
                : "Merged video blob was empty. Please download individual MP4 clips below."
            );
          }

          // Inspect actual recorded MIME type before choosing .mp4 vs .webm extension
          const actualMime = (
            mergedBlob.type ||
            recorder.mimeType ||
            chosenMime ||
            "video/webm"
          ).toLowerCase();
          const ext = actualMime.includes("mp4") ? "mp4" : "webm";

          const dlUrl = URL.createObjectURL(mergedBlob);
          const a = document.createElement("a");
          a.href = dlUrl;
          a.download = `kling-storyreel-v${selectedVariation + 1}-${totalReadyDuration}s.${ext}`;
          document.body.appendChild(a);
          a.click();
          a.remove();
          setTimeout(() => URL.revokeObjectURL(dlUrl), 10_000);
          setMergeProgress(100);
          return;
        } finally {
          if (audioCtx) {
            await audioCtx.close().catch(() => undefined);
          }
        }
      }

      throw new Error(
        locale === "vi"
          ? "Trình duyệt không hỗ trợ Web AudioContext để ghép luồng media."
          : "Web AudioContext is unavailable in this browser."
      );
    } catch (err) {
      setMergeError(
        err instanceof Error
          ? err.message
          : locale === "vi"
            ? "Không thể ghép video trên trình duyệt. Bạn vẫn có thể tải từng clip MP4 riêng lẻ bên dưới."
            : "Browser merge failed. Individual MP4 clips remain available below."
      );
    } finally {
      setMerging(false);
    }
  }

  // Only expose a server-merged MP4 if it belongs to the selected variation AND that variation is 100% complete
  const activeMergedVideo = useMemo(() => {
    if (!statusSummary.isComplete) return null;
    return (
      mergedVideos.find((mv) => mv.variationIndex === selectedVariation) ?? null
    );
  }, [mergedVideos, selectedVariation, statusSummary.isComplete]);

  return (
    <div className="space-y-3">
      {/* Variation Selector Tabs when outputCount > 1 */}
      {variationIndices.length > 1 && (
        <div className="flex flex-wrap gap-1.5">
          {variationIndices.map((vIdx) => {
            const vItems = variationsMap.get(vIdx) ?? [];
            const vDone = vItems.filter(
              (i) => i.status === "completed" && Boolean(i.signedUrl)
            ).length;
            return (
              <button
                key={vIdx}
                type="button"
                onClick={() => {
                  setSelectedVariation(vIdx);
                  setActiveIdx(0);
                  setSegElapsed(0);
                  setMergeError(null);
                }}
                className={`rounded-lg border px-2.5 py-1 text-[11px] font-semibold transition ${
                  selectedVariation === vIdx
                    ? "border-indigo-500 bg-indigo-500/20 text-indigo-200"
                    : "border-[var(--border-subtle)] bg-[var(--bg-elevated)] text-[var(--text-secondary)]"
                }`}
              >
                {locale === "vi"
                  ? `Biến thể #${vIdx + 1} (${vDone}/${vItems.length})`
                  : `Variation #${vIdx + 1} (${vDone}/${vItems.length})`}
              </button>
            );
          })}
        </div>
      )}

      {/* Segment Status Counter Bar */}
      {statusSummary.total > 1 && (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-3 py-2 text-[11px]">
          <div className="flex flex-wrap items-center gap-2">
            <span className="rounded-md bg-emerald-500/15 px-2 py-0.5 font-semibold text-emerald-300">
              {locale === "vi"
                ? `Thành công: ${statusSummary.completed}/${statusSummary.total}`
                : `Ready: ${statusSummary.completed}/${statusSummary.total}`}
            </span>
            {statusSummary.processing > 0 && (
              <span className="rounded-md bg-indigo-500/15 px-2 py-0.5 font-semibold text-indigo-300">
                {locale === "vi"
                  ? `Đang xử lý: ${statusSummary.processing}`
                  : `Processing: ${statusSummary.processing}`}
              </span>
            )}
            {statusSummary.failed > 0 && (
              <span className="rounded-md bg-rose-500/15 px-2 py-0.5 font-semibold text-rose-300">
                {locale === "vi"
                  ? `Thất bại: ${statusSummary.failed}`
                  : `Failed: ${statusSummary.failed}`}
              </span>
            )}
          </div>
          <span className="font-semibold text-[var(--text-secondary)]">
            {locale === "vi"
              ? `Thời lượng thực tế sẵn sàng: ${totalReadyDuration}s`
              : `Actual ready duration: ${totalReadyDuration}s`}
          </span>
        </div>
      )}

      {/* Partial / Incomplete Storyreel Warning */}
      {statusSummary.total > 1 && statusSummary.failed > 0 && (
        <div className="flex items-start gap-2 rounded-xl border border-amber-500/40 bg-amber-500/10 p-2.5 text-xs text-amber-200">
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-400" />
          <span>
            {locale === "vi"
              ? `Storyreel chưa đủ phân cảnh (${statusSummary.completed}/${statusSummary.total} hoàn tất, ${statusSummary.failed} lỗi). Hệ thống giữ nguyên các clip đã thành công để xem và tải riêng bên dưới; không ghép file tổng hợp thiếu cảnh.`
              : `Incomplete Storyreel (${statusSummary.completed}/${statusSummary.total} ready, ${statusSummary.failed} failed). Completed clips are preserved below for playback and download; full merge is locked until all acts succeed.`}
          </span>
        </div>
      )}

      {/* 1. Primary Server-Merged Full-Duration MP4 Player (ONLY when 100% of variation segments succeeded) */}
      {activeMergedVideo ? (
        <div className="overflow-hidden rounded-xl border border-emerald-500/40 bg-[var(--bg-elevated)] p-2.5 text-xs">
          <div className="mb-2 flex flex-wrap items-center justify-between gap-1.5">
            <span className="inline-flex items-center gap-1.5 font-bold text-emerald-300">
              <CheckCircle2 className="h-3.5 w-3.5" />
              {locale === "vi"
                ? `Storyreel Hoàn Chỉnh Đã Ghép MP4 (${activeMergedVideo.durationSeconds}s)`
                : `Complete Merged Storyreel MP4 (${activeMergedVideo.durationSeconds}s)`}
            </span>
            <span className="rounded-full bg-emerald-500/20 px-2 py-0.5 text-[11px] font-bold text-emerald-200">
              {activeMergedVideo.durationSeconds}s MP4
            </span>
          </div>

          <video
            key={activeMergedVideo.assetId}
            src={activeMergedVideo.signedUrl}
            controls
            playsInline
            preload="metadata"
            className="max-h-[480px] w-full rounded-lg bg-black"
          />

          <a
            href={`${activeMergedVideo.signedUrl}&download=1`}
            className="mt-2.5 inline-flex w-full items-center justify-center gap-1.5 rounded-lg bg-emerald-600 px-3 py-2 font-bold text-white hover:bg-emerald-500"
          >
            <Download className="h-3.5 w-3.5" />
            {locale === "vi"
              ? `Tải Storyreel Hoàn Chỉnh ${activeMergedVideo.durationSeconds}s (.mp4)`
              : `${downloadLabel} Complete ${activeMergedVideo.durationSeconds}s Video (.mp4)`}
          </a>
        </div>
      ) : (
        /* 2. Single-Pass Video OR Multi-Segment Storyreel with Sequential Playback */
        readyItems.length > 0 && (
          <div className="overflow-hidden rounded-xl border border-indigo-500/30 bg-[var(--bg-elevated)] p-2.5 text-xs">
            <div className="mb-2 flex flex-wrap items-center justify-between gap-1.5">
              <span className="inline-flex items-center gap-1.5 font-bold text-indigo-300">
                <Film className="h-3.5 w-3.5" />
                {statusSummary.total > 1
                  ? statusSummary.isComplete
                    ? locale === "vi"
                      ? `Storyreel Hoàn Tất · Cảnh ${activeIdx + 1}/${readyItems.length}`
                      : `Complete Storyreel · Act ${activeIdx + 1}/${readyItems.length}`
                    : locale === "vi"
                      ? `Xem Trước Phân Cảnh Sẵn Sàng · ${activeIdx + 1}/${readyItems.length} (Tổng kế hoạch ${statusSummary.total} cảnh)`
                      : `Previewing Ready Acts · ${activeIdx + 1}/${readyItems.length} (of ${statusSummary.total} planned)`
                  : locale === "vi"
                    ? "Video Hoàn Tất"
                    : "Rendered Video"}
              </span>
              <span
                className={`rounded-full px-2 py-0.5 text-[11px] font-semibold ${
                  statusSummary.isComplete
                    ? "bg-emerald-500/15 text-emerald-300"
                    : "bg-amber-500/15 text-amber-300"
                }`}
              >
                {locale === "vi"
                  ? `Thực tế ${totalReadyDuration}s`
                  : `Ready ${totalReadyDuration}s`}
              </span>
            </div>

            <video
              ref={videoRef}
              key={readyItems[activeIdx]?.id}
              src={readyItems[activeIdx]?.signedUrl ?? undefined}
              controls={readyItems.length === 1}
              muted={isMuted}
              playsInline
              preload="metadata"
              onClick={() => readyItems.length > 1 && togglePlayPause()}
              onPlay={() => setIsPlaying(true)}
              onPause={() => setIsPlaying(false)}
              onError={() =>
                setPlaybackError(
                  locale === "vi"
                    ? "Không thể tải luồng video (signed URL có thể hết hạn — hãy tải lại trang)."
                    : "Video stream failed to load (signed URL may have expired — refresh page)."
                )
              }
              onLoadedMetadata={(e) => {
                const dur = e.currentTarget.duration;
                const segId = readyItems[activeIdx]?.id;
                if (segId && Number.isFinite(dur) && dur > 0) {
                  setMeasuredDurations((prev) => ({
                    ...prev,
                    [segId]: Math.round(dur),
                  }));
                }
              }}
              onTimeUpdate={(e) => setSegElapsed(e.currentTarget.currentTime)}
              onEnded={handleVideoEnded}
              className="max-h-[480px] w-full rounded-lg bg-black"
            />

            {playbackError && (
              <p className="mt-2 rounded-lg border border-rose-500/30 bg-rose-500/10 p-2 text-[11px] text-rose-200">
                {playbackError}
              </p>
            )}

            {/* Unified Sequence Timeline Control Bar */}
            {readyItems.length > 1 && (
              <div className="mt-2.5 space-y-2.5">
                <div className="flex items-center gap-2 rounded-lg bg-black/35 px-2.5 py-2">
                  <button
                    type="button"
                    onClick={togglePlayPause}
                    className="rounded-md bg-indigo-600 p-1.5 text-white hover:bg-indigo-500"
                  >
                    {isPlaying ? (
                      <Pause className="h-3.5 w-3.5" />
                    ) : (
                      <Play className="h-3.5 w-3.5" />
                    )}
                  </button>

                  <div
                    role="slider"
                    tabIndex={0}
                    aria-valuenow={Math.round(globalCurrentTime)}
                    aria-valuemin={0}
                    aria-valuemax={totalReadyDuration}
                    onClick={handleTimelineSeek}
                    className="relative h-2 flex-1 cursor-pointer overflow-hidden rounded-full bg-white/15"
                  >
                    <div
                      className="h-full bg-indigo-500 transition-all"
                      style={{ width: `${globalProgressPct}%` }}
                    />
                  </div>

                  <span className="shrink-0 font-mono text-[11px] font-semibold text-indigo-200">
                    {formatClock(globalCurrentTime)} /{" "}
                    {formatClock(totalReadyDuration)}
                  </span>

                  <button
                    type="button"
                    onClick={() => setIsMuted((m) => !m)}
                    className="rounded-md p-1 text-[var(--text-secondary)] hover:text-white"
                  >
                    {isMuted ? (
                      <VolumeX className="h-3.5 w-3.5" />
                    ) : (
                      <Volume2 className="h-3.5 w-3.5" />
                    )}
                  </button>
                </div>

                <div className="flex flex-wrap gap-1.5">
                  {readyItems.map((seg, idx) => (
                    <button
                      key={seg.id}
                      type="button"
                      onClick={() => {
                        setActiveIdx(idx);
                        setSegElapsed(0);
                      }}
                      className={`inline-flex items-center gap-1 rounded-lg border px-2 py-1 text-[11px] font-semibold ${
                        activeIdx === idx
                          ? "border-indigo-500 bg-indigo-500/20 text-indigo-200"
                          : "border-[var(--border-subtle)] text-[var(--text-secondary)]"
                      }`}
                    >
                      <Play className="h-2.5 w-2.5" />
                      {seg.label ||
                        `${locale === "vi" ? "Cảnh" : "Act"} ${idx + 1} (${segmentDurations[idx] ?? seg.durationSeconds ?? 5}s)`}
                    </button>
                  ))}
                </div>

                <button
                  type="button"
                  disabled={
                    merging ||
                    !statusSummary.isComplete ||
                    !browserMergeSupported
                  }
                  onClick={() => void handleMergeAndDownloadAll()}
                  className="inline-flex w-full items-center justify-center gap-1.5 rounded-lg bg-emerald-600 px-3 py-2 font-bold text-white hover:bg-emerald-500 disabled:cursor-not-allowed disabled:opacity-45"
                >
                  {merging ? (
                    <>
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      {locale === "vi"
                        ? `Đang ghép chuỗi ${totalReadyDuration}s (${mergeProgress}%)...`
                        : `Merging ${totalReadyDuration}s sequence (${mergeProgress}%)...`}
                    </>
                  ) : !browserMergeSupported ? (
                    <>
                      <Layers className="h-3.5 w-3.5" />
                      {locale === "vi"
                        ? "Trình duyệt không hỗ trợ ghép trực tiếp (Tải từng clip bên dưới)"
                        : "Browser merge unsupported (Download individual clips below)"}
                    </>
                  ) : !statusSummary.isComplete ? (
                    <>
                      <Layers className="h-3.5 w-3.5" />
                      {locale === "vi"
                        ? `Chờ đủ ${statusSummary.total} phân cảnh để ghép đầy đủ`
                        : `All ${statusSummary.total} segments must succeed to merge`}
                    </>
                  ) : (
                    <>
                      <Layers className="h-3.5 w-3.5" />
                      {locale === "vi"
                        ? `Ghép Trình Duyệt & Tải Storyreel (${totalReadyDuration}s)`
                        : `Browser Merge & Download Storyreel (${totalReadyDuration}s)`}
                    </>
                  )}
                </button>

                {mergeError && (
                  <div className="rounded-lg border border-rose-500/40 bg-rose-500/10 p-2 text-[11px] text-rose-200">
                    {mergeError}
                  </div>
                )}
              </div>
            )}
          </div>
        )
      )}

      {/* Honest Multi-Act Continuity Note */}
      {statusSummary.total > 1 && (
        <div className="flex items-start gap-2 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-2.5 text-[11px] text-[var(--text-secondary)]">
          <Info className="mt-0.5 h-3.5 w-3.5 shrink-0 text-indigo-400" />
          <span>
            {locale === "vi"
              ? "Lưu ý tính liên tục nhân vật: Các phân cảnh vượt giới hạn 1 lần gọi API của Kling được neo bằng cùng First/Middle/Last Keyframe và bộ ảnh tham chiếu Omni (Khuôn mặt, Trang phục, Sản phẩm), nhưng mỗi phân cảnh là một tác vụ Kling độc lập nên điểm nối là chuyển cảnh (cut/keyframe transition), không cam kết liền mạch 100% như một cú máy đơn."
              : "Character continuity note: Multi-act sequences exceeding Kling's single-task duration anchor every act to your First/Middle/Last Keyframes and Omni references (Face, Outfit, Product), but render as separate API tasks with cut/keyframe transitions rather than a guaranteed single continuous take."}
          </span>
        </div>
      )}

      {/* Individual Segment / Clip Download List (Always preserved even on partial/merge failure) */}
      {variationItems.map((item, idx) => (
        <div
          key={item.id}
          className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-2.5 text-xs"
        >
          {item.signedUrl ? (
            <div className="flex items-center justify-between gap-2">
              <span className="truncate font-medium">
                {item.label ||
                  `#${idx + 1} · ${measuredDurations[item.id] ?? item.durationSeconds ?? 5}s`}
              </span>
              <a
                href={`${item.signedUrl}&download=1`}
                className="inline-flex shrink-0 items-center gap-1 rounded-lg bg-indigo-600 px-2.5 py-1.5 font-semibold text-white hover:bg-indigo-500"
              >
                <Download className="h-3.5 w-3.5" />
                {downloadLabel} ({measuredDurations[item.id] ?? item.durationSeconds ?? 5}s)
              </a>
            </div>
          ) : (
            <p
              className={`py-1.5 text-center ${
                item.status === "failed"
                  ? "text-rose-300"
                  : "text-[var(--text-secondary)]"
              }`}
            >
              {item.label || `#${idx + 1}`} · {item.status}
              {item.errorMessage ? ` — ${item.errorMessage}` : ""}
            </p>
          )}
        </div>
      ))}
    </div>
  );
}
