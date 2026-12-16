import { getKlingEffectTemplate } from "./kling-effects";

export type ImageAspectRatio = "1:1" | "9:16" | "16:9" | "4:3" | "3:4" | "3:2" | "21:9";
export type ImageResolution = "Auto" | "1K" | "2K" | "4K" | "8K";

export type VideoAspectRatio = "9:16" | "16:9" | "1:1" | "4:3" | "3:4" | "21:9";
export type VideoResolution = "480p" | "720p" | "1080p" | "4k";
export type VideoDuration = number; // Supports 3..60 seconds (single-pass up to 45s + multi-segment sequence up to 60s)
export type VideoMode = "image2video" | "omni" | "text2video" | "effects";

export const MAX_TOTAL_VIDEO_DURATION_SECONDS = 60;
export const QUICK_VIDEO_DURATION_PRESETS = [5, 10, 15, 20, 30, 45, 60] as const;

export const KLING_EXTENDED_DURATIONS: number[] = [
  3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15,
];
export const KLING_STANDARD_DURATIONS: number[] = [5, 10];

function rangeInts(min: number, max: number): number[] {
  const out: number[] = [];
  for (let i = min; i <= max; i += 1) out.push(i);
  return out;
}

export interface AspectRatioSpec {
  id: ImageAspectRatio;
  widthUnits: number;
  heightUnits: number;
  icon: string;
  labelVi: string;
  labelEn: string;
  purposeVi: string;
  purposeEn: string;
}

export const ASPECT_RATIO_SPECS: Record<ImageAspectRatio, AspectRatioSpec> = {
  "1:1": {
    id: "1:1",
    widthUnits: 1,
    heightUnits: 1,
    icon: "🟦",
    labelVi: "1:1 Vuông",
    labelEn: "1:1 Square",
    purposeVi: "Ảnh vuông, avatar, Instagram",
    purposeEn: "Square post, avatar, Instagram",
  },
  "9:16": {
    id: "9:16",
    widthUnits: 9,
    heightUnits: 16,
    icon: "📱",
    labelVi: "9:16 Dọc",
    labelEn: "9:16 Vertical",
    purposeVi: "Ảnh/Video dọc, TikTok, Reels, Shorts",
    purposeEn: "Vertical, TikTok, Reels, Shorts",
  },
  "16:9": {
    id: "16:9",
    widthUnits: 16,
    heightUnits: 9,
    icon: "🖥️",
    labelVi: "16:9 Ngang",
    labelEn: "16:9 Widescreen",
    purposeVi: "YouTube, banner, video ngang",
    purposeEn: "YouTube, banner, landscape",
  },
  "4:3": {
    id: "4:3",
    widthUnits: 4,
    heightUnits: 3,
    icon: "🖼️",
    labelVi: "4:3 Truyền thống",
    labelEn: "4:3 Classic",
    purposeVi: "Khung hình ngang truyền thống",
    purposeEn: "Classic landscape frame",
  },
  "3:4": {
    id: "3:4",
    widthUnits: 3,
    heightUnits: 4,
    icon: "📷",
    labelVi: "3:4 Chân dung",
    labelEn: "3:4 Portrait",
    purposeVi: "Ảnh chân dung, lookbook",
    purposeEn: "Portrait & lookbook",
  },
  "3:2": {
    id: "3:2",
    widthUnits: 3,
    heightUnits: 2,
    icon: "📐",
    labelVi: "3:2 Máy ảnh",
    labelEn: "3:2 DSLR",
    purposeVi: "Ảnh phong cảnh / chụp máy ảnh",
    purposeEn: "Landscape / camera 35mm",
  },
  "21:9": {
    id: "21:9",
    widthUnits: 21,
    heightUnits: 9,
    icon: "🎬",
    labelVi: "21:9 Điện ảnh",
    labelEn: "21:9 Cinematic",
    purposeVi: "Ảnh & khung hình điện ảnh",
    purposeEn: "Cinematic widescreen",
  },
};

export interface ImageModelCapability {
  id: string;
  displayName: string;
  provider: "gemini";
  apiVersion: "v1" | "v1beta";
  supportedAspectRatios: ImageAspectRatio[];
  supportedResolutions: ImageResolution[];
  supports8K: boolean;
  maxReferenceImages: number;
  maxHighFidelityRefs: number;
  supportsMultiImageInSingleRequest: boolean;
  supportsPngOutput: boolean;
  estimatedCostPerImageUsd: Record<ImageResolution, number>;
  notesVi: string;
  notesEn: string;
}

