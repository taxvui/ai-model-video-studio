"use client";

import React from "react";
import { AlertTriangle } from "lucide-react";
import type { StudioLocale } from "@/lib/i18n/dictionaries";

export interface BatchConfirmBreakdown {
  model: string;
  resolution: string;
  durationSeconds?: number;
  subtasks: number;
  variations?: number;
}

interface BatchConfirmDialogProps {
  open: boolean;
  locale: StudioLocale;
  taskLabel: string;
  count: number;
  estimatedCostUsd: number | null;
  costNote?: string;
  breakdown?: BatchConfirmBreakdown;
  submitting?: boolean;
  onCancel: () => void;
  onConfirm: () => void;
}

export function BatchConfirmDialog({
  open,
  locale,
  taskLabel,
  count,
  estimatedCostUsd,
  costNote,
  breakdown,
  submitting = false,
  onCancel,
  onConfirm,
}: BatchConfirmDialogProps) {
  if (!open) return null;

  const formattedCost =
    estimatedCostUsd === null
      ? locale === "vi"
        ? "Chưa có dữ liệu giá chính xác (tính theo Kling API Units)"
        : "Exact USD pricing unavailable (billed in Kling API Units)"
      : `~$${estimatedCostUsd.toFixed(3)} USD`;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4">
      <div className="studio-card w-full max-w-md p-6 shadow-2xl">
        <div className="flex items-start gap-3">
          <AlertTriangle className="mt-0.5 h-6 w-6 shrink-0 text-amber-400" />
          <div className="min-w-0 flex-1">
            <h3 className="text-base font-bold">
              {locale === "vi" ? "Xác nhận kế hoạch & chi phí tác vụ" : "Confirm Batch Plan & Cost"}
            </h3>
            <p className="mt-1.5 text-sm text-[var(--text-secondary)]">
              {locale === "vi"
                ? `Bạn sắp khởi chạy ${count} tác vụ thực tế cho "${taskLabel}".`
                : `You are about to launch ${count} verified sub-tasks for "${taskLabel}".`}
            </p>

            {breakdown && (
              <div className="mt-3 space-y-1 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-3 text-xs">
                <div className="flex justify-between gap-2">
                  <span className="text-[var(--text-secondary)]">Model:</span>
                  <span className="font-semibold">{breakdown.model}</span>
                </div>
                <div className="flex justify-between gap-2">
                  <span className="text-[var(--text-secondary)]">
                    {locale === "vi" ? "Độ phân giải:" : "Resolution:"}
                  </span>
                  <span className="font-semibold">{breakdown.resolution}</span>
                </div>
                {breakdown.durationSeconds !== undefined && (
                  <div className="flex justify-between gap-2">
                    <span className="text-[var(--text-secondary)]">
                      {locale === "vi" ? "Thời lượng / biến thể:" : "Duration / variation:"}
                    </span>
                    <span className="font-semibold">{breakdown.durationSeconds}s</span>
                  </div>
                )}
                <div className="flex justify-between gap-2">
                  <span className="text-[var(--text-secondary)]">
                    {locale === "vi" ? "Tổng số task API:" : "Total API tasks:"}
                  </span>
                  <span className="font-semibold">
                    {breakdown.subtasks}
                    {breakdown.variations && breakdown.variations > 1
                      ? ` (${breakdown.variations} ${locale === "vi" ? "biến thể" : "variations"})`
                      : ""}
                  </span>
                </div>
                <div className="flex justify-between gap-2 border-t border-[var(--border-subtle)] pt-1.5">
                  <span className="text-[var(--text-secondary)]">
                    {locale === "vi" ? "Chi phí dự kiến:" : "Estimated cost:"}
                  </span>
                  <span className="text-right font-bold text-amber-300">{formattedCost}</span>
                </div>
              </div>
            )}

            {!breakdown && (
              <p className="mt-2 text-xs font-semibold text-amber-300">
                {locale === "vi" ? "Chi phí dự kiến: " : "Estimated cost: "}
                {formattedCost}
              </p>
            )}

            {costNote && (
              <p className="mt-2 text-[11px] text-[var(--text-secondary)]">{costNote}</p>
            )}
          </div>
        </div>
        <div className="mt-5 flex justify-end gap-2">
          <button
            type="button"
            disabled={submitting}
            onClick={onCancel}
            className="rounded-xl border border-[var(--border-subtle)] px-4 py-2 text-xs font-semibold disabled:opacity-50"
          >
            {locale === "vi" ? "Quay lại" : "Cancel"}
          </button>
          <button
            type="button"
            disabled={submitting}
            onClick={onConfirm}
            className="rounded-xl bg-indigo-600 px-4 py-2 text-xs font-semibold text-white hover:bg-indigo-500 disabled:opacity-50"
          >
            {locale === "vi" ? "Xác nhận & Tạo ngay" : "Confirm & Run"}
          </button>
        </div>
      </div>
    </div>
  );
}
