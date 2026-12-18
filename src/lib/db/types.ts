export type UserRole = "admin" | "creator";

export interface UserRecord {
  id: string;
  email: string;
  name: string;
  role: UserRole;
  passwordHash: string;
  createdAt: string;
  updatedAt: string;
}

export interface SessionRecord {
  id: string;
  userId: string;
  expiresAt: string;
  createdAt: string;
}

export type AtlasKind = "face" | "model" | "outfit" | "pose";
export type AtlasMirrorStatus = "remote_only" | "mirrored" | "missing_upstream" | "error";

export interface AtlasAngleVariant {
  angle: string;
  thumb: string;
  full: string;
}

export interface AtlasAssetRecord {
  id: string;
  atlasKind: AtlasKind;
  externalCode: string;
  title: string;
  subtitle: string;
  category: string;
  subCategory: string;
  genderPresentation: string;
  hairKey: string;
  hairStyle: string;
  colorKey: string;
  materialKey: string;
  seasonKey: string;
  styleTags: string[];
  poseAction: string;
  angles: AtlasAngleVariant[];
  names: Record<string, string>;
  width: number | null;
  height: number | null;
  expectedBytes: number | null;
  remoteThumbUrl: string | null;
  remoteFullUrl: string | null;
  storageThumbKey: string | null;
  storageFullKey: string | null;
  mirrorStatus: AtlasMirrorStatus;
  sourceName: string;
  license: string;
  sourceUrl: string;
  rawMetadata: Record<string, unknown>;
  createdAt: string;
}

export type UserAssetKind =
  | "face"
  | "model"
  | "outfit"
  | "accessory"
  | "pose"
  | "product"
  | "generated_image"
  | "generated_video"
  | "cropped_frame";

export interface UserAssetRecord {
  id: string;
  userId: string;
  assetKind: UserAssetKind;
  label: string;
  mimeType: string;
  storageKey: string;
  width: number | null;
  height: number | null;
  sizeBytes: number;
  sha256: string | null;
  metadata: Record<string, unknown>;
  createdAt: string;
}

export interface ProductRecord {
  id: string;
  userId: string;
  name: string;
  brandName: string;
  description: string;
  highlights: string[];
  exactColors: string;
  exactMaterials: string;
  brandColors: string[];
  preservePackaging: boolean;
  preserveLogoText: boolean;
  referenceAssetIds: string[];
  createdAt: string;
  updatedAt: string;
}

export interface CharacterAttributeLocks {
  face: boolean;
  hair: boolean;
  outfit: boolean;
  style: boolean;
}

