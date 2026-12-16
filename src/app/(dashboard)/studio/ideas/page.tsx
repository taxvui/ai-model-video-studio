"use client";

import React, { useCallback, useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import {
  Bookmark,
  Edit3,
  Lightbulb,
  Loader2,
  Package,
  Play,
  Plus,
  RefreshCw,
  Trash2,
  Upload,
} from "lucide-react";
import { StudioShell } from "@/components/layout/StudioShell";
import { useStudio } from "@/components/providers/StudioProvider";
import { clampTotalVideoDuration } from "@/lib/capabilities/matrix";
import { readApiJson, uploadStudioAsset } from "@/lib/client/upload-asset";
import { VIDEO_IDEA_CATEGORIES } from "@/lib/ideas/generator";

interface ProductDTO {
  id: string;
  name: string;
  brandName: string;
  description: string;
  highlights: string[];
  exactColors: string;
  exactMaterials: string;
  preservePackaging: boolean;
  preserveLogoText: boolean;
  referenceAssetIds: string[];
  previewUrl: string | null;
}

interface VideoIdeaDTO {
  id: string;
  category: string;
  title: string;
  goal: string;
  targetAudience: string;
  sceneSetting: string;
  modelAction: string;
  productInteraction: string;
  cameraAngle: string;
  cameraMovement: string;
  lighting: string;
  durationSeconds: number;
  recommendedAspectRatio: string;
  promptVi: string;
  promptEn: string;
  negativePrompt: string;
  firstFrameSuggestion: string;
  lastFrameSuggestion: string;
  voiceoverScript: string;
  cta: string;
  storyboard: Array<{
    sceneNumber: number;
    durationSeconds: number;
    visualDescription: string;
    cameraMovement: string;
    action: string;
    audioCue: string;
  }>;
  stitchingGuide: string;
  isSaved: boolean;
  sourceAssetId: string | null;
}

export default function IdeasStudioPage() {
  const router = useRouter();
  const { locale, user, t, draft, updateDraft, pushToast } = useStudio();

  const [products, setProducts] = useState<ProductDTO[]>([]);
  const [ideas, setIdeas] = useState<VideoIdeaDTO[]>([]);
  const [generatedImages, setGeneratedImages] = useState<
    Array<{ id: string; label: string; signedUrl: string }>
  >([]);

  // Product Form
  const [prodName, setProdName] = useState("");
  const [prodBrand, setProdBrand] = useState("");
  const [prodDesc, setProdDesc] = useState("");
  const [prodHighlights, setProdHighlights] = useState("");
  const [prodColors, setProdColors] = useState("");
  const [prodMaterials, setProdMaterials] = useState("");
  const [prodAssetId, setProdAssetId] = useState<string>("");
  const [savingProduct, setSavingProduct] = useState(false);

  // Generator options
  const [selectedProductId, setSelectedProductId] = useState(draft.productId || "");
  const [selectedSourceAssetId, setSelectedSourceAssetId] = useState(
    draft.videoFirstFrameAssetId || ""
  );
  const [klingModel, setKlingModel] = useState("kling-4.0");
  const [aspectRatio, setAspectRatio] = useState("9:16");
  const [adGoal, setAdGoal] = useState(
    locale === "vi"
      ? "Quảng cáo chuyển đổi ngắn gọn, làm nổi bật sản phẩm & người mẫu"
      : "High-converting short commercial highlighting model & product"
  );
  const [selectedCategories, setSelectedCategories] = useState<string[]>([
    "product_ad",
    "model_experience",
    "tiktok_hook",
    "lifestyle",
    "cinematic_commercial",
  ]);
  const [generating, setGenerating] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editPromptEn, setEditPromptEn] = useState("");
  const [editPromptVi, setEditPromptVi] = useState("");

  const loadAll = useCallback(async () => {
    const [pRes, iRes, aRes] = await Promise.all([
      fetch("/api/products").then((r) => (r.ok ? r.json() : { items: [] })),
      fetch("/api/ideas").then((r) => (r.ok ? r.json() : { items: [] })),
      fetch("/api/uploads?kind=generated_image").then((r) =>
        r.ok ? r.json() : { items: [] }
      ),
    ]);
    setProducts(pRes.items ?? []);
    setIdeas(iRes.items ?? []);
    setGeneratedImages(aRes.items ?? []);
  }, []);

  useEffect(() => {
    if (user) void loadAll();
  }, [user, loadAll]);

  async function handleProductImageUpload(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const asset = await uploadStudioAsset({
        file,
        kind: "product",
        label: file.name,
        locale,
      });
      setProdAssetId(asset.id);
      pushToast({
        kind: "success",
        title: locale === "vi" ? "Đã tải ảnh sản phẩm" : "Product image uploaded",
        description: asset.label,
      });
    } catch (err) {
      pushToast({
        kind: "error",
        title: locale === "vi" ? "Lỗi tải lên" : "Upload failed",
        description: err instanceof Error ? err.message : "Upload failed",
      });
    } finally {
      e.target.value = "";
    }
  }

  async function handleCreateProduct(e: React.FormEvent) {
    e.preventDefault();
    setSavingProduct(true);
    try {
      const res = await fetch("/api/products", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: prodName,
          brandName: prodBrand,
          description: prodDesc,
          highlights: prodHighlights
            .split(",")
            .map((s) => s.trim())
            .filter(Boolean),
          exactColors: prodColors,
          exactMaterials: prodMaterials,
          preservePackaging: true,
          preserveLogoText: true,
          referenceAssetIds: prodAssetId ? [prodAssetId] : [],
        }),
      });
      const parsed = await readApiJson<{ product: { id: string; name: string } }>(
        res,
        locale
      );
      if (!parsed.ok || !parsed.data?.product) {
        throw new Error(parsed.errorMessage || "Save failed");
      }
      setSelectedProductId(parsed.data.product.id);
      setProdName("");
      setProdDesc("");
      setProdHighlights("");
      setProdAssetId("");
      await loadAll();
      pushToast({ kind: "success", title: parsed.data.product.name });
    } catch (err) {
      pushToast({
        kind: "error",
        title: "Error",
        description: err instanceof Error ? err.message : "Failed",
      });
    } finally {
      setSavingProduct(false);
    }
  }

  async function handleGenerateIdeas() {
    setGenerating(true);
    try {
      const res = await fetch("/api/ideas/generate", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          klingModel,
          sourceAssetId: selectedSourceAssetId || null,
          characterId: draft.characterProfileId || null,
          productId: selectedProductId || null,
          characterSummary: draft.faceRef?.label,
          outfitDescription: draft.outfitRefs.map((o) => o.label).join(", "),
          poseDescription: draft.poseRefs.map((p) => p.label).join(", "),
          advertisingGoal: adGoal,
          preferredCategories: selectedCategories,
          aspectRatio,
          outfitLocked: draft.outfitLock,
          identityLocked: draft.identityLock,
          preservePackaging: draft.preservePackaging,
        }),
      });
      const parsed = await readApiJson<{ ideas: unknown[] }>(res, locale);
      if (!parsed.ok || !parsed.data) {
        throw new Error(parsed.errorMessage || "Failed to generate ideas");
      }
      pushToast({
        kind: "success",
        title:
          locale === "vi"
            ? `Đã đề xuất ${parsed.data.ideas.length} ý tưởng video`
            : `Generated ${parsed.data.ideas.length} video ideas`,
      });
      await loadAll();
    } catch (err) {
      pushToast({
        kind: "error",
        title: locale === "vi" ? "Không thể tạo ý tưởng" : "Idea generation failed",
        description: err instanceof Error ? err.message : "Error",
      });
    } finally {
      setGenerating(false);
    }
  }

  async function saveIdeaEdit(ideaId: string) {
    const res = await fetch(`/api/ideas/${ideaId}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        promptEn: editPromptEn,
        promptVi: editPromptVi,
      }),
    });
    if (res.ok) {
      setEditingId(null);
      await loadAll();
    }
  }

  async function toggleSaveIdea(idea: VideoIdeaDTO) {
    const res = await fetch(`/api/ideas/${idea.id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ isSaved: !idea.isSaved }),
    });
    if (res.ok) await loadAll();
  }

  async function deleteIdea(id: string) {
    const res = await fetch(`/api/ideas/${id}`, { method: "DELETE" });
    if (res.ok) await loadAll();
  }

  function sendIdeaToKling(idea: VideoIdeaDTO) {
    const sourceImg = generatedImages.find(
      (g) => g.id === (idea.sourceAssetId || selectedSourceAssetId)
    );
    updateDraft({
      videoFirstFrameAssetId: sourceImg?.id ?? selectedSourceAssetId ?? undefined,
      videoFirstFrameUrl: sourceImg?.signedUrl ?? draft.videoFirstFrameUrl,
      videoPrompt: idea.promptEn,
      videoNegativePrompt: idea.negativePrompt,
      videoAspectRatio: idea.recommendedAspectRatio,
      videoDurationSeconds: clampTotalVideoDuration(idea.durationSeconds, klingModel),
      videoVoiceover: idea.voiceoverScript,
    });
    router.push("/studio/video");
  }

  return (
    <StudioShell>
      <div className="space-y-8">
        <div>
          <h1 className="text-2xl font-bold">{t.ideas.title}</h1>
          <p className="mt-1 text-sm text-[var(--text-secondary)]">
            {t.ideas.subtitle}
          </p>
        </div>

        {/* Product Library Creator & Selector */}
        <section className="studio-card space-y-4 p-5">
          <div className="flex items-center justify-between">
            <h2 className="flex items-center gap-2 text-sm font-bold">
              <Package className="h-4 w-4 text-sky-400" />
              {locale === "vi" ? "Thư viện Sản phẩm (Giữ nguyên bao bì & logo)" : "Product Library (Exact Packaging & Logo)"}
            </h2>
            <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-[var(--border-subtle)] px-3 py-1.5 text-xs font-semibold hover:bg-[var(--bg-elevated)]">
              <Upload className="h-3.5 w-3.5" />
              {prodAssetId
                ? locale === "vi"
                  ? "Đã tải ảnh SP ✓"
                  : "Image Ready ✓"
                : locale === "vi"
                  ? "Tải ảnh sản phẩm"
                  : "Upload Product Photo"}
              <input
                type="file"
                accept="image/png,image/jpeg,image/webp"
                className="hidden"
                onChange={handleProductImageUpload}
              />
            </label>
          </div>

          <form onSubmit={handleCreateProduct} className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            <input
              required
              value={prodName}
              onChange={(e) => setProdName(e.target.value)}
              placeholder={locale === "vi" ? "Tên sản phẩm *" : "Product name *"}
              className="studio-input px-3 py-2 text-xs"
            />
            <input
              value={prodBrand}
              onChange={(e) => setProdBrand(e.target.value)}
              placeholder={locale === "vi" ? "Thương hiệu / Logo" : "Brand / Logo"}
              className="studio-input px-3 py-2 text-xs"
            />
            <input
              value={prodColors}
              onChange={(e) => setProdColors(e.target.value)}
              placeholder={locale === "vi" ? "Màu sắc thương hiệu" : "Exact brand colors"}
              className="studio-input px-3 py-2 text-xs"
            />
            <input
              value={prodMaterials}
              onChange={(e) => setProdMaterials(e.target.value)}
              placeholder={locale === "vi" ? "Chất liệu cần giữ" : "Exact materials"}
              className="studio-input px-3 py-2 text-xs"
            />
            <input
              value={prodHighlights}
              onChange={(e) => setProdHighlights(e.target.value)}
              placeholder={locale === "vi" ? "Điểm nổi bật (phân cách dấu phẩy)" : "Highlights (comma-separated)"}
              className="studio-input px-3 py-2 text-xs"
            />
            <button
              type="submit"
              disabled={savingProduct}
              className="inline-flex items-center justify-center gap-1.5 rounded-xl bg-sky-600 px-4 py-2 text-xs font-semibold text-white hover:bg-sky-500 disabled:opacity-50"
            >
              <Plus className="h-4 w-4" />
              {locale === "vi" ? "Lưu sản phẩm" : "Save Product"}
            </button>
            <textarea
              rows={2}
              value={prodDesc}
              onChange={(e) => setProdDesc(e.target.value)}
              placeholder={locale === "vi" ? "Mô tả chi tiết sản phẩm & bao bì..." : "Product & packaging details..."}
              className="studio-input px-3 py-2 text-xs sm:col-span-2 lg:col-span-3"
            />
          </form>
        </section>

        {/* Generator Controls */}
        <section className="studio-card space-y-4 p-5">
          <div className="grid gap-3 md:grid-cols-2 lg:grid-cols-4">
            <div>
              <label className="mb-1 block text-xs font-semibold">
                {locale === "vi" ? "Sản phẩm" : "Product"}
              </label>
              <select
                value={selectedProductId}
                onChange={(e) => setSelectedProductId(e.target.value)}
                className="studio-input w-full px-3 py-2 text-xs"
              >
                <option value="">
                  {locale === "vi" ? "-- Tùy chọn sản phẩm --" : "-- Optional product --"}
                </option>
                {products.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="mb-1 block text-xs font-semibold">
                {locale === "vi" ? "Ảnh đầu vào (Gemini)" : "Source Image"}
              </label>
              <select
                value={selectedSourceAssetId}
                onChange={(e) => setSelectedSourceAssetId(e.target.value)}
                className="studio-input w-full px-3 py-2 text-xs"
              >
                <option value="">
                  {locale === "vi" ? "-- Chọn ảnh đã tạo --" : "-- Optional generated image --"}
                </option>
                {generatedImages.map((g) => (
                  <option key={g.id} value={g.id}>
                    {g.label}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="mb-1 block text-xs font-semibold">Target Kling Model</label>
              <select
                value={klingModel}
                onChange={(e) => setKlingModel(e.target.value)}
                className="studio-input w-full px-3 py-2 text-xs"
              >
                <option value="kling-4.0">Kling 4.0</option>
                <option value="kling-v3">Kling v3</option>
                <option value="kling-v2.6-pro">Kling v2.6 Pro</option>
              </select>
            </div>

            <div>
              <label className="mb-1 block text-xs font-semibold">
                {locale === "vi" ? "Tỷ lệ video" : "Aspect Ratio"}
              </label>
              <select
                value={aspectRatio}
                onChange={(e) => setAspectRatio(e.target.value)}
                className="studio-input w-full px-3 py-2 text-xs"
              >
                {["9:16", "16:9", "1:1", "4:3", "3:4", "21:9"].map((r) => (
                  <option key={r} value={r}>
                    {r}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div>
            <label className="mb-1 block text-xs font-semibold">
              {locale === "vi" ? "Mục tiêu quảng cáo" : "Advertising Goal"}
            </label>
            <input
              value={adGoal}
              onChange={(e) => setAdGoal(e.target.value)}
              className="studio-input w-full px-3 py-2 text-xs"
            />
          </div>

          <div>
            <p className="mb-1.5 text-xs font-semibold">
              {locale === "vi" ? "Nhóm ý tưởng (12 loại)" : "Idea Categories (12 types)"}
            </p>
            <div className="flex flex-wrap gap-1.5">
              {VIDEO_IDEA_CATEGORIES.map((cat) => {
                const active = selectedCategories.includes(cat);
                return (
                  <button
                    key={cat}
                    type="button"
                    onClick={() =>
                      setSelectedCategories((prev) =>
                        active ? prev.filter((c) => c !== cat) : [...prev, cat]
                      )
                    }
                    className={`rounded-lg px-2.5 py-1 text-[11px] font-semibold ${
                      active
                        ? "bg-indigo-600 text-white"
                        : "border border-[var(--border-subtle)] text-[var(--text-secondary)]"
                    }`}
                  >
                    {cat}
                  </button>
                );
              })}
            </div>
          </div>

          <button
            type="button"
            disabled={generating}
            onClick={handleGenerateIdeas}
            className="inline-flex items-center gap-2 rounded-xl bg-indigo-600 px-5 py-2.5 text-xs font-bold text-white hover:bg-indigo-500 disabled:opacity-50"
          >
            {generating ? (
              <Loader2 className="h-4 w-4 animate-spin" />
            ) : (
              <Lightbulb className="h-4 w-4" />
            )}
            {t.ideas.generateBtn}
          </button>
        </section>

        {/* Ideas List */}
        <section className="space-y-4">
          {ideas.length === 0 ? (
            <div className="studio-card p-10 text-center text-xs text-[var(--text-secondary)]">
              {locale === "vi"
                ? "Chưa có ý tưởng nào được tạo. Bấm nút Đề xuất 5+ Ý tưởng Video ở trên để Gemini tạo bộ kịch bản 18 trường."
                : "No ideas yet. Click Generate 5+ Video Ideas above to synthesize 18-field commercial concepts."}
            </div>
          ) : (
            ideas.map((idea) => (
              <div key={idea.id} className="studio-card space-y-3 p-5">
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div>
                    <span className="rounded bg-indigo-500/15 px-2 py-0.5 text-[11px] font-semibold text-indigo-300">
                      {idea.category} · {idea.durationSeconds}s · {idea.recommendedAspectRatio}
                    </span>
                    <h3 className="mt-1 text-base font-bold">{idea.title}</h3>
                  </div>

                  <div className="flex flex-wrap gap-1.5">
                    <button
                      type="button"
                      onClick={() => sendIdeaToKling(idea)}
                      className="inline-flex items-center gap-1 rounded-lg bg-indigo-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-indigo-500"
                    >
                      <Play className="h-3.5 w-3.5" />
                      {t.ideas.createVideoNow}
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setEditingId(editingId === idea.id ? null : idea.id);
                        setEditPromptEn(idea.promptEn);
                        setEditPromptVi(idea.promptVi);
                      }}
                      className="rounded-lg border border-[var(--border-subtle)] p-1.5 hover:bg-[var(--bg-elevated)]"
                    >
                      <Edit3 className="h-3.5 w-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={() => toggleSaveIdea(idea)}
                      className={`rounded-lg border px-2.5 py-1.5 text-xs ${
                        idea.isSaved
                          ? "border-amber-500/40 bg-amber-500/15 text-amber-300"
                          : "border-[var(--border-subtle)]"
                      }`}
                    >
                      <Bookmark className="h-3.5 w-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={handleGenerateIdeas}
                      title={locale === "vi" ? "Tạo lại ý tưởng" : "Regenerate"}
                      className="rounded-lg border border-[var(--border-subtle)] p-1.5 hover:bg-[var(--bg-elevated)]"
                    >
                      <RefreshCw className="h-3.5 w-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={() => deleteIdea(idea.id)}
                      className="rounded-lg border border-[var(--border-subtle)] p-1.5 text-rose-400 hover:bg-rose-500/15"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                </div>

                {/* All 18 Structured Fields */}
                <div className="grid gap-2 text-xs sm:grid-cols-2 lg:grid-cols-3">
                  <div><strong>Goal:</strong> {idea.goal}</div>
                  <div><strong>Audience:</strong> {idea.targetAudience}</div>
                  <div><strong>Setting:</strong> {idea.sceneSetting}</div>
                  <div><strong>Model Action:</strong> {idea.modelAction}</div>
                  <div><strong>Product Interaction:</strong> {idea.productInteraction}</div>
                  <div><strong>Camera:</strong> {idea.cameraAngle} · {idea.cameraMovement}</div>
                  <div><strong>Lighting:</strong> {idea.lighting}</div>
                  <div><strong>First Frame:</strong> {idea.firstFrameSuggestion}</div>
                  <div><strong>Last Frame:</strong> {idea.lastFrameSuggestion || "N/A"}</div>
                  <div><strong>Voice-over:</strong> {idea.voiceoverScript || "N/A"}</div>
                  <div><strong>CTA:</strong> {idea.cta}</div>
                  <div><strong>Negative:</strong> {idea.negativePrompt}</div>
                </div>

                {editingId === idea.id ? (
                  <div className="space-y-2 rounded-xl bg-[var(--bg-elevated)] p-3 text-xs">
                    <textarea
                      rows={3}
                      value={editPromptVi}
                      onChange={(e) => setEditPromptVi(e.target.value)}
                      className="studio-input w-full p-2"
                    />
                    <textarea
                      rows={3}
                      value={editPromptEn}
                      onChange={(e) => setEditPromptEn(e.target.value)}
                      className="studio-input w-full p-2"
                    />
                    <button
                      type="button"
                      onClick={() => saveIdeaEdit(idea.id)}
                      className="rounded-lg bg-indigo-600 px-3 py-1.5 font-semibold text-white"
                    >
                      {t.common.save}
                    </button>
                  </div>
                ) : (
                  <div className="grid gap-2 md:grid-cols-2">
                    <div className="rounded-xl bg-[var(--bg-elevated)] p-3 text-xs">
                      <p className="mb-1 font-semibold text-indigo-300">Prompt Tiếng Việt</p>
                      <p className="text-[var(--text-secondary)]">{idea.promptVi}</p>
                    </div>
                    <div className="rounded-xl bg-[var(--bg-elevated)] p-3 text-xs">
                      <p className="mb-1 font-semibold text-sky-300">Kling English Prompt</p>
                      <p className="text-[var(--text-secondary)]">{idea.promptEn}</p>
                    </div>
                  </div>
                )}

                {idea.storyboard.length > 0 && (
                  <details className="rounded-xl border border-[var(--border-subtle)] p-3 text-xs">
                    <summary className="cursor-pointer font-semibold">
                      Storyboard ({idea.storyboard.length} scenes)
                    </summary>
                    <div className="mt-2 space-y-1.5">
                      {idea.storyboard.map((s) => (
                        <div key={s.sceneNumber} className="rounded-lg bg-[var(--bg-elevated)] p-2">
                          <strong>
                            Scene {s.sceneNumber} ({s.durationSeconds}s)
                          </strong>{" "}
                          — {s.visualDescription} · <em>{s.cameraMovement}</em> · {s.action}
                        </div>
                      ))}
                      {idea.stitchingGuide && (
                        <p className="pt-1 text-[11px] text-amber-300">
                          {idea.stitchingGuide}
                        </p>
                      )}
                    </div>
                  </details>
                )}
              </div>
            ))
          )}
        </section>
      </div>
    </StudioShell>
  );
}
