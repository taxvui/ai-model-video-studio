"use client";

import React, { useState } from "react";
import { Lock, Unlock, X } from "lucide-react";
import { StudioShell } from "@/components/layout/StudioShell";
import { AtlasBrowser } from "@/components/library/AtlasBrowser";
import {
  useStudio,
  type SelectedReferenceChip,
} from "@/components/providers/StudioProvider";

export default function FacesLibraryPage() {
  const { locale, draft, updateDraft, pushToast } = useStudio();
  const [modalChip, setModalChip] = useState<SelectedReferenceChip | null>(null);
  const [charName, setCharName] = useState("");
  const [hairStyle, setHairStyle] = useState("");
  const [hairColor, setHairColor] = useState("");
  const [identityDesc, setIdentityDesc] = useState("");
  const [features, setFeatures] = useState("");
  const [saving, setSaving] = useState(false);

  async function handleSaveCharacter(e: React.FormEvent) {
    e.preventDefault();
    if (!modalChip) return;
    setSaving(true);
    try {
      const res = await fetch("/api/characters", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: charName || modalChip.label,
          primaryFaceRef: modalChip.ref,
          hairStyle: hairStyle || modalChip.meta || "",
          hairColor,
          identityDescription: identityDesc,
          distinguishingFeatures: features,
          attributeLocks: {
            face: true,
            hair: true,
            outfit: draft.outfitLock,
            style: false,
          },
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Failed to save profile");

      updateDraft({
        characterProfileId: data.profile.id,
        faceRef: modalChip,
        identityLock: true,
      });
      pushToast({
        kind: "success",
        title:
          locale === "vi"
            ? "Đã lưu Character Profile"
            : "Character Profile Saved",
        description: data.profile.characterCode,
      });
      setModalChip(null);
      setCharName("");
      setIdentityDesc("");
      setFeatures("");
    } catch (err) {
      pushToast({
        kind: "error",
        title: "Error",
        description: err instanceof Error ? err.message : "Save failed",
      });
    } finally {
      setSaving(false);
    }
  }

  return (
    <StudioShell>
      <div className="space-y-4">
        <div className="studio-card flex flex-wrap items-center justify-between gap-3 p-4">
          <div className="text-xs">
            <span className="font-semibold">
              {locale === "vi"
                ? "Khóa nhận diện khuôn mặt khi tạo nhiều ảnh"
                : "Lock facial identity across multi-image generations"}
            </span>
            <p className="text-[var(--text-secondary)]">
              {locale === "vi"
                ? "Bật khóa để giữ đặc điểm nhận diện chính trên các khung hình."
                : "Keep primary facial traits consistent across shots."}
            </p>
          </div>
          <button
            type="button"
            onClick={() => updateDraft({ identityLock: !draft.identityLock })}
            className={`inline-flex items-center gap-2 rounded-xl px-3.5 py-2 text-xs font-semibold ${
              draft.identityLock
                ? "bg-emerald-600/20 text-emerald-300 ring-1 ring-emerald-500/40"
                : "border border-[var(--border-subtle)] text-[var(--text-secondary)]"
            }`}
          >
            {draft.identityLock ? (
              <Lock className="h-3.5 w-3.5" />
            ) : (
              <Unlock className="h-3.5 w-3.5" />
            )}
            {draft.identityLock
              ? locale === "vi"
                ? "Đang khóa khuôn mặt"
                : "Identity Locked"
              : locale === "vi"
                ? "Đã mở khóa"
                : "Unlocked"}
          </button>
        </div>

        <AtlasBrowser
          kind="face"
          titleVi="Thư viện khuôn mặt (Portrait Atlas)"
          titleEn="Face Library (Portrait Atlas)"
          subtitleVi="Chọn ảnh khuôn mặt chính diện làm tham chiếu nhận diện chính hoặc lưu thành Character Profile."
          subtitleEn="Pick a primary front-facing portrait reference or save it into a Character Profile."
          onSaveCharacterClick={(chip) => {
            setModalChip(chip);
            setCharName(chip.label);
            setHairStyle(chip.meta ?? "");
          }}
        />
      </div>

      {modalChip && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4">
          <div className="studio-card w-full max-w-md p-6">
            <div className="flex items-center justify-between border-b border-[var(--border-subtle)] pb-3">
              <h3 className="text-base font-bold">
                {locale === "vi" ? "Lưu thành Character Profile" : "Save as Character Profile"}
              </h3>
              <button
                type="button"
                onClick={() => setModalChip(null)}
                className="rounded-lg p-1 hover:bg-[var(--bg-elevated)]"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <form onSubmit={handleSaveCharacter} className="mt-4 space-y-3 text-xs">
              <div>
                <label className="mb-1 block font-semibold">
                  {locale === "vi" ? "Tên nhân vật" : "Character Name"}
                </label>
                <input
                  required
                  value={charName}
                  onChange={(e) => setCharName(e.target.value)}
                  className="studio-input w-full px-3 py-2"
                />
              </div>
              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label className="mb-1 block font-semibold">
                    {locale === "vi" ? "Kiểu tóc" : "Hair Style"}
                  </label>
                  <input
                    value={hairStyle}
                    onChange={(e) => setHairStyle(e.target.value)}
                    className="studio-input w-full px-3 py-2"
                  />
                </div>
                <div>
                  <label className="mb-1 block font-semibold">
                    {locale === "vi" ? "Màu tóc" : "Hair Color"}
                  </label>
                  <input
                    value={hairColor}
                    onChange={(e) => setHairColor(e.target.value)}
                    placeholder="Natural dark brown"
                    className="studio-input w-full px-3 py-2"
                  />
                </div>
              </div>
              <div>
                <label className="mb-1 block font-semibold">
                  {locale === "vi" ? "Mô tả đặc điểm" : "Identity Description"}
                </label>
                <textarea
                  rows={2}
                  value={identityDesc}
                  onChange={(e) => setIdentityDesc(e.target.value)}
                  className="studio-input w-full px-3 py-2"
                />
              </div>
              <div>
                <label className="mb-1 block font-semibold">
                  {locale === "vi" ? "Đặc điểm nhận diện" : "Distinguishing Features"}
                </label>
                <input
                  value={features}
                  onChange={(e) => setFeatures(e.target.value)}
                  placeholder="Subtle beauty mark, warm smile"
                  className="studio-input w-full px-3 py-2"
                />
              </div>
              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setModalChip(null)}
                  className="rounded-xl border border-[var(--border-subtle)] px-4 py-2 font-semibold"
                >
                  {locale === "vi" ? "Hủy" : "Cancel"}
                </button>
                <button
                  type="submit"
                  disabled={saving}
                  className="rounded-xl bg-indigo-600 px-4 py-2 font-semibold text-white hover:bg-indigo-500 disabled:opacity-50"
                >
                  {saving ? "..." : locale === "vi" ? "Lưu Profile" : "Save Profile"}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </StudioShell>
  );
}
