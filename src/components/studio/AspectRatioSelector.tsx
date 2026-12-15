"use client";

import React from "react";
import {
  ASPECT_RATIO_SPECS,
  type ImageAspectRatio,
} from "@/lib/capabilities/matrix";
import type { StudioLocale } from "@/lib/i18n/dictionaries";

interface AspectRatioSelectorProps {
  value: string;
  supported: string[];
  onChange: (ratio: ImageAspectRatio) => void;
  locale: StudioLocale;
  visibleRatios?: ImageAspectRatio[];
}

export function AspectRatioSelector({
  value,
  supported,
  onChange,
  locale,
  visibleRatios = ["1:1", "9:16", "16:9", "4:3", "3:4", "3:2", "21:9"],
}: AspectRatioSelectorProps) {
  return (
    <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-3 lg:grid-cols-4">
      {visibleRatios.map((ratioId) => {
        const spec = ASPECT_RATIO_SPECS[ratioId];
        const isSupported = supported.includes(ratioId);
        const isSelected = value === ratioId;

        // Compute proportional visual rectangle inside 40x40 box
        const maxDim = 34;
        const scale = Math.min(maxDim / spec.widthUnits, maxDim / spec.heightUnits);
        const boxW = Math.max(10, Math.round(spec.widthUnits * scale));
        const boxH = Math.max(10, Math.round(spec.heightUnits * scale));

        return (
          <button
            key={ratioId}
            type="button"
            disabled={!isSupported}
            onClick={() => isSupported && onChange(ratioId)}
            title={
              isSupported
                ? locale === "vi"
                  ? spec.purposeVi
                  : spec.purposeEn
                : locale === "vi"
                  ? `Model hiện tại không hỗ trợ tỷ lệ ${ratioId}`
                  : `Current model does not support ${ratioId}`
            }
            className={`flex flex-col items-center rounded-xl border p-3 text-center transition ${
              !isSupported
                ? "cursor-not-allowed border-[var(--border-subtle)] opacity-40"
                : isSelected
                  ? "border-indigo-500 bg-indigo-500/15 ring-1 ring-indigo-500/40"
                  : "border-[var(--border-subtle)] bg-[var(--bg-elevated)] hover:border-indigo-400/50"
            }`}
          >
            <div className="mb-2 flex h-10 w-10 items-center justify-center">
              <div
                style={{ width: `${boxW}px`, height: `${boxH}px` }}
                className={`rounded-sm border-2 ${
                  isSelected
                    ? "border-indigo-400 bg-indigo-500/30"
                    : "border-[var(--text-secondary)] bg-[var(--bg-surface)]"
                }`}
              />
            </div>
            <span className="text-xs font-bold">
              {spec.icon} {spec.id}
            </span>
            <span className="mt-0.5 line-clamp-2 text-[11px] text-[var(--text-secondary)]">
              {locale === "vi" ? spec.purposeVi : spec.purposeEn}
            </span>
          </button>
        );
      })}
    </div>
  );
}
