"use client";

import React, { useEffect, useRef, useState } from "react";
import { Crop, Maximize2, X } from "lucide-react";
import type { StudioLocale } from "@/lib/i18n/dictionaries";

interface SmartCropPadModalProps {
  open: boolean;
  sourceImageUrl: string;
  targetAspectRatio: string;
  locale: StudioLocale;
  onClose: () => void;
  onConfirmUpload: (croppedBlob: Blob, width: number, height: number) => Promise<void>;
}

function parseRatio(ratio: string): { rw: number; rh: number } {
  const [w, h] = ratio.split(":").map((n) => Number.parseFloat(n));
  if (!w || !h) return { rw: 9, rh: 16 };
  return { rw: w, rh: h };
}

export function SmartCropPadModal({
  open,
  sourceImageUrl,
  targetAspectRatio,
  locale,
  onClose,
  onConfirmUpload,
}: SmartCropPadModalProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [mode, setMode] = useState<"crop" | "pad">("pad");
  const [offsetPct, setOffsetPct] = useState(50);
  const [saving, setSaving] = useState(false);

  const { rw, rh } = parseRatio(targetAspectRatio);
  const baseLong = 1080;
  const targetW = rw >= rh ? baseLong : Math.round((baseLong * rw) / rh);
  const targetH = rh > rw ? baseLong : Math.round((baseLong * rh) / rw);

  useEffect(() => {
    if (!open || !sourceImageUrl) return;
    const img = new Image();
    img.crossOrigin = "anonymous";
    img.onload = () => {
      const canvas = canvasRef.current;
      if (!canvas) return;
      canvas.width = targetW;
      canvas.height = targetH;
      const ctx = canvas.getContext("2d");
      if (!ctx) return;

      ctx.fillStyle = "#0b0e16";
      ctx.fillRect(0, 0, targetW, targetH);

      if (mode === "pad") {
        // Soft blurred backdrop so model/product are 100% preserved without distortion
        ctx.save();
        ctx.filter = "blur(24px) brightness(0.45)";
        const coverScale = Math.max(targetW / img.width, targetH / img.height);
        const cw = img.width * coverScale;
        const ch = img.height * coverScale;
        ctx.drawImage(img, (targetW - cw) / 2, (targetH - ch) / 2, cw, ch);
        ctx.restore();

        const containScale = Math.min(targetW / img.width, targetH / img.height);
        const dw = img.width * containScale;
        const dh = img.height * containScale;
        ctx.drawImage(img, (targetW - dw) / 2, (targetH - dh) / 2, dw, dh);
      } else {
        // Non-distorting crop (cover) with adjustable pan position
        const coverScale = Math.max(targetW / img.width, targetH / img.height);
        const dw = img.width * coverScale;
        const dh = img.height * coverScale;
        const maxDx = targetW - dw;
        const maxDy = targetH - dh;
        const dx = maxDx * (offsetPct / 100);
        const dy = maxDy * (offsetPct / 100);
        ctx.drawImage(img, dx, dy, dw, dh);
      }
    };
    img.src = sourceImageUrl;
  }, [open, sourceImageUrl, targetW, targetH, mode, offsetPct]);

  if (!open) return null;

  async function handleSave() {
    const canvas = canvasRef.current;
    if (!canvas) return;
    setSaving(true);
    try {
      const blob = await new Promise<Blob | null>((resolve) =>
        canvas.toBlob((b) => resolve(b), "image/jpeg", 0.94)
      );
      if (blob) {
        await onConfirmUpload(blob, targetW, targetH);
      }
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4">
      <div className="studio-card w-full max-w-2xl p-6 shadow-2xl">
        <div className="flex items-center justify-between border-b border-[var(--border-subtle)] pb-3">
          <div>
            <h3 className="text-base font-bold">
              {locale === "vi"
                ? `Chuẩn hóa khung hình sang ${targetAspectRatio} (${targetW}×${targetH})`
                : `Prepare Frame for ${targetAspectRatio} (${targetW}×${targetH})`}
            </h3>
            <p className="text-xs text-[var(--text-secondary)]">
              {locale === "vi"
                ? "Không kéo giãn làm biến dạng người mẫu hoặc sản phẩm."
                : "Preserves original proportions without stretching model or product."}
            </p>
          </div>
          <button type="button" onClick={onClose} className="rounded-lg p-1.5 hover:bg-[var(--bg-elevated)]">
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="mt-4 flex flex-wrap gap-2">
          <button
            type="button"
            onClick={() => setMode("pad")}
            className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold ${
              mode === "pad"
                ? "bg-indigo-600 text-white"
                : "border border-[var(--border-subtle)]"
            }`}
          >
            <Maximize2 className="h-3.5 w-3.5" />
            {locale === "vi" ? "Đệm nền mờ (Giữ trọn khung)" : "Studio Blur Pad (Full Subject)"}
          </button>
          <button
            type="button"
            onClick={() => setMode("crop")}
            className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold ${
              mode === "crop"
                ? "bg-indigo-600 text-white"
                : "border border-[var(--border-subtle)]"
            }`}
          >
            <Crop className="h-3.5 w-3.5" />
            {locale === "vi" ? "Cắt thông minh (Không méo)" : "Smart Crop (No Stretch)"}
          </button>
        </div>

        {mode === "crop" && (
          <div className="mt-3">
            <label className="text-xs text-[var(--text-secondary)]">
              {locale === "vi" ? "Vị trí căn khung" : "Frame Pan"}: {offsetPct}%
            </label>
            <input
              type="range"
              min={0}
              max={100}
              value={offsetPct}
              onChange={(e) => setOffsetPct(Number(e.target.value))}
              className="mt-1 w-full accent-indigo-500"
            />
          </div>
        )}

        <div className="mt-4 flex max-h-[380px] items-center justify-center overflow-hidden rounded-xl bg-black/50 p-3">
          <canvas ref={canvasRef} className="max-h-[350px] w-auto rounded-lg shadow" />
        </div>

        <div className="mt-4 flex justify-end gap-2">
          <button
            type="button"
            onClick={onClose}
            className="rounded-xl border border-[var(--border-subtle)] px-4 py-2 text-xs font-semibold"
          >
            {locale === "vi" ? "Hủy" : "Cancel"}
          </button>
          <button
            type="button"
            disabled={saving}
            onClick={handleSave}
            className="rounded-xl bg-indigo-600 px-4 py-2 text-xs font-semibold text-white hover:bg-indigo-500 disabled:opacity-50"
          >
            {saving
              ? locale === "vi"
                ? "Đang lưu..."
                : "Saving..."
              : locale === "vi"
                ? "Dùng khung hình này làm First Frame"
                : "Use as First Frame"}
          </button>
        </div>
      </div>
    </div>
  );
}
