"use client";

import React, { useState } from "react";
import type { StudioLocale } from "@/lib/i18n/dictionaries";

interface ReferenceCompareSliderProps {
  referenceUrl: string;
  generatedUrl: string;
  locale: StudioLocale;
}

export function ReferenceCompareSlider({
  referenceUrl,
  generatedUrl,
  locale,
}: ReferenceCompareSliderProps) {
  const [split, setSplit] = useState(50);

  return (
    <div className="space-y-3">
      <div className="relative aspect-[3/4] w-full overflow-hidden rounded-xl border border-[var(--border-subtle)] bg-black">
        <img
          src={generatedUrl}
          alt="Generated output"
          className="h-full w-full object-cover"
        />
        <div
          className="absolute inset-y-0 left-0 overflow-hidden"
          style={{ width: `${split}%` }}
        >
          <img
            src={referenceUrl}
            alt="Original reference"
            className="h-full w-full max-w-none object-cover"
            style={{ width: `${10000 / Math.max(1, split)}%` }}
          />
        </div>
        <div
          className="absolute inset-y-0 w-0.5 bg-white shadow"
          style={{ left: `${split}%` }}
        />
        <span className="absolute left-2 top-2 rounded bg-black/70 px-2 py-0.5 text-[11px] font-semibold text-white">
          {locale === "vi" ? "Ảnh tham chiếu" : "Reference"}
        </span>
        <span className="absolute right-2 top-2 rounded bg-indigo-600/90 px-2 py-0.5 text-[11px] font-semibold text-white">
          {locale === "vi" ? "Ảnh kết quả" : "Generated"}
        </span>
      </div>
      <input
        type="range"
        min={5}
        max={95}
        value={split}
        onChange={(e) => setSplit(Number(e.target.value))}
        className="w-full accent-indigo-500"
      />
      <p className="rounded-lg border border-amber-500/30 bg-amber-500/10 p-2.5 text-[11px] text-amber-300">
        {locale === "vi"
          ? "Lưu ý: Độ nhất quán khuôn mặt phụ thuộc vào model Gemini và chất lượng ảnh tham chiếu; không đảm bảo giống 100% tuyệt đối."
          : "Disclaimer: Facial consistency depends on the Gemini model and reference image clarity; 100% match is not guaranteed."}
      </p>
    </div>
  );
}