export const IMAGE_MODEL_CAPABILITIES: Record<string, ImageModelCapability> = {
  "gemini-3-pro-image": {
    id: "gemini-3-pro-image",
    displayName: "Gemini 3 Pro Image (Nano Banana Pro)",
    provider: "gemini",
    apiVersion: "v1",
    supportedAspectRatios: ["1:1", "9:16", "16:9", "4:3", "3:4", "3:2", "21:9"],
    supportedResolutions: ["Auto", "1K", "2K", "4K"],
    supports8K: false,
    maxReferenceImages: 14,
    maxHighFidelityRefs: 5,
    supportsMultiImageInSingleRequest: false,
    supportsPngOutput: false,
    estimatedCostPerImageUsd: { Auto: 0.04, "1K": 0.04, "2K": 0.06, "4K": 0.12, "8K": 0 },
    notesVi:
      "Hỗ trợ tối đa 14 ảnh tham chiếu (5 ảnh độ trung thực cao) và độ phân giải gốc tới 4K. 8K không khả dụng trên model này.",
    notesEn:
      "Supports up to 14 reference images (5 high-fidelity) and native resolution up to 4K. 8K is not available on this model.",
  },
  "gemini-nano-banana-3": {
    id: "gemini-nano-banana-3",
    displayName: "Gemini Nano Banana 3 (Paid 8K)",
    provider: "gemini",
    apiVersion: "v1beta",
    supportedAspectRatios: ["1:1", "9:16", "16:9", "4:3", "3:4", "3:2", "21:9"],
    supportedResolutions: ["Auto", "1K", "2K", "4K", "8K"],
    supports8K: true,
    maxReferenceImages: 14,
    maxHighFidelityRefs: 6,
    supportsMultiImageInSingleRequest: false,
    supportsPngOutput: true,
    estimatedCostPerImageUsd: { Auto: 0.05, "1K": 0.05, "2K": 0.08, "4K": 0.14, "8K": 0.28 },
    notesVi:
      "Hỗ trợ độ phân giải gốc tới 8K và PNG lossless qua v1beta (yêu cầu tài khoản Gemini trả phí).",
    notesEn:
      "Supports native resolution up to 8K and lossless PNG via v1beta (paid Gemini tier required).",
  },
  "gemini-nano-banana-2.1": {
    id: "gemini-nano-banana-2.1",
    displayName: "Gemini Nano Banana 2.1",
    provider: "gemini",
    apiVersion: "v1",
    supportedAspectRatios: ["1:1", "9:16", "16:9", "4:3", "3:4", "3:2", "21:9"],
    supportedResolutions: ["Auto", "1K", "2K", "4K"],
    supports8K: false,
    maxReferenceImages: 10,
    maxHighFidelityRefs: 4,
    supportsMultiImageInSingleRequest: false,
    supportsPngOutput: false,
    estimatedCostPerImageUsd: { Auto: 0.03, "1K": 0.03, "2K": 0.05, "4K": 0.09, "8K": 0 },
    notesVi: "Tốc độ cao, tối đa 4K và 4 nhân vật tham chiếu nhất quán.",
    notesEn: "High efficiency, up to 4K and 4 consistent character references.",
  },
  "gemini-3.1-flash-lite-image": {
    id: "gemini-3.1-flash-lite-image",
    displayName: "Gemini 3.1 Flash Lite Image",
    provider: "gemini",
    apiVersion: "v1",
    supportedAspectRatios: ["1:1", "9:16", "16:9", "4:3", "3:4", "3:2", "21:9"],
    supportedResolutions: ["Auto", "1K", "2K"],
    supports8K: false,
    maxReferenceImages: 6,
    maxHighFidelityRefs: 3,
    supportsMultiImageInSingleRequest: false,
    supportsPngOutput: false,
    estimatedCostPerImageUsd: { Auto: 0.015, "1K": 0.015, "2K": 0.025, "4K": 0, "8K": 0 },
    notesVi: "Phác thảo cực nhanh, tiết kiệm chi phí, tối đa 2K.",
    notesEn: "Ultra-fast cost-efficient drafts, up to 2K.",
  },
};

export type KlingApiProtocol = "modern" | "legacy_v1" | "effects";

export interface VideoModelCapability {
  id: string;
  displayName: string;
  provider: "kling";
  apiProtocol: KlingApiProtocol;
  modernSlug?: string;
  legacyModelName?: string;
  legacyImpliedMode?: "std" | "pro";
  supportedModes: VideoMode[];
  supportedAspectRatios: VideoAspectRatio[];
  firstFrameLocksAspectRatioOnI2V: boolean;
  supportedResolutions: VideoResolution[];
  /** Native single-pass allowed durations on Kling API */
  supportedDurations: number[];
  minSinglePassDuration: number;
  maxSinglePassDuration: number;
  /** Maximum total video sequence duration via multi-segment / template chaining */
  maxTotalDuration: number;
  supportsNativeAudio: boolean;
  supportsMultiShot: boolean;
  supportsTailFrame: boolean;
  supportsMiddleFrames: boolean;
  supportsOmniRefs: boolean;
  supportsHdr: boolean;
  supportsCameraControl: boolean;
  supportsMultiVideoInSingleRequest: boolean;
  allowedPayloadFields: string[];
  estimatedCostPerSecondUsd: Record<VideoResolution, number>;
  notesVi: string;
  notesEn: string;
}

