"use client";

import React, { useCallback, useEffect, useState } from "react";
import { Check, Lock, Plus, Trash2, Unlock } from "lucide-react";
import { ReferenceCompareSlider } from "@/components/characters/ReferenceCompareSlider";
import { StudioShell } from "@/components/layout/StudioShell";
import { AtlasBrowser } from "@/components/library/AtlasBrowser";
import { SocialMediaScannerAndVideoLibrary } from "@/components/library/SocialMediaScannerAndVideoLibrary";
import { useStudio } from "@/components/providers/StudioProvider";
import { readApiJson } from "@/lib/client/upload-asset";

interface CharacterProfileDTO {
  id: string;
  characterCode: string;
  name: string;
  primaryFaceRef: string;
  fullBodyRef: string | null;
  identityDescription: string;
  hairStyle: string;
  hairColor: string;
  distinguishingFeatures: string;
  defaultOutfitRef: string | null;
  stylePreset: string;
  attributeLocks: {
    face: boolean;
    hair: boolean;
    outfit: boolean;
    style: boolean;
  };
  approvedOutputAssetIds: string[];
  useApprovedOutputsAsRef: boolean;
}

export default function ModelsLibraryPage() {
  const { locale, user, draft, updateDraft, pushToast } = useStudio();
  const [profiles, setProfiles] = useState<CharacterProfileDTO[]>([]);
  const [loadingProfiles, setLoadingProfiles] = useState(true);
  const [compareUrls, setCompareUrls] = useState<{
    refUrl: string;
    genUrl: string;
  } | null>(null);

  const [newName, setNewName] = useState("");
  const [newHairStyle, setNewHairStyle] = useState("");
  const [newHairColor, setNewHairColor] = useState("");
  const [newDesc, setNewDesc] = useState("");
  const [creating, setCreating] = useState(false);
  const [catalogRefreshKey, setCatalogRefreshKey] = useState(0);

  const loadProfiles = useCallback(async () => {
    setLoadingProfiles(true);
    try {
      const res = await fetch("/api/characters", { cache: "no-store" });
      if (res.ok) {
        const d = await res.json();
        setProfiles(d.items ?? []);
      }
    } finally {
      setLoadingProfiles(false);
    }
  }, []);

  useEffect(() => {
    if (user) void loadProfiles();
  }, [user, loadProfiles]);

  async function handleCreateFromDraft(e: React.FormEvent) {
    e.preventDefault();
    const primaryFaceRef = draft.faceRef?.ref || draft.modelRef?.ref;
    const fallbackLabel = draft.faceRef?.label || draft.modelRef?.label || "Model";
    if (!primaryFaceRef) {
      pushToast({
        kind: "error",
        title:
          locale === "vi"
            ? "Vui lòng chọn 1 khuôn mặt hoặc người mẫu trước"
            : "Please select a face or model reference first",
      });
      return;
    }
    setCreating(true);
    try {
      const res = await fetch("/api/characters", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: newName || fallbackLabel,
          primaryFaceRef,
          fullBodyRef: draft.modelRef?.ref ?? null,
          defaultOutfitRef: draft.outfitRefs[0]?.ref ?? null,
          hairStyle: newHairStyle,
          hairColor: newHairColor,
          identityDescription: newDesc,
          attributeLocks: {
            face: draft.identityLock,
            hair: true,
            outfit: draft.outfitLock,
            style: false,
          },
        }),
      });
      const parsed = await readApiJson<Record<string, unknown>>(res, locale);
      if (!parsed.ok) {
        throw new Error(parsed.errorMessage || "Create failed");
      }
      pushToast({
        kind: "success",
        title: locale === "vi" ? "Đã tạo Character Profile" : "Character Profile Created",
      });
      setNewName("");
      setNewDesc("");
      await loadProfiles();
    } catch (err) {
      pushToast({
        kind: "error",
        title: "Error",
        description: err instanceof Error ? err.message : "Failed",
      });
    } finally {
      setCreating(false);
    }
  }

  async function toggleLock(
    profile: CharacterProfileDTO,
    key: keyof CharacterProfileDTO["attributeLocks"]
  ) {
    const nextLocks = {
      ...profile.attributeLocks,
      [key]: !profile.attributeLocks[key],
    };
    const res = await fetch(`/api/characters/${profile.id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ attributeLocks: nextLocks }),
    });
    if (res.ok) await loadProfiles();
  }

  async function toggleUseApproved(profile: CharacterProfileDTO) {
    const res = await fetch(`/api/characters/${profile.id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        useApprovedOutputsAsRef: !profile.useApprovedOutputsAsRef,
      }),
    });
    if (res.ok) await loadProfiles();
  }

  async function deleteProfile(id: string) {
    const res = await fetch(`/api/characters/${id}`, { method: "DELETE" });
    if (res.ok) {
      if (draft.characterProfileId === id) {
        updateDraft({ characterProfileId: undefined });
      }
      await loadProfiles();
    }
  }

  function applyProfileToDraft(p: CharacterProfileDTO) {
    updateDraft({
      characterProfileId: p.id,
      faceRef: {
        ref: p.primaryFaceRef,
        label: `${p.name} (${p.characterCode})`,
      },
      modelRef: p.fullBodyRef
        ? { ref: p.fullBodyRef, label: `${p.name} Body` }
        : undefined,
      identityLock: p.attributeLocks.face,
      outfitLock: p.attributeLocks.outfit,
    });
    pushToast({
      kind: "success",
      title:
        locale === "vi"
          ? `Đã nạp hồ sơ ${p.name}`
          : `Loaded profile ${p.name}`,
    });
  }

  return (
    <StudioShell>
      <div className="space-y-8">
        {/* Character Consistency Engine */}
        <section className="space-y-4">
          <div>
            <h1 className="text-2xl font-bold">
              {locale === "vi"
                ? "Character Consistency Engine & Hồ sơ Nhân vật"
                : "Character Consistency Engine & Profiles"}
            </h1>
            <p className="mt-1 text-sm text-[var(--text-secondary)]">
              {locale === "vi"
                ? "Lưu mã nhân vật, ảnh mặt gốc, kiểu tóc, trang phục mặc định và khóa thuộc tính để tạo series ảnh đồng bộ."
                : "Persist character IDs, primary face, hair, default outfit, and attribute locks for consistent series."}
            </p>
          </div>

          <form
            onSubmit={handleCreateFromDraft}
            className="studio-card grid grid-cols-1 gap-3 p-4 sm:grid-cols-2 lg:grid-cols-5"
          >
            <input
              required
              value={newName}
              onChange={(e) => setNewName(e.target.value)}
              placeholder={locale === "vi" ? "Tên hồ sơ nhân vật..." : "Profile name..."}
              className="studio-input px-3 py-2 text-xs"
            />
            <input
              value={newHairStyle}
              onChange={(e) => setNewHairStyle(e.target.value)}
              placeholder={locale === "vi" ? "Kiểu tóc" : "Hair style"}
              className="studio-input px-3 py-2 text-xs"
            />
            <input
              value={newHairColor}
              onChange={(e) => setNewHairColor(e.target.value)}
              placeholder={locale === "vi" ? "Màu tóc" : "Hair color"}
              className="studio-input px-3 py-2 text-xs"
            />
            <input
              value={newDesc}
              onChange={(e) => setNewDesc(e.target.value)}
              placeholder={locale === "vi" ? "Đặc điểm nhận diện" : "Identity notes"}
              className="studio-input px-3 py-2 text-xs"
            />
            <button
              type="submit"
              disabled={creating}
              className="inline-flex items-center justify-center gap-1.5 rounded-xl bg-indigo-600 px-4 py-2 text-xs font-semibold text-white hover:bg-indigo-500 disabled:opacity-50"
            >
              <Plus className="h-4 w-4" />
              {locale === "vi" ? "Tạo từ tham chiếu hiện tại" : "Create from Active Ref"}
            </button>
          </form>

          {loadingProfiles ? (
            <div className="h-32 animate-pulse rounded-2xl bg-[var(--bg-surface)]" />
          ) : profiles.length === 0 ? (
            <div className="studio-card p-6 text-center text-xs text-[var(--text-secondary)]">
              {locale === "vi"
                ? "Chưa có Character Profile nào. Chọn 1 khuôn mặt ở trên hoặc từ Thư viện khuôn mặt để tạo mới."
                : "No Character Profiles yet. Select a face reference and create one above."}
            </div>
          ) : (
            <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
              {profiles.map((p) => {
                const active = draft.characterProfileId === p.id;
                return (
                  <div
                    key={p.id}
                    className={`studio-card p-4 ${active ? "ring-2 ring-indigo-500" : ""}`}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <span className="rounded bg-indigo-500/15 px-2 py-0.5 font-mono text-[11px] font-semibold text-indigo-300">
                          {p.characterCode}
                        </span>
                        <h3 className="mt-1 text-sm font-bold">{p.name}</h3>
                        <p className="text-xs text-[var(--text-secondary)]">
                          {[p.hairStyle, p.hairColor, p.identityDescription]
                            .filter(Boolean)
                            .join(" · ") || p.primaryFaceRef}
                        </p>
                      </div>
                      <button
                        type="button"
                        onClick={() => deleteProfile(p.id)}
                        className="rounded-lg p-1.5 text-[var(--text-secondary)] hover:bg-rose-500/15 hover:text-rose-400"
                      >
                        <Trash2 className="h-4 w-4" />
                      </button>
                    </div>

                    <div className="mt-3 flex flex-wrap gap-1.5">
                      {(["face", "hair", "outfit", "style"] as const).map((lockKey) => {
                        const locked = p.attributeLocks[lockKey];
                        return (
                          <button
                            key={lockKey}
                            type="button"
                            onClick={() => toggleLock(p, lockKey)}
                            className={`inline-flex items-center gap-1 rounded-lg px-2 py-1 text-[11px] font-semibold ${
                              locked
                                ? "bg-emerald-500/15 text-emerald-300"
                                : "bg-[var(--bg-elevated)] text-[var(--text-secondary)]"
                            }`}
                          >
                            {locked ? (
                              <Lock className="h-3 w-3" />
                            ) : (
                              <Unlock className="h-3 w-3" />
                            )}
                            {lockKey}
                          </button>
                        );
                      })}
                    </div>

                    <div className="mt-3 flex flex-wrap items-center justify-between gap-2 border-t border-[var(--border-subtle)] pt-3 text-xs">
                      <label className="flex items-center gap-1.5 text-[11px] text-[var(--text-secondary)]">
                        <input
                          type="checkbox"
                          checked={p.useApprovedOutputsAsRef}
                          onChange={() => toggleUseApproved(p)}
                        />
                        {locale === "vi"
                          ? `Dùng ảnh đạt (${p.approvedOutputAssetIds.length}) làm ref bổ sung`
                          : `Reuse approved outputs (${p.approvedOutputAssetIds.length})`}
                      </label>

                      <div className="flex gap-2">
                        {p.approvedOutputAssetIds.length > 0 && (
                          <button
                            type="button"
                            onClick={() => {
                              const firstOut = p.approvedOutputAssetIds[0];
                              setCompareUrls({
                                refUrl: `/api/atlas/preview?id=${encodeURIComponent(
                                  p.primaryFaceRef.replace(/^atlas:/, "")
                                )}&variant=full`,
                                genUrl: `/api/uploads`, // resolved via history/job item
                              });
                              pushToast({
                                kind: "info",
                                title: `Approved output: ${firstOut}`,
                              });
                            }}
                            className="rounded-lg border border-[var(--border-subtle)] px-2.5 py-1 text-[11px] font-semibold"
                          >
                            {locale === "vi" ? "So sánh" : "Compare"}
                          </button>
                        )}

                        <button
                          type="button"
                          onClick={() => applyProfileToDraft(p)}
                          className={`inline-flex items-center gap-1 rounded-lg px-3 py-1 text-[11px] font-semibold ${
                            active
                              ? "bg-indigo-600 text-white"
                              : "bg-indigo-600/20 text-indigo-300 hover:bg-indigo-600 hover:text-white"
                          }`}
                        >
                          {active && <Check className="h-3 w-3" />}
                          {locale === "vi" ? "Nạp vào Studio" : "Use Profile"}
                        </button>
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          )}

          {compareUrls && (
            <div className="studio-card max-w-md p-4">
              <ReferenceCompareSlider
                referenceUrl={compareUrls.refUrl}
                generatedUrl={compareUrls.genUrl}
                locale={locale}
              />
            </div>
          )}
        </section>

        {/* Batch Social Scanner (TikTok / Facebook / Instagram) & Social Motion Video Library */}
        <SocialMediaScannerAndVideoLibrary
          onImagesImported={() => setCatalogRefreshKey((k) => k + 1)}
        />

        {/* Styling Models Catalog (Divided by Source: All / RuiC-PoseAtlas / TikTok / Facebook / Instagram) */}
        <AtlasBrowser
          kind="model"
          refreshKey={catalogRefreshKey}
          titleVi="Thư viện người mẫu theo Nguồn (PoseAtlas · TikTok · Facebook · Instagram)"
          titleEn="Model Library by Source (PoseAtlas · TikTok · Facebook · Instagram)"
          subtitleVi="Chọn ảnh người mẫu từ RuiC-PoseAtlas hoặc các ảnh người mẫu HD đã quét từ TikTok, Facebook, Instagram để tạo ảnh & chuyển động video."
          subtitleEn="Choose model references from RuiC-PoseAtlas or HD model images scanned from TikTok, Facebook, and Instagram."
          onSaveCharacterClick={(chip) => {
            updateDraft({ modelRef: chip, ...(draft.faceRef ? {} : { faceRef: chip }) });
            setNewName(chip.label);
            window.scrollTo({ top: 0, behavior: "smooth" });
          }}
        />
      </div>
    </StudioShell>
  );
}
