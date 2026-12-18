"use client";

import React, { createContext, useCallback, useContext, useEffect, useState } from "react";
import { readApiJson } from "@/lib/client/upload-asset";
import { DICTIONARIES, type StudioDictionary, type StudioLocale } from "@/lib/i18n/dictionaries";

export interface ClientUser {
  id: string;
  email: string;
  name: string;
  role: "admin" | "creator";
}

export interface ToastMessage {
  id: string;
  kind: "success" | "error" | "info";
  title: string;
  description?: string;
}

export interface SelectedReferenceChip {
  ref: string; // "atlas:<id>[@<angle>]" or "asset:<id>"
  label: string;
  thumbUrl?: string | null;
  fullInputUrl?: string | null;
  angle?: string;
  meta?: string;
}

export interface StudioDraftState {
  characterProfileId?: string;
  faceRef?: SelectedReferenceChip;
  modelRef?: SelectedReferenceChip;
  outfitRefs: SelectedReferenceChip[];
  accessoryRefs: SelectedReferenceChip[];
  poseRefs: SelectedReferenceChip[];
  poseAngle: string;
  productId?: string;
  productRef?: SelectedReferenceChip;
  productName?: string;
  productDescription?: string;
  productColors?: string;
  productMaterials?: string;
  identityLock: boolean;
  outfitLock: boolean;
  preservePackaging: boolean;
  preserveLogoText: boolean;

  // Video handoff state
  videoMode?: "image2video" | "omni" | "motion_control" | "text2video" | "effects";
  videoFirstFrameAssetId?: string;
  videoFirstFrameUrl?: string | null;
  videoFirstFrameRatio?: string | null;
  videoPrompt?: string;
  videoNegativePrompt?: string;
  videoAspectRatio?: string;
  videoDurationSeconds?: number;
  videoCameraControl?: string;
  videoVoiceover?: string;

  // Motion Control social video handoff
  motionSocialVideoId?: string;
  motionVideoTitle?: string;
  motionVideoPlatform?: "tiktok" | "facebook" | "instagram";
  motionVideoStreamUrl?: string | null;
  motionVideoThumbUrl?: string | null;
  motionVideoDurationSeconds?: number | null;

  // Last completed job preview
  activePreviewJobId?: string;
}

const DEFAULT_DRAFT: StudioDraftState = {
  outfitRefs: [],
  accessoryRefs: [],
  poseRefs: [],
  poseAngle: "front",
  identityLock: true,
  outfitLock: true,
  preservePackaging: true,
  preserveLogoText: true,
};

interface StudioContextValue {
  locale: StudioLocale;
  setLocale: (l: StudioLocale) => void;
  t: StudioDictionary;
  theme: "dark" | "light";
  toggleTheme: () => void;
  user: ClientUser | null;
  authLoading: boolean;
  requiresInitialSetup: boolean;
  defaultAdminEmail: string;
  authSetupError: string | null;
  refreshAuth: () => Promise<void>;
  logout: () => Promise<void>;
  toasts: ToastMessage[];
  pushToast: (toast: Omit<ToastMessage, "id">) => void;
  dismissToast: (id: string) => void;
  draft: StudioDraftState;
  updateDraft: (patch: Partial<StudioDraftState>) => void;
  resetDraft: () => void;
}

const StudioContext = createContext<StudioContextValue | null>(null);

