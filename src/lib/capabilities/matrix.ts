export type ImageAspectRatio = "1:1" | "9:16" | "16:9" | "4:3" | "3:4" | "3:2" | "21:9";
export type ImageResolution = "Auto" | "1K" | "2K" | "4K" | "8K";

export type VideoAspectRatio = "9:16" | "16:9" | "1:1" | "4:3" | "3:4" | "21:9";
export type VideoResolution = "720p" | "1080p" | "4k";
export type VideoDuration = 3 | 4 | 5 | 6 | 7 | 8 | 9 | 10 | 11 | 12 | 13 | 14 | 15;
export type VideoMode = "image2video" | "text2video";

export const KLING_EXTENDED_DURATIONS: VideoDuration[] = [
  3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15,
];
export const KLING_STANDARD_DURATIONS: VideoDuration[] = [5, 10];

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

export interface VideoModelCapability {
  id: string;
  displayName: string;
  provider: "kling";
  supportedModes: VideoMode[];
  supportedAspectRatios: VideoAspectRatio[];
  firstFrameLocksAspectRatioOnI2V: boolean;
  supportedResolutions: VideoResolution[];
  supportedDurations: VideoDuration[];
  supportsNativeAudio: boolean;
  supportsMultiShot: boolean;
  supportsTailFrame: boolean;
  supportsCameraControl: boolean;
  supportsMultiVideoInSingleRequest: boolean;
  allowedPayloadFields: string[];
  estimatedCostPerSecondUsd: Record<VideoResolution, number>;
  notesVi: string;
  notesEn: string;
}

export const VIDEO_MODEL_CAPABILITIES: Record<string, VideoModelCapability> = {
  "kling-4.0": {
    id: "kling-4.0",
    displayName: "Kling 4.0 / v3 Pro (Singapore REST)",
    provider: "kling",
    supportedModes: ["image2video", "text2video"],
    supportedAspectRatios: ["9:16", "16:9", "1:1"],
    firstFrameLocksAspectRatioOnI2V: true,
    supportedResolutions: ["720p", "1080p"],
    supportedDurations: KLING_EXTENDED_DURATIONS,
    supportsNativeAudio: true,
    supportsMultiShot: true,
    supportsTailFrame: true,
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
      "sound",
      "multi_shot",
      "shot_type",
      "camera_control",
      "cfg_scale",
      "callback_url",
    ],
    estimatedCostPerSecondUsd: { "720p": 0.05, "1080p": 0.08, "4k": 0.16 },
    notesVi:
      "Hỗ trợ Image-to-Video & Text-to-Video, thời lượng tùy chỉnh 3–15 giây (giới hạn Kling REST API v1), 720p/1080p, Native Audio, Multi-shot và Last Frame.",
    notesEn:
      "Supports Image-to-Video & Text-to-Video, custom 3–15s durations (Kling REST API v1 limit), 720p/1080p, Native Audio, Multi-shot, and Last Frame.",
  },
  "kling-v3": {
    id: "kling-v3",
    displayName: "Kling v3",
    provider: "kling",
    supportedModes: ["image2video", "text2video"],
    supportedAspectRatios: ["9:16", "16:9", "1:1"],
    firstFrameLocksAspectRatioOnI2V: true,
    supportedResolutions: ["720p", "1080p"],
    supportedDurations: KLING_EXTENDED_DURATIONS,
    supportsNativeAudio: true,
    supportsMultiShot: true,
    supportsTailFrame: true,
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
      "sound",
      "multi_shot",
      "shot_type",
      "camera_control",
      "cfg_scale",
      "callback_url",
    ],
    estimatedCostPerSecondUsd: { "720p": 0.04, "1080p": 0.07, "4k": 0 },
    notesVi:
      "Image-to-Video giữ tỷ lệ theo ảnh First Frame. Hỗ trợ 720p/1080p, 5–15s, âm thanh gốc và Multi-shot.",
    notesEn:
      "Image-to-Video follows first-frame ratio. Supports 720p/1080p, 5–15s, native audio, and multi-shot.",
  },
  "kling-v2.6-pro": {
    id: "kling-v2.6-pro",
    displayName: "Kling v2.6 Pro",
    provider: "kling",
    supportedModes: ["image2video", "text2video"],
    supportedAspectRatios: ["9:16", "16:9", "1:1"],
    firstFrameLocksAspectRatioOnI2V: true,
    supportedResolutions: ["720p", "1080p"],
    supportedDurations: [5, 10],
    supportsNativeAudio: false,
    supportsMultiShot: false,
    supportsTailFrame: true,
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
    estimatedCostPerSecondUsd: { "720p": 0.035, "1080p": 0.06, "4k": 0 },
    notesVi:
      "Image-to-Video theo tỷ lệ First Frame (không hỗ trợ 4K, 15s+, audio gốc hoặc multi-shot; khuyến nghị Smart Crop/Pad trước khi gửi).",
    notesEn:
      "Image-to-Video locks to first-frame ratio (no 4K, 15s+, native audio, or multi-shot; use Smart Crop/Pad before submitting).",
  },
  "kling-v2.6-std": {
    id: "kling-v2.6-std",
    displayName: "Kling v2.6 Standard",
    provider: "kling",
    supportedModes: ["image2video", "text2video"],
    supportedAspectRatios: ["9:16", "16:9", "1:1"],
    firstFrameLocksAspectRatioOnI2V: true,
    supportedResolutions: ["720p"],
    supportedDurations: [5, 10],
    supportsNativeAudio: false,
    supportsMultiShot: false,
    supportsTailFrame: false,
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
    estimatedCostPerSecondUsd: { "720p": 0.02, "1080p": 0, "4k": 0 },
    notesVi: "Bản tiêu chuẩn tiết kiệm (720p, 5–10s, tuân theo tỷ lệ ảnh First Frame).",
    notesEn: "Cost-effective standard model (720p, 5–10s, follows first-frame aspect ratio).",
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

export function clampToSupportedVideoDuration(
  requestedSeconds: number | undefined,
  modelId: string
): VideoDuration {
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
}): { ok: boolean; errors: string[]; warnings: string[] } {
  const cap = getVideoModelCapability(params.model);
  const errors: string[] = [];
  const warnings: string[] = [];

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
  if (!cap.supportedDurations.includes(params.durationSeconds)) {
    errors.push(
      `Duration ${params.durationSeconds}s is not supported by ${cap.id} (supported: ${cap.supportedDurations.join("s, ")}s)`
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
  const unit = cap.estimatedCostPerImageUsd[resolution] || cap.estimatedCostPerImageUsd["Auto"] || 0.04;
  return Number((unit * count).toFixed(4));
}

export function estimateVideoJobCostUsd(
  model: string,
  resolution: VideoResolution,
  durationSeconds: number,
  count: number
): number {
  const cap = getVideoModelCapability(model);
  const perSec = cap.estimatedCostPerSecondUsd[resolution] || cap.estimatedCostPerSecondUsd["720p"] || 0.05;
  return Number((perSec * durationSeconds * count).toFixed(4));
}

export function listAllCapabilities() {
  return {
    aspectRatios: Object.values(ASPECT_RATIO_SPECS),
    imageModels: Object.values(IMAGE_MODEL_CAPABILITIES),
    videoModels: Object.values(VIDEO_MODEL_CAPABILITIES),
  };
}