export interface CharacterProfileRecord {
  id: string;
  userId: string;
  characterCode: string;
  name: string;
  primaryFaceRef: string;
  fullBodyRef: string | null;
  identityDescription: string;
  hairStyle: string;
  hairColor: string;
  distinguishingFeatures: string;
  defaultOutfitRef: string | null;
  stylePreset: string;
  attributeLocks: CharacterAttributeLocks;
  referenceRefs: string[];
  approvedOutputAssetIds: string[];
  useApprovedOutputsAsRef: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface StoryboardScene {
  sceneNumber: number;
  durationSeconds: number;
  visualDescription: string;
  cameraMovement: string;
  action: string;
  audioCue: string;
}

export interface VideoIdeaRecord {
  id: string;
  userId: string;
  sourceJobId: string | null;
  sourceAssetId: string | null;
  characterId: string | null;
  productId: string | null;
  category: string;
  title: string;
  goal: string;
  targetAudience: string;
  sceneSetting: string;
  modelAction: string;
  productInteraction: string;
  cameraAngle: string;
  cameraMovement: string;
  lighting: string;
  durationSeconds: number;
  recommendedAspectRatio: string;
  promptVi: string;
  promptEn: string;
  negativePrompt: string;
  firstFrameSuggestion: string;
  lastFrameSuggestion: string;
  voiceoverScript: string;
  cta: string;
  storyboard: StoryboardScene[];
  stitchingGuide: string;
  isSaved: boolean;
  createdAt: string;
}

export interface CollectionRecord {
  id: string;
  userId: string;
  name: string;
  description: string;
  createdAt: string;
}

export interface CollectionItemRecord {
  id: string;
  collectionId: string;
  userId: string;
  itemType: "asset" | "idea" | "job";
  itemId: string;
  createdAt: string;
}

export type JobType = "image" | "image_series" | "video_i2v" | "video_t2v";
export type JobStatus =
  | "queued"
  | "validating"
  | "submitting"
  | "processing"
  | "downloading"
  | "completed"
  | "failed"
  | "cancelled";

export interface GenerationJobRecord {
  id: string;
  userId: string;
  jobType: JobType;
  provider: string;
  model: string;
  idempotencyKey: string | null;
  structuredPrompt: Record<string, unknown>;
  promptText: string;
  negativePrompt: string;
  referenceAssets: Array<Record<string, unknown>>;
  options: Record<string, unknown>;
  aspectRatio: string;
  requestedResolution: string;
  actualResolution: string | null;
  outputCount: number;
  status: JobStatus;
  progressPct: number;
  providerTaskIds: string[];
  estimatedCostUsd: number | null;
  actualCostUsd: number | null;
  errorCode: string | null;
  errorMessage: string | null;
  errorDetail: Record<string, unknown> | null;
  retryCount: number;
  nextPollAt: string | null;
  createdAt: string;
  updatedAt: string;
  completedAt: string | null;
}

export interface GenerationJobItemRecord {
  id: string;
  jobId: string;
  userId: string;
  itemIndex: number;
  providerTaskId: string | null;
  status: JobStatus;
  outputAssetId: string | null;
  mimeType: string | null;
  actualWidth: number | null;
  actualHeight: number | null;
  durationSeconds: number | null;
  providerResultUrl: string | null;
  errorMessage: string | null;
  createdAt: string;
  updatedAt: string;
}

export type SocialPlatform = "tiktok" | "facebook" | "instagram";

export interface SocialVideoRecord {
  id: string;
  userId: string;
  platform: SocialPlatform;
  externalCode: string;
  title: string;
  authorHandle: string;
  sourcePostUrl: string;
  remoteVideoUrl: string;
  remoteThumbUrl: string | null;
  mimeType: string;
  width: number | null;
  height: number | null;
  durationSeconds: number | null;
  tags: string[];
  rawMetadata: Record<string, unknown>;
  createdAt: string;
}

export interface SocialVideoQueryFilter {
  userId?: string;
  platform?: SocialPlatform;
  search?: string;
  page?: number;
  pageSize?: number;
}

export interface AtlasQueryFilter {
  kind?: AtlasKind;
  sourceName?: string;
  search?: string;
  category?: string;
  hairKey?: string;
  colorKey?: string;
  materialKey?: string;
  seasonKey?: string;
  poseAction?: string;
  genderPresentation?: string;
  mirrorStatus?: AtlasMirrorStatus;
  page?: number;
  pageSize?: number;
}

export interface JobsQueryFilter {
  userId?: string;
  jobType?: JobType;
  model?: string;
  status?: JobStatus;
  dateFrom?: string;
  dateTo?: string;
  page?: number;
  pageSize?: number;
}

export interface PaginatedResult<T> {
  items: T[];
  total: number;
  page: number;
  pageSize: number;
}

export interface DatabaseProvider {
  readonly adapterName: "d1" | "postgres" | "sqlite-local";
  healthCheck(): Promise<{ ok: boolean; latencyMs: number; message?: string }>;

  // Users & Sessions
  getUserById(id: string): Promise<UserRecord | null>;
  getUserByEmail(email: string): Promise<UserRecord | null>;
  listUsers(): Promise<UserRecord[]>;
  createUser(user: Omit<UserRecord, "createdAt" | "updatedAt">): Promise<UserRecord>;
  updateUserRole(id: string, role: UserRole): Promise<void>;
  updateUserPassword(id: string, passwordHash: string, role?: UserRole): Promise<void>;
  createSession(session: Omit<SessionRecord, "createdAt">): Promise<SessionRecord>;
  getSessionById(id: string): Promise<SessionRecord | null>;
  deleteSession(id: string): Promise<void>;

  // Atlas Assets
  upsertAtlasAssets(assets: Array<Omit<AtlasAssetRecord, "createdAt">>): Promise<number>;
  queryAtlasAssets(filter: AtlasQueryFilter): Promise<PaginatedResult<AtlasAssetRecord>>;
  getAtlasAssetById(id: string): Promise<AtlasAssetRecord | null>;
  getAtlasSummary(): Promise<{
    totalByKind: Record<string, number>;
    mirrorByStatus: Record<string, number>;
    modelBySource?: Record<string, number>;
    facets: {
      categories: string[];
      hairs: string[];
      colors: string[];
      materials: string[];
      seasons: string[];
      poseActions: string[];
    };
  }>;
  updateAtlasMirrorStatus(
    id: string,
    status: AtlasMirrorStatus,
    storageThumbKey?: string | null,
    storageFullKey?: string | null
  ): Promise<void>;
  deleteSocialAtlasAssets(ids: string[]): Promise<number>;

  // Social Videos (remote-only URLs from TikTok, Facebook, Instagram — zero binary downloads)
  upsertSocialVideos(
    videos: Array<Omit<SocialVideoRecord, "createdAt">>
  ): Promise<number>;
  querySocialVideos(
    filter: SocialVideoQueryFilter
  ): Promise<PaginatedResult<SocialVideoRecord>>;
  getSocialVideoById(id: string, userId?: string): Promise<SocialVideoRecord | null>;
  getSocialVideoSummary(userId?: string): Promise<{
    total: number;
    byPlatform: Record<string, number>;
  }>;
  deleteSocialVideos(ids: string[], userId: string): Promise<number>;