export const VIDEO_MODEL_CAPABILITIES: Record<string, VideoModelCapability> = {
  "kling-4.5-preview": {
    id: "kling-4.5-preview",
    displayName: "Kling 4.5 Preview (Native 45s · Extended 60s)",
    provider: "kling",
    apiProtocol: "modern",
    modernSlug: "kling-4.5-preview",
    legacyModelName: "kling-v3",
    supportedModes: ["image2video", "text2video", "effects"],
    supportedAspectRatios: ["9:16", "16:9", "1:1", "4:3", "3:4", "21:9"],
    firstFrameLocksAspectRatioOnI2V: false,
    supportedResolutions: ["480p", "1080p"],
    supportedDurations: rangeInts(3, 45),
    minSinglePassDuration: 3,
    maxSinglePassDuration: 45,
    maxTotalDuration: 60,
    supportsNativeAudio: true,
    supportsMultiShot: true,
    supportsTailFrame: true,
    supportsMiddleFrames: false,
    supportsOmniRefs: false,
    supportsHdr: false,
    supportsCameraControl: true,
    supportsMultiVideoInSingleRequest: false,
    allowedPayloadFields: ["contents", "prompt", "settings", "options"],
    estimatedCostPerSecondUsd: { "480p": 0.03, "720p": 0.05, "1080p": 0.09, "4k": 0.16 },
    notesVi:
      "Thế hệ mới nhất: render liền mạch tới 45 giây chỉ trong 1 pass (hoặc nối cảnh 60 giây), hỗ trợ 480p Draft & 1080p, First/Last Frame, âm thanh gốc & kết hợp 228 mẫu hiệu ứng.",
    notesEn:
      "Latest preview: up to 45s in a single native pass (or 60s multi-act sequence), 480p Draft & 1080p, First/Last Frame, native audio & 228 effect templates.",
  },
  "kling-4.0": {
    id: "kling-4.0",
    displayName: "Kling 4.0 (Native 30s · 4K HDR · Omni · Extended 60s)",
    provider: "kling",
    apiProtocol: "modern",
    modernSlug: "kling-4.0",
    legacyModelName: "kling-v3",
    supportedModes: ["image2video", "omni", "text2video", "effects"],
    supportedAspectRatios: ["9:16", "16:9", "1:1", "4:3", "3:4", "21:9"],
    firstFrameLocksAspectRatioOnI2V: false,
    supportedResolutions: ["720p", "1080p", "4k"],
    supportedDurations: rangeInts(3, 30),
    minSinglePassDuration: 3,
    maxSinglePassDuration: 30,
    maxTotalDuration: 60,
    supportsNativeAudio: true,
    supportsMultiShot: true,
    supportsTailFrame: true,
    supportsMiddleFrames: true,
    supportsOmniRefs: true,
    supportsHdr: true,
    supportsCameraControl: true,
    supportsMultiVideoInSingleRequest: false,
    allowedPayloadFields: ["contents", "prompt", "settings", "options"],
    estimatedCostPerSecondUsd: { "480p": 0.04, "720p": 0.05, "1080p": 0.08, "4k": 0.16 },
    notesVi:
      "Flagship Kling 4.0: 3–30 giây gốc/pass (mở rộng nối cảnh 60 giây), 720p/1080p/4K + 10-bit HDR, Multi-Keyframes (First/Middle/Last), Omni đa ảnh tham chiếu & 228 mẫu hiệu ứng.",
    notesEn:
      "Flagship Kling 4.0: 3–30s native per pass (up to 60s extended sequence), 720p/1080p/4K + 10-bit HDR, First/Middle/Last keyframes, Omni multi-reference & 228 effect templates.",
  },
  "kling-4.0-flash": {
    id: "kling-4.0-flash",
    displayName: "Kling 4.0 Flash (Fast Native 20s · Omni · Extended 60s)",
    provider: "kling",
    apiProtocol: "modern",
    modernSlug: "kling-4.0-flash",
    legacyModelName: "kling-v3",
    supportedModes: ["image2video", "omni", "text2video", "effects"],
    supportedAspectRatios: ["9:16", "16:9", "1:1", "4:3", "3:4", "21:9"],
    firstFrameLocksAspectRatioOnI2V: false,
    supportedResolutions: ["720p"],
    supportedDurations: rangeInts(3, 20),
    minSinglePassDuration: 3,
    maxSinglePassDuration: 20,
    maxTotalDuration: 60,
    supportsNativeAudio: true,
    supportsMultiShot: true,
    supportsTailFrame: false,
    supportsMiddleFrames: false,
    supportsOmniRefs: true,
    supportsHdr: false,
    supportsCameraControl: true,
    supportsMultiVideoInSingleRequest: false,
    allowedPayloadFields: ["contents", "prompt", "settings", "options"],
    estimatedCostPerSecondUsd: { "480p": 0.03, "720p": 0.035, "1080p": 0.05, "4k": 0 },
    notesVi:
      "Tốc độ cao & tiết kiệm: 3–20 giây gốc/pass (tới 60 giây nối cảnh), hỗ trợ Omni đa ảnh tham chiếu & âm thanh gốc ở 720p.",
    notesEn:
      "Fast & cost-efficient: 3–20s native per pass (up to 60s extended), Omni multi-image reference & native audio at 720p.",
  },
  "kling-v3": {
    id: "kling-v3",
    displayName: "Kling 3.0 (Native 15s · 4K · Audio & Multi-shot · Extended 60s)",
    provider: "kling",
    apiProtocol: "modern",
    modernSlug: "kling-3.0",
    legacyModelName: "kling-v3",
    supportedModes: ["image2video", "text2video", "effects"],
    supportedAspectRatios: ["9:16", "16:9", "1:1"],
    firstFrameLocksAspectRatioOnI2V: true,
    supportedResolutions: ["720p", "1080p", "4k"],
    supportedDurations: KLING_EXTENDED_DURATIONS,
    minSinglePassDuration: 3,
    maxSinglePassDuration: 15,
    maxTotalDuration: 60,
    supportsNativeAudio: true,
    supportsMultiShot: true,
    supportsTailFrame: true,
    supportsMiddleFrames: false,
    supportsOmniRefs: false,
    supportsHdr: false,
    supportsCameraControl: true,
    supportsMultiVideoInSingleRequest: false,
    allowedPayloadFields: [
      "contents",
      "prompt",
      "settings",
      "options",
      "model_name",
      "negative_prompt",
      "image",
      "image_tail",
      "duration",
      "aspect_ratio",
      "mode",
      "sound",
      "multi_shot",
      "shot_type",
      "cfg_scale",
      "callback_url",
    ],
    estimatedCostPerSecondUsd: { "480p": 0.03, "720p": 0.04, "1080p": 0.07, "4k": 0.14 },
    notesVi:
      "Kling 3.0: 3–15s gốc/pass (tới 60s nối cảnh), hỗ trợ 720p/1080p/4K, âm thanh gốc, Multi-shot & Last Frame.",
    notesEn:
      "Kling 3.0: 3–15s native per pass (up to 60s sequence), 720p/1080p/4K, native audio, multi-shot & last frame.",
  },
  "kling-3.0-omni": {
    id: "kling-3.0-omni",
    displayName: "Kling 3.0 Omni (Multimodal Reference 15s · Extended 60s)",
    provider: "kling",
    apiProtocol: "modern",
    modernSlug: "kling-3.0-omni",
    legacyModelName: "kling-v3",
    supportedModes: ["omni", "image2video", "text2video", "effects"],
    supportedAspectRatios: ["9:16", "16:9", "1:1"],
    firstFrameLocksAspectRatioOnI2V: false,
    supportedResolutions: ["720p", "1080p", "4k"],
    supportedDurations: KLING_EXTENDED_DURATIONS,
    minSinglePassDuration: 3,
    maxSinglePassDuration: 15,
    maxTotalDuration: 60,
    supportsNativeAudio: true,
    supportsMultiShot: true,
    supportsTailFrame: true,
    supportsMiddleFrames: false,
    supportsOmniRefs: true,
    supportsHdr: false,
    supportsCameraControl: true,
    supportsMultiVideoInSingleRequest: false,
    allowedPayloadFields: ["contents", "settings", "options"],
    estimatedCostPerSecondUsd: { "480p": 0.035, "720p": 0.045, "1080p": 0.075, "4k": 0.15 },
    notesVi:
      "Kling 3.0 Omni: tổng hợp đồng thời ảnh Người mẫu + Trang phục + Sản phẩm + First/Last Frame (3–15s/pass, nối cảnh tới 60s).",
    notesEn:
      "Kling 3.0 Omni: combines Model + Outfit + Product reference images with First/Last frames (3–15s/pass, up to 60s sequence).",
  },
  "kling-3.0-turbo": {
    id: "kling-3.0-turbo",
    displayName: "Kling 3.0 Turbo (Fast 15s · Extended 60s)",
    provider: "kling",
    apiProtocol: "modern",
    modernSlug: "kling-3.0-turbo",
    legacyModelName: "kling-v3",
    supportedModes: ["image2video", "text2video", "effects"],
    supportedAspectRatios: ["9:16", "16:9", "1:1"],
    firstFrameLocksAspectRatioOnI2V: true,
    supportedResolutions: ["720p", "1080p"],
    supportedDurations: KLING_EXTENDED_DURATIONS,
    minSinglePassDuration: 3,
    maxSinglePassDuration: 15,
    maxTotalDuration: 60,
    supportsNativeAudio: true,
    supportsMultiShot: true,
    supportsTailFrame: false,
    supportsMiddleFrames: false,
    supportsOmniRefs: false,
    supportsHdr: false,
    supportsCameraControl: true,
    supportsMultiVideoInSingleRequest: false,
    allowedPayloadFields: ["contents", "prompt", "settings", "options"],
    estimatedCostPerSecondUsd: { "480p": 0.025, "720p": 0.03, "1080p": 0.055, "4k": 0 },
    notesVi:
      "Kling 3.0 Turbo: tốc độ render nhanh, chi phí tối ưu (3–15s/pass, nối cảnh tới 60s, 720p/1080p).",
    notesEn:
      "Kling 3.0 Turbo: fast rendering and high value (3–15s/pass, up to 60s sequence, 720p/1080p).",
  },
  "kling-o1": {
    id: "kling-o1",
    displayName: "Kling O1 (Unified Multimodal 10s · Extended 60s)",
    provider: "kling",
    apiProtocol: "modern",
    modernSlug: "kling-o1",
    legacyModelName: "kling-v2-6",
    supportedModes: ["omni", "image2video", "effects"],
    supportedAspectRatios: ["9:16", "16:9", "1:1"],
    firstFrameLocksAspectRatioOnI2V: false,
    supportedResolutions: ["720p", "1080p"],
    supportedDurations: rangeInts(3, 10),
    minSinglePassDuration: 3,
    maxSinglePassDuration: 10,
    maxTotalDuration: 60,
    supportsNativeAudio: false,
    supportsMultiShot: true,
    supportsTailFrame: false,
    supportsMiddleFrames: false,
    supportsOmniRefs: true,
    supportsHdr: false,
    supportsCameraControl: true,
    supportsMultiVideoInSingleRequest: false,
    allowedPayloadFields: ["contents", "settings", "options"],
    estimatedCostPerSecondUsd: { "480p": 0.03, "720p": 0.04, "1080p": 0.07, "4k": 0 },
    notesVi:
      "Kling O1: độ nhất quán nhân vật & sản phẩm rất cao qua cơ chế Omni đa tham chiếu (3–10s/pass, nối cảnh tới 60s).",
    notesEn:
      "Kling O1: unified multimodal consistency for character & product references (3–10s/pass, up to 60s sequence).",
  },
  "kling-v2.6-pro": {
    id: "kling-v2.6-pro",
    displayName: "Kling 2.6 Pro (5s/10s · Extended 60s)",
    provider: "kling",
    apiProtocol: "legacy_v1",
    modernSlug: "kling-2.6",
    legacyModelName: "kling-v2-6",
    legacyImpliedMode: "pro",
    supportedModes: ["image2video", "text2video", "effects"],
    supportedAspectRatios: ["9:16", "16:9", "1:1"],
    firstFrameLocksAspectRatioOnI2V: true,
    supportedResolutions: ["720p", "1080p"],
    supportedDurations: KLING_STANDARD_DURATIONS,
    minSinglePassDuration: 5,
    maxSinglePassDuration: 10,
    maxTotalDuration: 60,
    supportsNativeAudio: false,
    supportsMultiShot: false,
    supportsTailFrame: true,
    supportsMiddleFrames: false,
    supportsOmniRefs: false,
    supportsHdr: false,
    supportsCameraControl: true,
    supportsMultiVideoInSingleRequest: false,
    allowedPayloadFields: [
      "model_name",
      "prompt",
      "negative_prompt",
      "image",
      "image_tail",
      "duration",
      "aspect_ratio",
      "mode",
      "camera_control",
      "cfg_scale",
      "callback_url",
    ],
    estimatedCostPerSecondUsd: { "480p": 0.025, "720p": 0.035, "1080p": 0.06, "4k": 0 },
    notesVi:
      "Kling 2.6 Pro: 5s/10s mỗi phân cảnh (nối cảnh tới 60s), theo tỷ lệ First Frame, tương thích hoàn toàn khóa API v1 & mới.",
    notesEn:
      "Kling 2.6 Pro: 5s/10s per pass (up to 60s sequence), locks to first-frame ratio, compatible with legacy & modern keys.",
  },
  "kling-2.5-turbo": {
    id: "kling-2.5-turbo",
    displayName: "Kling 2.5 Turbo (Fast 5s/10s · Extended 60s)",
    provider: "kling",
    apiProtocol: "modern",
    modernSlug: "kling-2.5-turbo",
    legacyModelName: "kling-v2-5-turbo",
    legacyImpliedMode: "pro",
    supportedModes: ["image2video", "text2video", "effects"],
    supportedAspectRatios: ["9:16", "16:9", "1:1"],
    firstFrameLocksAspectRatioOnI2V: true,
    supportedResolutions: ["720p", "1080p"],
    supportedDurations: KLING_STANDARD_DURATIONS,
    minSinglePassDuration: 5,
    maxSinglePassDuration: 10,
    maxTotalDuration: 60,
    supportsNativeAudio: false,
    supportsMultiShot: false,
    supportsTailFrame: true,
    supportsMiddleFrames: false,
    supportsOmniRefs: false,
    supportsHdr: false,
    supportsCameraControl: false,
    supportsMultiVideoInSingleRequest: false,
    allowedPayloadFields: ["contents", "prompt", "settings", "options"],
    estimatedCostPerSecondUsd: { "480p": 0.02, "720p": 0.025, "1080p": 0.045, "4k": 0 },
    notesVi:
      "Kling 2.5 Turbo: sáng tạo nhanh, chi phí thấp (5s/10s mỗi cảnh, nối cảnh tới 60s).",
    notesEn:
      "Kling 2.5 Turbo: fast creative generation at low cost (5s/10s per pass, up to 60s sequence).",
  },
  "kling-v2.6-std": {
    id: "kling-v2.6-std",
    displayName: "Kling 2.6 Standard (720p · 5s/10s · Extended 60s)",
    provider: "kling",
    apiProtocol: "legacy_v1",
    modernSlug: "kling-2.6",
    legacyModelName: "kling-v2-6",
    legacyImpliedMode: "std",
    supportedModes: ["image2video", "text2video", "effects"],
    supportedAspectRatios: ["9:16", "16:9", "1:1"],
    firstFrameLocksAspectRatioOnI2V: true,
    supportedResolutions: ["720p"],
    supportedDurations: KLING_STANDARD_DURATIONS,
    minSinglePassDuration: 5,
    maxSinglePassDuration: 10,
    maxTotalDuration: 60,
    supportsNativeAudio: false,
    supportsMultiShot: false,
    supportsTailFrame: false,
    supportsMiddleFrames: false,
    supportsOmniRefs: false,
    supportsHdr: false,
    supportsCameraControl: false,
    supportsMultiVideoInSingleRequest: false,
    allowedPayloadFields: [
      "model_name",
      "prompt",
      "negative_prompt",
      "image",
      "duration",
      "aspect_ratio",
      "mode",
      "cfg_scale",
      "callback_url",
    ],
    estimatedCostPerSecondUsd: { "480p": 0.015, "720p": 0.02, "1080p": 0, "4k": 0 },
    notesVi: "Bản tiêu chuẩn tiết kiệm (720p, 5–10s/pass, nối cảnh tới 60s).",
    notesEn: "Cost-effective standard model (720p, 5–10s/pass, up to 60s sequence).",
  },
};

