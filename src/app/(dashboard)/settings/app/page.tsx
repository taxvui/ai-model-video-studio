"use client";

import React, { useCallback, useEffect, useState } from "react";
import { Shield, UserPlus } from "lucide-react";
import { StudioShell } from "@/components/layout/StudioShell";
import { useStudio } from "@/components/providers/StudioProvider";
import { readApiJson } from "@/lib/client/upload-asset";

export default function AppConfigPage() {
  const { locale, setLocale, theme, toggleTheme, user, t, pushToast } = useStudio();
  const [statusData, setStatusData] = useState<{
    diagnostics: {
      runtime: string;
      appEnv: string;
      appUrl: string;
      limits: Record<string, number>;
      security: { authSecretConfigured: boolean; adminEmail: string; atlasDevRemoteFallback: boolean };
    };
    atlasSummary: {
      totalByKind: Record<string, number>;
      mirrorByStatus: Record<string, number>;
    };
  } | null>(null);

  const [users, setUsers] = useState<
    Array<{ id: string; email: string; name: string; role: "admin" | "creator" }>
  >([]);
  const [newEmail, setNewEmail] = useState("");
  const [newName, setNewName] = useState("");
  const [newPass, setNewPass] = useState("");
  const [newRole, setNewRole] = useState<"creator" | "admin">("creator");

  const loadConfig = useCallback(async () => {
    const res = await fetch("/api/settings/status", { cache: "no-store" });
    if (res.ok) setStatusData(await res.json());
    if (user?.role === "admin") {
      const uRes = await fetch("/api/settings/users", { cache: "no-store" });
      if (uRes.ok) {
        const uData = await uRes.json();
        setUsers(uData.items ?? []);
      }
    }
  }, [user]);

  useEffect(() => {
    if (user) void loadConfig();
  }, [user, loadConfig]);

  async function handleAddUser(e: React.FormEvent) {
    e.preventDefault();
    const res = await fetch("/api/settings/users", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        email: newEmail,
        name: newName,
        password: newPass,
        role: newRole,
      }),
    });
    const parsed = await readApiJson<{ user: { email: string } }>(res, locale);
    if (!parsed.ok || !parsed.data?.user) {
      pushToast({
        kind: "error",
        title: parsed.errorMessage || "Failed to add user",
      });
      return;
    }
    setNewEmail("");
    setNewName("");
    setNewPass("");
    pushToast({ kind: "success", title: parsed.data.user.email });
    await loadConfig();
  }

  return (
    <StudioShell>
      <div className="space-y-6">
        <div>
          <h1 className="text-2xl font-bold">{t.nav.appConfig}</h1>
          <p className="mt-1 text-sm text-[var(--text-secondary)]">
            {locale === "vi"
              ? "Cấu hình giao diện, giới hạn đồng thời, trạng thái đồng bộ RuiC-PoseAtlas và phân quyền người dùng."
              : "Interface preferences, concurrency limits, RuiC-PoseAtlas mirror status, and RBAC users."}
          </p>
        </div>

        {/* UI Preferences */}
        <div className="studio-card flex flex-wrap items-center justify-between gap-4 p-5 text-xs">
          <div>
            <p className="font-bold">
              {locale === "vi" ? "Ngôn ngữ & Giao diện" : "Language & Theme"}
            </p>
            <p className="text-[var(--text-secondary)]">
              {locale === "vi"
                ? "Mặc định Tiếng Việt, hỗ trợ chuyển nhanh English và Dark/Light mode."
                : "Vietnamese default with instant English and Dark/Light switching."}
            </p>
          </div>
          <div className="flex gap-2">
            <button
              type="button"
              onClick={() => setLocale(locale === "vi" ? "en" : "vi")}
              className="rounded-xl border border-[var(--border-subtle)] px-3 py-2 font-semibold"
            >
              {locale === "vi" ? "Switch to English" : "Chuyển Tiếng Việt"}
            </button>
            <button
              type="button"
              onClick={toggleTheme}
              className="rounded-xl border border-[var(--border-subtle)] px-3 py-2 font-semibold"
            >
              {theme === "dark" ? t.common.lightMode : t.common.darkMode}
            </button>
          </div>
        </div>

        {/* Runtime Limits & Atlas Mirror */}
        {statusData && (
          <div className="grid gap-4 md:grid-cols-2">
            <div className="studio-card space-y-2 p-5 text-xs">
              <h2 className="text-sm font-bold">
                {locale === "vi" ? "Giới hạn & Concurrency" : "Limits & Concurrency"}
              </h2>
              <div className="grid grid-cols-2 gap-2 text-[var(--text-secondary)]">
                <span>Runtime: {statusData.diagnostics.runtime}</span>
                <span>Env: {statusData.diagnostics.appEnv}</span>
                <span>Max Images: {statusData.diagnostics.limits.maxImageCount}</span>
                <span>Max Videos: {statusData.diagnostics.limits.maxVideoCount}</span>
                <span>
                  Concurrent Images: {statusData.diagnostics.limits.maxConcurrentImageJobs}
                </span>
                <span>
                  Concurrent Videos: {statusData.diagnostics.limits.maxConcurrentVideoJobs}
                </span>
                <span>
                  Poll Interval: {statusData.diagnostics.limits.jobPollIntervalMs}ms
                </span>
                <span>
                  Max Upload: {statusData.diagnostics.limits.maxUploadSizeMb}MB
                </span>
              </div>
            </div>

            <div className="studio-card space-y-2 p-5 text-xs">
              <h2 className="text-sm font-bold">RuiC-PoseAtlas Sync Status</h2>
              <p className="text-[var(--text-secondary)]">
                {JSON.stringify(statusData.atlasSummary.totalByKind)}
              </p>
              <p className="text-[var(--text-secondary)]">
                Mirror: {JSON.stringify(statusData.atlasSummary.mirrorByStatus)}
              </p>
              <p className="text-[11px] text-amber-300">
                {locale === "vi"
                  ? "Chạy `npm run atlas:audit` và `npm run atlas:mirror` để chuyển asset sang storage riêng trước khi lên production."
                  : "Run `npm run atlas:audit` and `npm run atlas:mirror` to host assets in private storage before production."}
              </p>
            </div>
          </div>
        )}

        {/* Admin User RBAC */}
        {user?.role === "admin" && (
          <div className="studio-card space-y-4 p-5">
            <h2 className="flex items-center gap-2 text-sm font-bold">
              <Shield className="h-4 w-4 text-indigo-400" />
              {locale === "vi" ? "Quản lý Người dùng & Phân quyền" : "Users & RBAC"}
            </h2>

            <form onSubmit={handleAddUser} className="grid gap-2 sm:grid-cols-5">
              <input
                type="email"
                required
                value={newEmail}
                onChange={(e) => setNewEmail(e.target.value)}
                placeholder="email@domain.com"
                className="studio-input px-3 py-2 text-xs"
              />
              <input
                required
                value={newName}
                onChange={(e) => setNewName(e.target.value)}
                placeholder={locale === "vi" ? "Họ tên" : "Name"}
                className="studio-input px-3 py-2 text-xs"
              />
              <input
                type="password"
                required
                minLength={8}
                value={newPass}
                onChange={(e) => setNewPass(e.target.value)}
                placeholder={locale === "vi" ? "Mật khẩu (>=8)" : "Password (>=8)"}
                className="studio-input px-3 py-2 text-xs"
              />
              <select
                value={newRole}
                onChange={(e) => setNewRole(e.target.value as "creator" | "admin")}
                className="studio-input px-3 py-2 text-xs"
              >
                <option value="creator">creator</option>
                <option value="admin">admin</option>
              </select>
              <button
                type="submit"
                className="inline-flex items-center justify-center gap-1.5 rounded-xl bg-indigo-600 px-3 py-2 text-xs font-semibold text-white"
              >
                <UserPlus className="h-3.5 w-3.5" />
                {locale === "vi" ? "Thêm" : "Add"}
              </button>
            </form>

            <div className="divide-y divide-[var(--border-subtle)] text-xs">
              {users.map((u) => (
                <div key={u.id} className="flex items-center justify-between py-2">
                  <span>
                    <strong>{u.name}</strong> ({u.email})
                  </span>
                  <span className="rounded bg-[var(--bg-elevated)] px-2 py-0.5 font-mono">
                    {u.role}
                  </span>
                </div>
              ))}
            </div>
          </div>
        )}
      </div>
    </StudioShell>
  );
}