  // User Assets
  createUserAsset(asset: Omit<UserAssetRecord, "createdAt">): Promise<UserAssetRecord>;
  getUserAssetById(id: string, userId: string): Promise<UserAssetRecord | null>;
  getUserAssetByStorageKey(storageKey: string): Promise<UserAssetRecord | null>;
  listUserAssets(
    userId: string,
    kind?: UserAssetKind,
    limit?: number
  ): Promise<UserAssetRecord[]>;
  deleteUserAsset(id: string, userId: string): Promise<boolean>;

  // Products
  createProduct(product: Omit<ProductRecord, "createdAt" | "updatedAt">): Promise<ProductRecord>;
  listProducts(userId: string): Promise<ProductRecord[]>;
  getProductById(id: string, userId: string): Promise<ProductRecord | null>;
  updateProduct(
    id: string,
    userId: string,
    patch: Partial<Omit<ProductRecord, "id" | "userId" | "createdAt" | "updatedAt">>
  ): Promise<ProductRecord | null>;
  deleteProduct(id: string, userId: string): Promise<boolean>;

  // Character Profiles
  createCharacterProfile(
    profile: Omit<CharacterProfileRecord, "createdAt" | "updatedAt">
  ): Promise<CharacterProfileRecord>;
  listCharacterProfiles(userId: string): Promise<CharacterProfileRecord[]>;
  getCharacterProfileById(id: string, userId: string): Promise<CharacterProfileRecord | null>;
  updateCharacterProfile(
    id: string,
    userId: string,
    patch: Partial<Omit<CharacterProfileRecord, "id" | "userId" | "createdAt" | "updatedAt">>
  ): Promise<CharacterProfileRecord | null>;
  deleteCharacterProfile(id: string, userId: string): Promise<boolean>;

  // Video Ideas
  createVideoIdeas(ideas: Array<Omit<VideoIdeaRecord, "createdAt">>): Promise<VideoIdeaRecord[]>;
  listVideoIdeas(userId: string, savedOnly?: boolean): Promise<VideoIdeaRecord[]>;
  getVideoIdeaById(id: string, userId: string): Promise<VideoIdeaRecord | null>;
  updateVideoIdea(
    id: string,
    userId: string,
    patch: Partial<Omit<VideoIdeaRecord, "id" | "userId" | "createdAt">>
  ): Promise<VideoIdeaRecord | null>;
  deleteVideoIdea(id: string, userId: string): Promise<boolean>;

  // Collections
  createCollection(col: Omit<CollectionRecord, "createdAt">): Promise<CollectionRecord>;
  listCollections(userId: string): Promise<CollectionRecord[]>;
  addCollectionItem(item: Omit<CollectionItemRecord, "createdAt">): Promise<CollectionItemRecord>;
  listCollectionItems(collectionId: string, userId: string): Promise<CollectionItemRecord[]>;

  // Jobs
  createJob(
    job: Omit<GenerationJobRecord, "createdAt" | "updatedAt" | "completedAt">,
    items: Array<Omit<GenerationJobItemRecord, "createdAt" | "updatedAt">>
  ): Promise<{ job: GenerationJobRecord; items: GenerationJobItemRecord[] }>;
  getJobById(id: string, userId?: string): Promise<{ job: GenerationJobRecord; items: GenerationJobItemRecord[] } | null>;
  getJobByIdempotencyKey(
    userId: string,
    idempotencyKey: string
  ): Promise<{ job: GenerationJobRecord; items: GenerationJobItemRecord[] } | null>;
  getJobByProviderTaskId(
    providerTaskId: string
  ): Promise<{ job: GenerationJobRecord; items: GenerationJobItemRecord[] } | null>;
  listJobs(filter: JobsQueryFilter): Promise<PaginatedResult<GenerationJobRecord>>;
  listDuePollingJobs(nowIso: string, limit?: number): Promise<GenerationJobRecord[]>;
  countActiveJobs(userId: string, types: JobType[]): Promise<number>;
  updateJob(
    id: string,
    patch: Partial<Omit<GenerationJobRecord, "id" | "userId" | "createdAt">>
  ): Promise<void>;
  claimJobForProcessing(id: string, fromStatuses: JobStatus[], toStatus: JobStatus): Promise<boolean>;
  reclaimStaleJobForProcessing(id: string, staleBeforeIso: string, toStatus: JobStatus): Promise<boolean>;
  claimJobItemForProcessing(
    id: string,
    fromStatuses: JobStatus[],
    toStatus: JobStatus
  ): Promise<boolean>;
  updateJobItem(
    id: string,
    patch: Partial<Omit<GenerationJobItemRecord, "id" | "jobId" | "userId" | "itemIndex" | "createdAt">>
  ): Promise<void>;
  deleteJobs(ids: string[], userId: string): Promise<number>;

  // Rate limits
  incrementRateLimit(bucketKey: string, windowMs: number): Promise<number>;
}
