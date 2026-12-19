"use client";

import React, { useCallback, useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import {
  AlertCircle,
  CheckCircle2,
  Copy,
  Download,
  ExternalLink,
  Film,
  Link2,
  Loader2,
  Play,
  Plus,
  ScanSearch,
  Search,
  Sparkles,
  Terminal,
  Trash2,
  Video,
} from "lucide-react";
import { useStudio } from "@/components/providers/StudioProvider";
import { readApiJson } from "@/lib/client/upload-asset";
import type { SocialPlatform } from "@/lib/db/types";

export interface SocialVideoDTO {
  id: string;
  platform: SocialPlatform;
  externalCode: string;
  title: string;
  authorHandle: string;
  sourcePostUrl: string;
  remoteVideoUrl: string;
  remoteThumbUrl: string | null;
  streamUrl: string;
  thumbStreamUrl: string | null;
  width: number | null;
  height: number | null;
  durationSeconds: number | null;
  tags: string[];
  rawMetadata?: { qualityLabel?: string };
  createdAt: string;
}

interface ScanUrlReportDTO {
  inputUrl: string;
  resolvedUrl?: string;
  platform: SocialPlatform | null;
  status: "succeeded" | "failed";
  channelHandle?: string;
  channelPostsScanned?: number;
  channelTotalPosts?: number | null;
  images: Array<{
    externalCode: string;
    title: string;
    remoteFullUrl: string;
    width?: number | null;
    height?: number | null;
  }>;
  videos: Array<{
    externalCode: string;
    title: string;
    remoteVideoUrl?: string;
  }>;
  errorMessage?: string;
}

function buildTikTokChannelConsoleScript(): string {
  return `(async () => {
  const map = new Map();
  const origFetch = window.fetch;
  const parseItems = (list) => {
    if (!Array.isArray(list)) return;
    for (const v of list) {
      if (!v?.id) continue;
      const u = v.author?.uniqueId || 'tiktok';
      const isPhoto = Boolean(v.imagePost?.images?.length);
      map.set(String(v.id), {
        id: String(v.id),
        url: 'https://www.tiktok.com/@' + u + (isPhoto ? '/photo/' : '/video/') + v.id,
        mediaType: isPhoto ? 'image' : 'video',
        imageCount: isPhoto ? v.imagePost.images.length : null,
        title: v.desc || ''
      });
    }
  };
  window.fetch = async (...args) => {
    const res = await origFetch(...args);
    try {
      const reqUrl = String(args[0]?.url || args[0] || '');
      if (reqUrl.includes('/api/post/item_list')) {
        res.clone().json().then((j) => parseItems(j?.itemList)).catch(() => {});
      }
    } catch {}
    return res;
  };
  const scanDom = () => {
    document.querySelectorAll('a[href*="/video/"], a[href*="/photo/"]').forEach((a) => {
      const m = a.href.match(/tiktok\\.com\\/@([^/]+)\\/(video|photo)\\/(\\d+)/i);
      if (m && !map.has(m[3])) {
        map.set(m[3], {
          id: m[3],
          url: 'https://www.tiktok.com/@' + m[1] + '/' + m[2].toLowerCase() + '/' + m[3],
          mediaType: m[2].toLowerCase() === 'photo' ? 'image' : 'video'
        });
      }
    });
  };
  scanDom();
  let stale = 0, last = 0;
  while (stale < 5) {
    window.scrollTo(0, document.body.scrollHeight);
    await new Promise((r) => setTimeout(r, 1400));
    scanDom();
    if (map.size === last) stale++; else { stale = 0; last = map.size; }
  }
  window.fetch = origFetch;
  const out = JSON.stringify(Array.from(map.values()), null, 2);
  try { await navigator.clipboard.writeText(out); } catch {}
  console.log('[Studio] Đã copy ' + map.size + ' bài đăng (ảnh + video) vào Clipboard! Dán vào ô Quét Hàng Loạt.');
})();`;
}

export function platformBadgeStyle(platform: string): {
  label: string;
  className: string;
} {
  const lower = platform.trim().toLowerCase();
  if (lower === "tiktok") {
    return {
      label: "TikTok",
      className:
        "border-cyan-400/40 bg-cyan-950/85 text-cyan-200 ring-1 ring-rose-500/30",
    };
  }
  if (lower === "facebook") {
    return {
      label: "Facebook",
      className: "border-blue-400/40 bg-blue-950/85 text-blue-200",
    };
  }
  if (lower === "instagram") {
    return {
      label: "Instagram",
      className: "border-pink-400/40 bg-pink-950/85 text-pink-200",
    };
  }
  return {
    label: platform || "RuiC-PoseAtlas",
    className: "border-indigo-400/30 bg-indigo-950/80 text-indigo-200",
  };
}

export function SocialMediaScannerAndVideoLibrary({
  onImagesImported,
}: {
  onImagesImported?: () => void;
}) {
  const router = useRouter();
  const { locale, draft, updateDraft, pushToast } = useStudio();

  const [urlsText, setUrlsText] = useState("");
  const [platformHint, setPlatformHint] = useState<"" | SocialPlatform>("");
  const [mediaFilter, setMediaFilter] = useState<
    "all" | "images_only" | "videos_only"
  >("all");
  const [channelMaxPosts, setChannelMaxPosts] = useState<number>(60);
  const [alsoSaveCovers, setAlsoSaveCovers] = useState(false);
  const [scanning, setScanning] = useState(false);
  const [scanReports, setScanReports] = useState<ScanUrlReportDTO[]>([]);
  const [lastScanSummary, setLastScanSummary] = useState<{
    totalUrls: number;
    succeededUrls: number;
    failedUrls: number;
    extractedImages: number;
    extractedVideos: number;
  } | null>(null);

  // Social Video Reference Library state
  const [videos, setVideos] = useState<SocialVideoDTO[]>([]);
  const [videoSummary, setVideoSummary] = useState<{
    total: number;
    byPlatform: Record<string, number>;
  }>({ total: 0, byPlatform: { tiktok: 0, facebook: 0, instagram: 0 } });
  const [activePlatformTab, setActivePlatformTab] = useState<"all" | SocialPlatform>(
    "all"
  );
  const [videoSearch, setVideoSearch] = useState("");
  const [videoPage, setVideoPage] = useState(1);
  const [videoTotal, setVideoTotal] = useState(0);
  const [loadingVideos, setLoadingVideos] = useState(true);
  const [playingVideoId, setPlayingVideoId] = useState<string | null>(null);

  // Direct HD CDN Video URL quick-register drawer
  const [showManualForm, setShowManualForm] = useState(false);
  const [manualPlatform, setManualPlatform] = useState<SocialPlatform>("tiktok");
  const [manualTitle, setManualTitle] = useState("");
  const [manualVideoUrl, setManualVideoUrl] = useState("");
  const [manualThumbUrl, setManualThumbUrl] = useState("");
  const [savingManual, setSavingManual] = useState(false);

  const loadVideos = useCallback(async () => {
    setLoadingVideos(true);
    try {
      const qs = new URLSearchParams({
        page: String(videoPage),
        pageSize: "12",
      });
      if (activePlatformTab !== "all") {
        qs.set("platform", activePlatformTab);
      }
      if (videoSearch.trim()) {
        qs.set("search", videoSearch.trim());
      }
      const res = await fetch(`/api/social/videos?${qs.toString()}`, {
        cache: "no-store",
      });
      if (res.ok) {
        const data = await res.json();
        setVideos(data.items ?? []);
        setVideoTotal(data.total ?? 0);
        if (data.summary) {
          setVideoSummary(data.summary);
        }
      }
    } finally {
      setLoadingVideos(false);
    }
  }, [activePlatformTab, videoPage, videoSearch]);

  useEffect(() => {
    void loadVideos();
  }, [loadVideos]);

  async function handleBatchScan(e: React.FormEvent) {
    e.preventDefault();
    if (!urlsText.trim()) {
      pushToast({
        kind: "error",
        title:
          locale === "vi"
            ? "Chưa nhập danh sách link"
            : "No social URLs entered",
        description:
          locale === "vi"
            ? "Hãy dán 1 hoặc nhiều link từ TikTok, Facebook, Instagram (mỗi dòng 1 link)."
            : "Paste one or more TikTok, Facebook, or Instagram links.",
      });
      return;
    }

    setScanning(true);
    try {
      const res = await fetch("/api/social/scan", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          urlsText,
          ...(platformHint ? { platformHint } : {}),
          mediaFilter,
          channelMaxPosts,
          alsoSaveVideoCoversAsModels: alsoSaveCovers,
          saveToLibrary: true,
        }),
      });
      const parsed = await readApiJson<{
        savedImagesCount: number;
        savedVideosCount: number;
        summary: {
          totalUrls: number;
          succeededUrls: number;
          failedUrls: number;
          extractedImages: number;
          extractedVideos: number;
        };
        reports: ScanUrlReportDTO[];
      }>(res, locale);

      if (!parsed.ok || !parsed.data) {
        throw new Error(parsed.errorMessage || "Batch scan failed");
      }

      const d = parsed.data;
      setScanReports(d.reports ?? []);
      setLastScanSummary(d.summary);

      pushToast({
        kind: d.summary.succeededUrls > 0 ? "success" : "info",
        title:
          locale === "vi"
            ? `Quét xong ${d.summary.succeededUrls}/${d.summary.totalUrls} nguồn`
            : `Scanned ${d.summary.succeededUrls}/${d.summary.totalUrls} URLs`,
        description:
          locale === "vi"
            ? `Đã lưu link gốc: +${d.savedImagesCount} ảnh người mẫu HD & +${d.savedVideosCount} video mẫu HD (không tải file về web).`
            : `Saved remote HD links: +${d.savedImagesCount} model images & +${d.savedVideosCount} motion videos.`,
      });

      if (d.savedImagesCount > 0) {
        onImagesImported?.();
      }
      if (d.savedVideosCount > 0) {
        await loadVideos();
      }
    } catch (err) {
      pushToast({
        kind: "error",
        title: locale === "vi" ? "Lỗi quét mạng xã hội" : "Social scan error",
        description: err instanceof Error ? err.message : "Failed",
      });
    } finally {
      setScanning(false);
    }
  }

  async function handleSaveManualVideo(e: React.FormEvent) {
    e.preventDefault();
    if (!manualVideoUrl.trim() || !manualTitle.trim()) return;
    setSavingManual(true);
    try {
      const res = await fetch("/api/social/videos", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          platform: manualPlatform,
          title: manualTitle.trim(),
          remoteVideoUrl: manualVideoUrl.trim(),
          ...(manualThumbUrl.trim()
            ? { remoteThumbUrl: manualThumbUrl.trim() }
            : {}),
        }),
      });
      const parsed = await readApiJson<{ ok: boolean }>(res, locale);
      if (!parsed.ok) {
        throw new Error(parsed.errorMessage || "Failed to register video link");
      }
      setManualTitle("");
      setManualVideoUrl("");
      setManualThumbUrl("");
      setShowManualForm(false);
      pushToast({
        kind: "success",
        title:
          locale === "vi"
            ? "Đã lưu link Video Mẫu HD"
            : "Saved HD Video Reference URL",
      });
      await loadVideos();
    } catch (err) {
      pushToast({
        kind: "error",
        title: locale === "vi" ? "Không thể lưu link video" : "Save error",
        description: err instanceof Error ? err.message : "Failed",
      });
    } finally {
      setSavingManual(false);
    }
  }

  async function handleDeleteVideo(id: string) {
    const res = await fetch("/api/social/videos", {
      method: "DELETE",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ ids: [id] }),
    });
    if (res.ok) {
      if (draft.motionSocialVideoId === id) {
        updateDraft({
          motionSocialVideoId: undefined,
          motionVideoTitle: undefined,
          motionVideoStreamUrl: null,
          motionVideoThumbUrl: null,
        });
      }
      await loadVideos();
    }
  }

  function handleLaunchMotionControl(v: SocialVideoDTO) {
    updateDraft({
      videoMode: "motion_control",
      motionSocialVideoId: v.id,
      motionVideoTitle: v.title,
      motionVideoPlatform: v.platform,
      motionVideoStreamUrl: v.streamUrl,
      motionVideoThumbUrl: v.thumbStreamUrl,
      motionVideoDurationSeconds: v.durationSeconds,
      ...(v.width && v.height
        ? {
            videoAspectRatio: v.height >= v.width ? "9:16" : "16:9",
          }
        : {}),
    });
    pushToast({
      kind: "success",
      title:
        locale === "vi"
          ? "Đã chọn Video chuyển động mẫu"
          : "Selected Motion Reference Video",
      description: `${v.platform.toUpperCase()} · ${v.title}`,
    });
    router.push("/studio/video");
  }

  const totalVideoPages = Math.max(1, Math.ceil(videoTotal / 12));

  return (
    <section className="space-y-6">
      {/* 1. Batch Social Media Scanner Card */}
      <div className="studio-card space-y-4 border-indigo-500/30 p-5">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <span className="inline-flex items-center gap-1.5 rounded-lg bg-indigo-500/20 px-2.5 py-1 text-[11px] font-bold text-indigo-300">
                <ScanSearch className="h-3.5 w-3.5" />
                TIKTOK · FACEBOOK · INSTAGRAM
              </span>
              <span className="rounded-lg border border-emerald-500/30 bg-emerald-500/10 px-2.5 py-1 text-[11px] font-semibold text-emerald-300">
                {locale === "vi"
                  ? "100% Link gốc HD — Không tải ảnh/video về web"
                  : "100% Remote HD Links — Zero Server Download"}
              </span>
            </div>
            <h2 className="mt-2 text-lg font-bold">
              {locale === "vi"
                ? "Quét Ảnh & Video Hàng Loạt từ TikTok, Facebook, Instagram"
                : "Batch Social Image & Video Scanner (TikTok · Facebook · Instagram)"}
            </h2>
            <p className="mt-0.5 text-xs text-[var(--text-secondary)]">
              {locale === "vi"
                ? "Dán trực tiếp link cả kênh TikTok (@username hoặc https://www.tiktok.com/@username) để quét tự động hàng loạt bài đăng trên kênh, hoặc dán nhiều link bài viết/bộ ảnh/reel (TikTok, Facebook, Instagram). Với mọi bài Ảnh/Slideshow TikTok, hệ thống bóc tách TOÀN BỘ tất cả slide ảnh gốc 2K/4K JPEG không watermark vào Thư viện người mẫu."
                : "Paste a TikTok channel (@username or https://www.tiktok.com/@username) to scan the channel directly, or paste up to 60 post/photo-carousel/reel URLs. Extracts ALL original 2K/4K unwatermarked photo slides into Model Library."}
            </p>
          </div>

          <button
            type="button"
            onClick={async () => {
              try {
                await navigator.clipboard.writeText(
                  buildTikTokChannelConsoleScript()
                );
                pushToast({
                  kind: "success",
                  title:
                    locale === "vi"
                      ? "Đã copy Script quét toàn bộ kênh TikTok"
                      : "Copied Full-Channel TikTok Console Script",
                  description:
                    locale === "vi"
                      ? "Mở trang kênh TikTok (@username) -> F12 Console -> Dán & Enter -> Dán JSON thu được vào ô bên dưới để quét sạch toàn bộ bộ ảnh & video."
                      : "Run in DevTools Console on any TikTok profile page, then paste the copied JSON below.",
                });
              } catch {
                // ignore clipboard failure
              }
            }}
            className="inline-flex items-center gap-1.5 rounded-xl border border-cyan-500/35 bg-cyan-500/10 px-3 py-1.5 text-[11px] font-semibold text-cyan-200 hover:bg-cyan-500/20"
          >
            <Terminal className="h-3.5 w-3.5" />
            {locale === "vi"
              ? "Copy Script quét cả kênh TikTok (F12)"
              : "Copy Full-Channel TikTok Script"}
          </button>
        </div>

        <form onSubmit={handleBatchScan} className="space-y-3">
          <textarea
            rows={4}
            value={urlsText}
            onChange={(e) => setUrlsText(e.target.value)}
            placeholder={
              locale === "vi"
                ? "Dán link cả kênh TikTok hoặc danh sách link bài đăng (mỗi dòng 1 mục):\nhttps://www.tiktok.com/@creator  (hoặc @creator — quét trực tiếp cả kênh TikTok)\nhttps://www.tiktok.com/@creator/photo/...  (lấy toàn bộ slide ảnh gốc 2K/4K)\nhttps://www.tiktok.com/@creator/video/...\nhttps://www.instagram.com/p/... hoặc https://www.facebook.com/reel/..."
                : "Paste a TikTok channel (@creator or https://www.tiktok.com/@creator) or post URLs (one per line):\nhttps://www.tiktok.com/@creator\nhttps://www.tiktok.com/@creator/photo/...\nhttps://www.instagram.com/p/... or https://www.facebook.com/reel/..."
            }
            className="studio-input w-full p-3 font-mono text-xs"
          />

          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-3">
              <select
                value={platformHint}
                onChange={(e) =>
                  setPlatformHint(e.target.value as "" | SocialPlatform)
                }
                className="studio-input px-3 py-2 text-xs"
              >
                <option value="">
                  {locale === "vi"
                    ? "Tự động nhận diện nguồn (TikTok / FB / IG)"
                    : "Auto-detect Source (TikTok / FB / IG)"}
                </option>
                <option value="tiktok">TikTok</option>
                <option value="facebook">Facebook</option>
                <option value="instagram">Instagram</option>
              </select>

              <select
                value={mediaFilter}
                onChange={(e) =>
                  setMediaFilter(
                    e.target.value as "all" | "images_only" | "videos_only"
                  )
                }
                className="studio-input px-3 py-2 text-xs"
              >
                <option value="all">
                  {locale === "vi"
                    ? "Lấy cả Ảnh & Video HD"
                    : "Scan Both Images & Videos"}
                </option>
                <option value="images_only">
                  {locale === "vi"
                    ? "Chỉ lấy toàn bộ Ảnh gốc 2K/4K"
                    : "Images Only (All 2K/4K Slides)"}
                </option>
                <option value="videos_only">
                  {locale === "vi"
                    ? "Chỉ lấy Video chuyển động HD"
                    : "Motion Videos Only (HD MP4)"}
                </option>
              </select>

              <select
                value={channelMaxPosts}
                onChange={(e) => setChannelMaxPosts(Number(e.target.value))}
                className="studio-input px-3 py-2 text-xs"
                title={
                  locale === "vi"
                    ? "Số bài đăng tối đa quét khi dán link kênh TikTok (@username)"
                    : "Max posts scanned per TikTok channel"
                }
              >
                <option value={30}>
                  {locale === "vi" ? "Kênh TikTok: 30 bài/lượt" : "Channel: 30 posts"}
                </option>
                <option value={60}>
                  {locale === "vi" ? "Kênh TikTok: 60 bài/lượt" : "Channel: 60 posts"}
                </option>
                <option value={120}>
                  {locale === "vi" ? "Kênh TikTok: 120 bài/lượt" : "Channel: 120 posts"}
                </option>
                <option value={180}>
                  {locale === "vi" ? "Kênh TikTok: Tối đa 180 bài" : "Channel: Max 180 posts"}
                </option>
              </select>

              <label className="inline-flex cursor-pointer items-center gap-2 text-xs text-[var(--text-secondary)]">
                <input
                  type="checkbox"
                  checked={alsoSaveCovers}
                  onChange={(e) => setAlsoSaveCovers(e.target.checked)}
                />
                {locale === "vi"
                  ? "Lưu thêm ảnh bìa gốc HD từ video vào Thư viện người mẫu"
                  : "Also save HD video cover frames to Model Library"}
              </label>
            </div>

            <div className="flex items-center gap-2">
              {urlsText.trim() && (
                <button
                  type="button"
                  onClick={() => {
                    setUrlsText("");
                    setScanReports([]);
                    setLastScanSummary(null);
                  }}
                  className="rounded-xl border border-[var(--border-subtle)] px-3 py-2 text-xs font-semibold text-[var(--text-secondary)] hover:bg-[var(--bg-elevated)]"
                >
                  {locale === "vi" ? "Xóa ô nhập" : "Clear"}
                </button>
              )}
              <button
                type="submit"
                disabled={scanning}
                className="inline-flex items-center gap-2 rounded-xl bg-indigo-600 px-4 py-2 text-xs font-bold text-white hover:bg-indigo-500 disabled:opacity-50"
              >
                {scanning ? (
                  <Loader2 className="h-4 w-4 animate-spin" />
                ) : (
                  <ScanSearch className="h-4 w-4" />
                )}
                {scanning
                  ? locale === "vi"
                    ? "Đang quét link HD..."
                    : "Scanning HD links..."
                  : locale === "vi"
                    ? "Quét & Lưu vào Thư viện"
                    : "Scan & Save to Library"}
              </button>
            </div>
          </div>
        </form>

        {lastScanSummary && (() => {
          const allExtractedImageUrls = scanReports.flatMap((r) =>
            (r.images ?? []).map((img) => img.remoteFullUrl).filter(Boolean)
          );
          return (
            <div className="space-y-2.5 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-3 text-xs">
              <div className="flex flex-wrap items-center justify-between gap-2 font-semibold">
                <span>
                  {locale === "vi" ? "Kết quả lượt quét:" : "Batch Scan Report:"}{" "}
                  <span className="text-emerald-300">
                    {lastScanSummary.succeededUrls}/{lastScanSummary.totalUrls} URL OK
                  </span>{" "}
                  · +{lastScanSummary.extractedImages}{" "}
                  {locale === "vi" ? "link ảnh gốc HD" : "HD image links"} · +
                  {lastScanSummary.extractedVideos}{" "}
                  {locale === "vi" ? "link video gốc HD" : "HD video links"}
                </span>

                {allExtractedImageUrls.length > 0 && (
                  <div className="flex flex-wrap items-center gap-1.5">
                    <button
                      type="button"
                      onClick={async () => {
                        try {
                          await navigator.clipboard.writeText(
                            allExtractedImageUrls.join("\n")
                          );
                          pushToast({
                            kind: "success",
                            title:
                              locale === "vi"
                                ? `Đã copy toàn bộ ${allExtractedImageUrls.length} link ảnh gốc HD`
                                : `Copied all ${allExtractedImageUrls.length} HD image URLs`,
                          });
                        } catch {
                          // ignore
                        }
                      }}
                      className="inline-flex items-center gap-1 rounded-lg border border-emerald-500/40 bg-emerald-500/15 px-2.5 py-1 text-[11px] font-semibold text-emerald-200 hover:bg-emerald-500/25"
                    >
                      <Copy className="h-3 w-3" />
                      {locale === "vi"
                        ? `Copy toàn bộ ${allExtractedImageUrls.length} link ảnh HD`
                        : `Copy All ${allExtractedImageUrls.length} HD Image Links`}
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        const blob = new Blob(
                          [allExtractedImageUrls.join("\n")],
                          { type: "text/plain;charset=utf-8" }
                        );
                        const dlUrl = URL.createObjectURL(blob);
                        const a = document.createElement("a");
                        a.href = dlUrl;
                        a.download = `links_anh_goc_${allExtractedImageUrls.length}_files.txt`;
                        document.body.appendChild(a);
                        a.click();
                        document.body.removeChild(a);
                        URL.revokeObjectURL(dlUrl);
                      }}
                      className="inline-flex items-center gap-1 rounded-lg border border-indigo-500/40 bg-indigo-500/15 px-2.5 py-1 text-[11px] font-semibold text-indigo-200 hover:bg-indigo-500/25"
                    >
                      <Download className="h-3 w-3" />
                      links_anh_goc.txt
                    </button>
                  </div>
                )}
              </div>

              <div className="max-h-60 space-y-2 overflow-y-auto pr-1">
                {scanReports.map((rep, idx) => (
                  <div
                    key={`${rep.inputUrl}-${idx}`}
                    className="space-y-1.5 rounded-lg bg-[var(--bg-surface)] px-2.5 py-2 text-[11px]"
                  >
                    <div className="flex flex-wrap items-start justify-between gap-2">
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-1.5">
                          {rep.status === "succeeded" ? (
                            <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-emerald-400" />
                          ) : (
                            <AlertCircle className="h-3.5 w-3.5 shrink-0 text-amber-400" />
                          )}
                          {rep.platform && (
                            <span
                              className={`rounded px-1.5 py-0.5 text-[9px] font-bold uppercase ${platformBadgeStyle(rep.platform).className}`}
                            >
                              {rep.platform}
                            </span>
                          )}
                          <span className="truncate font-mono text-[10px] text-[var(--text-secondary)]">
                            {rep.resolvedUrl || rep.inputUrl}
                          </span>
                          {typeof rep.channelPostsScanned === "number" &&
                            rep.channelPostsScanned > 0 && (
                              <span className="shrink-0 rounded bg-cyan-500/15 px-1.5 py-0.5 text-[10px] font-semibold text-cyan-200">
                                {locale === "vi"
                                  ? `Đã quét ${rep.channelPostsScanned}${
                                      rep.channelTotalPosts
                                        ? `/${rep.channelTotalPosts}`
                                        : ""
                                    } bài trên kênh`
                                  : `Scanned ${rep.channelPostsScanned}${
                                      rep.channelTotalPosts
                                        ? `/${rep.channelTotalPosts}`
                                        : ""
                                    } channel posts`}
                              </span>
                            )}
                        </div>
                        {rep.errorMessage && (
                          <p className="mt-0.5 pl-5 text-[10px] text-amber-300">
                            {rep.errorMessage}
                          </p>
                        )}
                      </div>
                      {rep.status === "succeeded" && (
                        <span className="shrink-0 font-semibold text-emerald-300">
                          {rep.images.length > 0
                            ? `${rep.images.length} ảnh gốc HD `
                            : ""}
                          {rep.videos.length > 0
                            ? `${rep.videos.length} video HD`
                            : ""}
                        </span>
                      )}
                    </div>

                    {rep.images.length > 0 && (
                      <div className="space-y-1 border-t border-[var(--border-subtle)] pt-1.5 pl-5">
                        {rep.images.map((img, slideIdx) => (
                          <div
                            key={img.externalCode}
                            className="flex items-center justify-between gap-2 text-[10px]"
                          >
                            <span className="shrink-0 font-mono text-indigo-300">
                              #{String(slideIdx + 1).padStart(2, "0")}
                              {img.width && img.height
                                ? ` (${img.width}×${img.height})`
                                : ""}
                            </span>
                            <a
                              href={img.remoteFullUrl}
                              target="_blank"
                              rel="noreferrer"
                              className="min-w-0 flex-1 truncate font-mono text-[var(--text-secondary)] hover:text-emerald-300 hover:underline"
                            >
                              {img.remoteFullUrl}
                            </a>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                ))}
              </div>
            </div>
          );
        })()}
      </div>

      {/* 2. Social Reference Video Library Organized Clearly by Source */}
      <div className="studio-card space-y-4 p-5">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h2 className="flex items-center gap-2 text-lg font-bold">
              <Video className="h-5 w-5 text-indigo-400" />
              {locale === "vi"
                ? "Thư Viện Video Mẫu Chuyển Động (Chia theo nguồn)"
                : "Social Reference Motion Video Library (By Source)"}
            </h2>
            <p className="mt-0.5 text-xs text-[var(--text-secondary)]">
              {locale === "vi"
                ? "Phát trực tiếp từ link CDN chất lượng cao nhất. Bấm 'Tạo chuyển động với Nhân vật' trên bất kỳ video mẫu nào để áp chuyển động đó lên người mẫu bạn chọn."
                : "Streams directly from highest-quality remote CDN URLs. Click 'Generate Character Motion' to transfer choreography onto your selected character."}
            </p>
          </div>

          <button
            type="button"
            onClick={() => setShowManualForm((v) => !v)}
            className="inline-flex items-center gap-1.5 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-3 py-2 text-xs font-semibold hover:border-indigo-500/40"
          >
            <Plus className="h-3.5 w-3.5 text-indigo-400" />
            {locale === "vi" ? "Thêm trực tiếp link CDN .mp4" : "Add Direct CDN .mp4"}
          </button>
        </div>

        {showManualForm && (
          <form
            onSubmit={handleSaveManualVideo}
            className="grid grid-cols-1 gap-2.5 rounded-xl border border-indigo-500/30 bg-[var(--bg-elevated)] p-3 sm:grid-cols-2 lg:grid-cols-5"
          >
            <select
              value={manualPlatform}
              onChange={(e) =>
                setManualPlatform(e.target.value as SocialPlatform)
              }
              className="studio-input px-3 py-2 text-xs"
            >
              <option value="tiktok">Nguồn: TikTok</option>
              <option value="facebook">Nguồn: Facebook</option>
              <option value="instagram">Nguồn: Instagram</option>
            </select>
            <input
              required
              value={manualTitle}
              onChange={(e) => setManualTitle(e.target.value)}
              placeholder={
                locale === "vi"
                  ? "Tên video chuyển động mẫu..."
                  : "Motion video title..."
              }
              className="studio-input px-3 py-2 text-xs"
            />
            <input
              required
              type="url"
              value={manualVideoUrl}
              onChange={(e) => setManualVideoUrl(e.target.value)}
              placeholder="https://... (.mp4 link CDN gốc HD)"
              className="studio-input px-3 py-2 text-xs lg:col-span-2"
            />
            <button
              type="submit"
              disabled={savingManual}
              className="inline-flex items-center justify-center gap-1.5 rounded-xl bg-indigo-600 px-3 py-2 text-xs font-semibold text-white hover:bg-indigo-500 disabled:opacity-50"
            >
              <Link2 className="h-3.5 w-3.5" />
              {locale === "vi" ? "Lưu link HD" : "Save HD Link"}
            </button>
          </form>
        )}

        {/* Source Filter Tabs + Search */}
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap gap-1.5">
            {(
              [
                {
                  id: "all",
                  label:
                    locale === "vi"
                      ? `Tất cả nguồn (${videoSummary.total})`
                      : `All Sources (${videoSummary.total})`,
                },
                {
                  id: "tiktok",
                  label: `TikTok (${videoSummary.byPlatform?.tiktok ?? 0})`,
                },
                {
                  id: "facebook",
                  label: `Facebook (${videoSummary.byPlatform?.facebook ?? 0})`,
                },
                {
                  id: "instagram",
                  label: `Instagram (${videoSummary.byPlatform?.instagram ?? 0})`,
                },
              ] as const
            ).map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={() => {
                  setActivePlatformTab(tab.id);
                  setVideoPage(1);
                }}
                className={`rounded-xl border px-3 py-1.5 text-xs font-semibold transition ${
                  activePlatformTab === tab.id
                    ? "border-indigo-500 bg-indigo-500/20 text-indigo-300"
                    : "border-[var(--border-subtle)] bg-[var(--bg-elevated)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>

          <div className="relative min-w-[220px]">
            <Search className="pointer-events-none absolute left-3 top-2.5 h-3.5 w-3.5 text-[var(--text-secondary)]" />
            <input
              value={videoSearch}
              onChange={(e) => {
                setVideoSearch(e.target.value);
                setVideoPage(1);
              }}
              placeholder={
                locale === "vi"
                  ? "Tìm video mẫu theo tiêu đề, @tác_giả..."
                  : "Search motion videos..."
              }
              className="studio-input w-full py-1.5 pl-8 pr-3 text-xs"
            />
          </div>
        </div>

        {loadingVideos ? (
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
            {Array.from({ length: 4 }).map((_, i) => (
              <div
                key={i}
                className="h-64 animate-pulse rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-elevated)]"
              />
            ))}
          </div>
        ) : videos.length === 0 ? (
          <div className="rounded-xl border border-dashed border-[var(--border-subtle)] p-8 text-center text-xs text-[var(--text-secondary)]">
            <Film className="mx-auto mb-2 h-7 w-7 text-indigo-400" />
            <p className="font-semibold text-[var(--text-primary)]">
              {locale === "vi"
                ? "Chưa có video chuyển động mẫu nào trong nguồn này"
                : "No reference motion videos in this source yet"}
            </p>
            <p className="mt-1">
              {locale === "vi"
                ? "Dán link video/reel từ TikTok, Facebook hoặc Instagram vào ô Quét hàng loạt phía trên để nạp link gốc chất lượng cao."
                : "Paste TikTok, Facebook, or Instagram video/reel links in the batch scanner above."}
            </p>
          </div>
        ) : (
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
            {videos.map((v) => {
              const badge = platformBadgeStyle(v.platform);
              const isSelectedMotion = draft.motionSocialVideoId === v.id;
              const isPlaying = playingVideoId === v.id;

              return (
                <div
                  key={v.id}
                  className={`flex flex-col overflow-hidden rounded-2xl border bg-[var(--bg-elevated)] transition ${
                    isSelectedMotion
                      ? "border-indigo-500 ring-2 ring-indigo-500/50"
                      : "border-[var(--border-subtle)]"
                  }`}
                >
                  <div className="relative aspect-[9/14] w-full bg-black/75">
                    {isPlaying ? (
                      <video
                        src={v.streamUrl}
                        poster={v.thumbStreamUrl ?? undefined}
                        controls
                        autoPlay
                        playsInline
                        className="h-full w-full object-contain"
                      />
                    ) : (
                      <>
                        {v.thumbStreamUrl ? (
                          <img
                            src={v.thumbStreamUrl}
                            alt={v.title}
                            loading="lazy"
                            className="h-full w-full object-cover"
                          />
                        ) : (
                          <div className="flex h-full items-center justify-center text-xs text-[var(--text-secondary)]">
                            <Film className="h-8 w-8 opacity-50" />
                          </div>
                        )}
                        <button
                          type="button"
                          onClick={() => setPlayingVideoId(v.id)}
                          aria-label="Play reference video"
                          className="absolute inset-0 flex items-center justify-center bg-black/30 transition hover:bg-black/45"
                        >
                          <span className="flex h-11 w-11 items-center justify-center rounded-full bg-indigo-600/90 text-white shadow-lg">
                            <Play className="ml-0.5 h-5 w-5" />
                          </span>
                        </button>
                      </>
                    )}

                    <span
                      className={`absolute left-2 top-2 rounded-md border px-2 py-0.5 text-[10px] font-bold uppercase ${badge.className}`}
                    >
                      {badge.label}
                    </span>

                    <div className="absolute right-2 top-2 flex items-center gap-1">
                      {v.durationSeconds && (
                        <span className="rounded-md bg-black/75 px-1.5 py-0.5 font-mono text-[10px] text-white">
                          {Math.round(v.durationSeconds)}s
                        </span>
                      )}
                      {v.width && v.height && (
                        <span className="rounded-md bg-emerald-950/85 px-1.5 py-0.5 font-mono text-[9px] text-emerald-300">
                          {v.width}×{v.height}
                        </span>
                      )}
                    </div>
                  </div>

                  <div className="flex flex-1 flex-col justify-between p-3">
                    <div>
                      <p className="line-clamp-1 text-xs font-semibold">
                        {v.title}
                      </p>
                      <div className="mt-0.5 flex items-center justify-between gap-2 text-[11px] text-[var(--text-secondary)]">
                        <span className="truncate">@{v.authorHandle}</span>
                        <a
                          href={v.remoteVideoUrl}
                          target="_blank"
                          rel="noreferrer"
                          title={
                            locale === "vi"
                              ? "Mở link CDN video gốc"
                              : "Open raw HD video link"
                          }
                          className="inline-flex items-center gap-0.5 text-[10px] text-indigo-300 hover:underline"
                        >
                          HD Link <ExternalLink className="h-2.5 w-2.5" />
                        </a>
                      </div>
                    </div>

                    <div className="mt-3 flex items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => handleLaunchMotionControl(v)}
                        className="flex flex-1 items-center justify-center gap-1.5 rounded-xl bg-indigo-600 px-2.5 py-2 text-[11px] font-bold text-white hover:bg-indigo-500"
                      >
                        <Sparkles className="h-3.5 w-3.5" />
                        {locale === "vi"
                          ? "Tạo chuyển động với Nhân vật"
                          : "Animate Selected Character"}
                      </button>
                      <button
                        type="button"
                        onClick={() => void handleDeleteVideo(v.id)}
                        title={locale === "vi" ? "Xóa khỏi thư viện" : "Remove"}
                        className="rounded-xl border border-[var(--border-subtle)] p-2 text-[var(--text-secondary)] hover:bg-rose-500/15 hover:text-rose-300"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        )}

        {videoTotal > 12 && (
          <div className="flex items-center justify-between border-t border-[var(--border-subtle)] pt-3 text-xs">
            <span className="text-[var(--text-secondary)]">
              {locale === "vi" ? "Tổng video mẫu" : "Total motion videos"}:{" "}
              {videoTotal} · {locale === "vi" ? "Trang" : "Page"} {videoPage}/
              {totalVideoPages}
            </span>
            <div className="flex gap-2">
              <button
                type="button"
                disabled={videoPage <= 1}
                onClick={() => setVideoPage((p) => Math.max(1, p - 1))}
                className="rounded-lg border border-[var(--border-subtle)] px-3 py-1 disabled:opacity-40"
              >
                {locale === "vi" ? "Trước" : "Prev"}
              </button>
              <button
                type="button"
                disabled={videoPage >= totalVideoPages}
                onClick={() =>
                  setVideoPage((p) => Math.min(totalVideoPages, p + 1))
                }
                className="rounded-lg border border-[var(--border-subtle)] px-3 py-1 disabled:opacity-40"
              >
                {locale === "vi" ? "Sau" : "Next"}
              </button>
            </div>
          </div>
        )}
      </div>
    </section>
  );
}
