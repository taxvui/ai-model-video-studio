"use client";

import React, { useEffect, useState } from "react";
import { Lock, Unlock, Upload } from "lucide-react";
import { StudioShell } from "@/components/layout/StudioShell";
import { AtlasBrowser, type UserUploadDTO } from "@/components/library/AtlasBrowser";
import { useStudio } from "@/components/providers/StudioProvider";
import { uploadStudioAsset } from "@/lib/client/upload-asset";

export default function OutfitsLibraryPage() {
  const { locale, draft, updateDraft, pushToast } = useStudio();
  const [accessories, setAccessories] = useState<UserUploadDTO[]>([]);
  const [uploadingAccessory, setUploadingAccessory] = useState(false);

  async function loadAccessories() {
    const res = await fetch("/api/uploads?kind=accessory");
    if (res.ok) {
      const d = await res.json();
      setAccessories(d.items ?? []);
    }
  }

  useEffect(() => {
    void loadAccessories();
  }, []);

  async function uploadAccessory(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    setUploadingAccessory(true);
    try {
      const asset = await uploadStudioAsset({
        file,
        kind: "accessory",
        label: file.name,
        locale,
      });
      const ref = `asset:${asset.id}`;
      if (!draft.accessoryRefs.some((a) => a.ref === ref)) {
        updateDraft({
          accessoryRefs: [
            ...draft.accessoryRefs,
            { ref, label: asset.label, thumbUrl: asset.signedUrl },
          ],
        });
      }
      pushToast({
        kind: "success",
        title: locale === "vi" ? "Đã tải phụ kiện" : "Accessory uploaded",
        description: asset.label,
      });
      await loadAccessories();
    } catch (err) {
      pushToast({
        kind: "error",
        title: locale === "vi" ? "Lỗi tải lên" : "Upload failed",
        description: err instanceof Error ? err.message : "Upload failed",
      });
    } finally {
      setUploadingAccessory(false);
      e.target.value = "";
    }
  }

  return (
    <StudioShell>
      <div className="space-y-4">
        <div className="studio-card flex flex-wrap items-center justify-between gap-3 p-4">
          <div className="text-xs">
            <span className="font-semibold">
              {locale === "vi"
                ? "Giữ nguyên trang phục giữa các ảnh"
                : "Lock outfit consistency across images"}
            </span>
            <p className="text-[var(--text-secondary)]">
              {locale === "vi"
                ? `Đang chọn ${draft.outfitRefs.length} trang phục và ${draft.accessoryRefs.length} phụ kiện.`
                : `${draft.outfitRefs.length} outfit(s) and ${draft.accessoryRefs.length} accessory(ies) selected.`}
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-xl border border-[var(--border-subtle)] px-3 py-2 text-xs font-semibold hover:bg-[var(--bg-elevated)]">
              <Upload className="h-3.5 w-3.5" />
              {uploadingAccessory
                ? locale === "vi"
                  ? "Đang tải..."
                  : "Uploading..."
                : locale === "vi"
                  ? "Tải phụ kiện"
                  : "Upload Accessory"}
              <input
                type="file"
                accept="image/png,image/jpeg,image/webp,image/avif,image/*"
                disabled={uploadingAccessory}
                className="hidden"
                onChange={uploadAccessory}
              />
            </label>
            <button
              type="button"
              onClick={() => updateDraft({ outfitLock: !draft.outfitLock })}
              className={`inline-flex items-center gap-1.5 rounded-xl px-3.5 py-2 text-xs font-semibold ${
                draft.outfitLock
                  ? "bg-emerald-600/20 text-emerald-300 ring-1 ring-emerald-500/40"
                  : "border border-[var(--border-subtle)] text-[var(--text-secondary)]"
              }`}
            >
              {draft.outfitLock ? (
                <Lock className="h-3.5 w-3.5" />
              ) : (
                <Unlock className="h-3.5 w-3.5" />
              )}
              {draft.outfitLock
                ? locale === "vi"
                  ? "Khóa trang phục: BẬT"
                  : "Outfit Lock: ON"
                : locale === "vi"
                  ? "Khóa trang phục: TẮT"
                  : "Outfit Lock: OFF"}
            </button>
          </div>
        </div>

        {accessories.length > 0 && (
          <div className="studio-card p-4">
            <h2 className="mb-2 text-xs font-semibold">
              {locale === "vi" ? "Phụ kiện đã tải lên" : "Uploaded Accessories"}
            </h2>
            <div className="flex flex-wrap gap-2">
              {accessories.map((acc) => {
                const ref = `asset:${acc.id}`;
                const active = draft.accessoryRefs.some((a) => a.ref === ref);
                return (
                  <button
                    key={acc.id}
                    type="button"
                    onClick={() =>
                      updateDraft({
                        accessoryRefs: active
                          ? draft.accessoryRefs.filter((a) => a.ref !== ref)
                          : [
                              ...draft.accessoryRefs,
                              { ref, label: acc.label, thumbUrl: acc.signedUrl },
                            ],
                      })
                    }
                    className={`flex items-center gap-2 rounded-xl border px-2.5 py-1.5 text-xs ${
                      active
                        ? "border-indigo-500 bg-indigo-500/15"
                        : "border-[var(--border-subtle)]"
                    }`}
                  >
                    <img
                      src={acc.signedUrl}
                      alt={acc.label}
                      className="h-7 w-7 rounded object-cover"
                    />
                    <span>{acc.label}</span>
                  </button>
                );
              })}
            </div>
          </div>
        )}

        <AtlasBrowser
          kind="outfit"
          titleVi="Thư viện trang phục (Costume Atlas)"
          titleEn="Outfit Library (Costume Atlas)"
          subtitleVi="Lọc theo loại trang phục, màu sắc, chất liệu, mùa và chọn nhiều item để phối đồ."
          subtitleEn="Filter by garment group, color, material, season and select one or multiple items."
        />
      </div>
    </StudioShell>
  );
}
