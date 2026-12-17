"use client";

import React, { useCallback, useEffect, useState } from "react";
import { CheckCircle2, Loader2, RefreshCw, ShieldAlert, XCircle } from "lucide-react";
import { StudioShell } from "@/components/layout/StudioShell";
import { useStudio } from "@/components/providers/StudioProvider";
import { readApiJson } from "@/lib/client/upload-asset";

interface TestResultItem {
  configured: boolean;
  ok: boolean;
  latencyMs: number;
  message: string;
}

export default function ApiSettingsPage() {
  const { locale, user, t, pushToast } = useStudio();
  const [statusData, setStatusData] = useState<{
    diagnostics: {
      runtime: string;
      appEnv?: string;
      gemini: {
        configured: boolean;
        baseUrl: string;
        isCustomBaseUrl: boolean;
        imageModel: string;
        textModel: string;
      };
      kling: {
        configured: boolean;
        authMode: string;
        baseUrl: string;
        videoModel: string;
        imageModel: string;
      };
      database: { adapter: string; configured: boolean };
      storage: { adapter: string; configured: boolean; publicBaseUrlConfigured: boolean };
      security?: { authSecretConfigured: boolean; adminEmail: string };
    };
  } | null>(null);
  const [testing, setTesting] = useState<string | null>(null);
  const [testResults, setTestResults] = useState<Record<string, TestResultItem>>({});

  const loadStatus = useCallback(async () => {
    const res = await fetch("/api/settings/status", { cache: "no-store" });
    if (res.ok) setStatusData(await res.json());
  }, []);

  useEffect(() => {
    if (user) void loadStatus();
  }, [user, loadStatus]);

  async function runTest(target: "gemini" | "kling" | "database" | "storage" | "all") {
    setTesting(target);
    try {
      const res = await fetch("/api/settings/test-connection", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ target }),
      });
      const parsed = await readApiJson<{
        results?: Record<string, TestResultItem>;
      }>(res, locale);
      if (parsed.ok && parsed.data?.results) {
        setTestResults((prev) => ({ ...prev, ...parsed.data!.results }));
        pushToast({
          kind: "info",
          title:
            locale === "vi"
              ? "Đã kiểm tra kết nối server-side"
              : "Server-side connection check complete",
        });
      } else if (!parsed.ok) {
        pushToast({
          kind: "error",
          title:
            locale === "vi"
              ? "Không thể kiểm tra kết nối"
              : "Connection check failed",
          description: parsed.errorMessage,
        });
      }
    } finally {
      setTesting(null);
    }
  }

  const d = statusData?.diagnostics;

  const cards = d
    ? [
        {
          key: "gemini" as const,
          title: "Google Gemini & Veo API (Image · Video · Text)",
          configured: d.gemini.configured,
          meta: `${d.gemini.baseUrl} · Image: ${d.gemini.imageModel} · Video: gemini-omni-1.2-flash / veo-3.1 · Text: ${d.gemini.textModel}`,
        },
        {
          key: "kling" as const,
          title: "Kling AI API (Video & Image)",
          configured: d.kling.configured,
          meta: `${d.kling.baseUrl} · Video: ${d.kling.videoModel} · Image: ${d.kling.imageModel} (${d.kling.authMode})`,
        },
        {
          key: "database" as const,
          title: "Database Provider",
          configured: d.database.configured,
          meta: `Adapter: ${d.database.adapter}`,
        },
        {
          key: "storage" as const,
          title: "Storage Provider",
          configured: d.storage.configured,
          meta: `Adapter: ${d.storage.adapter}`,
        },
      ]
    : [];

  return (
    <StudioShell>
      <div className="space-y-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h1 className="text-2xl font-bold">{t.nav.apiSettings}</h1>
            <p className="mt-1 text-sm text-[var(--text-secondary)]">
              {locale === "vi"
                ? "API key chỉ được đọc ở server runtime qua ENV / Secrets của nền tảng triển khai. Không lưu trong database và không hiển thị secret lên trình duyệt."
                : "API keys are read strictly at server runtime via deployment ENV / Secrets. Secrets are never stored in DB or exposed to the browser."}
            </p>
          </div>
          <button
            type="button"
            disabled={testing !== null}
            onClick={() => runTest("all")}
            className="inline-flex items-center gap-2 rounded-xl bg-indigo-600 px-4 py-2 text-xs font-semibold text-white hover:bg-indigo-500 disabled:opacity-50"
          >
            {testing === "all" ? (
              <Loader2 className="h-4 w-4 animate-spin" />
            ) : (
              <RefreshCw className="h-4 w-4" />
            )}
            {locale === "vi" ? "Kiểm tra tất cả" : "Test All Connections"}
          </button>
        </div>

        {d && d.security && !d.security.authSecretConfigured && (
          <div className="flex items-start gap-2.5 rounded-xl border border-rose-500/30 bg-rose-500/10 p-3.5 text-xs text-rose-200">
            <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0 text-rose-400" />
            <span>
              {locale === "vi"
                ? "Cảnh báo Production: Biến AUTH_SECRET chưa được khai báo cố định trên nền tảng deploy. Hệ thống đang dùng khóa ngẫu nhiên tạm thời trong bộ nhớ (phiên đăng nhập sẽ bị đăng xuất khi serverless cold-start). Hãy thêm AUTH_SECRET vào Environment Variables và Redeploy."
                : "Production notice: AUTH_SECRET is not set in environment variables. Using an ephemeral in-memory secret (sessions will reset across cold starts). Set AUTH_SECRET in your hosting Environment Variables and redeploy."}
            </span>
          </div>
        )}

        <div className="flex items-start gap-2.5 rounded-xl border border-amber-500/30 bg-amber-500/10 p-3.5 text-xs text-amber-200">
          <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0 text-amber-400" />
          <span>
            {locale === "vi"
              ? "Chế độ bảo mật: Không hỗ trợ nhập hoặc xem lại API key trên giao diện web. Hãy cấu hình GEMINI_API_KEY và KLING_API_KEY trong .env.local (local) hoặc Secret/ENV của Cloudflare / Vercel / Netlify rồi redeploy."
              : "Security policy: API keys cannot be entered or revealed in the frontend. Configure GEMINI_API_KEY and KLING_API_KEY in .env.local or your platform ENV/Secrets and redeploy."}
          </span>
        </div>

        <div className="grid gap-4 md:grid-cols-2">
          {cards.map((c) => {
            const res = testResults[c.key];
            return (
              <div key={c.key} className="studio-card space-y-3 p-5">
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <h3 className="text-sm font-bold">{c.title}</h3>
                    <p className="mt-0.5 text-xs text-[var(--text-secondary)]">{c.meta}</p>
                  </div>
                  <span
                    className={`rounded-full px-2.5 py-0.5 text-[11px] font-semibold ${
                      c.configured
                        ? "bg-emerald-500/15 text-emerald-300"
                        : "bg-amber-500/15 text-amber-300"
                    }`}
                  >
                    {c.configured ? t.common.configured : t.common.unconfigured}
                  </span>
                </div>

                {res && (
                  <div
                    className={`flex items-start gap-2 rounded-xl p-2.5 text-xs ${
                      res.ok
                        ? "bg-emerald-500/10 text-emerald-200"
                        : "bg-rose-500/10 text-rose-200"
                    }`}
                  >
                    {res.ok ? (
                      <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-emerald-400" />
                    ) : (
                      <XCircle className="mt-0.5 h-4 w-4 shrink-0 text-rose-400" />
                    )}
                    <div>
                      <p className="font-semibold">
                        {res.ok ? "OK" : "Failed"} ({res.latencyMs}ms)
                      </p>
                      <p className="opacity-90">{res.message}</p>
                    </div>
                  </div>
                )}

                <button
                  type="button"
                  disabled={testing !== null}
                  onClick={() => runTest(c.key)}
                  className="rounded-xl border border-[var(--border-subtle)] px-3 py-1.5 text-xs font-semibold hover:bg-[var(--bg-elevated)] disabled:opacity-50"
                >
                  {testing === c.key ? t.common.loading : t.common.testConnection}
                </button>
              </div>
            );
          })}
        </div>
      </div>
    </StudioShell>
  );
}
