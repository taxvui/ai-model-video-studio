"use client";

import React, { useCallback, useEffect, useState } from "react";
import {
  Check,
  ChevronLeft,
  ChevronRight,
  ExternalLink,
  Info,
  Search,
  Sparkles,
  Trash2,
  Upload,
  UserPlus,
} from "lucide-react";
import { platformBadgeStyle } from "@/components/library/SocialMediaScannerAndVideoLibrary";
import { useStudio, type SelectedReferenceChip } from "@/components/providers/StudioProvider";
import { uploadStudioAsset } from "@/lib/client/upload-asset";
import {
  formatAtlasReference,
  parseAtlasReference,
} from "@/lib/media/atlas-urls";

export interface AtlasItemDTO {
  id: string;
  atlasKind: "face" | "model" | "outfit" | "pose";
  externalCode: string;
  title: string;
  subtitle: string;
  category: string;
  subCategory: string;
  hairKey: string;
  hairStyle: string;
  colorKey: string;
  materialKey: string;
  seasonKey: string;
  styleTags: string[];
  poseAction: string;
  angles: Array<{
    angle: string;
    highResInputUrl?: string | null;
    previewThumbUrl?: string | null;
    previewFullUrl?: string | null;
  }>;
  width: number | null;
  height: number | null;
  mirrorStatus: string;
  sourceName: string;
  license: string;
  highResInputUrl?: string | null;
  thumbUrl: string | null;
  fullUrl: string | null;
}

export interface UserUploadDTO {
  id: string;
  assetKind: string;
  label: string;
  mimeType: string;
  width: number | null;
  height: number | null;
  signedUrl: string;
}

interface AtlasBrowserProps {
  kind: "face" | "model" | "outfit" | "pose";
  titleVi: string;
  titleEn: string;
  subtitleVi: string;
  subtitleEn: string;
  refreshKey?: number;
  onSaveCharacterClick?: (chip: SelectedReferenceChip) => void;
}

