"use client";

import React from "react";
import { StudioShell } from "@/components/layout/StudioShell";
import { AtlasBrowser } from "@/components/library/AtlasBrowser";
import { useStudio } from "@/components/providers/StudioProvider";

const ANGLES = ["front", "high", "low", "side", "diagonal"] as const;

export default function PosesLibraryPage() {
  const { locale, draft, updateDraft } = useStudio();

  return (
    <StudioShell>
      <div className="space-y-4">
        <div className="studio-card flex flex-wrap items-center justify-between gap-3 p-4">
          <div className="text-xs">
            <span className="font-semibold">
              {locale === "vi"
                ? `Đã chọn ${draft.poseRefs.length} tư thế (hỗ trợ tạo Series nhiều tư thế)`
                : `${draft.poseRefs.length} pose(s) selected (supports multi-pose Series)`}
            </span>
            <p className="text-[var(--text-secondary)]">
              {locale === "vi"
                ? "Chọn góc nhìn mặc định khi áp dụng tư thế vào Prompt Composer."
                : "Default camera angle applied when sending poses to Prompt Composer."}
            </p>
          </div>
          <div className="flex flex-wrap gap-1.5">
            {ANGLES.map((ang) => (
              <button
                key={ang}
                type="button"
                onClick={() => updateDraft({ poseAngle: ang })}
                className={`rounded-lg px-2.5 py-1 text-xs font-semibold ${
                  draft.poseAngle === ang
                    ? "bg-indigo-600 text-white"
                    : "border border-[var(--border-subtle)] text-[var(--text-secondary)]"
                }`}
              >
                {ang}
              </button>
            ))}
          </div>
        </div>

        <AtlasBrowser
          kind="pose"
          titleVi="Thư viện tư thế (Pose Atlas)"
          titleEn="Pose Library (Pose Atlas)"
          subtitleVi="Duyệt 288 tư thế với 5 góc máy; chọn nhiều tư thế để tạo series ảnh cùng một nhân vật."
          subtitleEn="Browse 288 poses across 5 camera angles; multi-select poses for consistent character series."
        />
      </div>
    </StudioShell>
  );
}