export function getImageModelCapability(modelId: string): ImageModelCapability {
  return (
    IMAGE_MODEL_CAPABILITIES[modelId] ?? {
      ...IMAGE_MODEL_CAPABILITIES["gemini-3-pro-image"],
      id: modelId,
      displayName: modelId,
    }
  );
}

export function getVideoModelCapability(modelId: string): VideoModelCapability {
  return (
    VIDEO_MODEL_CAPABILITIES[modelId] ?? {
      ...VIDEO_MODEL_CAPABILITIES["kling-4.0"],
      id: modelId,
      displayName: modelId,
    }
  );
}

/**
 * Clamps a single-pass duration to the nearest native duration supported in one Kling API call.
 */
export function clampToSupportedVideoDuration(
  requestedSeconds: number | undefined,
  modelId: string
): number {
  const cap = getVideoModelCapability(modelId);
  const allowed = cap.supportedDurations;
  const numeric =
    typeof requestedSeconds === "number" && Number.isFinite(requestedSeconds)
      ? Math.round(requestedSeconds)
      : 5;
  return allowed.reduce((prev, curr) =>
    Math.abs(curr - numeric) < Math.abs(prev - numeric) ? curr : prev
  );
}

/**
 * Clamps the user's total requested video duration (3..60s), snapping discrete
 * 5s/10s models (like Kling 2.6 / 2.5 Turbo) to exact achievable totals.
 */
