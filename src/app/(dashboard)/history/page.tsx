"use client";

import React, { useCallback, useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import {
  ChevronLeft,
  ChevronRight,
  Download,
  RefreshCw,
  Trash2,
  Video,
  Image as ImageIcon,
} from "lucide-react";
import { StudioShell } from "@/components/layout/StudioShell";
import { useStudio } from "@/components/providers/StudioProvider";
import {
  StoryreelPlayer,
  type MergedFullVideoItem,
} from "@/components/studio/StoryreelPlayer";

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
  errorMessage: string | null;
  createdAt: string;
  completedAt: string | null;
  options?: {
    durationSeconds?: number;
    itemPlans?: Array<{ label?: string; durationSeconds?: number }>;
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

export default function HistoryPage() {
  const router = useRouter();
  const { locale, user, t, updateDraft, pushToast } = useStudio();

  const [jobs, setJobs] = useState<HistoryJobDTO[]>([]);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);
  const [loading, setLoading] = useState(true);

  const [jobType, setJobType] = useState("");
  const [status, setStatus] = useState("");
  const [model, setModel] = useState("");
  const [dateFrom, setDateFrom] = useState("");
  const [selectedIds, setSelectedIds] = useState<string[]>([]);

  const loadJobs = useCallback(async () => {
    setLoading(true);
    try {
      const qs = new URLSearchParams({ page: String(page), pageSize: "12" });
      if (jobType) qs.set("jobType", jobType);
      if (status) qs.set("status", status);
      if (model.trim()) qs.set("model", model.trim());
      if (dateFrom) qs.set("dateFrom", new Date(dateFrom).toISOString());

      const res = await fetch(`/api/jobs?${qs.toString()}`, { cache: "no-store" });
      if (res.ok) {
        const d = await res.json();
        setJobs(d.items ?? []);
        setTotal(d.total ?? 0);
      }
    } finally {
      setLoading(false);
    }
  }, [page, jobType, status, model, dateFrom]);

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

  async function handleBulkDelete() {
    if (selectedIds.length === 0) return;
    const res = await fetch("/api/jobs/bulk-delete", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ ids: selectedIds }),
    });
    if (res.ok) {
      setSelectedIds([]);
      await loadJobs();
      pushToast({
        kind: "success",
        title: locale === "vi" ? "Đã xóa các tác vụ đã chọn" : "Selected jobs deleted",
      });
    }
  }

  async function handleRetry(id: string) {
    const res = await fetch(`/api/jobs/${id}/retry`, { method: "POST" });
    const data = await res.json();
    if (!res.ok) {
      pushToast({ kind: "error", title: data.error || "Retry failed" });
      return;
    }
    pushToast({
      kind: "success",
      title: locale === "vi" ? "Đã tạo lại tác vụ" : "Job re-queued",
    });
    await loadJobs();
  }

  async function handleDeleteSingle(id: string) {
    const res = await fetch(`/api/jobs/${id}`, { method: "DELETE" });
    if (res.ok) await loadJobs();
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
                ? "Quản lý toàn bộ tác vụ Gemini & Kling, độ phân giải thực tế, chi phí và kết quả."
                : "Inspect all Gemini & Kling jobs, real output resolutions, costs, and media."}
            </p>
          </div>
          {selectedIds.length > 0 && (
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

        {/* Filters */}
        <div className="studio-card grid gap-3 p-4 sm:grid-cols-2 lg:grid-cols-4">
          <select
            value={jobType}
            onChange={(e) => {
              setJobType(e.target.value);
              setPage(1);
            }}
            className="studio-input px-3 py-2 text-xs"
          >
            <option value="">{locale === "vi" ? "Tất cả loại tác vụ" : "All job types"}</option>
            <option value="image">Image (Gemini)</option>
            <option value="image_series">Image Series</option>
            <option value="video_i2v">Video I2V (Kling)</option>
            <option value="video_t2v">Video T2V (Kling)</option>
          </select>

          <select
            value={status}
            onChange={(e) => {
              setStatus(e.target.value);
              setPage(1);
            }}
            className="studio-input px-3 py-2 text-xs"
          >
            <option value="">{locale === "vi" ? "Tất cả trạng thái" : "All statuses"}</option>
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
            placeholder={locale === "vi" ? "Lọc theo model..." : "Filter by model..."}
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
                          <span className="rounded-full bg-indigo-500/15 px-2 py-0.5 font-semibold text-indigo-300">
                            {job.status}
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
                          : "N/A"}
                    </span>
                    <span>{new Date(job.createdAt).toLocaleString()}</span>
                  </div>

                  {job.errorMessage && (
                    <div className="rounded-lg border border-rose-500/30 bg-rose-500/10 p-2 text-xs text-rose-200">
                      {job.errorMessage}
                    </div>
                  )}

                  {(job.jobType === "video_i2v" || job.jobType === "video_t2v") &&
                  job.items.some((i) => i.signedUrl) ? (
                    <StoryreelPlayer
                      items={job.items.map((it) => ({
                        id: it.id,
                        itemIndex: it.itemIndex,
                        status: it.status,
                        signedUrl: it.signedUrl,
                        errorMessage: it.errorMessage,
                        durationSeconds: it.durationSeconds,
                        label: job.options?.itemPlans?.[it.itemIndex]?.label,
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
                                  className="aspect-video w-full rounded-lg bg-black"
                                />
                              ) : (
                                <img
                                  src={item.signedUrl!}
                                  alt="Output"
                                  className="aspect-[3/4] w-full rounded-lg object-cover"
                                />
                              )}
                              <div className="mt-1.5 flex flex-wrap gap-1">
                                <a
                                  href={`${item.signedUrl!}&download=1`}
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
                                          updateDraft({
                                            faceRef: {
                                              ref: `asset:${item.outputAssetId!}`,
                                              label: `Generated ${job.model}`,
                                              thumbUrl: item.signedUrl,
                                            },
                                          });
                                          router.push("/studio/image");
                                        }}
                                        title={
                                          locale === "vi"
                                            ? "Dùng làm reference mới"
                                            : "Use as new ref"
                                        }
                                        className="inline-flex items-center gap-1 rounded border border-[var(--border-subtle)] px-1.5 py-0.5"
                                      >
                                        <ImageIcon className="h-3 w-3" />
                                      </button>
                                      <button
                                        type="button"
                                        onClick={() => {
                                          updateDraft({
                                            videoFirstFrameAssetId: item.outputAssetId!,
                                            videoFirstFrameUrl: item.signedUrl,
                                            videoAspectRatio: job.aspectRatio,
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
      </div>
    </StudioShell>
  );
}