export function AtlasBrowser({
  kind,
  titleVi,
  titleEn,
  subtitleVi,
  subtitleEn,
  refreshKey = 0,
  onSaveCharacterClick,
}: AtlasBrowserProps) {
  const { locale, draft, updateDraft, pushToast } = useStudio();
  const [items, setItems] = useState<AtlasItemDTO[]>([]);
  const [uploads, setUploads] = useState<UserUploadDTO[]>([]);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);
  const [loading, setLoading] = useState(true);

  const [search, setSearch] = useState("");
  const [sourceName, setSourceName] = useState("");
  const [modelBySource, setModelBySource] = useState<Record<string, number>>({});
  const [hairKey, setHairKey] = useState("");
  const [colorKey, setColorKey] = useState("");
  const [materialKey, setMaterialKey] = useState("");
  const [seasonKey, setSeasonKey] = useState("");
  const [poseAction, setPoseAction] = useState("");
  const [category, setCategory] = useState("");

  const [facets, setFacets] = useState<{
    categories: string[];
    hairs: string[];
    colors: string[];
    materials: string[];
    seasons: string[];
    poseActions: string[];
  }>({
    categories: [],
    hairs: [],
    colors: [],
    materials: [],
    seasons: [],
    poseActions: [],
  });

  const [selectedAngles, setSelectedAngles] = useState<Record<string, string>>({});
  const [uploading, setUploading] = useState(false);
  const [multiOutfitLayering, setMultiOutfitLayering] = useState(false);

  const fetchCatalog = useCallback(async () => {
    setLoading(true);
    try {
      const qs = new URLSearchParams({
        kind,
        page: String(page),
        pageSize: "24",
      });
      if (search.trim()) qs.set("search", search.trim());
      if (sourceName) qs.set("sourceName", sourceName);
      if (hairKey) qs.set("hairKey", hairKey);
      if (colorKey) qs.set("colorKey", colorKey);
      if (materialKey) qs.set("materialKey", materialKey);
      if (seasonKey) qs.set("seasonKey", seasonKey);
      if (poseAction) qs.set("poseAction", poseAction);
      if (category) qs.set("category", category);

      const uploadKind = kind === "outfit" ? "outfit" : kind;
      const [atlasRes, upRes] = await Promise.all([
        fetch(`/api/atlas?${qs.toString()}`),
        fetch(`/api/uploads?kind=${uploadKind}`),
      ]);

      if (atlasRes.ok) {
        const data = await atlasRes.json();
        setItems(data.items ?? []);
        setTotal(data.total ?? 0);
        if (data.summary?.facets) setFacets(data.summary.facets);
        if (data.summary?.modelBySource) {
          setModelBySource(data.summary.modelBySource);
        }
      }
      if (upRes.ok) {
        const upData = await upRes.json();
        setUploads(upData.items ?? []);
      }
    } finally {
      setLoading(false);
    }
  }, [
    kind,
    page,
    search,
    sourceName,
    hairKey,
    colorKey,
    materialKey,
    seasonKey,
    poseAction,
    category,
    refreshKey,
  ]);

  useEffect(() => {
    void fetchCatalog();
  }, [fetchCatalog]);

  function matchesRefItem(candidateRef: string | undefined, targetRefOrId: string): boolean {
    if (!candidateRef) return false;
    if (candidateRef === targetRefOrId) return true;
    if (candidateRef.startsWith("atlas:") || targetRefOrId.startsWith("atlas:")) {
      return (
        parseAtlasReference(candidateRef).atlasId ===
        parseAtlasReference(targetRefOrId).atlasId
      );
    }
    return false;
  }

  function isSelected(refOrId: string): boolean {
    if (kind === "face") return matchesRefItem(draft.faceRef?.ref, refOrId);
    if (kind === "model") return matchesRefItem(draft.modelRef?.ref, refOrId);
    if (kind === "outfit") {
      return draft.outfitRefs.some((o) => matchesRefItem(o.ref, refOrId));
    }
    return draft.poseRefs.some((p) => matchesRefItem(p.ref, refOrId));
  }

  function toggleSelect(chip: SelectedReferenceChip, angle?: string) {
    if (kind === "face") {
      const removing = matchesRefItem(draft.faceRef?.ref, chip.ref);
      updateDraft({
        faceRef: removing ? undefined : chip,
        // Clear unrelated Atlas styling portrait (which depicts a different person & outfit) to guarantee 1:1 face & outfit fidelity
        ...(draft.modelRef?.ref.startsWith("atlas:model:")
          ? { modelRef: undefined }
          : {}),
      });
    } else if (kind === "model") {
      updateDraft({
        modelRef: matchesRefItem(draft.modelRef?.ref, chip.ref) ? undefined : chip,
      });
    } else if (kind === "outfit") {
      const exists = draft.outfitRefs.some((o) => matchesRefItem(o.ref, chip.ref));
      updateDraft({
        outfitRefs: exists
          ? draft.outfitRefs.filter((o) => !matchesRefItem(o.ref, chip.ref))
          : multiOutfitLayering
            ? [...draft.outfitRefs, chip]
            : [chip],
      });
    } else {
      const existingPose = draft.poseRefs.find((p) => matchesRefItem(p.ref, chip.ref));
      if (existingPose && existingPose.ref === chip.ref) {
        updateDraft({
          poseRefs: draft.poseRefs.filter((p) => !matchesRefItem(p.ref, chip.ref)),
        });
      } else if (existingPose) {
        updateDraft({
          poseRefs: draft.poseRefs.map((p) =>
            matchesRefItem(p.ref, chip.ref) ? chip : p
          ),
          ...(angle ? { poseAngle: angle } : {}),
        });
      } else {
        updateDraft({
          poseRefs: [...draft.poseRefs, chip],
          ...(angle ? { poseAngle: angle } : {}),
        });
      }
    }
    pushToast({
      kind: "success",
      title: locale === "vi" ? "Đã cập nhật tham chiếu (HD Input)" : "Reference updated (HD Input)",
      description: chip.fullInputUrl
        ? `${chip.label} → ${chip.fullInputUrl.split("/").pop()}`
        : chip.label,
    });
  }

  async function handleCustomUpload(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    setUploading(true);
    try {
      const asset = await uploadStudioAsset({
        file,
        kind,
        label: file.name,
        locale,
      });
      const chip: SelectedReferenceChip = {
        ref: `asset:${asset.id}`,
        label: asset.label,
        thumbUrl: asset.signedUrl,
      };
      if (kind === "face") {
        updateDraft({
          faceRef: chip,
          ...(draft.modelRef?.ref.startsWith("atlas:model:")
            ? { modelRef: undefined }
            : {}),
        });
      } else if (kind === "model") {
        updateDraft({ modelRef: chip });
      } else if (kind === "outfit") {
        if (multiOutfitLayering) {
          if (!draft.outfitRefs.some((o) => o.ref === chip.ref)) {
            updateDraft({ outfitRefs: [...draft.outfitRefs, chip] });
          }
        } else {
          updateDraft({ outfitRefs: [chip] });
        }
      } else if (kind === "pose") {
        if (!draft.poseRefs.some((p) => p.ref === chip.ref)) {
          updateDraft({ poseRefs: [...draft.poseRefs, chip] });
        }
      }
      pushToast({
        kind: "success",
        title: locale === "vi" ? "Tải ảnh riêng thành công" : "Custom reference uploaded",
        description: asset.label,
      });
      await fetchCatalog();
    } catch (err) {
      pushToast({
        kind: "error",
        title: locale === "vi" ? "Lỗi tải lên" : "Upload failed",
        description: err instanceof Error ? err.message : "Error",
      });
    } finally {
      setUploading(false);
      e.target.value = "";
    }
  }

  const totalPages = Math.max(1, Math.ceil(total / 24));

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold">{locale === "vi" ? titleVi : titleEn}</h1>
          <p className="mt-1 text-sm text-[var(--text-secondary)]">
            {locale === "vi" ? subtitleVi : subtitleEn}
          </p>
        </div>

        <label className="inline-flex cursor-pointer items-center gap-2 rounded-xl bg-indigo-600 px-4 py-2.5 text-xs font-semibold text-white hover:bg-indigo-500">
          <Upload className="h-4 w-4" />
          {uploading
            ? locale === "vi"
              ? "Đang tải..."
              : "Uploading..."
            : locale === "vi"
              ? "Tải ảnh tham chiếu riêng"
              : "Upload Custom Reference"}
          <input
            type="file"
            accept="image/png,image/jpeg,image/webp,image/avif,image/*"
            disabled={uploading}
            className="hidden"
            onChange={handleCustomUpload}
          />
        </label>
      </div>

      {kind === "pose" && (
        <div className="flex items-start gap-2.5 rounded-xl border border-sky-500/30 bg-sky-500/10 p-3 text-xs text-sky-200">
          <Info className="mt-0.5 h-4 w-4 shrink-0 text-sky-400" />
          <span>
            {locale === "vi"
              ? "Ảnh mannequin tư thế được dùng làm tham chiếu hình ảnh bố cục & động tác cơ thể cho Gemini, không phải dữ liệu keypoint/OpenPose."
              : "Mannequin pose images are treated strictly as visual posture & composition references for Gemini, not OpenPose keypoints."}
          </span>
        </div>
      )}

      {kind === "face" && (
        <div className="flex items-start gap-2.5 rounded-xl border border-indigo-500/30 bg-indigo-500/10 p-3 text-xs text-indigo-200">
          <Info className="mt-0.5 h-4 w-4 shrink-0 text-indigo-400" />
          <span>
            {locale === "vi"
              ? "Bộ dữ liệu Portrait Atlas (CC0 1.0) chỉ lọc theo mã mẫu, kiểu tóc và phong cách hiển thị — hệ thống khóa nhận diện khuôn mặt 1:1 và không tự suy đoán thuộc tính nhạy cảm."
              : "Portrait Atlas (CC0 1.0) filters strictly by model code, hair length, and styling metadata — 1:1 facial identity lock with no sensitive attribute inference."}
          </span>
        </div>
      )}

      {kind === "outfit" && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-emerald-500/30 bg-emerald-500/10 p-3 text-xs text-emerald-200">
          <div className="flex items-start gap-2">
            <Info className="mt-0.5 h-4 w-4 shrink-0 text-emerald-400" />
            <span>
              {locale === "vi"
                ? "Mặc định chọn 1 bộ trang phục chuẩn 1:1 (tự động thay thế bộ cũ để Gemini không trộn lẫn thiết kế). Bật 'Phối nhiều món' bên phải nếu bạn muốn ghép áo + quần rời."
                : "Defaults to strict 1:1 single-outfit selection (replaces previous outfit so Gemini never mixes garment designs). Enable 'Multi-piece Layering' to combine separate pieces."}
            </span>
          </div>
          <label className="inline-flex cursor-pointer items-center gap-2 rounded-lg border border-emerald-500/40 bg-black/25 px-3 py-1.5 font-semibold text-emerald-100">
            <input
              type="checkbox"
              checked={multiOutfitLayering}
              onChange={(e) => setMultiOutfitLayering(e.target.checked)}
            />
            {locale === "vi" ? "Phối nhiều món (Layering)" : "Multi-piece Layering"}
          </label>
        </div>
      )}

      {/* Custom Uploads Section */}
      {uploads.length > 0 && (
        <div className="studio-card p-4">
          <h2 className="mb-3 text-sm font-semibold">
            {locale === "vi" ? "Ảnh bạn đã tải lên riêng" : "Your Uploaded References"} (
            {uploads.length})
          </h2>
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4 md:grid-cols-6">
            {uploads.map((u) => {
              const ref = `asset:${u.id}`;
              const active = isSelected(ref);
              return (
                <div
                  key={u.id}
                  className={`group overflow-hidden rounded-xl border p-1.5 transition ${
                    active
                      ? "border-indigo-500 bg-indigo-500/15"
                      : "border-[var(--border-subtle)] bg-[var(--bg-elevated)]"
                  }`}
                >
                  <img
                    src={u.signedUrl}
                    alt={u.label}
                    className="aspect-[3/4] w-full rounded-lg object-cover"
                  />
                  <p className="mt-1.5 truncate px-1 text-[11px] font-medium">{u.label}</p>
                  <button
                    type="button"
                    onClick={() =>
                      toggleSelect({
                        ref,
                        label: u.label,
                        thumbUrl: u.signedUrl,
                      })
                    }
                    className={`mt-1.5 w-full rounded-lg py-1 text-[11px] font-semibold ${
                      active
                        ? "bg-indigo-600 text-white"
                        : "bg-[var(--bg-surface)] hover:bg-indigo-600/20"
                    }`}
                  >
                    {active
                      ? locale === "vi"
                        ? "Đã chọn"
                        : "Selected"
                      : locale === "vi"
                        ? "Dùng tham chiếu"
                        : "Use Ref"}
                  </button>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* Filter Bar */}
      {kind === "model" && (
        <div className="studio-card flex flex-wrap items-center justify-between gap-2 p-3.5">
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="mr-1 text-xs font-bold text-[var(--text-secondary)]">
              {locale === "vi" ? "Nguồn người mẫu:" : "Model Source:"}
            </span>
            {(
              [
                {
                  id: "",
                  label:
                    locale === "vi"
                      ? `Tất cả nguồn (${Object.values(modelBySource).reduce((a, b) => a + b, 0)})`
                      : `All Sources (${Object.values(modelBySource).reduce((a, b) => a + b, 0)})`,
                },
                {
                  id: "RuiC-PoseAtlas",
                  label: `RuiC-PoseAtlas (${modelBySource["RuiC-PoseAtlas"] ?? 0})`,
                },
                {
                  id: "tiktok",
                  label: `TikTok (${modelBySource["tiktok"] ?? modelBySource["TikTok"] ?? 0})`,
                },
                {
                  id: "facebook",
                  label: `Facebook (${modelBySource["facebook"] ?? modelBySource["Facebook"] ?? 0})`,
                },
                {
                  id: "instagram",
                  label: `Instagram (${modelBySource["instagram"] ?? modelBySource["Instagram"] ?? 0})`,
                },
              ] as const
            ).map((tab) => (
              <button
                key={tab.id || "all"}
                type="button"
                onClick={() => {
                  setSourceName(tab.id);
                  setPage(1);
                }}
                className={`rounded-xl border px-3 py-1.5 text-xs font-semibold transition ${
                  sourceName === tab.id
                    ? "border-indigo-500 bg-indigo-500/20 text-indigo-300"
                    : "border-[var(--border-subtle)] bg-[var(--bg-elevated)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>
          <span className="text-[11px] text-[var(--text-secondary)]">
            {locale === "vi"
              ? "Ảnh TikTok / Facebook / Instagram lưu 100% bằng link HD gốc"
              : "Social model photos stored as 100% remote HD links"}
          </span>
        </div>
      )}

      <div className="studio-card grid grid-cols-1 gap-3 p-4 sm:grid-cols-2 lg:grid-cols-4">
        <div className="relative sm:col-span-2">
          <Search className="pointer-events-none absolute left-3 top-2.5 h-4 w-4 text-[var(--text-secondary)]" />
          <input
            type="text"
            value={search}
            onChange={(e) => {
              setSearch(e.target.value);
              setPage(1);
            }}
            placeholder={
              locale === "vi"
                ? "Tìm theo mã mẫu, tên, kiểu tóc, thẻ..."
                : "Search by code, name, hair, tags..."
            }
            className="studio-input w-full py-2 pl-9 pr-3 text-sm"
          />
        </div>

        {(kind === "face" || kind === "model") && (
          <select
            value={hairKey}
            onChange={(e) => {
              setHairKey(e.target.value);
              setPage(1);
            }}
            className="studio-input px-3 py-2 text-sm"
          >
            <option value="">
              {locale === "vi" ? "Tất cả độ dài tóc" : "All hair lengths"}
            </option>
            {facets.hairs.map((h) => (
              <option key={h} value={h}>
                {h}
              </option>
            ))}
          </select>
        )}

        {kind === "outfit" && (
          <>
            <select
              value={category}
              onChange={(e) => {
                setCategory(e.target.value);
                setPage(1);
              }}
              className="studio-input px-3 py-2 text-sm"
            >
              <option value="">{locale === "vi" ? "Loại trang phục" : "Garment group"}</option>
              {facets.categories.map((c) => (
                <option key={c} value={c}>
                  {c}
                </option>
              ))}
            </select>
            <select
              value={colorKey}
              onChange={(e) => {
                setColorKey(e.target.value);
                setPage(1);
              }}
              className="studio-input px-3 py-2 text-sm"
            >
              <option value="">{locale === "vi" ? "Màu sắc" : "All colors"}</option>
              {facets.colors.map((c) => (
                <option key={c} value={c}>
                  {c}
                </option>
              ))}
            </select>
            <select
              value={materialKey}
              onChange={(e) => {
                setMaterialKey(e.target.value);
                setPage(1);
              }}
              className="studio-input px-3 py-2 text-sm"
            >
              <option value="">{locale === "vi" ? "Chất liệu" : "All materials"}</option>
              {facets.materials.map((m) => (
                <option key={m} value={m}>
                  {m}
                </option>
              ))}
            </select>
            <select
              value={seasonKey}
              onChange={(e) => {
                setSeasonKey(e.target.value);
                setPage(1);
              }}
              className="studio-input px-3 py-2 text-sm"
            >
              <option value="">{locale === "vi" ? "Mùa" : "All seasons"}</option>
              {facets.seasons.map((s) => (
                <option key={s} value={s}>
                  {s}
                </option>
              ))}
            </select>
          </>
        )}

        {kind === "pose" && (
          <select
            value={poseAction}
            onChange={(e) => {
              setPoseAction(e.target.value);
              setPage(1);
            }}
            className="studio-input px-3 py-2 text-sm"
          >
            <option value="">{locale === "vi" ? "Tất cả động tác" : "All pose actions"}</option>
            <option value="standing">{locale === "vi" ? "Đứng (Standing)" : "Standing"}</option>
            <option value="sitting">{locale === "vi" ? "Ngồi (Sitting)" : "Sitting"}</option>
            <option value="walking">{locale === "vi" ? "Đi bộ (Walking)" : "Walking"}</option>
            <option value="posing">{locale === "vi" ? "Tạo dáng (Posing)" : "Posing"}</option>
            <option value="holding_product">
              {locale === "vi" ? "Cầm sản phẩm / Đạo cụ" : "Holding Product / Prop"}
            </option>
            <option value="interacting">
              {locale === "vi" ? "Tương tác" : "Interacting"}
            </option>
          </select>
        )}
      </div>

      {/* Gallery Grid */}
      {loading ? (
        <div className="grid grid-cols-2 gap-4 sm:grid-cols-3 lg:grid-cols-4">
          {Array.from({ length: 8 }).map((_, i) => (
            <div
              key={i}
              className="h-72 animate-pulse rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-surface)]"
            />
          ))}
        </div>
      ) : items.length === 0 ? (
        <div className="studio-card p-12 text-center">
          <Sparkles className="mx-auto mb-3 h-8 w-8 text-[var(--text-secondary)]" />
          <p className="text-sm font-semibold">
            {locale === "vi"
              ? "Chưa có dữ liệu Atlas phù hợp hoặc chưa import catalog."
              : "No matching Atlas entries found or catalog not imported yet."}
          </p>
          <p className="mt-1 text-xs text-[var(--text-secondary)]">
            {locale === "vi"
              ? "Chạy `npm run atlas:import` trên server để nạp 3.194 mẫu từ RuiC-PoseAtlas."
              : "Run `npm run atlas:import` to ingest the RuiC-PoseAtlas catalog."}
          </p>
        </div>
      ) : (
        <div className="grid grid-cols-2 gap-4 sm:grid-cols-3 lg:grid-cols-4">
          {items.map((item) => {
            const selectedPose =
              kind === "pose"
                ? draft.poseRefs.find((p) => matchesRefItem(p.ref, `atlas:${item.id}`))
                : undefined;
            const activeAngle =
              selectedAngles[item.id] ??
              selectedPose?.angle ??
              item.angles[0]?.angle ??
              "front";
            const ref =
              kind === "pose"
                ? formatAtlasReference(item.id, activeAngle)
                : formatAtlasReference(item.id);
            const active = isSelected(ref);
            const angleObj = item.angles.find((a) => a.angle === activeAngle);
            const displayUrl = angleObj?.previewThumbUrl || item.thumbUrl;
            const resolvedHighResUrl =
              angleObj?.highResInputUrl || item.highResInputUrl || item.fullUrl;

            return (
              <div
                key={item.id}
                className={`studio-card flex flex-col overflow-hidden transition ${
                  active ? "ring-2 ring-indigo-500" : ""
                }`}
              >
                <div className="relative aspect-[3/4] w-full bg-[var(--bg-elevated)]">
                  {displayUrl ? (
                    <img
                      src={displayUrl}
                      alt={item.title}
                      loading="lazy"
                      className="h-full w-full object-cover"
                    />
                  ) : (
                    <div className="flex h-full flex-col items-center justify-center p-4 text-center text-xs text-[var(--text-secondary)]">
                      <span>{item.externalCode}</span>
                      <span className="mt-1 text-[10px]">
                        {locale === "vi"
                          ? "Chưa mirror ảnh về Storage"
                          : "Not mirrored to Storage yet"}
                      </span>
                    </div>
                  )}
                  <span className="absolute left-2 top-2 rounded-md bg-black/70 px-1.5 py-0.5 text-[10px] font-mono text-white">
                    {item.externalCode}
                  </span>
                  {kind === "model" && item.sourceName && (
                    <span
                      className={`absolute right-2 top-2 rounded-md border px-1.5 py-0.5 text-[9px] font-bold uppercase ${platformBadgeStyle(item.sourceName).className}`}
                    >
                      {platformBadgeStyle(item.sourceName).label}
                    </span>
                  )}
                  {resolvedHighResUrl && (
                    <span
                      title={resolvedHighResUrl}
                      className="absolute bottom-2 right-2 rounded-md bg-emerald-950/85 px-1.5 py-0.5 text-[9px] font-semibold text-emerald-300 ring-1 ring-emerald-500/30"
                    >
                      Thumb UI · HD Input
                    </span>
                  )}
                </div>

                <div className="flex flex-1 flex-col justify-between p-3">
                  <div>
                    <p className="line-clamp-1 text-xs font-semibold">{item.title}</p>
                    <p className="mt-0.5 line-clamp-1 text-[11px] text-[var(--text-secondary)]">
                      {item.subtitle || item.hairStyle || item.category}
                    </p>
                    <div className="mt-1 flex items-center justify-between gap-2">
                      <p className="truncate text-[10px] text-[var(--text-secondary)]">
                        {item.license}
                      </p>
                      {["tiktok", "facebook", "instagram"].includes(
                        (item.sourceName || "").trim().toLowerCase()
                      ) &&
                        resolvedHighResUrl && (
                          <a
                            href={resolvedHighResUrl}
                            target="_blank"
                            rel="noreferrer"
                            className="inline-flex shrink-0 items-center gap-0.5 text-[10px] font-semibold text-indigo-300 hover:underline"
                          >
                            HD Link <ExternalLink className="h-2.5 w-2.5" />
                          </a>
                        )}
                    </div>

                    {kind === "pose" && item.angles.length > 0 && (
                      <div className="mt-2 flex flex-wrap gap-1">
                        {item.angles.map((a) => (
                          <button
                            key={a.angle}
                            type="button"
                            onClick={() => {
                              setSelectedAngles((prev) => ({
                                ...prev,
                                [item.id]: a.angle,
                              }));
                              if (active) {
                                const updatedRef = formatAtlasReference(item.id, a.angle);
                                const updatedChip: SelectedReferenceChip = {
                                  ref: updatedRef,
                                  label: `${item.title} (${a.angle})`,
                                  thumbUrl: a.previewThumbUrl || item.thumbUrl,
                                  fullInputUrl:
                                    a.highResInputUrl ||
                                    item.highResInputUrl ||
                                    item.fullUrl,
                                  angle: a.angle,
                                  meta: item.externalCode,
                                };
                                updateDraft({
                                  poseRefs: draft.poseRefs.map((p) =>
                                    matchesRefItem(p.ref, `atlas:${item.id}`)
                                      ? updatedChip
                                      : p
                                  ),
                                  poseAngle: a.angle,
                                });
                              }
                            }}
                            className={`rounded px-1.5 py-0.5 text-[10px] font-medium ${
                              activeAngle === a.angle
                                ? "bg-indigo-600 text-white"
                                : "bg-[var(--bg-elevated)] text-[var(--text-secondary)]"
                            }`}
                          >
                            {a.angle}
                          </button>
                        ))}
                      </div>
                    )}
                  </div>

                  <div className="mt-3 flex gap-1.5">
                    <button
                      type="button"
                      onClick={() =>
                        toggleSelect(
                          {
                            ref,
                            label:
                              kind === "pose"
                                ? `${item.title} (${activeAngle})`
                                : item.title,
                            thumbUrl: displayUrl,
                            fullInputUrl: resolvedHighResUrl,
                            angle: kind === "pose" ? activeAngle : undefined,
                            meta: item.externalCode,
                          },
                          activeAngle
                        )
                      }
                      className={`flex flex-1 items-center justify-center gap-1 rounded-lg py-1.5 text-xs font-semibold ${
                        active
                          ? "bg-indigo-600 text-white"
                          : "border border-[var(--border-subtle)] hover:bg-[var(--bg-elevated)]"
                      }`}
                    >
                      {active && <Check className="h-3.5 w-3.5" />}
                      {active
                        ? locale === "vi"
                          ? "Đã chọn"
                          : "Selected"
                        : locale === "vi"
                          ? "Chọn"
                          : "Select"}
                    </button>

                    {(kind === "face" || kind === "model") && onSaveCharacterClick && (
                      <button
                        type="button"
                        title={
                          locale === "vi"
                            ? "Lưu thành Character Profile"
                            : "Save as Character Profile"
                        }
                        onClick={() =>
                          onSaveCharacterClick({
                            ref,
                            label: item.title,
                            thumbUrl: displayUrl,
                            fullInputUrl: resolvedHighResUrl,
                            meta: item.hairStyle || item.hairKey,
                          })
                        }
                        className="rounded-lg border border-[var(--border-subtle)] px-2.5 py-1.5 text-xs hover:bg-[var(--bg-elevated)]"
                      >
                        <UserPlus className="h-3.5 w-3.5" />
                      </button>
                    )}

                    {["tiktok", "facebook", "instagram"].includes(
                      (item.sourceName || "").trim().toLowerCase()
                    ) && (
                      <button
                        type="button"
                        title={
                          locale === "vi"
                            ? "Xóa ảnh quét khỏi thư viện"
                            : "Remove scanned social image"
                        }
                        onClick={async () => {
                          const res = await fetch("/api/atlas", {
                            method: "DELETE",
                            headers: { "Content-Type": "application/json" },
                            body: JSON.stringify({ ids: [item.id] }),
                          });
                          if (res.ok) {
                            await fetchCatalog();
                          }
                        }}
                        className="rounded-lg border border-[var(--border-subtle)] px-2 py-1.5 text-xs text-[var(--text-secondary)] hover:bg-rose-500/15 hover:text-rose-300"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    )}
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* Pagination */}
      <div className="flex items-center justify-between border-t border-[var(--border-subtle)] pt-4 text-xs">
        <span className="text-[var(--text-secondary)]">
          {locale === "vi" ? "Tổng cộng" : "Total"}: {total} ·{" "}
          {locale === "vi" ? "Trang" : "Page"} {page}/{totalPages}
        </span>
        <div className="flex gap-2">
          <button
            type="button"
            disabled={page <= 1}
            onClick={() => setPage((p) => Math.max(1, p - 1))}
            className="inline-flex items-center gap-1 rounded-lg border border-[var(--border-subtle)] px-3 py-1.5 disabled:opacity-40"
          >
            <ChevronLeft className="h-3.5 w-3.5" />
            {locale === "vi" ? "Trước" : "Prev"}
          </button>
          <button
            type="button"
            disabled={page >= totalPages}
            onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
            className="inline-flex items-center gap-1 rounded-lg border border-[var(--border-subtle)] px-3 py-1.5 disabled:opacity-40"
          >
            {locale === "vi" ? "Sau" : "Next"}
            <ChevronRight className="h-3.5 w-3.5" />
          </button>
        </div>
      </div>
    </div>
  );
}