export function clampTotalVideoDuration(
  requestedSeconds: number | undefined,
  modelId: string
): number {
  const cap = getVideoModelCapability(modelId);
  const numeric =
    typeof requestedSeconds === "number" && Number.isFinite(requestedSeconds)
      ? Math.round(requestedSeconds)
      : 10;
  const bounded = Math.max(
    cap.minSinglePassDuration,
    Math.min(cap.maxTotalDuration || MAX_TOTAL_VIDEO_DURATION_SECONDS, numeric)
  );
  if (bounded <= cap.maxSinglePassDuration) {
    return clampToSupportedVideoDuration(bounded, modelId);
  }
  const isDiscreteFiveStep =
    cap.supportedDurations.length === 2 &&
    cap.supportedDurations[0] === 5 &&
    cap.supportedDurations[1] === 10;
  if (isDiscreteFiveStep) {
    return Math.min(60, Math.max(10, Math.round(bounded / 5) * 5));
  }
  return bounded;
}

export interface PlannedVideoSegment {
  segmentIndex: number;
  totalSegments: number;
  segmentKind: "effect_template" | "model_generation";
  mode: VideoMode;
  durationSeconds: number;
  effectScene?: string;
  effectTitle?: string;
  effectInputType?: "single" | "dual";
  promptSuffix: string;
  label: string;
}

