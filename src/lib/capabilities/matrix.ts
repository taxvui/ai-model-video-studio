import {
  getKlingEffectsCatalogStats,
  getKlingEffectTemplate,
} from "./kling-effects";

export type GeminiApiSurface = "generate_content" | "interactions";

export type ImageAspectRatio = "1:1" | "9:16" | "16:9" | "4:3" | "3:4" | "3:2" | "21:9";
export type ImageResolution = "Auto" | "1K" | "2K" | "4K" | "8K";

export type VideoAspectRatio = "9:16" | "16:9" | "1:1" | "4:3" | "3:4" | "21:9";
export type VideoResolution = "480p" | "720p" | "1080p" | "4k";
export type VideoDuration = number; // Supports 3..60 seconds (single-pass up to 45s + multi-segment sequence up to 60s)
export type VideoMode =
  | "image2video"
  | "omni"
  | "motion_control"
  | "text2video"
  | "effects";

export const MAX_TOTAL_VIDEO_DURATION_SECONDS = 60;
export const KLING_EFFECT_CLIP_DURATION_SECONDS = 5;
export const MAX_VIDEO_SUBTASKS_PER_JOB = 16;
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

export type ImageProviderKind = "gemini" | "kling";
export type VideoProviderKind = "kling" | "gemini";
export type KlingImageEndpointMode = "omni_image" | "generations";

