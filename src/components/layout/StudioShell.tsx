"use client";

import React, { useEffect, useState } from "react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import {
  LayoutDashboard,
  Image as ImageIcon,
  Video,
  Users,
  Smile,
  Shirt,
  Accessibility,
  Lightbulb,
  History,
  KeyRound,
  Settings,
  Sun,
  Moon,
  Languages,
  LogOut,
  Menu,
  X,
  Lock,
  Sparkles,
  Trash2,
} from "lucide-react";
import { useStudio } from "@/components/providers/StudioProvider";

export function StudioShell({
  children,
  rightPanel,
}: {
  children: React.ReactNode;
  rightPanel?: React.ReactNode;
}) {
  const pathname = usePathname();
  const router = useRouter();
  const {
    t,
    locale,
    setLocale,
    theme,
    toggleTheme,
    user,
    authLoading,
    logout,
    draft,
    resetDraft,
  } = useStudio();
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  // Adaptive app-wide background job ticker: ensures multi-segment Kling videos & stale jobs
  // advance in real time across all Studio pages even on Vercel Hobby (without 1-minute server cron).
  useEffect(() => {
    if (!user || typeof window === "undefined") return;
    let disposed = false;
    let timer: ReturnType<typeof setTimeout> | null = null;

    const scheduleNext = (delayMs: number) => {
      if (disposed) return;
      if (timer) clearTimeout(timer);
      timer = setTimeout(() => {
        void runTick();
      }, delayMs);
    };

    const runTick = async () => {
      if (disposed) return;
      if (typeof document !== "undefined" && document.visibilityState === "hidden") {
        scheduleNext(30_000);
        return;
      }
      try {
        const res = await fetch("/api/jobs/tick", {
          method: "POST",
          cache: "no-store",
        });
        if (res.ok) {
          const data = (await res.json().catch(() => ({}))) as {
            processed?: number;
          };
          scheduleNext((data.processed ?? 0) > 0 ? 10_000 : 45_000);
          return;
        }
      } catch {
        // Ignore transient network errors during background heartbeat
      }
      scheduleNext(45_000);
    };

    const onVisibilityChange = () => {
      if (document.visibilityState === "visible") {
        scheduleNext(1_500);
      }
    };

    scheduleNext(8_000);
    document.addEventListener("visibilitychange", onVisibilityChange);
    return () => {
      disposed = true;
      if (timer) clearTimeout(timer);
      document.removeEventListener("visibilitychange", onVisibilityChange);
    };
  }, [user]);

  const navItems = [
    { href: "/", label: t.nav.overview, icon: LayoutDashboard },
    { href: "/studio/image", label: t.nav.imageStudio, icon: ImageIcon },
    { href: "/studio/video", label: t.nav.videoStudio, icon: Video },
    { href: "/library/models", label: t.nav.modelsLibrary, icon: Users },
    { href: "/library/faces", label: t.nav.facesLibrary, icon: Smile },
    { href: "/library/outfits", label: t.nav.outfitsLibrary, icon: Shirt },
    { href: "/library/poses", label: t.nav.posesLibrary, icon: Accessibility },
    { href: "/studio/ideas", label: t.nav.ideasStudio, icon: Lightbulb },
    { href: "/history", label: t.nav.history, icon: History },
    { href: "/settings/api", label: t.nav.apiSettings, icon: KeyRound },
    { href: "/settings/app", label: t.nav.appConfig, icon: Settings },
  ];

  if (!authLoading && !user) {
    return (
      <div className="flex min-h-screen items-center justify-center p-6">
        <div className="studio-card max-w-md p-8 text-center">
          <Sparkles className="mx-auto mb-3 h-10 w-10 text-indigo-400" />
          <h1 className="text-xl font-bold">{t.brandName}</h1>
          <p className="mt-2 text-sm text-[var(--text-secondary)]">
            {locale === "vi"
              ? "Vui lòng đăng nhập để truy cập Studio và quản lý tác vụ AI của bạn."
              : "Please sign in to access the Studio and manage your AI jobs."}
          </p>
          <button
            type="button"
            onClick={() => router.push("/login")}
            className="mt-5 w-full rounded-xl bg-indigo-600 px-4 py-2.5 text-sm font-semibold text-white hover:bg-indigo-500"
          >
            {locale === "vi" ? "Đi tới đăng nhập" : "Go to Sign In"}
          </button>
        </div>
      </div>
    );
  }

  const sidebarContent = (
    <div className="flex h-full flex-col justify-between p-4">
      <div>
        <div className="mb-6 flex items-center gap-3 px-2">
          <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-gradient-to-br from-indigo-500 to-sky-500 text-white shadow">
            <Sparkles className="h-5 w-5" />
          </div>
          <div className="min-w-0">
            <p className="truncate text-sm font-bold leading-tight">{t.brandName}</p>
            <p className="truncate text-[11px] text-[var(--text-secondary)]">
              {t.brandTagline}
            </p>
          </div>
        </div>

        <nav className="space-y-1">
          {navItems.map((item) => {
            const Icon = item.icon;
            const active =
              item.href === "/" ? pathname === "/" : pathname.startsWith(item.href);
            return (
              <Link
                key={item.href}
                href={item.href}
                onClick={() => setMobileMenuOpen(false)}
                className={`flex items-center gap-3 rounded-xl px-3 py-2.5 text-sm font-medium transition ${
                  active
                    ? "bg-indigo-600/15 text-indigo-400 ring-1 ring-indigo-500/30"
                    : "text-[var(--text-secondary)] hover:bg-[var(--bg-elevated)] hover:text-[var(--text-primary)]"
                }`}
              >
                <Icon className="h-4 w-4 shrink-0" />
                <span className="truncate">{item.label}</span>
              </Link>
            );
          })}
        </nav>
      </div>

      <div className="mt-6 border-t border-[var(--border-subtle)] pt-4">
        {user && (
          <div className="mb-3 rounded-xl bg-[var(--bg-elevated)] p-3">
            <p className="truncate text-xs font-semibold">{user.name}</p>
            <p className="truncate text-[11px] text-[var(--text-secondary)]">
              {user.email} · {user.role.toUpperCase()}
            </p>
          </div>
        )}
        <button
          type="button"
          onClick={async () => {
            await logout();
            router.push("/login");
          }}
          className="flex w-full items-center justify-center gap-2 rounded-xl border border-[var(--border-subtle)] px-3 py-2 text-xs font-medium text-[var(--text-secondary)] hover:bg-[var(--bg-elevated)] hover:text-[var(--text-primary)]"
        >
          <LogOut className="h-3.5 w-3.5" />
          {t.common.signOut}
        </button>
      </div>
    </div>
  );

  const defaultRightTray = (
    <div className="space-y-4">
      <div className="flex items-center justify-between">
        <h3 className="text-sm font-semibold">
          {locale === "vi" ? "Bộ tham chiếu đang chọn" : "Active Reference Tray"}
        </h3>
        <button
          type="button"
          onClick={resetDraft}
          title={locale === "vi" ? "Xóa chọn hiện tại" : "Clear draft"}
          className="text-xs text-[var(--text-secondary)] hover:text-rose-400"
        >
          <Trash2 className="h-3.5 w-3.5" />
        </button>
      </div>

      <div className="space-y-2.5 text-xs">
        <div className="rounded-xl bg-[var(--bg-elevated)] p-3">
          <div className="flex items-center justify-between font-medium">
            <span>{locale === "vi" ? "Nhân vật / Khuôn mặt" : "Character / Face"}</span>
            {draft.identityLock && <Lock className="h-3 w-3 text-emerald-400" />}
          </div>
          <p className="mt-1 truncate text-[var(--text-secondary)]">
            {draft.faceRef?.label ||
              draft.modelRef?.label ||
              (locale === "vi" ? "Chưa chọn" : "None selected")}
          </p>
        </div>

        {draft.motionVideoTitle && (
          <div className="rounded-xl border border-indigo-500/30 bg-indigo-500/10 p-3">
            <div className="flex items-center justify-between font-medium text-indigo-300">
              <span>{locale === "vi" ? "Video mẫu chuyển động" : "Motion Video"}</span>
              <span className="text-[10px] font-bold uppercase">
                {draft.motionVideoPlatform || "SOCIAL"}
              </span>
            </div>
            <p className="mt-1 truncate text-[var(--text-secondary)]">
              {draft.motionVideoTitle}
            </p>
          </div>
        )}

        <div className="rounded-xl bg-[var(--bg-elevated)] p-3">
          <div className="flex items-center justify-between font-medium">
            <span>{locale === "vi" ? "Trang phục" : "Outfits"}</span>
            {draft.outfitLock && <Lock className="h-3 w-3 text-emerald-400" />}
          </div>
          <p className="mt-1 truncate text-[var(--text-secondary)]">
            {draft.outfitRefs.length > 0
              ? draft.outfitRefs.map((o) => o.label).join(", ")
              : locale === "vi"
                ? "Chưa chọn"
                : "None selected"}
          </p>
        </div>

        <div className="rounded-xl bg-[var(--bg-elevated)] p-3">
          <div className="font-medium">
            {locale === "vi" ? "Tư thế & Góc nhìn" : "Pose & Angle"}
          </div>
          <p className="mt-1 truncate text-[var(--text-secondary)]">
            {draft.poseRefs.length > 0
              ? `${draft.poseRefs.length} (${draft.poseAngle})`
              : locale === "vi"
                ? "Chưa chọn"
                : "None selected"}
          </p>
        </div>

        <div className="rounded-xl bg-[var(--bg-elevated)] p-3">
          <div className="flex items-center justify-between font-medium">
            <span>{locale === "vi" ? "Sản phẩm" : "Product"}</span>
            {draft.preservePackaging && <Lock className="h-3 w-3 text-emerald-400" />}
          </div>
          <p className="mt-1 truncate text-[var(--text-secondary)]">
            {draft.productName || (locale === "vi" ? "Không có" : "None")}
          </p>
        </div>
      </div>

      <div className="grid grid-cols-2 gap-2 pt-1">
        <Link
          href="/studio/image"
          className="rounded-xl bg-indigo-600 px-3 py-2 text-center text-xs font-semibold text-white hover:bg-indigo-500"
        >
          {t.nav.imageStudio}
        </Link>
        <Link
          href="/studio/video"
          className="rounded-xl border border-[var(--border-subtle)] px-3 py-2 text-center text-xs font-semibold hover:bg-[var(--bg-elevated)]"
        >
          {t.nav.videoStudio}
        </Link>
      </div>
    </div>
  );

  return (
    <div className="flex min-h-screen flex-col lg:flex-row">
      {/* Desktop Left Sidebar */}
      <aside className="hidden w-64 shrink-0 border-r border-[var(--border-subtle)] bg-[var(--bg-surface)] lg:block">
        <div className="sticky top-0 h-screen overflow-y-auto">{sidebarContent}</div>
      </aside>

      {/* Mobile Drawer */}
      {mobileMenuOpen && (
        <div className="fixed inset-0 z-50 flex lg:hidden">
          <div
            className="fixed inset-0 bg-black/60"
            onClick={() => setMobileMenuOpen(false)}
          />
          <aside className="relative z-10 h-full w-72 overflow-y-auto bg-[var(--bg-surface)]">
            <div className="flex justify-end p-2">
              <button
                type="button"
                onClick={() => setMobileMenuOpen(false)}
                className="rounded-lg p-2 hover:bg-[var(--bg-elevated)]"
              >
                <X className="h-5 w-5" />
              </button>
            </div>
            {sidebarContent}
          </aside>
        </div>
      )}

      {/* Center + Right Area */}
      <div className="flex min-w-0 flex-1 flex-col">
        <header className="sticky top-0 z-30 flex items-center justify-between border-b border-[var(--border-subtle)] bg-[var(--bg-surface)]/90 px-4 py-3 backdrop-blur-md lg:px-6">
          <div className="flex items-center gap-3">
            <button
              type="button"
              onClick={() => setMobileMenuOpen(true)}
              aria-label="Open menu"
              className="rounded-lg border border-[var(--border-subtle)] p-2 lg:hidden"
            >
              <Menu className="h-4 w-4" />
            </button>
            <span className="text-sm font-semibold lg:hidden">{t.brandName}</span>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setLocale(locale === "vi" ? "en" : "vi")}
              className="inline-flex items-center gap-1.5 rounded-lg border border-[var(--border-subtle)] px-2.5 py-1.5 text-xs font-semibold hover:bg-[var(--bg-elevated)]"
            >
              <Languages className="h-3.5 w-3.5 text-indigo-400" />
              {locale === "vi" ? "VI" : "EN"}
            </button>

            <button
              type="button"
              onClick={toggleTheme}
              aria-label="Toggle theme"
              className="inline-flex items-center gap-1.5 rounded-lg border border-[var(--border-subtle)] px-2.5 py-1.5 text-xs font-semibold hover:bg-[var(--bg-elevated)]"
            >
              {theme === "dark" ? (
                <Sun className="h-3.5 w-3.5 text-amber-400" />
              ) : (
                <Moon className="h-3.5 w-3.5 text-indigo-500" />
              )}
            </button>
          </div>
        </header>

        <div className="flex flex-1 flex-col xl:flex-row">
          <main className="min-w-0 flex-1 p-4 lg:p-6">{children}</main>
          <aside className="w-full shrink-0 border-t border-[var(--border-subtle)] bg-[var(--bg-surface)] p-4 xl:w-80 xl:border-l xl:border-t-0">
            <div className="xl:sticky xl:top-20">{rightPanel ?? defaultRightTray}</div>
          </aside>
        </div>
      </div>
    </div>
  );
}
