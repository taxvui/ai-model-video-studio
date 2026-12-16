"use client";

import React, { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { AlertTriangle, Lock, Sparkles } from "lucide-react";
import { useStudio } from "@/components/providers/StudioProvider";
import { readApiJson } from "@/lib/client/upload-asset";

export default function LoginPage() {
  const router = useRouter();
  const {
    locale,
    user,
    requiresInitialSetup,
    defaultAdminEmail,
    authSetupError,
    refreshAuth,
    pushToast,
  } = useStudio();

  const [email, setEmail] = useState(defaultAdminEmail || "admin@studio.local");
  const [name, setName] = useState("Studio Admin");
  const [password, setPassword] = useState("");
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    if (defaultAdminEmail) setEmail(defaultAdminEmail);
  }, [defaultAdminEmail]);

  useEffect(() => {
    if (user) router.replace("/");
  }, [user, router]);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setSubmitting(true);
    try {
      const res = await fetch("/api/auth/login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          mode: requiresInitialSetup ? "setup" : "login",
          email,
          password,
          ...(requiresInitialSetup ? { name } : {}),
        }),
      });
      const parsed = await readApiJson<{ user?: { id: string; email: string } }>(
        res,
        locale
      );
      if (!parsed.ok) {
        throw new Error(parsed.errorMessage || "Authentication failed");
      }
      await refreshAuth();
      pushToast({
        kind: "success",
        title: locale === "vi" ? "Đăng nhập thành công" : "Signed in successfully",
      });
      router.replace("/");
    } catch (err) {
      pushToast({
        kind: "error",
        title: locale === "vi" ? "Lỗi xác thực" : "Authentication error",
        description: err instanceof Error ? err.message : "Failed",
      });
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="flex min-h-screen items-center justify-center p-4">
      <div className="studio-card w-full max-w-md p-8 shadow-2xl">
        <div className="mb-6 flex items-center gap-3">
          <div className="flex h-11 w-11 items-center justify-center rounded-xl bg-gradient-to-br from-indigo-500 to-sky-500 text-white">
            <Sparkles className="h-6 w-6" />
          </div>
          <div>
            <h1 className="text-xl font-bold">AI Model & Video Studio</h1>
            <p className="text-xs text-[var(--text-secondary)]">
              {requiresInitialSetup
                ? locale === "vi"
                  ? "Thiết lập tài khoản Quản trị viên lần đầu"
                  : "Initial Admin Account Setup"
                : locale === "vi"
                  ? "Đăng nhập vào không gian làm việc"
                  : "Sign in to your Studio workspace"}
            </p>
          </div>
        </div>

        {authSetupError && (
          <div className="mb-4 flex items-start gap-2.5 rounded-xl border border-amber-500/40 bg-amber-500/10 p-3 text-xs text-amber-200">
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-400" />
            <div className="space-y-1">
              <p className="font-semibold text-amber-100">
                {locale === "vi"
                  ? "Cần hoàn tất cấu hình cơ sở dữ liệu trên Server"
                  : "Server Database Configuration Required"}
              </p>
              <p className="leading-relaxed opacity-90">{authSetupError}</p>
            </div>
          </div>
        )}

        {requiresInitialSetup && !authSetupError && (
          <div className="mb-4 rounded-xl border border-indigo-500/30 bg-indigo-500/10 p-3 text-xs text-indigo-200">
            {locale === "vi"
              ? "Chưa có tài khoản nào trong cơ sở dữ liệu. Hãy tạo mật khẩu quản trị đầu tiên (>= 8 ký tự)."
              : "No users exist yet. Create the first administrator password (min 8 chars)."}
          </div>
        )}

        <form onSubmit={handleSubmit} className="space-y-4">
          {requiresInitialSetup && (
            <div>
              <label className="mb-1 block text-xs font-semibold">
                {locale === "vi" ? "Tên hiển thị" : "Display Name"}
              </label>
              <input
                type="text"
                required
                value={name}
                onChange={(e) => setName(e.target.value)}
                className="studio-input w-full px-3 py-2.5 text-sm"
              />
            </div>
          )}

          <div>
            <label className="mb-1 block text-xs font-semibold">Email</label>
            <input
              type="email"
              required
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              className="studio-input w-full px-3 py-2.5 text-sm"
            />
          </div>

          <div>
            <label className="mb-1 block text-xs font-semibold">
              {locale === "vi" ? "Mật khẩu" : "Password"}
            </label>
            <input
              type="password"
              required
              minLength={8}
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder="••••••••"
              className="studio-input w-full px-3 py-2.5 text-sm"
            />
          </div>

          <button
            type="submit"
            disabled={submitting}
            className="flex w-full items-center justify-center gap-2 rounded-xl bg-indigo-600 px-4 py-2.5 text-sm font-semibold text-white hover:bg-indigo-500 disabled:opacity-50"
          >
            <Lock className="h-4 w-4" />
            {submitting
              ? locale === "vi"
                ? "Đang xử lý..."
                : "Signing in..."
              : requiresInitialSetup
                ? locale === "vi"
                  ? "Khởi tạo Admin & Vào Studio"
                  : "Create Admin & Enter Studio"
                : locale === "vi"
                  ? "Đăng nhập"
                  : "Sign In"}
          </button>
        </form>
      </div>
    </div>
  );
}