export interface ImageModelCapability {
  id: string;
  displayName: string;
  provider: ImageProviderKind;
  primaryApi: GeminiApiSurface;
  apiVersion: "v1" | "v1beta";
  klingEndpointMode?: KlingImageEndpointMode;
  klingModelName?: string;
  supportsGenerateContent: boolean;
  supportsInteractions: boolean;
  supportsImageOutput: true;
  supportsStructuredJson: false;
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

export interface TextModelCapability {
  id: string;
  displayName: string;
  provider: "gemini";
  primaryApi: GeminiApiSurface;
  apiVersion: "v1" | "v1beta";
  supportsGenerateContent: boolean;
  supportsInteractions: boolean;
  supportsImageOutput: false;
  supportsStructuredJson: boolean;
}

export const IMAGE_MODEL_CAPABILITIES: Record<string, ImageModelCapability> = {
  "gemini-3-pro-image": {
    id: "gemini-3-pro-image",
    displayName: "Gemini 3 Pro Image (Nano Banana Pro)",
    provider: "gemini",
    primaryApi: "generate_content",
    apiVersion: "v1beta",
    supportsGenerateContent: true,
    supportsInteractions: false,
    supportsImageOutput: true,
    supportsStructuredJson: false,
    supportedAspectRatios: ["1:1", "9:16", "16:9", "4:3", "3:4", "3:2", "21:9"],
    supportedResolutions: ["Auto", "1K", "2K", "4K"],
    supports8K: false,
    maxReferenceImages: 14,
    maxHighFidelityRefs: 5,
    supportsMultiImageInSingleRequest: false,
    supportsPngOutput: false,
    estimatedCostPerImageUsd: { Auto: 0.04, "1K": 0.04, "2K": 0.06, "4K": 0.12, "8K": 0 },
    notesVi:
      "Sử dụng GenerateContent API chính thức: hỗ trợ tối đa 14 ảnh tham chiếu (5 ảnh độ trung thực cao) và độ phân giải gốc tới 4K.",
    notesEn:
      "Routed via official GenerateContent API: supports up to 14 reference images (5 high-fidelity) and native resolution up to 4K.",
  },
  "gemini-nano-banana-3": {
    id: "gemini-nano-banana-3",
    displayName: "Gemini Nano Banana 3 (Paid 8K)",
    provider: "gemini",
    primaryApi: "interactions",
    apiVersion: "v1beta",
    supportsGenerateContent: false,
    supportsInteractions: true,
    supportsImageOutput: true,
    supportsStructuredJson: false,
    supportedAspectRatios: ["1:1", "9:16", "16:9", "4:3", "3:4", "3:2", "21:9"],
    supportedResolutions: ["Auto", "1K", "2K", "4K", "8K"],
    supports8K: true,
    maxReferenceImages: 14,
    maxHighFidelityRefs: 6,
    supportsMultiImageInSingleRequest: false,
    supportsPngOutput: true,
    estimatedCostPerImageUsd: { Auto: 0.05, "1K": 0.05, "2K": 0.08, "4K": 0.14, "8K": 0.28 },
    notesVi:
      "Sử dụng Interactions API (v1beta): hỗ trợ độ phân giải gốc tới 8K và PNG lossless (yêu cầu tài khoản Gemini trả phí).",
    notesEn:
      "Routed via Interactions API (v1beta): supports native resolution up to 8K and lossless PNG (paid Gemini tier required).",
  },
  "gemini-nano-banana-2.1": {
    id: "gemini-nano-banana-2.1",
    displayName: "Gemini Nano Banana 2.1",
    provider: "gemini",
    primaryApi: "interactions",
    apiVersion: "v1",
    supportsGenerateContent: true,
    supportsInteractions: true,
    supportsImageOutput: true,
    supportsStructuredJson: false,
    supportedAspectRatios: ["1:1", "9:16", "16:9", "4:3", "3:4", "3:2", "21:9"],
    supportedResolutions: ["Auto", "1K", "2K", "4K"],
    supports8K: false,
    maxReferenceImages: 14,
    maxHighFidelityRefs: 4,
    supportsMultiImageInSingleRequest: false,
    supportsPngOutput: false,
    estimatedCostPerImageUsd: { Auto: 0.03, "1K": 0.03, "2K": 0.05, "4K": 0.09, "8K": 0 },
    notesVi: "Sử dụng Interactions API (v1): tốc độ cao, tối đa 14 ảnh tham chiếu (4 nhân vật nhất quán) và độ phân giải 4K.",
    notesEn: "Routed via Interactions API (v1): high efficiency, up to 14 reference images (4 consistent characters) and 4K.",
  },
  "gemini-3.1-flash-lite-image": {
    id: "gemini-3.1-flash-lite-image",
    displayName: "Gemini 3.1 Flash Lite Image (Nano Banana 2 Lite)",
    provider: "gemini",
    primaryApi: "interactions",
    apiVersion: "v1",
    supportsGenerateContent: true,
    supportsInteractions: true,
    supportsImageOutput: true,
    supportsStructuredJson: false,
    supportedAspectRatios: ["1:1", "9:16", "16:9", "4:3", "3:4", "3:2", "21:9"],
    supportedResolutions: ["Auto", "1K", "2K"],
    supports8K: false,
    maxReferenceImages: 6,
    maxHighFidelityRefs: 3,
    supportsMultiImageInSingleRequest: false,
    supportsPngOutput: false,
    estimatedCostPerImageUsd: { Auto: 0.015, "1K": 0.015, "2K": 0.025, "4K": 0, "8K": 0 },
    notesVi: "Sử dụng Interactions API (v1): phác thảo cực nhanh, tiết kiệm chi phí, tối đa 2K.",
    notesEn: "Routed via Interactions API (v1): ultra-fast cost-efficient drafts, up to 2K.",
  },
  "kling-image-4.0": {
    id: "kling-image-4.0",
    displayName: "Kling Image 4.0 · Omni Multi-Ref 4K",
    provider: "kling",
    primaryApi: "generate_content",
    apiVersion: "v1",
    klingEndpointMode: "omni_image",
    klingModelName: "kling-4.0",
    supportsGenerateContent: false,
    supportsInteractions: false,
    supportsImageOutput: true,
    supportsStructuredJson: false,
    supportedAspectRatios: ["1:1", "9:16", "16:9", "4:3", "3:4", "3:2", "21:9"],
    supportedResolutions: ["Auto", "1K", "2K", "4K"],
    supports8K: false,
    maxReferenceImages: 10,
    maxHighFidelityRefs: 6,
    supportsMultiImageInSingleRequest: false,
    supportsPngOutput: true,
    estimatedCostPerImageUsd: { Auto: 0.035, "1K": 0.035, "2K": 0.055, "4K": 0.09, "8K": 0 },
    notesVi:
      "Kling AI Omni Image 4.0 qua KLING_API_KEY: kết hợp tới 10 ảnh tham chiếu (Khuôn mặt, Trang phục, Tư thế, Sản phẩm) với thẻ <<<image_N>>> và xuất tới 4K.",
    notesEn:
      "Kling AI Omni Image 4.0 via KLING_API_KEY: combines up to 10 reference images (Face, Outfit, Pose, Product) via <<<image_N>>> role tags up to 4K.",
  },
  "kling-v3-omni-image": {
    id: "kling-v3-omni-image",
    displayName: "Kling 3.0 Omni Image · Multi-Ref 4K",
    provider: "kling",
    primaryApi: "generate_content",
    apiVersion: "v1",
    klingEndpointMode: "omni_image",
    klingModelName: "kling-v3-omni",
    supportsGenerateContent: false,
    supportsInteractions: false,
    supportsImageOutput: true,
    supportsStructuredJson: false,
    supportedAspectRatios: ["1:1", "9:16", "16:9", "4:3", "3:4", "3:2", "21:9"],
    supportedResolutions: ["Auto", "1K", "2K", "4K"],
    supports8K: false,
    maxReferenceImages: 10,
    maxHighFidelityRefs: 5,
    supportsMultiImageInSingleRequest: false,
    supportsPngOutput: true,
    estimatedCostPerImageUsd: { Auto: 0.03, "1K": 0.03, "2K": 0.05, "4K": 0.08, "8K": 0 },
    notesVi:
      "Kling 3.0 Omni Image (/v1/images/omni-image): tương thích mọi khóa KLING_API_KEY (Bearer & AK:SK), hỗ trợ tối đa 10 ảnh tham chiếu và độ phân giải 4K.",
    notesEn:
      "Kling 3.0 Omni Image (/v1/images/omni-image): compatible with both Bearer & AK:SK Kling keys, up to 10 reference images and 4K output.",
  },
  "kling-v2-1": {
    id: "kling-v2-1",
    displayName: "Kling Image 2.1 · Fashion & Portrait 2K",
    provider: "kling",
    primaryApi: "generate_content",
    apiVersion: "v1",
    klingEndpointMode: "generations",
    klingModelName: "kling-v2-1",
    supportsGenerateContent: false,
    supportsInteractions: false,
    supportsImageOutput: true,
    supportsStructuredJson: false,
    supportedAspectRatios: ["1:1", "9:16", "16:9", "4:3", "3:4", "3:2", "21:9"],
    supportedResolutions: ["Auto", "1K", "2K"],
    supports8K: false,
    maxReferenceImages: 4,
    maxHighFidelityRefs: 4,
    supportsMultiImageInSingleRequest: false,
    supportsPngOutput: false,
    estimatedCostPerImageUsd: { Auto: 0.02, "1K": 0.02, "2K": 0.035, "4K": 0, "8K": 0 },
    notesVi:
      "Kling Image 2.1 (/v1/images/generations & multi-image2image): tối ưu chân dung người mẫu thời trang sắc nét tới 2K, hỗ trợ tới 4 ảnh chủ thể.",
    notesEn:
      "Kling Image 2.1 (/v1/images/generations & multi-image2image): crisp fashion editorial portraits up to 2K with up to 4 subject references.",
  },
  "kling-v1-5": {
    id: "kling-v1-5",
    displayName: "Kling Image 1.5 · Face Reference Lock",
    provider: "kling",
    primaryApi: "generate_content",
    apiVersion: "v1",
    klingEndpointMode: "generations",
    klingModelName: "kling-v1-5",
    supportsGenerateContent: false,
    supportsInteractions: false,
    supportsImageOutput: true,
    supportsStructuredJson: false,
    supportedAspectRatios: ["1:1", "9:16", "16:9", "4:3", "3:4", "3:2", "21:9"],
    supportedResolutions: ["Auto", "1K", "2K"],
    supports8K: false,
    maxReferenceImages: 1,
    maxHighFidelityRefs: 1,
    supportsMultiImageInSingleRequest: false,
    supportsPngOutput: false,
    estimatedCostPerImageUsd: { Auto: 0.015, "1K": 0.015, "2K": 0.025, "4K": 0, "8K": 0 },
    notesVi:
      "Kling Image 1.5 (/v1/images/generations): chuyên khóa nhận diện 1 ảnh khuôn mặt (image_reference=face) nhanh và tiết kiệm.",
    notesEn:
      "Kling Image 1.5 (/v1/images/generations): specialized single-face identity reference (image_reference=face), fast and economical.",
  },
};

export const TEXT_MODEL_CAPABILITIES: Record<string, TextModelCapability> = {
  "gemini-3.1-flash-lite": {
    id: "gemini-3.1-flash-lite",
    displayName: "Gemini 3.1 Flash-Lite",
    provider: "gemini",
    primaryApi: "interactions",
    apiVersion: "v1",
    supportsGenerateContent: true,
    supportsInteractions: true,
    supportsImageOutput: false,
    supportsStructuredJson: true,
  },
  "gemini-3.5-flash-lite": {
    id: "gemini-3.5-flash-lite",
    displayName: "Gemini 3.5 Flash-Lite",
    provider: "gemini",
    primaryApi: "interactions",
    apiVersion: "v1",
    supportsGenerateContent: true,
    supportsInteractions: true,
    supportsImageOutput: false,
    supportsStructuredJson: true,
  },
  "gemini-4-hydrogen": {
    id: "gemini-4-hydrogen",
    displayName: "Gemini 4 Hydrogen",
    provider: "gemini",
    primaryApi: "interactions",
    apiVersion: "v1",
    supportsGenerateContent: true,
    supportsInteractions: true,
    supportsImageOutput: false,
    supportsStructuredJson: true,
  },
  "gemini-4-neon": {
    id: "gemini-4-neon",
    displayName: "Gemini 4 Neon",
    provider: "gemini",
    primaryApi: "interactions",
    apiVersion: "v1",
    supportsGenerateContent: true,
    supportsInteractions: true,
    supportsImageOutput: false,
    supportsStructuredJson: true,
  },
  "gemini-4-carbon": {
    id: "gemini-4-carbon",
    displayName: "Gemini 4 Carbon",
    provider: "gemini",
    primaryApi: "interactions",
    apiVersion: "v1",
    supportsGenerateContent: true,
    supportsInteractions: true,
    supportsImageOutput: false,
    supportsStructuredJson: true,
  },
};

export interface ResolvedGeminiModelRouting {
  id: string;
  isKnownModel: boolean;
  primaryApi: GeminiApiSurface;
  apiVersion: "v1" | "v1beta";
  supportsGenerateContent: boolean;
  supportsInteractions: boolean;
  supportsImageOutput: boolean;
  supportsStructuredJson: boolean;
}

export function resolveGeminiModelRouting(modelId: string): ResolvedGeminiModelRouting {
  const cleanId = modelId.trim().replace(/^models\//, "");
  const imgCap = IMAGE_MODEL_CAPABILITIES[cleanId];
  if (imgCap) {
    return {
      id: cleanId,
      isKnownModel: true,
      primaryApi: imgCap.primaryApi,
      apiVersion: imgCap.apiVersion,
      supportsGenerateContent: imgCap.supportsGenerateContent,
      supportsInteractions: imgCap.supportsInteractions,
      supportsImageOutput: true,
      supportsStructuredJson: false,
    };
  }

  const txtCap = TEXT_MODEL_CAPABILITIES[cleanId];
  if (txtCap) {
    return {
      id: cleanId,
      isKnownModel: true,
      primaryApi: txtCap.primaryApi,
      apiVersion: txtCap.apiVersion,
      supportsGenerateContent: txtCap.supportsGenerateContent,
      supportsInteractions: txtCap.supportsInteractions,
      supportsImageOutput: false,
      supportsStructuredJson: txtCap.supportsStructuredJson,
    };
  }

  // Known Interactions-capable image model variants (e.g. gemini-3.1-flash-image)
  if (cleanId === "gemini-3.1-flash-image" || cleanId.startsWith("gemini-nano-banana-")) {
    const isV3 = cleanId.startsWith("gemini-nano-banana-3");
    return {
      id: cleanId,
      isKnownModel: false,
      primaryApi: "interactions",
      apiVersion: isV3 ? "v1beta" : "v1",
      supportsGenerateContent: !isV3,
      supportsInteractions: true,
      supportsImageOutput: true,
      supportsStructuredJson: false,
    };
  }

  // Other image models (e.g. gemini-3-pro-image-preview, gemini-2.5-flash-image) -> GenerateContent API on v1beta
  if (cleanId.includes("image") || cleanId.includes("banana") || cleanId.includes("imagen")) {
    return {
      id: cleanId,
      isKnownModel: false,
      primaryApi: "generate_content",
      apiVersion: "v1beta",
      supportsGenerateContent: true,
      supportsInteractions: false,
      supportsImageOutput: true,
      supportsStructuredJson: false,
    };
  }

  // Unknown text models: if Gemini 3.x / 4.x / Gemma 4 -> Interactions API; otherwise GenerateContent API
  const supportsInteractions = /^(gemini-(3\.[15678]|4-)|gemma-4-)/.test(cleanId);
  return {
    id: cleanId,
    isKnownModel: false,
    primaryApi: supportsInteractions ? "interactions" : "generate_content",
    apiVersion: supportsInteractions ? "v1" : "v1beta",
    supportsGenerateContent: true,
    supportsInteractions,
    supportsImageOutput: false,
    supportsStructuredJson: true,
  };
}

export type KlingApiProtocol = "modern" | "legacy_v1" | "effects";
export type VideoApiProtocol =
  | KlingApiProtocol
  | "gemini_interactions"
  | "veo_lro";

export interface VideoModelCapability {
  id: string;
  displayName: string;
  provider: VideoProviderKind;
  apiProtocol: VideoApiProtocol;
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
    supportedModes: ["image2video", "motion_control", "text2video", "effects"],
    supportedAspectRatios: ["9:16", "16:9", "1:1", "4:3", "3:4", "21:9"],
    firstFrameLocksAspectRatioOnI2V: true,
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
    notesVi: `Thế hệ mới nhất: render liền mạch tới 45 giây chỉ trong 1 pass (hoặc nối cảnh 60 giây), hỗ trợ 480p Draft & 1080p, First/Last Frame, âm thanh gốc & kết hợp ${getKlingEffectsCatalogStats().activeCount} mẫu hiệu ứng.`,
    notesEn: `Latest preview: up to 45s in a single native pass (or 60s multi-act sequence), 480p Draft & 1080p, First/Last Frame, native audio & ${getKlingEffectsCatalogStats().activeCount} effect templates.`,
  },
  "kling-4.0": {
    id: "kling-4.0",
    displayName: "Kling 4.0 (Native 30s · 4K HDR · Omni · Extended 60s)",
    provider: "kling",
    apiProtocol: "modern",
    modernSlug: "kling-4.0",
    legacyModelName: "kling-v3",
    supportedModes: ["image2video", "omni", "motion_control", "text2video", "effects"],
    supportedAspectRatios: ["9:16", "16:9", "1:1", "4:3", "3:4", "21:9"],
    firstFrameLocksAspectRatioOnI2V: true,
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
    notesVi: `Flagship Kling 4.0: 3–30 giây gốc/pass (mở rộng nối cảnh 60 giây), 720p/1080p/4K + 10-bit HDR, Multi-Keyframes (First/Middle/Last), Omni đa ảnh tham chiếu & ${getKlingEffectsCatalogStats().activeCount} mẫu hiệu ứng.`,
    notesEn: `Flagship Kling 4.0: 3–30s native per pass (up to 60s extended sequence), 720p/1080p/4K + 10-bit HDR, First/Middle/Last keyframes, Omni multi-reference & ${getKlingEffectsCatalogStats().activeCount} effect templates.`,
  },
  "kling-4.0-flash": {
    id: "kling-4.0-flash",
    displayName: "Kling 4.0 Flash (Fast Native 20s · Omni · Extended 60s)",
    provider: "kling",
    apiProtocol: "modern",
    modernSlug: "kling-4.0-flash",
    legacyModelName: "kling-v3",
    supportedModes: ["image2video", "omni", "motion_control", "text2video", "effects"],
    supportedAspectRatios: ["9:16", "16:9", "1:1", "4:3", "3:4", "21:9"],
    firstFrameLocksAspectRatioOnI2V: true,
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
    supportedModes: ["image2video", "motion_control", "text2video", "effects"],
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
    supportedModes: ["omni", "image2video", "motion_control", "text2video", "effects"],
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
    supportedModes: ["image2video", "motion_control", "text2video", "effects"],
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
    supportedModes: ["omni", "image2video", "motion_control", "effects"],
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
    supportedModes: ["image2video", "motion_control", "text2video", "effects"],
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
    supportedModes: ["image2video", "motion_control", "text2video", "effects"],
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
  "gemini-omni-1.2-flash": {
    id: "gemini-omni-1.2-flash",
    displayName: "Gemini Omni 1.2 Flash (Native 15s · 4K · Audio · Multi-Ref)",
    provider: "gemini",
    apiProtocol: "gemini_interactions",
    supportedModes: ["image2video", "omni", "motion_control", "text2video"],
    supportedAspectRatios: ["9:16", "16:9"],
    firstFrameLocksAspectRatioOnI2V: false,
    supportedResolutions: ["720p", "1080p", "4k"],
    supportedDurations: rangeInts(3, 15),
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
    allowedPayloadFields: ["model", "background", "store", "input", "response_format"],
    estimatedCostPerSecondUsd: { "480p": 0.03, "720p": 0.04, "1080p": 0.07, "4k": 0.14 },
    notesVi:
      "Model tạo video chủ lực chính thức cho GEMINI_API_KEY (Interactions v1beta unary + URI delivery): 3–15s/cảnh (nối cảnh tới 60s), tự sinh âm thanh gốc, First+Last Frame (3–10s), tới 6 ảnh tham chiếu. Khuyến nghị 720p (native nhanh nhất trên Vercel Free 60s; 1080p/4K thêm bước upscale).",
    notesEn:
      "Google's official active Gemini API video model (Interactions v1beta unary + URI delivery): 3–15s/pass (up to 60s Storyreel), native audio, First+Last frame (3–10s), up to 6 refs. 720p recommended for fastest native render within 60s serverless limits (1080p/4K adds upscaling).",
  },
  "veo-3.1-generate-001": {
    id: "veo-3.1-generate-001",
    displayName: "Google Veo 3.1 (Cinematic 8s/Act · 4K · Native Audio)",
    provider: "gemini",
    apiProtocol: "veo_lro",
    supportedModes: ["image2video", "omni", "text2video"],
    supportedAspectRatios: ["9:16", "16:9"],
    firstFrameLocksAspectRatioOnI2V: false,
    supportedResolutions: ["720p", "1080p", "4k"],
    supportedDurations: [4, 6, 8],
    minSinglePassDuration: 4,
    maxSinglePassDuration: 8,
    maxTotalDuration: 60,
    supportsNativeAudio: true,
    supportsMultiShot: false,
    supportsTailFrame: true,
    supportsMiddleFrames: false,
    supportsOmniRefs: true,
    supportsHdr: false,
    supportsCameraControl: true,
    supportsMultiVideoInSingleRequest: false,
    allowedPayloadFields: ["instances", "parameters"],
    estimatedCostPerSecondUsd: { "480p": 0.15, "720p": 0.2, "1080p": 0.4, "4k": 0.6 },
    notesVi:
      "Google Veo 3.1 (:predictLongRunning — 8s/cảnh ở 1080p/4K): Lưu ý Google đã chuyển khóa AI Studio tiêu chuẩn sang Gemini Omni 1.2 Flash; Veo 3.1 GA yêu cầu endpoint Gemini Enterprise / Vertex tương thích.",
    notesEn:
      "Google Veo 3.1 (:predictLongRunning — 8s/pass at 1080p/4K): Note that standard AI Studio keys now route video generation through Gemini Omni 1.2 Flash; GA Veo 3.1 requires a Gemini Enterprise / Vertex-compatible endpoint.",
  },
  "veo-3.1-fast-generate-001": {
    id: "veo-3.1-fast-generate-001",
    displayName: "Google Veo 3.1 Fast (Rapid 8s/Act · 4K · Native Audio)",
    provider: "gemini",
    apiProtocol: "veo_lro",
    supportedModes: ["image2video", "omni", "text2video"],
    supportedAspectRatios: ["9:16", "16:9"],
    firstFrameLocksAspectRatioOnI2V: false,
    supportedResolutions: ["720p", "1080p", "4k"],
    supportedDurations: [4, 6, 8],
    minSinglePassDuration: 4,
    maxSinglePassDuration: 8,
    maxTotalDuration: 60,
    supportsNativeAudio: true,
    supportsMultiShot: false,
    supportsTailFrame: true,
    supportsMiddleFrames: false,
    supportsOmniRefs: true,
    supportsHdr: false,
    supportsCameraControl: true,
    supportsMultiVideoInSingleRequest: false,
    allowedPayloadFields: ["instances", "parameters"],
    estimatedCostPerSecondUsd: { "480p": 0.1, "720p": 0.15, "1080p": 0.15, "4k": 0.35 },
    notesVi:
      "Google Veo 3.1 Fast (:predictLongRunning): bản render nhanh của Veo 3.1 (yêu cầu endpoint Gemini Enterprise / Vertex tương thích; dùng Gemini Omni 1.2 Flash cho khóa Google AI Studio tiêu chuẩn).",
    notesEn:
      "Google Veo 3.1 Fast (:predictLongRunning): rapid Veo 3.1 variant (requires Gemini Enterprise / Vertex-compatible endpoint; use Gemini Omni 1.2 Flash for standard Google AI Studio keys).",
  },
};

const KLING_IMAGE_MODEL_ALIASES: Record<string, string> = {
  "kling-4.0": "kling-image-4.0",
  "kling-image-o1": "kling-v3-omni-image",
  "kling-3.0-omni": "kling-v3-omni-image",
  "kling-v2": "kling-v2-1",
};

const GEMINI_VIDEO_MODEL_ALIASES: Record<string, string> = {
  "veo-3.1": "veo-3.1-generate-001",
  "veo-3.1-fast": "veo-3.1-fast-generate-001",
  "veo-3.1-generate-preview": "veo-3.1-generate-001",
  "veo-3.1-fast-generate-preview": "veo-3.1-fast-generate-001",
};

export function getImageModelCapability(modelId: string): ImageModelCapability {
  const cleanId = modelId.trim().replace(/^models\//, "");
  const aliased = KLING_IMAGE_MODEL_ALIASES[cleanId] ?? cleanId;
  const known = IMAGE_MODEL_CAPABILITIES[aliased];
  if (known) return known;

  if (cleanId.toLowerCase().startsWith("kling-")) {
    return {
      ...IMAGE_MODEL_CAPABILITIES["kling-image-4.0"],
      id: cleanId,
      displayName: cleanId,
      klingModelName: cleanId,
    };
  }

  const routing = resolveGeminiModelRouting(cleanId);
  return {
    ...IMAGE_MODEL_CAPABILITIES["gemini-3-pro-image"],
    id: cleanId,
    displayName: cleanId,
    primaryApi: routing.primaryApi,
    apiVersion: routing.apiVersion,
    supportsGenerateContent: routing.supportsGenerateContent,
    supportsInteractions: routing.supportsInteractions,
  };
}

export function getVideoModelCapability(modelId: string): VideoModelCapability {
  const cleanId = modelId.trim().replace(/^models\//, "");
  const aliased = GEMINI_VIDEO_MODEL_ALIASES[cleanId] ?? cleanId;
  if (VIDEO_MODEL_CAPABILITIES[aliased]) {
    return VIDEO_MODEL_CAPABILITIES[aliased];
  }
  if (cleanId.toLowerCase().startsWith("veo-")) {
    return {
      ...VIDEO_MODEL_CAPABILITIES["veo-3.1-generate-001"],
      id: cleanId,
      displayName: cleanId,
    };
  }
  if (cleanId.toLowerCase().startsWith("gemini-")) {
    return {
      ...VIDEO_MODEL_CAPABILITIES["gemini-omni-1.2-flash"],
      id: cleanId,
      displayName: cleanId,
    };
  }
  return {
    ...VIDEO_MODEL_CAPABILITIES["kling-4.0"],
    id: cleanId,
    displayName: cleanId,
  };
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
 * 5s/10s models (like Kling 2.6 / 2.5 Turbo) or 5s Effect sequences to exact achievable totals.
 */
export function clampTotalVideoDuration(
  requestedSeconds: number | undefined,
  modelId: string,
  mode?: VideoMode,
  effectScenesCount = 1
): number {
  const numeric =
    typeof requestedSeconds === "number" && Number.isFinite(requestedSeconds)
      ? Math.round(requestedSeconds)
      : 10;

  if (mode === "effects") {
    const minByEffects = Math.min(
      MAX_TOTAL_VIDEO_DURATION_SECONDS,
      Math.max(1, effectScenesCount) * KLING_EFFECT_CLIP_DURATION_SECONDS
    );
    const snappedFive =
      Math.round(
        Math.max(
          minByEffects,
          Math.min(MAX_TOTAL_VIDEO_DURATION_SECONDS, numeric)
        ) / KLING_EFFECT_CLIP_DURATION_SECONDS
      ) * KLING_EFFECT_CLIP_DURATION_SECONDS;
    return Math.min(
      MAX_TOTAL_VIDEO_DURATION_SECONDS,
      Math.max(KLING_EFFECT_CLIP_DURATION_SECONDS, snappedFive)
    );
  }

  if (mode === "motion_control") {
    const cap = getVideoModelCapability(modelId);
    const maxMotionDur = cap.provider === "gemini" ? 15 : 30;
    return Math.max(3, Math.min(maxMotionDur, numeric));
  }

  const cap = getVideoModelCapability(modelId);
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
  effectRepeatPass?: number;
  effectRepeatTotal?: number;
  promptSuffix: string;
  label: string;
}

export interface PlannedVideoSubtaskItem extends PlannedVideoSegment {
  variationIndex: number;
  itemIndex: number;
}

export interface VideoPlanCostEstimate {
  /** Null when the plan contains only Effect Templates (whose unit cost varies per template & Kling package) */
  estimatedCostUsd: number | null;
  modelGenerationCostUsd: number;
  modelGenerationSeconds: number;
  effectTaskCount: number;
  totalSubtasks: number;
  pricingKnown: boolean;
  hasUnpricedEffects: boolean;
}

export interface VerifiedVideoRenderPlan {
  segmentsPerVariation: PlannedVideoSegment[];
  itemPlans: PlannedVideoSubtaskItem[];
  plannedDurationPerVariationSeconds: number;
  totalSubtasks: number;
  outputCount: number;
  repeatsEffects: boolean;
  maxAllowedVariationsForSegments: number;
  cost: VideoPlanCostEstimate;
}

/**
 * Plans one or multiple coherent segments up to 60 seconds, optionally combining
 * Kling Video Effect Templates with Kling 4.0 / 4.5 / 3.0 / Omni generation acts.
 * Used identically on BOTH frontend preview and backend verified job planning.
 */
export function planVideoSequenceSegments(params: {
  model: string;
  mode: VideoMode;
  totalDurationSeconds: number;
  resolution?: VideoResolution;
  hasTailFrame?: boolean;
  effectScenes?: string[];
  combineEffectsWithModel?: boolean;
}): PlannedVideoSegment[] {
  const cap = getVideoModelCapability(params.model);
  const catalogStats = getKlingEffectsCatalogStats();
  const cleanEffects = (params.effectScenes ?? [])
    .map((s) => s.trim())
    .filter(Boolean)
    .slice(0, 12);

  const rawSegments: Array<Omit<PlannedVideoSegment, "segmentIndex" | "totalSegments">> = [];

  // 1. Pure Effects Mode: stack 1..12 Kling Effect Templates (each 5s, up to 60s total).
  // Respects totalDurationSeconds explicitly: e.g. 1 effect + 60s => 12 verified 5s tasks.
  if (params.mode === "effects" && cap.provider === "kling") {
    const scenes =
      cleanEffects.length > 0
        ? cleanEffects
        : [catalogStats.defaultRecommendedScene];
    const effectiveDuration = clampTotalVideoDuration(
      params.totalDurationSeconds,
      params.model,
      "effects",
      scenes.length
    );
    const targetCount = Math.min(
      12,
      Math.max(
        scenes.length,
        Math.round(effectiveDuration / KLING_EFFECT_CLIP_DURATION_SECONDS)
      )
    );
    const chosen =
      scenes.length >= targetCount
        ? scenes.slice(0, targetCount)
        : Array.from(
            { length: targetCount },
            (_, i) => scenes[i % scenes.length]
          );

    // Count how many times each scene repeats so labels explicitly disclose repetition
    const totalByScene = new Map<string, number>();
    for (const sc of chosen) {
      totalByScene.set(sc, (totalByScene.get(sc) ?? 0) + 1);
    }
    const seenByScene = new Map<string, number>();

    chosen.forEach((scene, idx) => {
      const tpl = getKlingEffectTemplate(scene);
      const passNum = (seenByScene.get(scene) ?? 0) + 1;
      seenByScene.set(scene, passNum);
      const passTotal = totalByScene.get(scene) ?? 1;
      const repeatNote =
        passTotal > 1 ? ` [Pass ${passNum}/${passTotal}]` : "";

      rawSegments.push({
        segmentKind: "effect_template",
        mode: "effects",
        durationSeconds: KLING_EFFECT_CLIP_DURATION_SECONDS,
        effectScene: scene,
        effectTitle: tpl?.title ?? scene,
        effectInputType: tpl?.inputType ?? "single",
        effectRepeatPass: passNum,
        effectRepeatTotal: passTotal,
        promptSuffix: "",
        label: `Effect #${idx + 1}/${chosen.length}: ${tpl?.title ?? scene}${repeatNote} (${KLING_EFFECT_CLIP_DURATION_SECONDS}s)`,
      });
    });

    return rawSegments.map((seg, idx) => ({
      ...seg,
      segmentIndex: idx,
      totalSegments: rawSegments.length,
    }));
  }

  // 1b. Motion Control Mode: 1 unified motion-transfer pass driven by the reference social video
  if (params.mode === "motion_control") {
    const maxMotionDur = cap.provider === "gemini" ? 15 : 30;
    const dur = Math.max(
      3,
      Math.min(maxMotionDur, Math.round(params.totalDurationSeconds || 10))
    );
    return [
      {
        segmentIndex: 0,
        totalSegments: 1,
        segmentKind: "model_generation",
        mode: "motion_control",
        durationSeconds: dur,
        promptSuffix: "",
        label: `Motion Control · ${cap.displayName.split("(")[0].trim()} (${dur}s)`,
      },
    ];
  }

  // 2. Optional Combined Effect Templates (Intro/Transition hooks) + Model/Omni Video Acts up to 60s
  let remainingDuration = clampTotalVideoDuration(
    params.totalDurationSeconds,
    params.model,
    params.mode
  );
  if (
    cap.provider === "kling" &&
    params.combineEffectsWithModel &&
    cleanEffects.length > 0
  ) {
    const maxEffectsAllowed = Math.min(
      cleanEffects.length,
      Math.max(
        1,
        Math.floor(
          (remainingDuration - cap.minSinglePassDuration) /
            KLING_EFFECT_CLIP_DURATION_SECONDS
        )
      )
    );
    const activeEffects =
      remainingDuration >=
      KLING_EFFECT_CLIP_DURATION_SECONDS + cap.minSinglePassDuration
        ? cleanEffects.slice(0, maxEffectsAllowed)
        : [];

    for (const scene of activeEffects) {
      const tpl = getKlingEffectTemplate(scene);
      rawSegments.push({
        segmentKind: "effect_template",
        mode: "effects",
        durationSeconds: KLING_EFFECT_CLIP_DURATION_SECONDS,
        effectScene: scene,
        effectTitle: tpl?.title ?? scene,
        effectInputType: tpl?.inputType ?? "single",
        promptSuffix: "",
        label: `Effect Hook: ${tpl?.title ?? scene} (${KLING_EFFECT_CLIP_DURATION_SECONDS}s)`,
      });
      remainingDuration -= KLING_EFFECT_CLIP_DURATION_SECONDS;
    }
  }

  // 3. Split remainingDuration (up to 60s) into native single-pass durations supported by the chosen model
  const effectiveGenMode: VideoMode = cap.supportedModes.includes(params.mode)
    ? params.mode
    : cap.supportedModes[0];

  const veoRequires8sPerPass =
    cap.apiProtocol === "veo_lro" &&
    (params.resolution === "1080p" ||
      params.resolution === "4k" ||
      effectiveGenMode === "omni");

  const actDurations: number[] = [];
  if (veoRequires8sPerPass) {
    // Google Veo 3.1 API enforces durationSeconds = 8 whenever resolution is 1080p/4K or referenceImages are attached
    const veoActCount = Math.min(
      Math.floor((cap.maxTotalDuration || MAX_TOTAL_VIDEO_DURATION_SECONDS) / 8),
      Math.max(1, Math.round(remainingDuration / 8))
    );
    for (let i = 0; i < veoActCount; i += 1) {
      actDurations.push(8);
    }
  } else {
    // Gemini Omni 1.2 Flash supports 3-10s per pass when both First + Last frames are attached (3-15s otherwise)
    const maxPass =
      cap.apiProtocol === "gemini_interactions" && params.hasTailFrame
        ? Math.min(cap.maxSinglePassDuration, 10)
        : cap.maxSinglePassDuration;
    const actCount = Math.max(1, Math.ceil(remainingDuration / maxPass));

    let left = remainingDuration;
    for (let i = 0; i < actCount; i += 1) {
      const slotsLeft = actCount - i;
      const target = Math.min(maxPass, Math.round(left / slotsLeft));
      const snapped = Math.min(
        maxPass,
        clampToSupportedVideoDuration(target, params.model)
      );
      actDurations.push(snapped);
      left = Math.max(cap.minSinglePassDuration, left - snapped);
    }
  }

  actDurations.forEach((dur, actIdx) => {
    const totalActs = actDurations.length;
    let promptSuffix = "";
    if (totalActs > 1) {
      if (actIdx === 0) {
        promptSuffix =
          "[Narrative Act 1 — Opening Establish & Visual Hook: smooth continuous motion, establish model presence, outfit drape, and product reveal with natural momentum leading into the next scene.]";
      } else if (actIdx === totalActs - 1) {
        promptSuffix = `[Narrative Act ${actIdx + 1}/${totalActs} — Hero Product Close-Up & Confident Commercial Finale: maintain consistent lighting, character identity, and outfit; end on a poised, memorable hero pose.]`;
      } else {
        promptSuffix = `[Narrative Act ${actIdx + 1}/${totalActs} — Dynamic Mid-Sequence Progression: maintain consistent model identity, outfit, and lighting with fluid editorial camera movement.]`;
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

export function estimateVideoPlanCost(params: {
  model: string;
  resolution: VideoResolution;
  itemPlans: Array<{
    segmentKind: "effect_template" | "model_generation";
    durationSeconds: number;
  }>;
}): VideoPlanCostEstimate {
  const cap = getVideoModelCapability(params.model);
  const perSec =
    cap.estimatedCostPerSecondUsd[params.resolution] ||
    cap.estimatedCostPerSecondUsd["1080p"] ||
    cap.estimatedCostPerSecondUsd["720p"] ||
    0.05;

  let modelGenerationSeconds = 0;
  let effectTaskCount = 0;
  for (const item of params.itemPlans) {
    if (item.segmentKind === "effect_template") {
      effectTaskCount += 1;
    } else {
      modelGenerationSeconds += item.durationSeconds;
    }
  }

  const modelGenerationCostUsd = Number(
    (perSec * modelGenerationSeconds).toFixed(4)
  );
  const hasUnpricedEffects = effectTaskCount > 0;
  const pricingKnown = !hasUnpricedEffects;
  const estimatedCostUsd =
    modelGenerationSeconds > 0 ? modelGenerationCostUsd : null;

  return {
    estimatedCostUsd,
    modelGenerationCostUsd,
    modelGenerationSeconds,
    effectTaskCount,
    totalSubtasks: params.itemPlans.length,
    pricingKnown,
    hasUnpricedEffects,
  };
}

/**
 * Builds an authoritative, non-truncated execution plan across `outputCount` variations.
 * Never silently truncates tasks; callers validate `totalSubtasks <= maxSubtasksPerJob`.
 */
export function buildVerifiedVideoRenderPlan(params: {
  model: string;
  mode: VideoMode;
  resolution: VideoResolution;
  totalDurationSeconds: number;
  outputCount: number;
  hasTailFrame?: boolean;
  effectScenes?: string[];
  combineEffectsWithModel?: boolean;
  maxSubtasksPerJob?: number;
}): VerifiedVideoRenderPlan {
  const maxSubtasks = params.maxSubtasksPerJob ?? MAX_VIDEO_SUBTASKS_PER_JOB;
  const safeCount = Math.max(1, Math.round(params.outputCount));
  const segmentsPerVariation = planVideoSequenceSegments({
    model: params.model,
    mode: params.mode,
    resolution: params.resolution,
    hasTailFrame: params.hasTailFrame,
    totalDurationSeconds: params.totalDurationSeconds,
    effectScenes: params.effectScenes,
    combineEffectsWithModel:
      params.mode !== "effects" && Boolean(params.combineEffectsWithModel),
  });

  const itemPlans: PlannedVideoSubtaskItem[] = [];
  for (let v = 0; v < safeCount; v += 1) {
    for (const seg of segmentsPerVariation) {
      const varPrefix = safeCount > 1 ? `Var #${v + 1} · ` : "";
      itemPlans.push({
        ...seg,
        label: `${varPrefix}${seg.label}`,
        variationIndex: v,
        itemIndex: itemPlans.length,
      });
    }
  }

  const plannedDurationPerVariationSeconds = segmentsPerVariation.reduce(
    (sum, s) => sum + s.durationSeconds,
    0
  );
  const repeatsEffects = segmentsPerVariation.some(
    (s) => (s.effectRepeatTotal ?? 1) > 1
  );
  const maxAllowedVariationsForSegments = Math.max(
    1,
    Math.floor(maxSubtasks / Math.max(1, segmentsPerVariation.length))
  );
  const cost = estimateVideoPlanCost({
    model: params.model,
    resolution: params.resolution,
    itemPlans,
  });

  return {
    segmentsPerVariation,
    itemPlans,
    plannedDurationPerVariationSeconds,
    totalSubtasks: itemPlans.length,
    outputCount: safeCount,
    repeatsEffects,
    maxAllowedVariationsForSegments,
    cost,
  };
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

  if (cap.provider === "gemini") {
    const routing = resolveGeminiModelRouting(params.model);
    if (!routing.supportsImageOutput) {
      errors.push(
        `Model ${params.model} is a text-only model and does not support image generation.`
      );
    }
  }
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
  maxSubtasksLimit?: number;
  nativeAudio?: boolean;
  multiShot?: boolean;
  hasTailFrame?: boolean;
  firstFrameAspectRatio?: string | null;
  effectScenes?: string[];
  combineEffectsWithModel?: boolean;
  hasSecondImage?: boolean;
  allowSelfPairDualEffect?: boolean;
  hasMotionVideo?: boolean;
  characterOrientation?: "video" | "image";
}): { ok: boolean; errors: string[]; warnings: string[]; plan: VerifiedVideoRenderPlan } {
  const cap = getVideoModelCapability(params.model);
  const maxSubtasksLimit = params.maxSubtasksLimit ?? MAX_VIDEO_SUBTASKS_PER_JOB;
  const errors: string[] = [];
  const warnings: string[] = [];

  const plan = buildVerifiedVideoRenderPlan({
    model: params.model,
    mode: params.mode,
    resolution: params.resolution,
    totalDurationSeconds: params.durationSeconds,
    outputCount: params.outputCount,
    hasTailFrame: params.hasTailFrame,
    effectScenes: params.effectScenes,
    combineEffectsWithModel: params.combineEffectsWithModel,
    maxSubtasksPerJob: maxSubtasksLimit,
  });

  if (cap.provider !== "kling" && params.mode === "effects") {
    errors.push(
      `Kling Effect Templates are only supported by Kling AI models (${cap.id} uses Google Gemini / Veo). Switch mode to Image-to-Video, Multi-Ref, or Text-to-Video.`
    );
  }
  if (cap.provider !== "kling" && params.combineEffectsWithModel) {
    warnings.push(
      `Kling Effect Template intro hooks are ignored for ${cap.id} (Google Gemini / Veo).`
    );
  }

  if (params.outputCount < 1 || params.outputCount > params.maxVideoCountLimit) {
    errors.push(`Video count must be between 1 and ${params.maxVideoCountLimit}`);
  }

  if (plan.totalSubtasks > maxSubtasksLimit) {
    errors.push(
      `Requested batch requires ${plan.totalSubtasks} Kling sub-tasks (${plan.segmentsPerVariation.length} segments × ${params.outputCount} variations), exceeding the safety limit of ${maxSubtasksLimit} sub-tasks per job. Reduce variations to <= ${plan.maxAllowedVariationsForSegments} or choose a shorter duration / longer single-pass model.`
    );
  }

  const activeEffectsToCheck =
    params.mode === "effects" || params.combineEffectsWithModel
      ? (params.effectScenes ?? []).map((s) => s.trim()).filter(Boolean)
      : [];

  if (params.mode === "effects" && activeEffectsToCheck.length === 0) {
    errors.push("Select at least one Kling Effect Template (effect_scene).");
  }

  for (const scene of activeEffectsToCheck) {
    const tpl = getKlingEffectTemplate(scene);
    if (!tpl) {
      errors.push(`Unknown Kling effect_scene template: "${scene}".`);
    } else if (!tpl.isActive || tpl.deprecated) {
      errors.push(
        `Kling Effect Template "${tpl.title}" (${tpl.scene}) is deprecated and no longer active.`
      );
    } else {
      if (tpl.verificationStatus === "showcase_unverified") {
        warnings.push(
          `Template "${tpl.title}" (${tpl.scene}) is a newly listed Effects Center showcase scene not yet present in the formal /v1/videos/effects enum; if rejected by Kling API, sibling clips in the batch will still proceed.`
        );
      }
      if (tpl.inputType === "dual" && !params.hasSecondImage) {
        if (!params.allowSelfPairDualEffect) {
          errors.push(
            `Dual-image template "${tpl.title}" (${tpl.scene}) requires a Second Portrait Image (or enable explicit self-pairing).`
          );
        } else {
          warnings.push(
            `Dual-image template "${tpl.title}" (${tpl.scene}) expects 2 portraits; self-pairing is enabled so First Frame will be sent in both slots.`
          );
        }
      }
    }
  }

  if (plan.repeatsEffects) {
    warnings.push(
      `To reach ${plan.plannedDurationPerVariationSeconds}s with ${activeEffectsToCheck.length} selected effect(s), the plan schedules ${plan.segmentsPerVariation.length} sequential 5s effect tasks.`
    );
  }

  if (params.mode === "effects") {
    if (
      params.durationSeconds < KLING_EFFECT_CLIP_DURATION_SECONDS ||
      params.durationSeconds > MAX_TOTAL_VIDEO_DURATION_SECONDS
    ) {
      errors.push(
        `Effects duration ${params.durationSeconds}s is outside supported bounds (${KLING_EFFECT_CLIP_DURATION_SECONDS}s–${MAX_TOTAL_VIDEO_DURATION_SECONDS}s).`
      );
    }
    return { ok: errors.length === 0, errors, warnings, plan };
  }

  if (!cap.supportedModes.includes(params.mode)) {
    errors.push(
      params.mode === "motion_control"
        ? `Motion Control (tạo chuyển động theo video mẫu) không hỗ trợ trên model '${cap.id}'. Hãy chọn Kling 4.0 / 3.0 hoặc Gemini Omni 1.2 Flash.`
        : `Mode ${params.mode} is not supported by ${cap.id}`
    );
  }
  if (params.mode === "motion_control") {
    if (params.hasMotionVideo === false) {
      errors.push(
        "Chế độ Tạo chuyển động theo Video mẫu (Motion Control) yêu cầu chọn 1 video mẫu từ thư viện TikTok/Facebook/Instagram hoặc nhập link video mẫu."
      );
    }
    if (
      cap.provider === "kling" &&
      params.characterOrientation === "image" &&
      params.durationSeconds > 10
    ) {
      warnings.push(
        "Kling Motion Control với hướng nhân vật 'Theo ảnh tham chiếu (image)' giới hạn tối đa 10 giây (chọn 'Theo video mẫu (video)' để hỗ trợ tới 30 giây)."
      );
    }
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
    cap.apiProtocol === "veo_lro" &&
    (params.resolution === "1080p" ||
      params.resolution === "4k" ||
      params.mode === "omni") &&
    params.durationSeconds !== plan.plannedDurationPerVariationSeconds
  ) {
    warnings.push(
      `Google Veo 3.1 requires 8-second passes at ${params.resolution} / Multi-Ref; adjusted total duration from ${params.durationSeconds}s to ${plan.plannedDurationPerVariationSeconds}s (${plan.segmentsPerVariation.length} × 8s).`
    );
  }

  if (
    params.durationSeconds < cap.minSinglePassDuration ||
    params.durationSeconds > cap.maxTotalDuration
  ) {
    errors.push(
      `Duration ${params.durationSeconds}s is outside supported bounds (${cap.minSinglePassDuration}s–${cap.maxTotalDuration}s) for ${cap.id}`
    );
  } else if (plan.segmentsPerVariation.length > 1) {
    const providerLabel = cap.provider === "gemini" ? "Gemini/Veo" : "Kling";
    warnings.push(
      `Planned ${plan.plannedDurationPerVariationSeconds}s as ${plan.segmentsPerVariation.length} separate ${providerLabel} tasks (${plan.segmentsPerVariation.map((s) => `${s.durationSeconds}s`).join(" + ")}). Note: separate API tasks share references/keyframes, so transitions between acts are cut/keyframe transitions rather than a single continuous camera take.`
    );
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

  return { ok: errors.length === 0, errors, warnings, plan };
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
  count: number,
  mode: VideoMode = "image2video"
): number {
  if (mode === "effects") {
    return 0;
  }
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
    textModels: Object.values(TEXT_MODEL_CAPABILITIES),
    videoModels: Object.values(VIDEO_MODEL_CAPABILITIES),
    effectsCatalog: getKlingEffectsCatalogStats(),
  };
}
