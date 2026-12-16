"use client";

import React, { useEffect, useMemo, useRef, useState } from "react";
import {
  CheckCircle2,
  Download,
  Film,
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

export function StoryreelPlayer({
  items,
  mergedVideos = [],
  locale,
  downloadLabel,
}: StoryreelPlayerProps) {
  const readyItems = useMemo(
    () => items.filter((i) => Boolean(i.signedUrl)),
    [items]
  );
  const [activeIdx, setActiveIdx] = useState(0);
  const [activeMergedIdx, setActiveMergedIdx] = useState(0);
  const [isPlaying, setIsPlaying] = useState(false);
  const [isMuted, setIsMuted] = useState(false);
  const [segElapsed, setSegElapsed] = useState(0);
  const [measuredDurations, setMeasuredDurations] = useState<
    Record<string, number>
  >({});
  const [merging, setMerging] = useState(false);
  const [mergeProgress, setMergeProgress] = useState(0);
  const videoRef = useRef<HTMLVideoElement | null>(null);

  useEffect(() => {
    if (activeIdx >= readyItems.length && readyItems.length > 0) {
      setActiveIdx(0);
    }
  }, [activeIdx, readyItems.length]);

  useEffect(() => {
    if (activeMergedIdx >= mergedVideos.length && mergedVideos.length > 0) {
      setActiveMergedIdx(0);
    }
  }, [activeMergedIdx, mergedVideos.length]);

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
    if (vid.paused) {
      void vid
        .play()
        .then(() => setIsPlaying(true))
        .catch(() => setIsPlaying(false));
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
    if (readyItems.length <= 1 || typeof window === "undefined") return;
    if (typeof MediaRecorder === "undefined") return;

    setMerging(true);
    setMergeProgress(5);
    try {
      const canvas = document.createElement("canvas");
      canvas.width = 1080;
      canvas.height = 1920;
      const ctx = canvas.getContext("2d");
      if (!ctx) throw new Error("Canvas 2D context unavailable");

      const mimeCandidates = [
        "video/mp4",
        "video/webm;codecs=vp9,opus",
        "video/webm;codecs=vp8,opus",
        "video/webm",
      ];
      const chosenMime =
        mimeCandidates.find((m) => MediaRecorder.isTypeSupported(m)) || "";

      const canvasStream = canvas.captureStream(24);
      const audioCtx =
        typeof AudioContext !== "undefined" ? new AudioContext() : null;
      const audioDest = audioCtx ? audioCtx.createMediaStreamDestination() : null;
      if (audioDest) {
        audioDest.stream.getAudioTracks().forEach((track) => {
          canvasStream.addTrack(track);
        });
      }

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

      const stoppedPromise = new Promise<Blob>((resolve) => {
        recorder.onstop = () => {
          resolve(new Blob(chunks, { type: chosenMime || "video/webm" }));
        };
      });

      recorder.start(250);

      for (let i = 0; i < readyItems.length; i += 1) {
        const seg = readyItems[i];
        if (!seg.signedUrl) continue;

        const vid = document.createElement("video");
        vid.crossOrigin = "anonymous";
        vid.playsInline = true;
        vid.preload = "auto";
        vid.src = seg.signedUrl;

        await new Promise<void>((resolve, reject) => {
          vid.onloadedmetadata = () => resolve();
          vid.onerror = () => reject(new Error(`Failed loading segment ${i + 1}`));
        });

        if (i === 0 && vid.videoWidth && vid.videoHeight) {
          canvas.width = vid.videoWidth;
          canvas.height = vid.videoHeight;
        }

        let sourceNode: MediaElementAudioSourceNode | null = null;
        if (audioCtx && audioDest) {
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

        let rafId = 0;
        const renderFrame = () => {
          if (!vid.paused && !vid.ended) {
            ctx.drawImage(vid, 0, 0, canvas.width, canvas.height);
            rafId = requestAnimationFrame(renderFrame);
          }
        };

        await vid.play();
        renderFrame();

        await new Promise<void>((resolve) => {
          vid.onended = () => resolve();
        });
        cancelAnimationFrame(rafId);
        ctx.drawImage(vid, 0, 0, canvas.width, canvas.height);
        sourceNode?.disconnect();
        setMergeProgress(Math.round(((i + 1) / readyItems.length) * 95));
      }

      recorder.stop();
      const mergedBlob = await stoppedPromise;
      if (audioCtx) {
        await audioCtx.close().catch(() => undefined);
      }

      const ext = chosenMime.includes("mp4") ? "mp4" : "webm";
      const dlUrl = URL.createObjectURL(mergedBlob);
      const a = document.createElement("a");
      a.href = dlUrl;
      a.download = `kling-storyreel-${totalReadyDuration}s.${ext}`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(dlUrl), 10_000);
      setMergeProgress(100);
    } finally {
      setMerging(false);
    }
  }

  const activeMergedVideo = mergedVideos[activeMergedIdx] ?? null;

  return (
    <div className="space-y-3">
      {/* 1. Primary Server-Merged Full-Duration MP4 Player (e.g. 15s, 30s, 45s, 60s single .mp4 file!) */}
      {activeMergedVideo ? (
        <div className="overflow-hidden rounded-xl border border-emerald-500/40 bg-[var(--bg-elevated)] p-2.5 text-xs">
          <div className="mb-2 flex flex-wrap items-center justify-between gap-1.5">
            <span className="inline-flex items-center gap-1.5 font-bold text-emerald-300">
              <CheckCircle2 className="h-3.5 w-3.5" />
              {locale === "vi"
                ? `Video Hoàn Chỉnh Đã Ghép Liền Mạch (${activeMergedVideo.durationSeconds}s)`
                : `Full Lossless Merged Video (${activeMergedVideo.durationSeconds}s)`}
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

          {mergedVideos.length > 1 && (
            <div className="mt-2 flex flex-wrap gap-1.5">
              {mergedVideos.map((mv, i) => (
                <button
                  key={mv.assetId}
                  type="button"
                  onClick={() => setActiveMergedIdx(i)}
                  className={`rounded-lg border px-2.5 py-1 text-[11px] font-semibold ${
                    activeMergedIdx === i
                      ? "border-emerald-500 bg-emerald-500/20 text-emerald-200"
                      : "border-[var(--border-subtle)] text-[var(--text-secondary)]"
                  }`}
                >
                  {locale === "vi"
                    ? `Biến thể #${mv.variationIndex + 1} (${mv.durationSeconds}s)`
                    : `Variation #${mv.variationIndex + 1} (${mv.durationSeconds}s)`}
                </button>
              ))}
            </div>
          )}

          <a
            href={`${activeMergedVideo.signedUrl}&download=1`}
            className="mt-2.5 inline-flex w-full items-center justify-center gap-1.5 rounded-lg bg-emerald-600 px-3 py-2 font-bold text-white hover:bg-emerald-500"
          >
            <Download className="h-3.5 w-3.5" />
            {locale === "vi"
              ? `Tải Video Hoàn Chỉnh ${activeMergedVideo.durationSeconds}s (.mp4)`
              : `${downloadLabel} Full ${activeMergedVideo.durationSeconds}s Video (.mp4)`}
          </a>
        </div>
      ) : (
        /* 2. Single-Pass Video OR Heterogeneous Multi-Segment Storyreel with Unified Full-Duration Timeline */
        readyItems.length > 0 && (
          <div className="overflow-hidden rounded-xl border border-indigo-500/30 bg-[var(--bg-elevated)] p-2.5 text-xs">
            <div className="mb-2 flex flex-wrap items-center justify-between gap-1.5">
              <span className="inline-flex items-center gap-1.5 font-bold text-indigo-300">
                <Film className="h-3.5 w-3.5" />
                {readyItems.length > 1
                  ? locale === "vi"
                    ? `Storyreel Liền Mạch · Cảnh ${activeIdx + 1}/${readyItems.length}`
                    : `Continuous Storyreel · Act ${activeIdx + 1}/${readyItems.length}`
                  : locale === "vi"
                    ? "Video Hoàn Tất"
                    : "Rendered Video"}
              </span>
              <span className="rounded-full bg-emerald-500/15 px-2 py-0.5 text-[11px] font-semibold text-emerald-300">
                {locale === "vi"
                  ? `Tổng ${totalReadyDuration}s`
                  : `Total ${totalReadyDuration}s`}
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

            {/* Unified Full-Sequence Timeline Control Bar (shows true 0:00 / 0:15..1:00 across all segments!) */}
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
                  disabled={merging}
                  onClick={() => void handleMergeAndDownloadAll()}
                  className="inline-flex w-full items-center justify-center gap-1.5 rounded-lg bg-emerald-600 px-3 py-2 font-bold text-white hover:bg-emerald-500 disabled:opacity-50"
                >
                  {merging ? (
                    <>
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      {locale === "vi"
                        ? `Đang ghép chuỗi ${totalReadyDuration}s (${mergeProgress}%)...`
                        : `Merging ${totalReadyDuration}s sequence (${mergeProgress}%)...`}
                    </>
                  ) : (
                    <>
                      <Layers className="h-3.5 w-3.5" />
                      {locale === "vi"
                        ? `Ghép & Tải Video Liền Mạch (${totalReadyDuration}s)`
                        : `Merge & Download Full ${totalReadyDuration}s Video`}
                    </>
                  )}
                </button>
              </div>
            )}
          </div>
        )
      )}

      {/* Individual Segment / Variation Status & Download List */}
      {items.map((item) => (
        <div
          key={item.id}
          className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-2.5 text-xs"
        >
          {item.signedUrl ? (
            <div className="flex items-center justify-between gap-2">
              <span className="truncate font-medium">
                {item.label ||
                  `#${item.itemIndex + 1} · ${measuredDurations[item.id] ?? item.durationSeconds ?? 5}s`}
              </span>
              <a
                href={`${item.signedUrl}&download=1`}
                className="inline-flex shrink-0 items-center gap-1 rounded-lg bg-indigo-600 px-2.5 py-1.5 font-semibold text-white hover:bg-indigo-500"
              >
                <Download className="h-3.5 w-3.5" />
                {downloadLabel} ({measuredDurations[item.id] ?? item.durationSeconds ?? 5}s .mp4)
              </a>
            </div>
          ) : (
            <p className="py-2 text-center text-[var(--text-secondary)]">
              {item.label || `#${item.itemIndex + 1}`} · {item.status}
              {item.errorMessage ? ` — ${item.errorMessage}` : ""}
            </p>
          )}
        </div>
      ))}
    </div>
  );
}
