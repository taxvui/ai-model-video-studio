import type {
  VideoAspectRatio,
  VideoDuration,
  VideoMode,
  VideoResolution,
} from "@/lib/capabilities/matrix";
import type { ProviderHealthResult } from "@/lib/providers/image/types";

export interface OmniReferenceImageInput {
  url: string;
  id?: string;
  roleLabel?: string;
}

export interface SubmitVideoTaskRequest {
  model: string;
  mode: VideoMode;
  prompt: string;
  negativePrompt?: string;
  firstFrameUrl?: string;
  middleFrameUrls?: string[];
  lastFrameUrl?: string;
  referImageUrls?: OmniReferenceImageInput[];
  /** For Kling Video Effects (POST /v1/videos/effects) */
  effectScene?: string;
  /** Second portrait/image for Dual-Image composite effect templates */
  secondImageUrl?: string;
  /** Explicit opt-in to mirror firstFrameUrl into both slots of a dual-image effect when secondImageUrl is omitted */
  allowSelfPairDualEffect?: boolean;
  /** Driving reference motion video URL for mode === "motion_control" */
  motionVideoUrl?: string;
  /** Upstream platform hint ("tiktok" | "facebook" | "instagram") for Referer headers when fetching in memory */
  motionVideoPlatform?: "tiktok" | "facebook" | "instagram";
  /** Spatial orientation alignment in Motion Control: "video" (up to 30s, default) or "image" (up to 10s) */
  characterOrientation?: "video" | "image";
  /** Whether to retain original sound from the reference motion video (default true) */
  keepOriginalSound?: boolean;
  aspectRatio: VideoAspectRatio;
  resolution: VideoResolution;
  dynamicRange?: "sdr" | "hdr";
  durationSeconds: VideoDuration;
  nativeAudio?: boolean;
  multiShot?: boolean;
  cameraControl?: string;
  motionSpeed?: "slow" | "normal" | "dynamic";
  qualityMode?: "std" | "pro";
  cfgScale?: number;
  callbackUrl?: string;
}

export interface SubmitVideoTaskResult {
  taskId: string;
  rawStatus: string;
}

export type NormalizedProviderVideoStatus =
  | "queued"
  | "processing"
  | "completed"
  | "failed";

export interface QueryVideoTaskResult {
  taskId: string;
  status: NormalizedProviderVideoStatus;
  rawStatus: string;
  videoUrl?: string;
  providerVideoId?: string;
  durationSeconds?: number;
  errorMessage?: string;
  actualCostUsd?: number;
}

export interface VideoProvider {
  readonly name: string;
  submitVideoTask(req: SubmitVideoTaskRequest): Promise<SubmitVideoTaskResult>;
  queryVideoTask(mode: VideoMode, taskId: string): Promise<QueryVideoTaskResult>;
  parseWebhookPayload(body: unknown): QueryVideoTaskResult | null;
  testConnection(): Promise<ProviderHealthResult>;
}
