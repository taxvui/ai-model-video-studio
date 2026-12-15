import type {
  VideoAspectRatio,
  VideoDuration,
  VideoMode,
  VideoResolution,
} from "@/lib/capabilities/matrix";
import type { ProviderHealthResult } from "@/lib/providers/image/types";

export interface SubmitVideoTaskRequest {
  model: string;
  mode: VideoMode;
  prompt: string;
  negativePrompt?: string;
  firstFrameUrl?: string;
  lastFrameUrl?: string;
  aspectRatio: VideoAspectRatio;
  resolution: VideoResolution;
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
