"use client";

import React from "react";
import { AlertTriangle } from "lucide-react";
import type { StudioLocale } from "@/lib/i18n/dictionaries";

interface BatchConfirmDialogProps {
  open: boolean;
  locale: StudioLocale;
  taskLabel: string;
  count: number;
  estimatedCostUsd: number;
  onCancel: () => void;
  onConfirm: () => void;
}

export function BatchConfirmDialog({
  open,
  locale,
  taskLabel,
  count,
  estimatedCostUsd,
  onCancel,
  onConfirm,
}: BatchConfirmDialogProps) {
  if (!open) return null;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4">
      <div className="studio-card max-w-md p-6 shadow-2xl">
        <div className="flex items-start gap-3">
          <AlertTriangle className="mt-0.5 h-6 w-6 shrink-0 text-amber-400" />
          <div>
            <h3 className="text-base font-bold">
              {locale === "vi" ? "Xác nhận chạy tác vụ số lượng lớn" : "Confirm Batch Generation"}
            </h3>
            <p className="mt-1.5 text-sm text-[var(--text-secondary)]">
              {locale === "vi"
                ? `Bạn sắp khởi chạy ${count} đầu ra cho "${taskLabel}". Chi phí API ước tính: ~$${estimatedCostUsd.toFixed(3)} USD.`
                : `You are about to launch ${count} outputs for "${taskLabel}". Estimated API cost: ~$${estimatedCostUsd.toFixed(3)} USD.`}
            </p>
          </div>
        </div>
        <div className="mt-5 flex justify-end gap-2">
          <button
            type="button"
            onClick={onCancel}
            className="rounded-xl border border-[var(--border-subtle)] px-4 py-2 text-xs font-semibold"
          >
            {locale === "vi" ? "Quay lại" : "Cancel"}
          </button>
          <button
            type="button"
            onClick={onConfirm}
            className="rounded-xl bg-indigo-600 px-4 py-2 text-xs font-semibold text-white hover:bg-indigo-500"
          >
            {locale === "vi" ? "Xác nhận & Tạo ngay" : "Confirm & Run"}
          </button>
        </div>
      </div>
    </div>
  );
}