export function StudioProvider({ children }: { children: React.ReactNode }) {
  const [locale, setLocaleState] = useState<StudioLocale>("vi");
  const [theme, setTheme] = useState<"dark" | "light">("dark");
  const [user, setUser] = useState<ClientUser | null>(null);
  const [authLoading, setAuthLoading] = useState(true);
  const [requiresInitialSetup, setRequiresInitialSetup] = useState(false);
  const [defaultAdminEmail, setDefaultAdminEmail] = useState("admin@studio.local");
  const [authSetupError, setAuthSetupError] = useState<string | null>(null);
  const [toasts, setToasts] = useState<ToastMessage[]>([]);
  const [draft, setDraft] = useState<StudioDraftState>(DEFAULT_DRAFT);

  useEffect(() => {
    try {
      const savedLocale = localStorage.getItem("studio_locale");
      if (savedLocale === "vi" || savedLocale === "en") setLocaleState(savedLocale);
      const savedTheme = localStorage.getItem("studio_theme");
      if (savedTheme === "light" || savedTheme === "dark") {
        setTheme(savedTheme);
        document.documentElement.classList.toggle("dark", savedTheme === "dark");
      }
      const savedDraft = sessionStorage.getItem("studio_draft");
      if (savedDraft) {
        setDraft({ ...DEFAULT_DRAFT, ...JSON.parse(savedDraft) });
      }
    } catch {
      // ignore storage errors
    }
  }, []);

  const setLocale = useCallback((l: StudioLocale) => {
    setLocaleState(l);
    try {
      localStorage.setItem("studio_locale", l);
    } catch {
      // ignore
    }
  }, []);

  const toggleTheme = useCallback(() => {
    setTheme((prev) => {
      const next = prev === "dark" ? "light" : "dark";
      document.documentElement.classList.toggle("dark", next === "dark");
      try {
        localStorage.setItem("studio_theme", next);
      } catch {
        // ignore
      }
      return next;
    });
  }, []);

  const refreshAuth = useCallback(async () => {
    setAuthLoading(true);
    try {
      const res = await fetch("/api/auth/me", { cache: "no-store" });
      const parsed = await readApiJson<{
        authenticated: boolean;
        user: ClientUser | null;
        requiresInitialSetup: boolean;
        defaultAdminEmail: string;
        databaseConfigured?: boolean;
        setupError?: string | null;
      }>(res);
      if (parsed.ok && parsed.data) {
        const data = parsed.data;
        setUser(data.user);
        setRequiresInitialSetup(Boolean(data.requiresInitialSetup));
        if (data.defaultAdminEmail) setDefaultAdminEmail(data.defaultAdminEmail);
        setAuthSetupError(data.setupError ?? null);
      } else {
        setUser(null);
        setAuthSetupError(parsed.errorMessage ?? null);
      }
    } catch {
      setUser(null);
    } finally {
      setAuthLoading(false);
    }
  }, []);

  useEffect(() => {
    void refreshAuth();
  }, [refreshAuth]);

  const logout = useCallback(async () => {
    await fetch("/api/auth/logout", { method: "POST" });
    setUser(null);
  }, []);

  const pushToast = useCallback((toast: Omit<ToastMessage, "id">) => {
    const id = crypto.randomUUID();
    setToasts((prev) => [...prev.slice(-4), { ...toast, id }]);
    setTimeout(() => {
      setToasts((prev) => prev.filter((t) => t.id !== id));
    }, 5000);
  }, []);

  const dismissToast = useCallback((id: string) => {
    setToasts((prev) => prev.filter((t) => t.id !== id));
  }, []);

  const updateDraft = useCallback((patch: Partial<StudioDraftState>) => {
    setDraft((prev) => {
      const next = { ...prev, ...patch };
      try {
        sessionStorage.setItem("studio_draft", JSON.stringify(next));
      } catch {
        // ignore
      }
      return next;
    });
  }, []);

  const resetDraft = useCallback(() => {
    setDraft(DEFAULT_DRAFT);
    try {
      sessionStorage.removeItem("studio_draft");
    } catch {
      // ignore
    }
  }, []);

  return (
    <StudioContext.Provider
      value={{
        locale,
        setLocale,
        t: DICTIONARIES[locale],
        theme,
        toggleTheme,
        user,
        authLoading,
        requiresInitialSetup,
        defaultAdminEmail,
        authSetupError,
        refreshAuth,
        logout,
        toasts,
        pushToast,
        dismissToast,
        draft,
        updateDraft,
        resetDraft,
      }}
    >
      {children}
      {/* Global Toast Viewport */}
      <div className="fixed bottom-4 right-4 z-50 flex max-w-sm flex-col gap-2">
        {toasts.map((toast) => (
          <div
            key={toast.id}
            role="status"
            className={`rounded-xl border px-4 py-3 shadow-xl backdrop-blur-md transition-all ${
              toast.kind === "error"
                ? "border-rose-500/40 bg-rose-950/90 text-rose-100"
                : toast.kind === "success"
                  ? "border-emerald-500/40 bg-emerald-950/90 text-emerald-100"
                  : "border-indigo-500/40 bg-slate-900/95 text-slate-100"
            }`}
          >
            <div className="flex items-start justify-between gap-3">
              <div>
                <p className="text-sm font-semibold">{toast.title}</p>
                {toast.description && (
                  <p className="mt-0.5 text-xs opacity-85">{toast.description}</p>
                )}
              </div>
              <button
                type="button"
                onClick={() => dismissToast(toast.id)}
                className="text-xs opacity-70 hover:opacity-100"
              >
                ✕
              </button>
            </div>
          </div>
        ))}
      </div>
    </StudioContext.Provider>
  );
}

export function useStudio(): StudioContextValue {
  const ctx = useContext(StudioContext);
  if (!ctx) throw new Error("useStudio must be used inside StudioProvider");
  return ctx;
}
