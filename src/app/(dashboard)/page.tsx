"use client";

import React, { useEffect, useState } from "react";
import Link from "next/link";
import {
  Activity,
  ArrowRight,
  CheckCircle2,
  Image as ImageIcon,
  Lightbulb,
  Sparkles,
  Users,
  Video,
  AlertCircle,
} from "lucide-react";
import { StudioShell } from "@/components/layout/StudioShell";
import { useStudio } from "@/components/providers/StudioProvider";

interface OverviewData {
  diagnostics: {
    runtime: string;
    gemini: { configured: boolean; imageModel: string; textModel: string };
    kling: { configured: boolean; videoModel: string; baseUrl: string };
    database: { adapter: string; configured: boolean };
    storage: { adapter: string; configured: boolean };
  };
  atlasSummary: {
    totalByKind: Record<string, number>;
    mirrorByStatus: Record<string, number>;
  };
  stats: {
    totalJobs: number;
    characterCount: number;
    productCount: number;
    ideaCount: number;
  };
  recentJobs: Array<{
    id: string;
    jobType: string;
    model: string;
    status: string;
    aspectRatio: string;
    requestedResolution: string;
    createdAt: string;
  }>;
}

export default function OverviewPage() {
  const { locale, user, t } = useStudio();
  const [data, setData] = useState<OverviewData | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    if (!user) return;
    setLoading(true);
    fetch("/api/overview", { cache: "no-store" })
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => setData(d))
      .finally(() => setLoading(false));
  }, [user]);

  const totalAtlas = Object.values(data?.atlasSummary?.totalByKind ?? {}).reduce(
    (sum, v) => sum + v,
    0
  );

  return (
    <StudioShell>
      <div className="space-y-6">
        <div className="studio-card bg-gradient-to-br from-indigo-600/15 via-[var(--bg-surface)] to-sky-500/10 p-6">
          <div className="flex flex-wrap items-center justify-between gap-4">
            <div>
              <span className="inline-flex items-center gap-1.5 rounded-full bg-indigo-500/20 px-3 py-1 text-xs font-semibold text-indigo-300">
                <Sparkles className="h-3.5 w-3.5" />
                {locale === "vi" ? "Quy trình Sản xuất AI Khép kín" : "End-to-End AI Production"}
              </span>
              <h1 className="mt-3 text-2xl font-bold">{t.nav.overview}</h1>
              <p className="mt-1 max-w-2xl text-sm text-[var(--text-secondary)]">
                {locale === "vi"
                  ? "Chọn khuôn mặt, trang phục, tư thế & sản phẩm -> Tạo ảnh người mẫu thương mại với Gemini -> Sinh ý tưởng quảng cáo -> Chuyển thành video với Kling."
                  : "Select face, outfit, pose & product -> Generate commercial model photography with Gemini -> Synthesize ad ideas -> Render video with Kling."}
              </p>
            </div>

            <div className="flex flex-wrap gap-2">
              <Link
                href="/studio/image"
                className="inline-flex items-center gap-2 rounded-xl bg-indigo-600 px-4 py-2.5 text-xs font-semibold text-white hover:bg-indigo-500"
              >
                <ImageIcon className="h-4 w-4" />
                {t.nav.imageStudio}
              </Link>
              <Link
                href="/studio/video"
                className="inline-flex items-center gap-2 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-4 py-2.5 text-xs font-semibold hover:bg-[var(--bg-elevated)]"
              >
                <Video className="h-4 w-4" />
                {t.nav.videoStudio}
              </Link>
            </div>
          </div>
        </div>

        {/* Provider Readiness */}
        {loading ? (
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
            {Array.from({ length: 4 }).map((_, i) => (
              <div key={i} className="studio-card h-28 animate-pulse" />
            ))}
          </div>
        ) : (
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
            <div className="studio-card p-4">
              <div className="flex items-center justify-between text-xs text-[var(--text-secondary)]">
                <span>Gemini API</span>
                {data?.diagnostics.gemini.configured ? (
                  <CheckCircle2 className="h-4 w-4 text-emerald-400" />
                ) : (
                  <AlertCircle className="h-4 w-4 text-amber-400" />
                )}
              </div>
              <p className="mt-2 text-base font-bold">
                {data?.diagnostics.gemini.configured
                  ? t.common.configured
                  : t.common.unconfigured}
              </p>
              <p className="mt-0.5 truncate text-xs text-[var(--text-secondary)]">
                {data?.diagnostics.gemini.imageModel}
              </p>
            </div>

            <div className="studio-card p-4">
              <div className="flex items-center justify-between text-xs text-[var(--text-secondary)]">
                <span>Kling Video API</span>
                {data?.diagnostics.kling.configured ? (
                  <CheckCircle2 className="h-4 w-4 text-emerald-400" />
                ) : (
                  <AlertCircle className="h-4 w-4 text-amber-400" />
                )}
              </div>
              <p className="mt-2 text-base font-bold">
                {data?.diagnostics.kling.configured
                  ? t.common.configured
                  : t.common.unconfigured}
              </p>
              <p className="mt-0.5 truncate text-xs text-[var(--text-secondary)]">
                {data?.diagnostics.kling.videoModel}
              </p>
            </div>

            <div className="studio-card p-4">
              <div className="flex items-center justify-between text-xs text-[var(--text-secondary)]">
                <span>RuiC-PoseAtlas</span>
                <Users className="h-4 w-4 text-sky-400" />
              </div>
              <p className="mt-2 text-base font-bold">{totalAtlas.toLocaleString()}</p>
              <p className="mt-0.5 truncate text-xs text-[var(--text-secondary)]">
                {data?.atlasSummary.totalByKind.face ?? 0} faces ·{" "}
                {data?.atlasSummary.totalByKind.outfit ?? 0} outfits ·{" "}
                {data?.atlasSummary.totalByKind.pose ?? 0} poses
              </p>
            </div>

            <div className="studio-card p-4">
              <div className="flex items-center justify-between text-xs text-[var(--text-secondary)]">
                <span>{locale === "vi" ? "Tác vụ & Hồ sơ" : "Jobs & Profiles"}</span>
                <Activity className="h-4 w-4 text-indigo-400" />
              </div>
              <p className="mt-2 text-base font-bold">{data?.stats.totalJobs ?? 0} jobs</p>
              <p className="mt-0.5 truncate text-xs text-[var(--text-secondary)]">
                {data?.stats.characterCount ?? 0} characters ·{" "}
                {data?.stats.productCount ?? 0} products ·{" "}
                {data?.stats.ideaCount ?? 0} ideas
              </p>
            </div>
          </div>
        )}

        {/* Quick Workflow Cards */}
        <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
          <Link
            href="/library/faces"
            className="studio-card group p-5 transition hover:border-indigo-500/50"
          >
            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold text-indigo-400">STEP 1</span>
              <ArrowRight className="h-4 w-4 text-[var(--text-secondary)] group-hover:translate-x-0.5" />
            </div>
            <h3 className="mt-2 text-sm font-bold">
              {locale === "vi" ? "Chọn Mẫu, Trang phục & Tư thế" : "Pick Model, Outfit & Pose"}
            </h3>
            <p className="mt-1 text-xs text-[var(--text-secondary)]">
              {locale === "vi"
                ? "Duyệt RuiC-PoseAtlas hoặc tải ảnh riêng, tạo Character Profile khóa nhận diện."
                : "Browse RuiC-PoseAtlas or upload custom references and build locked Character Profiles."}
            </p>
          </Link>

          <Link
            href="/studio/image"
            className="studio-card group p-5 transition hover:border-indigo-500/50"
          >
            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold text-indigo-400">STEP 2</span>
              <ArrowRight className="h-4 w-4 text-[var(--text-secondary)] group-hover:translate-x-0.5" />
            </div>
            <h3 className="mt-2 text-sm font-bold">
              {locale === "vi" ? "Tạo Ảnh Quảng Cáo Gemini" : "Generate Commercial Stills"}
            </h3>
            <p className="mt-1 text-xs text-[var(--text-secondary)]">
              {locale === "vi"
                ? "Prompt Composer tổng hợp JSON có kiểm soát, chọn tỷ lệ 9:16/1:1/16:9 và độ phân giải 1K–8K."
                : "Controlled JSON Prompt Composer with proportional ratio picker and 1K–8K output."}
            </p>
          </Link>

          <Link
            href="/studio/ideas"
            className="studio-card group p-5 transition hover:border-indigo-500/50"
          >
            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold text-indigo-400">STEP 3</span>
              <Lightbulb className="h-4 w-4 text-amber-400" />
            </div>
            <h3 className="mt-2 text-sm font-bold">
              {locale === "vi" ? "Ý tưởng Video & Chuyển Kling" : "Ad Ideas & Kling Video"}
            </h3>
            <p className="mt-1 text-xs text-[var(--text-secondary)]">
              {locale === "vi"
                ? "AI đề xuất 5+ kịch bản 18 trường & storyboard, đẩy 1 chạm sang Tạo Video Kling."
                : "AI synthesizes 5+ 18-field video concepts & storyboards with 1-click Kling handoff."}
            </p>
          </Link>
        </div>

        {/* Recent Jobs */}
        <div className="studio-card p-5">
          <div className="mb-4 flex items-center justify-between">
            <h2 className="text-sm font-bold">
              {locale === "vi" ? "Tác vụ gần đây" : "Recent Jobs"}
            </h2>
            <Link
              href="/history"
              className="text-xs font-semibold text-indigo-400 hover:underline"
            >
              {locale === "vi" ? "Xem tất cả" : "View all"} →
            </Link>
          </div>
          {!data?.recentJobs?.length ? (
            <p className="py-6 text-center text-xs text-[var(--text-secondary)]">
              {locale === "vi"
                ? "Chưa có tác vụ nào. Hãy bắt đầu tại Tạo ảnh AI hoặc Tạo video AI."
                : "No jobs yet. Start in AI Image Studio or AI Video Studio."}
            </p>
          ) : (
            <div className="divide-y divide-[var(--border-subtle)] text-xs">
              {data.recentJobs.map((j) => (
                <div key={j.id} className="flex items-center justify-between py-2.5">
                  <div>
                    <span className="font-semibold">{j.jobType}</span>
                    <span className="ml-2 text-[var(--text-secondary)]">{j.model}</span>
                  </div>
                  <div className="flex items-center gap-3">
                    <span className="text-[var(--text-secondary)]">
                      {j.aspectRatio} · {j.requestedResolution}
                    </span>
                    <span className="rounded-full bg-[var(--bg-elevated)] px-2 py-0.5 font-semibold">
                      {j.status}
                    </span>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </StudioShell>
  );
}