/**
 * Plans one or multiple coherent segments up to 60 seconds, optionally combining
 * Kling Video Effect Templates (from the 228-template catalog) with Kling 4.0 / 4.5 / 3.0 / Omni generation acts.
 */
export function planVideoSequenceSegments(params: {
  model: string;
  mode: VideoMode;
  totalDurationSeconds: number;
  effectScenes?: string[];
  combineEffectsWithModel?: boolean;
}): PlannedVideoSegment[] {
  const cap = getVideoModelCapability(params.model);
  const cleanEffects = (params.effectScenes ?? [])
    .map((s) => s.trim())
    .filter(Boolean)
    .slice(0, 12);

  const rawSegments: Array<Omit<PlannedVideoSegment, "segmentIndex" | "totalSegments">> = [];

  // 1. Pure Effects Mode: stack 1..12 Effect Templates (each ~5s, up to 60s total)
  if (params.mode === "effects") {
    const scenes = cleanEffects.length > 0 ? cleanEffects : ["studio_look"];
    const targetCount = Math.min(
      12,
      Math.max(scenes.length, Math.round(Math.min(60, Math.max(5, params.totalDurationSeconds)) / 5))
    );
    const chosen =
      scenes.length >= targetCount
        ? scenes.slice(0, targetCount)
        : Array.from({ length: targetCount }, (_, i) => scenes[i % scenes.length]);

    chosen.forEach((scene, idx) => {
      const tpl = getKlingEffectTemplate(scene);
      rawSegments.push({
        segmentKind: "effect_template",
        mode: "effects",
        durationSeconds: 5,
        effectScene: scene,
        effectTitle: tpl?.title ?? scene,
        effectInputType: tpl?.inputType ?? "single",
        promptSuffix: "",
        label: `Effect #${idx + 1}: ${tpl?.title ?? scene} (5s)`,
      });
    });

    return rawSegments.map((seg, idx) => ({
      ...seg,
      segmentIndex: idx,
      totalSegments: rawSegments.length,
    }));
  }

  // 2. Optional Combined Effect Templates (Intro/Transition hooks) + Model/Omni Video Acts up to 60s
  let remainingDuration = clampTotalVideoDuration(params.totalDurationSeconds, params.model);
  if (params.combineEffectsWithModel && cleanEffects.length > 0) {
    const maxEffectsAllowed = Math.min(
      cleanEffects.length,
      Math.max(1, Math.floor((remainingDuration - cap.minSinglePassDuration) / 5))
    );
    const activeEffects =
      remainingDuration >= 5 + cap.minSinglePassDuration
        ? cleanEffects.slice(0, maxEffectsAllowed)
        : [];

    for (const scene of activeEffects) {
      const tpl = getKlingEffectTemplate(scene);
      rawSegments.push({
        segmentKind: "effect_template",
        mode: "effects",
        durationSeconds: 5,
        effectScene: scene,
        effectTitle: tpl?.title ?? scene,
        effectInputType: tpl?.inputType ?? "single",
        promptSuffix: "",
        label: `Effect Hook: ${tpl?.title ?? scene} (5s)`,
      });
      remainingDuration -= 5;
    }
  }

  // 3. Split remainingDuration (up to 60s) into native single-pass durations supported by the chosen Kling model
  const maxPass = cap.maxSinglePassDuration;
  const actCount = Math.max(1, Math.ceil(remainingDuration / maxPass));
  const actDurations: number[] = [];

  let left = remainingDuration;
  for (let i = 0; i < actCount; i += 1) {
    const slotsLeft = actCount - i;
    const target = Math.round(left / slotsLeft);
    const snapped = clampToSupportedVideoDuration(target, params.model);
    actDurations.push(snapped);
    left = Math.max(cap.minSinglePassDuration, left - snapped);
  }

  const effectiveGenMode: VideoMode = cap.supportedModes.includes(params.mode)
    ? params.mode
    : cap.supportedModes[0];

  actDurations.forEach((dur, actIdx) => {
    const totalActs = actDurations.length;
    let promptSuffix = "";
    if (totalActs > 1) {
      if (actIdx === 0) {
        promptSuffix =
          "[Narrative Act 1 — Opening Establish & Visual Hook: smooth continuous motion, establish model presence, outfit drape, and product reveal with natural momentum leading into the next scene.]";
      } else if (actIdx === totalActs - 1) {
        promptSuffix = `[Narrative Act ${actIdx + 1}/${totalActs} — Hero Product Close-Up & Confident Commercial Finale: seamless continuation of lighting, character identity, and outfit; end on a poised, memorable hero pose.]`;
      } else {
        promptSuffix = `[Narrative Act ${actIdx + 1}/${totalActs} — Dynamic Mid-Sequence Progression: maintain identical model identity, outfit, and lighting continuity with fluid editorial camera movement.]`;
      }
    }
    rawSegments.push({
      segmentKind: "model_generation",
      mode: effectiveGenMode,
      durationSeconds: dur,
      promptSuffix,
      label:
        totalActs > 1
          ? `Act ${actIdx + 1}/${totalActs} · ${cap.displayName.split("(")[0].trim()} (${dur}s)`
          : `${cap.displayName.split("(")[0].trim()} (${dur}s)`,
    });
  });

  return rawSegments.map((seg, idx) => ({
    ...seg,
    segmentIndex: idx,
    totalSegments: rawSegments.length,
  }));
}

