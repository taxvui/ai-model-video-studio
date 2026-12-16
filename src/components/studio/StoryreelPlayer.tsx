"use client";

import React, { useEffect, useRef, useState } from "react";
import { Download, Film, Layers, Loader2, Play } from "lucide-react";

export interface StoryreelSegmentItem {
  id: string;
  itemIndex: number;
  status: string;
  signedUrl: string | null;
  errorMessage: string | null;
  durationSeconds: number | null;
  label?: string;
}

interface StoryreelPlayerProps {
  items: StoryreelSegmentItem[];
  locale: "vi" | "en";
  downloadLabel: string;
}

export function StoryreelPlayer({
  items,
  locale,
  downloadLabel,
}: StoryreelPlayerProps) {
  const readyItems = items.filter((i) => Boolean(i.signedUrl));
  const [activeIdx, setActiveIdx] = useState(0);
  const [merging, setMerging] = useState(false);
  const [mergeProgress, setMergeProgress] = useState(0);
  const videoRef = useRef<HTMLVideoElement | null>(null);

  useEffect(() => {
    if (activeIdx >= readyItems.length && readyItems.length > 0) {
      setActiveIdx(0);
    }
  }, [activeIdx, readyItems.length]);

  const totalReadyDuration = readyItems.reduce(
    (sum, item) => sum + (item.durationSeconds ?? 5),
    0
  );

  function handleVideoEnded() {
    if (readyItems.length <= 1) return;
    const next = (activeIdx + 1) % readyItems.length;
    setActiveIdx(next);
    setTimeout(() => {
      void videoRef.current?.play().catch(() => undefined);
    }, 40);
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
        "video/webm;codecs=vp9,opus",
        "video/webm;codecs=vp8,opus",
        "video/webm",
        "video/mp4",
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

  return (
    <div className="space-y-3">
      {readyItems.length > 0 && (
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
            controls
            playsInline
            onEnded={handleVideoEnded}
            className="w-full rounded-lg bg-black"
          />

          {readyItems.length > 1 && (
            <div className="mt-2.5 space-y-2">
              <div className="flex flex-wrap gap-1.5">
                {readyItems.map((seg, idx) => (
                  <button
                    key={seg.id}
                    type="button"
                    onClick={() => setActiveIdx(idx)}
                    className={`inline-flex items-center gap-1 rounded-lg border px-2 py-1 text-[11px] font-semibold ${
                      activeIdx === idx
                        ? "border-indigo-500 bg-indigo-500/20 text-indigo-200"
                        : "border-[var(--border-subtle)] text-[var(--text-secondary)]"
                    }`}
                  >
                    <Play className="h-2.5 w-2.5" />
                    {seg.label ||
                      `${locale === "vi" ? "Cảnh" : "Act"} ${idx + 1} (${seg.durationSeconds ?? 5}s)`}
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
      )}

      {items.map((item) => (
        <div
          key={item.id}
          className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-2.5 text-xs"
        >
          {item.signedUrl ? (
            <div className="flex items-center justify-between gap-2">
              <span className="truncate font-medium">
                {item.label ||
                  `#${item.itemIndex + 1} · ${item.durationSeconds ?? 5}s`}
              </span>
              <a
                href={`${item.signedUrl}&download=1`}
                className="inline-flex shrink-0 items-center gap-1 rounded-lg bg-indigo-600 px-2.5 py-1.5 font-semibold text-white hover:bg-indigo-500"
              >
                <Download className="h-3.5 w-3.5" />
                {downloadLabel} (.mp4)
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