export function validateImageJobCapabilities(params: {
  model: string;
  aspectRatio: ImageAspectRatio;
  resolution: ImageResolution;
  outputCount: number;
  referenceImageCount: number;
  maxImageCountLimit: number;
}): { ok: boolean; errors: string[] } {
  const cap = getImageModelCapability(params.model);
  const errors: string[] = [];

  if (!cap.supportedAspectRatios.includes(params.aspectRatio)) {
    errors.push(`Aspect ratio ${params.aspectRatio} is not supported by ${cap.id}`);
  }
  if (!cap.supportedResolutions.includes(params.resolution)) {
    errors.push(
      `Resolution ${params.resolution} is not supported by ${cap.id} (supported: ${cap.supportedResolutions.join(", ")})`
    );
  }
  if (params.outputCount < 1 || params.outputCount > params.maxImageCountLimit) {
    errors.push(`Output count must be between 1 and ${params.maxImageCountLimit}`);
  }
  if (params.referenceImageCount > cap.maxReferenceImages) {
    errors.push(
      `Too many reference images (${params.referenceImageCount} > max ${cap.maxReferenceImages} for ${cap.id})`
    );
  }

  return { ok: errors.length === 0, errors };
}

export function validateVideoJobCapabilities(params: {
  model: string;
  mode: VideoMode;
  aspectRatio: VideoAspectRatio;
  resolution: VideoResolution;
  durationSeconds: VideoDuration;
  outputCount: number;
  maxVideoCountLimit: number;
  nativeAudio?: boolean;
  multiShot?: boolean;
  hasTailFrame?: boolean;
  firstFrameAspectRatio?: string | null;
  effectScenes?: string[];
  hasSecondImage?: boolean;
}): { ok: boolean; errors: string[]; warnings: string[] } {
  const cap = getVideoModelCapability(params.model);
  const errors: string[] = [];
  const warnings: string[] = [];

  if (params.mode === "effects") {
    const scenes = (params.effectScenes ?? []).filter(Boolean);
    if (scenes.length === 0) {
      errors.push("Select at least one Kling Effect Template (effect_scene).");
    }
    for (const scene of scenes) {
      const tpl = getKlingEffectTemplate(scene);
      if (!tpl) {
        errors.push(`Unknown Kling effect_scene template: ${scene}`);
      } else if (tpl.inputType === "dual" && !params.hasSecondImage) {
        warnings.push(
          `Dual-image template "${tpl.title}" (${tpl.scene}) combines 2 portraits; when only 1 image is selected, First Frame will be paired automatically unless a Second Image / Last Frame is chosen.`
        );
      }
    }
    if (params.outputCount < 1 || params.outputCount > params.maxVideoCountLimit) {
      errors.push(`Video count must be between 1 and ${params.maxVideoCountLimit}`);
    }
    return { ok: errors.length === 0, errors, warnings };
  }

  if (!cap.supportedModes.includes(params.mode)) {
    errors.push(`Mode ${params.mode} is not supported by ${cap.id}`);
  }
  if (!cap.supportedAspectRatios.includes(params.aspectRatio)) {
    errors.push(
      `Aspect ratio ${params.aspectRatio} is not supported by ${cap.id} (supported: ${cap.supportedAspectRatios.join(", ")})`
    );
  }
  if (!cap.supportedResolutions.includes(params.resolution)) {
    errors.push(
      `Resolution ${params.resolution} is not supported by ${cap.id} (supported: ${cap.supportedResolutions.join(", ")})`
    );
  }
  if (
    params.durationSeconds < cap.minSinglePassDuration ||
    params.durationSeconds > cap.maxTotalDuration
  ) {
    errors.push(
      `Duration ${params.durationSeconds}s is outside supported bounds (${cap.minSinglePassDuration}s–${cap.maxTotalDuration}s) for ${cap.id}`
    );
  } else if (params.durationSeconds > cap.maxSinglePassDuration) {
    const segs = planVideoSequenceSegments({
      model: params.model,
      mode: params.mode,
      totalDurationSeconds: params.durationSeconds,
      effectScenes: params.effectScenes,
      combineEffectsWithModel: Boolean(params.effectScenes?.length),
    });
    warnings.push(
      `${cap.displayName} generates up to ${cap.maxSinglePassDuration}s per single pass; ${params.durationSeconds}s will be rendered as ${segs.length} seamless narrative acts (${segs.map((s) => `${s.durationSeconds}s`).join(" + ")}) and combined in the Storyreel player.`
    );
  }

  if (params.outputCount < 1 || params.outputCount > params.maxVideoCountLimit) {
    errors.push(`Video count must be between 1 and ${params.maxVideoCountLimit}`);
  }
  if (params.nativeAudio && !cap.supportsNativeAudio) {
    errors.push(`Native audio is not supported by ${cap.id}`);
  }
  if (params.multiShot && !cap.supportsMultiShot) {
    errors.push(`Multi-shot is not supported by ${cap.id}`);
  }
  if (params.hasTailFrame && !cap.supportsTailFrame) {
    errors.push(`Last/tail frame is not supported by ${cap.id}`);
  }

  if (
    params.mode === "image2video" &&
    cap.firstFrameLocksAspectRatioOnI2V &&
    params.firstFrameAspectRatio &&
    params.firstFrameAspectRatio !== params.aspectRatio
  ) {
    warnings.push(
      `${cap.id} locks Image-to-Video aspect ratio to the first frame (${params.firstFrameAspectRatio}). Use Smart Crop/Pad to convert to ${params.aspectRatio} before submitting.`
    );
  }

  return { ok: errors.length === 0, errors, warnings };
}

export function estimateImageJobCostUsd(
  model: string,
  resolution: ImageResolution,
  count: number
): number {
  const cap = getImageModelCapability(model);
  const unit =
    cap.estimatedCostPerImageUsd[resolution] ||
    cap.estimatedCostPerImageUsd["Auto"] ||
    0.04;
  return Number((unit * count).toFixed(4));
}

export function estimateVideoJobCostUsd(
  model: string,
  resolution: VideoResolution,
  durationSeconds: number,
  count: number
): number {
  const cap = getVideoModelCapability(model);
  const perSec =
    cap.estimatedCostPerSecondUsd[resolution] ||
    cap.estimatedCostPerSecondUsd["1080p"] ||
    cap.estimatedCostPerSecondUsd["720p"] ||
    0.05;
  return Number((perSec * durationSeconds * count).toFixed(4));
}

export function listAllCapabilities() {
  return {
    aspectRatios: Object.values(ASPECT_RATIO_SPECS),
    imageModels: Object.values(IMAGE_MODEL_CAPABILITIES),
    videoModels: Object.values(VIDEO_MODEL_CAPABILITIES),
  };
}
