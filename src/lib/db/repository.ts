import type {
  AtlasAngleVariant,
  AtlasAssetRecord,
  AtlasKind,
  AtlasMirrorStatus,
  AtlasQueryFilter,
  CharacterAttributeLocks,
  CharacterProfileRecord,
  CollectionItemRecord,
  CollectionRecord,
  DatabaseProvider,
  GenerationJobItemRecord,
  GenerationJobRecord,
  JobStatus,
  JobsQueryFilter,
  JobType,
  PaginatedResult,
  ProductRecord,
  SessionRecord,
  SocialPlatform,
  SocialVideoQueryFilter,
  SocialVideoRecord,
  StoryboardScene,
  UserAssetKind,
  UserAssetRecord,
  UserRecord,
  UserRole,
  VideoIdeaRecord,
} from "./types";
import type { SqlExecutor } from "./sql-dialect";

function toIso(val: unknown): string {
  if (val instanceof Date) return val.toISOString();
  if (typeof val === "string") return val;
  return new Date().toISOString();
}

function toNullableIso(val: unknown): string | null {
  if (val === null || val === undefined || val === "") return null;
  return toIso(val);
}

function toNum(val: unknown): number | null {
  if (val === null || val === undefined) return null;
  const n = Number(val);
  return Number.isFinite(n) ? n : null;
}

function safeJson<T>(raw: unknown, fallback: T): T {
  if (raw === null || raw === undefined) return fallback;
  if (typeof raw !== "string") return raw as T;
  if (!raw.trim()) return fallback;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

function mapUser(row: Record<string, unknown>): UserRecord {
  return {
    id: String(row.id),
    email: String(row.email),
    name: String(row.name),
    role: (String(row.role) === "admin" ? "admin" : "creator") as UserRole,
    passwordHash: String(row.password_hash),
    createdAt: toIso(row.created_at),
    updatedAt: toIso(row.updated_at),
  };
}

function mapSession(row: Record<string, unknown>): SessionRecord {
  return {
    id: String(row.id),
    userId: String(row.user_id),
    expiresAt: toIso(row.expires_at),
    createdAt: toIso(row.created_at),
  };
}

function mapAtlas(row: Record<string, unknown>): AtlasAssetRecord {
  return {
    id: String(row.id),
    atlasKind: String(row.atlas_kind) as AtlasKind,
    externalCode: String(row.external_code),
    title: String(row.title),
    subtitle: String(row.subtitle ?? ""),
    category: String(row.category ?? ""),
    subCategory: String(row.sub_category ?? ""),
    genderPresentation: String(row.gender_presentation ?? "unspecified"),
    hairKey: String(row.hair_key ?? ""),
    hairStyle: String(row.hair_style ?? ""),
    colorKey: String(row.color_key ?? ""),
    materialKey: String(row.material_key ?? ""),
    seasonKey: String(row.season_key ?? ""),
    styleTags: safeJson<string[]>(row.style_tags_json, []),
    poseAction: String(row.pose_action ?? ""),
    angles: safeJson<AtlasAngleVariant[]>(row.angles_json, []),
    names: safeJson<Record<string, string>>(row.names_json, {}),
    width: toNum(row.width),
    height: toNum(row.height),
    expectedBytes: toNum(row.expected_bytes),
    remoteThumbUrl: row.remote_thumb_url ? String(row.remote_thumb_url) : null,
    remoteFullUrl: row.remote_full_url ? String(row.remote_full_url) : null,
    storageThumbKey: row.storage_thumb_key ? String(row.storage_thumb_key) : null,
    storageFullKey: row.storage_full_key ? String(row.storage_full_key) : null,
    mirrorStatus: String(row.mirror_status ?? "remote_only") as AtlasMirrorStatus,
    sourceName: String(row.source_name ?? ""),
    license: String(row.license ?? ""),
    sourceUrl: String(row.source_url ?? ""),
    rawMetadata: safeJson<Record<string, unknown>>(row.raw_metadata_json, {}),
    createdAt: toIso(row.created_at),
  };
}

function mapSocialVideo(row: Record<string, unknown>): SocialVideoRecord {
  return {
    id: String(row.id),
    userId: String(row.user_id),
    platform: String(row.platform) as SocialPlatform,
    externalCode: String(row.external_code ?? ""),
    title: String(row.title ?? ""),
    authorHandle: String(row.author_handle ?? ""),
    sourcePostUrl: String(row.source_post_url ?? ""),
    remoteVideoUrl: String(row.remote_video_url),
    remoteThumbUrl: row.remote_thumb_url ? String(row.remote_thumb_url) : null,
    mimeType: String(row.mime_type ?? "video/mp4"),
    width: toNum(row.width),
    height: toNum(row.height),
    durationSeconds: toNum(row.duration_seconds),
    tags: safeJson<string[]>(row.tags_json, []),
    rawMetadata: safeJson<Record<string, unknown>>(row.raw_metadata_json, {}),
    createdAt: toIso(row.created_at),
  };
}

function mapUserAsset(row: Record<string, unknown>): UserAssetRecord {
  return {
    id: String(row.id),
    userId: String(row.user_id),
    assetKind: String(row.asset_kind) as UserAssetKind,
    label: String(row.label),
    mimeType: String(row.mime_type),
    storageKey: String(row.storage_key),
    width: toNum(row.width),
    height: toNum(row.height),
    sizeBytes: Number(row.size_bytes ?? 0),
    sha256: row.sha256 ? String(row.sha256) : null,
    metadata: safeJson<Record<string, unknown>>(row.metadata_json, {}),
    createdAt: toIso(row.created_at),
  };
}

function mapProduct(row: Record<string, unknown>): ProductRecord {
  return {
    id: String(row.id),
    userId: String(row.user_id),
    name: String(row.name),
    brandName: String(row.brand_name ?? ""),
    description: String(row.description ?? ""),
    highlights: safeJson<string[]>(row.highlights_json, []),
    exactColors: String(row.exact_colors ?? ""),
    exactMaterials: String(row.exact_materials ?? ""),
    brandColors: safeJson<string[]>(row.brand_colors_json, []),
    preservePackaging: Number(row.preserve_packaging ?? 1) === 1,
    preserveLogoText: Number(row.preserve_logo_text ?? 1) === 1,
    referenceAssetIds: safeJson<string[]>(row.reference_asset_ids_json, []),
    createdAt: toIso(row.created_at),
    updatedAt: toIso(row.updated_at),
  };
}

function mapCharacter(row: Record<string, unknown>): CharacterProfileRecord {
  return {
    id: String(row.id),
    userId: String(row.user_id),
    characterCode: String(row.character_code),
    name: String(row.name),
    primaryFaceRef: String(row.primary_face_ref),
    fullBodyRef: row.full_body_ref ? String(row.full_body_ref) : null,
    identityDescription: String(row.identity_description ?? ""),
    hairStyle: String(row.hair_style ?? ""),
    hairColor: String(row.hair_color ?? ""),
    distinguishingFeatures: String(row.distinguishing_features ?? ""),
    defaultOutfitRef: row.default_outfit_ref ? String(row.default_outfit_ref) : null,
    stylePreset: String(row.style_preset ?? "commercial"),
    attributeLocks: safeJson<CharacterAttributeLocks>(row.attribute_locks_json, {
      face: true,
      hair: true,
      outfit: true,
      style: false,
    }),
    referenceRefs: safeJson<string[]>(row.reference_refs_json, []),
    approvedOutputAssetIds: safeJson<string[]>(row.approved_output_asset_ids_json, []),
    useApprovedOutputsAsRef: Number(row.use_approved_outputs_as_ref ?? 1) === 1,
    createdAt: toIso(row.created_at),
    updatedAt: toIso(row.updated_at),
  };
}

function mapIdea(row: Record<string, unknown>): VideoIdeaRecord {
  return {
    id: String(row.id),
    userId: String(row.user_id),
    sourceJobId: row.source_job_id ? String(row.source_job_id) : null,
    sourceAssetId: row.source_asset_id ? String(row.source_asset_id) : null,
    characterId: row.character_id ? String(row.character_id) : null,
    productId: row.product_id ? String(row.product_id) : null,
    category: String(row.category),
    title: String(row.title),
    goal: String(row.goal),
    targetAudience: String(row.target_audience),
    sceneSetting: String(row.scene_setting),
    modelAction: String(row.model_action),
    productInteraction: String(row.product_interaction),
    cameraAngle: String(row.camera_angle),
    cameraMovement: String(row.camera_movement),
    lighting: String(row.lighting),
    durationSeconds: Number(row.duration_seconds ?? 5),
    recommendedAspectRatio: String(row.recommended_aspect_ratio ?? "9:16"),
    promptVi: String(row.prompt_vi),
    promptEn: String(row.prompt_en),
    negativePrompt: String(row.negative_prompt ?? ""),
    firstFrameSuggestion: String(row.first_frame_suggestion ?? ""),
    lastFrameSuggestion: String(row.last_frame_suggestion ?? ""),
    voiceoverScript: String(row.voiceover_script ?? ""),
    cta: String(row.cta ?? ""),
    storyboard: safeJson<StoryboardScene[]>(row.storyboard_json, []),
    stitchingGuide: String(row.stitching_guide ?? ""),
    isSaved: Number(row.is_saved ?? 0) === 1,
    createdAt: toIso(row.created_at),
  };
}

function mapJob(row: Record<string, unknown>): GenerationJobRecord {
  return {
    id: String(row.id),
    userId: String(row.user_id),
    jobType: String(row.job_type) as JobType,
    provider: String(row.provider),
    model: String(row.model),
    idempotencyKey: row.idempotency_key ? String(row.idempotency_key) : null,
    structuredPrompt: safeJson<Record<string, unknown>>(row.structured_prompt_json, {}),
    promptText: String(row.prompt_text ?? ""),
    negativePrompt: String(row.negative_prompt ?? ""),
    referenceAssets: safeJson<Array<Record<string, unknown>>>(row.reference_assets_json, []),
    options: safeJson<Record<string, unknown>>(row.options_json, {}),
    aspectRatio: String(row.aspect_ratio ?? "9:16"),
    requestedResolution: String(row.requested_resolution ?? "Auto"),
    actualResolution: row.actual_resolution ? String(row.actual_resolution) : null,
    outputCount: Number(row.output_count ?? 1),
    status: String(row.status) as JobStatus,
    progressPct: Number(row.progress_pct ?? 0),
    providerTaskIds: safeJson<string[]>(row.provider_task_ids_json, []),
    estimatedCostUsd: toNum(row.estimated_cost_usd),
    actualCostUsd: toNum(row.actual_cost_usd),
    errorCode: row.error_code ? String(row.error_code) : null,
    errorMessage: row.error_message ? String(row.error_message) : null,
    errorDetail: row.error_detail_json
      ? safeJson<Record<string, unknown>>(row.error_detail_json, {})
      : null,
    retryCount: Number(row.retry_count ?? 0),
    nextPollAt: toNullableIso(row.next_poll_at),
    createdAt: toIso(row.created_at),
    updatedAt: toIso(row.updated_at),
    completedAt: toNullableIso(row.completed_at),
  };
}

function mapJobItem(row: Record<string, unknown>): GenerationJobItemRecord {
  return {
    id: String(row.id),
    jobId: String(row.job_id),
    userId: String(row.user_id),
    itemIndex: Number(row.item_index ?? 0),
    providerTaskId: row.provider_task_id ? String(row.provider_task_id) : null,
    status: String(row.status) as JobStatus,
    outputAssetId: row.output_asset_id ? String(row.output_asset_id) : null,
    mimeType: row.mime_type ? String(row.mime_type) : null,
    actualWidth: toNum(row.actual_width),
    actualHeight: toNum(row.actual_height),
    durationSeconds: toNum(row.duration_seconds),
    providerResultUrl: row.provider_result_url ? String(row.provider_result_url) : null,
    errorMessage: row.error_message ? String(row.error_message) : null,
    createdAt: toIso(row.created_at),
    updatedAt: toIso(row.updated_at),
  };
}

export class SqlDatabaseRepository implements DatabaseProvider {
  readonly adapterName: "d1" | "postgres" | "sqlite-local";
  private readonly sql: SqlExecutor;

  constructor(
    adapterName: "d1" | "postgres" | "sqlite-local",
    executor: SqlExecutor
  ) {
    this.adapterName = adapterName;
    this.sql = executor;
  }

  async healthCheck(): Promise<{ ok: boolean; latencyMs: number; message?: string }> {
    const start = Date.now();
    try {
      await this.sql.queryOne("SELECT 1 AS ok");
      return { ok: true, latencyMs: Date.now() - start };
    } catch (err) {
      return {
        ok: false,
        latencyMs: Date.now() - start,
        message: err instanceof Error ? err.message : "Database health check failed",
      };
    }
  }

  async getUserById(id: string): Promise<UserRecord | null> {
    const row = await this.sql.queryOne("SELECT * FROM users WHERE id = ?", [id]);
    return row ? mapUser(row) : null;
  }

  async getUserByEmail(email: string): Promise<UserRecord | null> {
    const row = await this.sql.queryOne(
      "SELECT * FROM users WHERE LOWER(email) = LOWER(?)",
      [email.trim()]
    );
    return row ? mapUser(row) : null;
  }

  async listUsers(): Promise<UserRecord[]> {
    const rows = await this.sql.queryAll(
      "SELECT * FROM users ORDER BY created_at DESC"
    );
    return rows.map(mapUser);
  }

  async createUser(
    user: Omit<UserRecord, "createdAt" | "updatedAt">
  ): Promise<UserRecord> {
    const now = new Date().toISOString();
    await this.sql.execute(
      `INSERT INTO users (id, email, name, role, password_hash, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
      [user.id, user.email.trim().toLowerCase(), user.name, user.role, user.passwordHash, now, now]
    );
    return { ...user, email: user.email.trim().toLowerCase(), createdAt: now, updatedAt: now };
  }

  async updateUserRole(id: string, role: UserRole): Promise<void> {
    await this.sql.execute("UPDATE users SET role = ?, updated_at = ? WHERE id = ?", [
      role,
      new Date().toISOString(),
      id,
    ]);
  }

  async updateUserPassword(
    id: string,
    passwordHash: string,
    role?: UserRole
  ): Promise<void> {
    const now = new Date().toISOString();
    if (role) {
      await this.sql.execute(
        "UPDATE users SET password_hash = ?, role = ?, updated_at = ? WHERE id = ?",
        [passwordHash, role, now, id]
      );
      return;
    }
    await this.sql.execute(
      "UPDATE users SET password_hash = ?, updated_at = ? WHERE id = ?",
      [passwordHash, now, id]
    );
  }

  async createSession(
    session: Omit<SessionRecord, "createdAt">
  ): Promise<SessionRecord> {
    const now = new Date().toISOString();
    await this.sql.execute(
      `INSERT INTO sessions (id, user_id, expires_at, created_at)
       VALUES (?, ?, ?, ?)`,
      [session.id, session.userId, session.expiresAt, now]
    );
    return { ...session, createdAt: now };
  }

  async getSessionById(id: string): Promise<SessionRecord | null> {
    const row = await this.sql.queryOne("SELECT * FROM sessions WHERE id = ?", [id]);
    return row ? mapSession(row) : null;
  }

  async deleteSession(id: string): Promise<void> {
    await this.sql.execute("DELETE FROM sessions WHERE id = ?", [id]);
  }

  async upsertAtlasAssets(
    assets: Array<Omit<AtlasAssetRecord, "createdAt">>
  ): Promise<number> {
    if (assets.length === 0) return 0;
    const now = new Date().toISOString();
    const chunkSize = 50;
    for (let i = 0; i < assets.length; i += chunkSize) {
      const slice = assets.slice(i, i + chunkSize);
      const stmts = slice.map((a) => ({
        sql: `INSERT INTO atlas_assets (
          id, atlas_kind, external_code, title, subtitle, category, sub_category,
          gender_presentation, hair_key, hair_style, color_key, material_key, season_key,
          style_tags_json, pose_action, angles_json, names_json, width, height, expected_bytes,
          remote_thumb_url, remote_full_url, storage_thumb_key, storage_full_key, mirror_status,
          source_name, license, source_url, raw_metadata_json, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(id) DO UPDATE SET
          title = excluded.title,
          subtitle = excluded.subtitle,
          category = excluded.category,
          sub_category = excluded.sub_category,
          gender_presentation = excluded.gender_presentation,
          hair_key = excluded.hair_key,
          hair_style = excluded.hair_style,
          color_key = excluded.color_key,
          material_key = excluded.material_key,
          season_key = excluded.season_key,
          style_tags_json = excluded.style_tags_json,
          pose_action = excluded.pose_action,
          angles_json = excluded.angles_json,
          names_json = excluded.names_json,
          width = excluded.width,
          height = excluded.height,
          expected_bytes = excluded.expected_bytes,
          remote_thumb_url = excluded.remote_thumb_url,
          remote_full_url = excluded.remote_full_url,
          source_name = excluded.source_name,
          license = excluded.license,
          source_url = excluded.source_url,
          raw_metadata_json = excluded.raw_metadata_json`,
        params: [
          a.id,
          a.atlasKind,
          a.externalCode,
          a.title,
          a.subtitle,
          a.category,
          a.subCategory,
          a.genderPresentation,
          a.hairKey,
          a.hairStyle,
          a.colorKey,
          a.materialKey,
          a.seasonKey,
          JSON.stringify(a.styleTags),
          a.poseAction,
          JSON.stringify(a.angles),
          JSON.stringify(a.names),
          a.width,
          a.height,
          a.expectedBytes,
          a.remoteThumbUrl,
          a.remoteFullUrl,
          a.storageThumbKey,
          a.storageFullKey,
          a.mirrorStatus,
          a.sourceName,
          a.license,
          a.sourceUrl,
          JSON.stringify(a.rawMetadata),
          now,
        ],
      }));
      await this.sql.executeBatch(stmts);
    }
    return assets.length;
  }

  async queryAtlasAssets(
    filter: AtlasQueryFilter
  ): Promise<PaginatedResult<AtlasAssetRecord>> {
    const page = Math.max(1, filter.page ?? 1);
    const pageSize = Math.min(100, Math.max(1, filter.pageSize ?? 24));
    const offset = (page - 1) * pageSize;

    const clauses: string[] = [];
    const params: unknown[] = [];

    if (filter.kind) {
      clauses.push("atlas_kind = ?");
      params.push(filter.kind);
    }
    if (filter.sourceName && filter.sourceName.trim()) {
      clauses.push("LOWER(source_name) = LOWER(?)");
      params.push(filter.sourceName.trim());
    }
    if (filter.category) {
      clauses.push("category = ?");
      params.push(filter.category);
    }
    if (filter.hairKey) {
      clauses.push("hair_key = ?");
      params.push(filter.hairKey);
    }
    if (filter.colorKey) {
      clauses.push("color_key = ?");
      params.push(filter.colorKey);
    }
    if (filter.materialKey) {
      clauses.push("material_key = ?");
      params.push(filter.materialKey);
    }
    if (filter.seasonKey) {
      clauses.push("season_key = ?");
      params.push(filter.seasonKey);
    }
    if (filter.poseAction) {
      clauses.push("pose_action = ?");
      params.push(filter.poseAction);
    }
    if (filter.genderPresentation) {
      clauses.push("gender_presentation = ?");
      params.push(filter.genderPresentation);
    }
    if (filter.mirrorStatus) {
      clauses.push("mirror_status = ?");
      params.push(filter.mirrorStatus);
    }
    if (filter.search && filter.search.trim()) {
      const q = `%${filter.search.trim().toLowerCase()}%`;
      clauses.push(
        "(LOWER(external_code) LIKE ? OR LOWER(title) LIKE ? OR LOWER(subtitle) LIKE ? OR LOWER(hair_style) LIKE ? OR LOWER(style_tags_json) LIKE ? OR LOWER(names_json) LIKE ?)"
      );
      params.push(q, q, q, q, q, q);
    }

    const whereSql = clauses.length > 0 ? `WHERE ${clauses.join(" AND ")}` : "";
    const countRow = await this.sql.queryOne<{ total: number | string }>(
      `SELECT COUNT(*) AS total FROM atlas_assets ${whereSql}`,
      params
    );
    const orderSql =
      filter.sourceName &&
      ["tiktok", "facebook", "instagram"].includes(
        filter.sourceName.trim().toLowerCase()
      )
        ? "ORDER BY created_at DESC, external_code ASC"
        : "ORDER BY CASE WHEN LOWER(source_name) IN ('tiktok','facebook','instagram') THEN 0 ELSE 1 END ASC, created_at DESC, external_code ASC";
    const rows = await this.sql.queryAll(
      `SELECT * FROM atlas_assets ${whereSql} ${orderSql} LIMIT ? OFFSET ?`,
      [...params, pageSize, offset]
    );

    return {
      items: rows.map(mapAtlas),
      total: Number(countRow?.total ?? 0),
      page,
      pageSize,
    };
  }

  async getAtlasAssetById(id: string): Promise<AtlasAssetRecord | null> {
    const row = await this.sql.queryOne("SELECT * FROM atlas_assets WHERE id = ?", [id]);
    return row ? mapAtlas(row) : null;
  }

  async getAtlasSummary() {
    const [kindRows, mirrorRows, sourceRows, catRows, hairRows, colorRows, matRows, seasonRows, poseRows] =
      await Promise.all([
        this.sql.queryAll<{ atlas_kind: string; cnt: number | string }>(
          "SELECT atlas_kind, COUNT(*) AS cnt FROM atlas_assets GROUP BY atlas_kind"
        ),
        this.sql.queryAll<{ mirror_status: string; cnt: number | string }>(
          "SELECT mirror_status, COUNT(*) AS cnt FROM atlas_assets GROUP BY mirror_status"
        ),
        this.sql.queryAll<{ source_name: string; cnt: number | string }>(
          "SELECT source_name, COUNT(*) AS cnt FROM atlas_assets WHERE atlas_kind = 'model' GROUP BY source_name"
        ),
        this.sql.queryAll<{ v: string }>(
          "SELECT DISTINCT category AS v FROM atlas_assets WHERE category <> '' ORDER BY v ASC"
        ),
        this.sql.queryAll<{ v: string }>(
          "SELECT DISTINCT hair_key AS v FROM atlas_assets WHERE hair_key <> '' ORDER BY v ASC"
        ),
        this.sql.queryAll<{ v: string }>(
          "SELECT DISTINCT color_key AS v FROM atlas_assets WHERE color_key <> '' ORDER BY v ASC"
        ),
        this.sql.queryAll<{ v: string }>(
          "SELECT DISTINCT material_key AS v FROM atlas_assets WHERE material_key <> '' ORDER BY v ASC"
        ),
        this.sql.queryAll<{ v: string }>(
          "SELECT DISTINCT season_key AS v FROM atlas_assets WHERE season_key <> '' ORDER BY v ASC"
        ),
        this.sql.queryAll<{ v: string }>(
          "SELECT DISTINCT pose_action AS v FROM atlas_assets WHERE pose_action <> '' ORDER BY v ASC"
        ),
      ]);

    const totalByKind: Record<string, number> = {};
    for (const r of kindRows) totalByKind[r.atlas_kind] = Number(r.cnt);
    const mirrorByStatus: Record<string, number> = {};
    for (const r of mirrorRows) mirrorByStatus[r.mirror_status] = Number(r.cnt);
    const modelBySource: Record<string, number> = {};
    for (const r of sourceRows) {
      const key = (r.source_name || "RuiC-PoseAtlas").trim() || "RuiC-PoseAtlas";
      modelBySource[key] = (modelBySource[key] ?? 0) + Number(r.cnt);
    }

    return {
      totalByKind,
      mirrorByStatus,
      modelBySource,
      facets: {
        categories: catRows.map((r) => r.v),
        hairs: hairRows.map((r) => r.v),
        colors: colorRows.map((r) => r.v),
        materials: matRows.map((r) => r.v),
        seasons: seasonRows.map((r) => r.v),
        poseActions: poseRows.map((r) => r.v),
      },
    };
  }

  async updateAtlasMirrorStatus(
    id: string,
    status: AtlasMirrorStatus,
    storageThumbKey?: string | null,
    storageFullKey?: string | null
  ): Promise<void> {
    await this.sql.execute(
      `UPDATE atlas_assets
       SET mirror_status = ?,
           storage_thumb_key = COALESCE(?, storage_thumb_key),
           storage_full_key = COALESCE(?, storage_full_key)
       WHERE id = ?`,
      [status, storageThumbKey ?? null, storageFullKey ?? null, id]
    );
  }

  async deleteSocialAtlasAssets(ids: string[]): Promise<number> {
    const clean = ids.map((s) => s.trim()).filter(Boolean);
    if (clean.length === 0) return 0;
    const placeholders = clean.map(() => "?").join(", ");
    const res = await this.sql.execute(
      `DELETE FROM atlas_assets
       WHERE id IN (${placeholders})
         AND LOWER(source_name) IN ('tiktok', 'facebook', 'instagram')`,
      clean
    );
    return res.changes;
  }

  async upsertSocialVideos(
    videos: Array<Omit<SocialVideoRecord, "createdAt">>
  ): Promise<number> {
    if (videos.length === 0) return 0;
    const now = new Date().toISOString();
    const chunkSize = 40;
    for (let i = 0; i < videos.length; i += chunkSize) {
      const slice = videos.slice(i, i + chunkSize);
      const stmts = slice.map((v) => ({
        sql: `INSERT INTO social_videos (
          id, user_id, platform, external_code, title, author_handle, source_post_url,
          remote_video_url, remote_thumb_url, mime_type, width, height, duration_seconds,
          tags_json, raw_metadata_json, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(id) DO UPDATE SET
          title = excluded.title,
          author_handle = excluded.author_handle,
          source_post_url = excluded.source_post_url,
          remote_video_url = excluded.remote_video_url,
          remote_thumb_url = excluded.remote_thumb_url,
          mime_type = excluded.mime_type,
          width = excluded.width,
          height = excluded.height,
          duration_seconds = excluded.duration_seconds,
          tags_json = excluded.tags_json,
          raw_metadata_json = excluded.raw_metadata_json`,
        params: [
          v.id,
          v.userId,
          v.platform,
          v.externalCode,
          v.title,
          v.authorHandle,
          v.sourcePostUrl,
          v.remoteVideoUrl,
          v.remoteThumbUrl,
          v.mimeType || "video/mp4",
          v.width,
          v.height,
          v.durationSeconds,
          JSON.stringify(v.tags ?? []),
          JSON.stringify(v.rawMetadata ?? {}),
          now,
        ],
      }));
      await this.sql.executeBatch(stmts);
    }
    return videos.length;
  }

  async querySocialVideos(
    filter: SocialVideoQueryFilter
  ): Promise<PaginatedResult<SocialVideoRecord>> {
    const page = Math.max(1, filter.page ?? 1);
    const pageSize = Math.min(100, Math.max(1, filter.pageSize ?? 24));
    const offset = (page - 1) * pageSize;

    const clauses: string[] = [];
    const params: unknown[] = [];

    if (filter.userId) {
      clauses.push("user_id = ?");
      params.push(filter.userId);
    }
    if (filter.platform) {
      clauses.push("platform = ?");
      params.push(filter.platform);
    }
    if (filter.search && filter.search.trim()) {
      const q = `%${filter.search.trim().toLowerCase()}%`;
      clauses.push(
        "(LOWER(title) LIKE ? OR LOWER(author_handle) LIKE ? OR LOWER(external_code) LIKE ? OR LOWER(source_post_url) LIKE ? OR LOWER(tags_json) LIKE ?)"
      );
      params.push(q, q, q, q, q);
    }

    const whereSql = clauses.length > 0 ? `WHERE ${clauses.join(" AND ")}` : "";
    const countRow = await this.sql.queryOne<{ total: number | string }>(
      `SELECT COUNT(*) AS total FROM social_videos ${whereSql}`,
      params
    );
    const rows = await this.sql.queryAll(
      `SELECT * FROM social_videos ${whereSql} ORDER BY created_at DESC LIMIT ? OFFSET ?`,
      [...params, pageSize, offset]
    );

    return {
      items: rows.map(mapSocialVideo),
      total: Number(countRow?.total ?? 0),
      page,
      pageSize,
    };
  }

  async getSocialVideoById(
    id: string,
    userId?: string
  ): Promise<SocialVideoRecord | null> {
    const row = userId
      ? await this.sql.queryOne(
          "SELECT * FROM social_videos WHERE id = ? AND user_id = ?",
          [id, userId]
        )
      : await this.sql.queryOne("SELECT * FROM social_videos WHERE id = ?", [id]);
    return row ? mapSocialVideo(row) : null;
  }

  async getSocialVideoSummary(userId?: string): Promise<{
    total: number;
    byPlatform: Record<string, number>;
  }> {
    const rows = userId
      ? await this.sql.queryAll<{ platform: string; cnt: number | string }>(
          "SELECT platform, COUNT(*) AS cnt FROM social_videos WHERE user_id = ? GROUP BY platform",
          [userId]
        )
      : await this.sql.queryAll<{ platform: string; cnt: number | string }>(
          "SELECT platform, COUNT(*) AS cnt FROM social_videos GROUP BY platform"
        );
    const byPlatform: Record<string, number> = {
      tiktok: 0,
      facebook: 0,
      instagram: 0,
    };
    let total = 0;
    for (const r of rows) {
      const n = Number(r.cnt ?? 0);
      byPlatform[r.platform] = n;
      total += n;
    }
    return { total, byPlatform };
  }

  async deleteSocialVideos(ids: string[], userId: string): Promise<number> {
    const clean = ids.map((s) => s.trim()).filter(Boolean);
    if (clean.length === 0) return 0;
    const placeholders = clean.map(() => "?").join(", ");
    const res = await this.sql.execute(
      `DELETE FROM social_videos WHERE user_id = ? AND id IN (${placeholders})`,
      [userId, ...clean]
    );
    return res.changes;
  }

  async createUserAsset(
    asset: Omit<UserAssetRecord, "createdAt">
  ): Promise<UserAssetRecord> {
    const now = new Date().toISOString();
    await this.sql.execute(
      `INSERT INTO user_assets (
        id, user_id, asset_kind, label, mime_type, storage_key, width, height, size_bytes, sha256, metadata_json, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        asset.id,
        asset.userId,
        asset.assetKind,
        asset.label,
        asset.mimeType,
        asset.storageKey,
        asset.width,
        asset.height,
        asset.sizeBytes,
        asset.sha256,
        JSON.stringify(asset.metadata),
        now,
      ]
    );
    return { ...asset, createdAt: now };
  }

  async getUserAssetById(id: string, userId: string): Promise<UserAssetRecord | null> {
    const row = await this.sql.queryOne(
      "SELECT * FROM user_assets WHERE id = ? AND user_id = ?",
      [id, userId]
    );
    return row ? mapUserAsset(row) : null;
  }

  async getUserAssetByStorageKey(storageKey: string): Promise<UserAssetRecord | null> {
    const row = await this.sql.queryOne(
      "SELECT * FROM user_assets WHERE storage_key = ?",
      [storageKey]
    );
    return row ? mapUserAsset(row) : null;
  }

  async listUserAssets(
    userId: string,
    kind?: UserAssetKind,
    limit = 60
  ): Promise<UserAssetRecord[]> {
    const rows = kind
      ? await this.sql.queryAll(
          "SELECT * FROM user_assets WHERE user_id = ? AND asset_kind = ? ORDER BY created_at DESC LIMIT ?",
          [userId, kind, limit]
        )
      : await this.sql.queryAll(
          "SELECT * FROM user_assets WHERE user_id = ? ORDER BY created_at DESC LIMIT ?",
          [userId, limit]
        );
    return rows.map(mapUserAsset);
  }

  async deleteUserAsset(id: string, userId: string): Promise<boolean> {
    const res = await this.sql.execute(
      "DELETE FROM user_assets WHERE id = ? AND user_id = ?",
      [id, userId]
    );
    return res.changes > 0;
  }

  async createProduct(
    product: Omit<ProductRecord, "createdAt" | "updatedAt">
  ): Promise<ProductRecord> {
    const now = new Date().toISOString();
    await this.sql.execute(
      `INSERT INTO products (
        id, user_id, name, brand_name, description, highlights_json, exact_colors,
        exact_materials, brand_colors_json, preserve_packaging, preserve_logo_text,
        reference_asset_ids_json, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        product.id,
        product.userId,
        product.name,
        product.brandName,
        product.description,
        JSON.stringify(product.highlights),
        product.exactColors,
        product.exactMaterials,
        JSON.stringify(product.brandColors),
        product.preservePackaging ? 1 : 0,
        product.preserveLogoText ? 1 : 0,
        JSON.stringify(product.referenceAssetIds),
        now,
        now,
      ]
    );
    return { ...product, createdAt: now, updatedAt: now };
  }

  async listProducts(userId: string): Promise<ProductRecord[]> {
    const rows = await this.sql.queryAll(
      "SELECT * FROM products WHERE user_id = ? ORDER BY updated_at DESC",
      [userId]
    );
    return rows.map(mapProduct);
  }

  async getProductById(id: string, userId: string): Promise<ProductRecord | null> {
    const row = await this.sql.queryOne(
      "SELECT * FROM products WHERE id = ? AND user_id = ?",
      [id, userId]
    );
    return row ? mapProduct(row) : null;
  }

  async updateProduct(
    id: string,
    userId: string,
    patch: Partial<Omit<ProductRecord, "id" | "userId" | "createdAt" | "updatedAt">>
  ): Promise<ProductRecord | null> {
    const existing = await this.getProductById(id, userId);
    if (!existing) return null;
    const merged: ProductRecord = {
      ...existing,
      ...patch,
      updatedAt: new Date().toISOString(),
    };
    await this.sql.execute(
      `UPDATE products SET
        name = ?, brand_name = ?, description = ?, highlights_json = ?,
        exact_colors = ?, exact_materials = ?, brand_colors_json = ?,
        preserve_packaging = ?, preserve_logo_text = ?, reference_asset_ids_json = ?,
        updated_at = ?
      WHERE id = ? AND user_id = ?`,
      [
        merged.name,
        merged.brandName,
        merged.description,
        JSON.stringify(merged.highlights),
        merged.exactColors,
        merged.exactMaterials,
        JSON.stringify(merged.brandColors),
        merged.preservePackaging ? 1 : 0,
        merged.preserveLogoText ? 1 : 0,
        JSON.stringify(merged.referenceAssetIds),
        merged.updatedAt,
        id,
        userId,
      ]
    );
    return merged;
  }

  async deleteProduct(id: string, userId: string): Promise<boolean> {
    const res = await this.sql.execute(
      "DELETE FROM products WHERE id = ? AND user_id = ?",
      [id, userId]
    );
    return res.changes > 0;
  }

  async createCharacterProfile(
    profile: Omit<CharacterProfileRecord, "createdAt" | "updatedAt">
  ): Promise<CharacterProfileRecord> {
    const now = new Date().toISOString();
    await this.sql.execute(
      `INSERT INTO character_profiles (
        id, user_id, character_code, name, primary_face_ref, full_body_ref,
        identity_description, hair_style, hair_color, distinguishing_features,
        default_outfit_ref, style_preset, attribute_locks_json, reference_refs_json,
        approved_output_asset_ids_json, use_approved_outputs_as_ref, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        profile.id,
        profile.userId,
        profile.characterCode,
        profile.name,
        profile.primaryFaceRef,
        profile.fullBodyRef,
        profile.identityDescription,
        profile.hairStyle,
        profile.hairColor,
        profile.distinguishingFeatures,
        profile.defaultOutfitRef,
        profile.stylePreset,
        JSON.stringify(profile.attributeLocks),
        JSON.stringify(profile.referenceRefs),
        JSON.stringify(profile.approvedOutputAssetIds),
        profile.useApprovedOutputsAsRef ? 1 : 0,
        now,
        now,
      ]
    );
    return { ...profile, createdAt: now, updatedAt: now };
  }

  async listCharacterProfiles(userId: string): Promise<CharacterProfileRecord[]> {
    const rows = await this.sql.queryAll(
      "SELECT * FROM character_profiles WHERE user_id = ? ORDER BY updated_at DESC",
      [userId]
    );
    return rows.map(mapCharacter);
  }

  async getCharacterProfileById(
    id: string,
    userId: string
  ): Promise<CharacterProfileRecord | null> {
    const row = await this.sql.queryOne(
      "SELECT * FROM character_profiles WHERE id = ? AND user_id = ?",
      [id, userId]
    );
    return row ? mapCharacter(row) : null;
  }

  async updateCharacterProfile(
    id: string,
    userId: string,
    patch: Partial<Omit<CharacterProfileRecord, "id" | "userId" | "createdAt" | "updatedAt">>
  ): Promise<CharacterProfileRecord | null> {
    const existing = await this.getCharacterProfileById(id, userId);
    if (!existing) return null;
    const merged: CharacterProfileRecord = {
      ...existing,
      ...patch,
      updatedAt: new Date().toISOString(),
    };
    await this.sql.execute(
      `UPDATE character_profiles SET
        character_code = ?, name = ?, primary_face_ref = ?, full_body_ref = ?,
        identity_description = ?, hair_style = ?, hair_color = ?,
        distinguishing_features = ?, default_outfit_ref = ?, style_preset = ?,
        attribute_locks_json = ?, reference_refs_json = ?,
        approved_output_asset_ids_json = ?, use_approved_outputs_as_ref = ?,
        updated_at = ?
      WHERE id = ? AND user_id = ?`,
      [
        merged.characterCode,
        merged.name,
        merged.primaryFaceRef,
        merged.fullBodyRef,
        merged.identityDescription,
        merged.hairStyle,
        merged.hairColor,
        merged.distinguishingFeatures,
        merged.defaultOutfitRef,
        merged.stylePreset,
        JSON.stringify(merged.attributeLocks),
        JSON.stringify(merged.referenceRefs),
        JSON.stringify(merged.approvedOutputAssetIds),
        merged.useApprovedOutputsAsRef ? 1 : 0,
        merged.updatedAt,
        id,
        userId,
      ]
    );
    return merged;
  }

  async deleteCharacterProfile(id: string, userId: string): Promise<boolean> {
    const res = await this.sql.execute(
      "DELETE FROM character_profiles WHERE id = ? AND user_id = ?",
      [id, userId]
    );
    return res.changes > 0;
  }

  async createVideoIdeas(
    ideas: Array<Omit<VideoIdeaRecord, "createdAt">>
  ): Promise<VideoIdeaRecord[]> {
    if (ideas.length === 0) return [];
    const now = new Date().toISOString();
    await this.sql.executeBatch(
      ideas.map((idea) => ({
        sql: `INSERT INTO video_ideas (
          id, user_id, source_job_id, source_asset_id, character_id, product_id,
          category, title, goal, target_audience, scene_setting, model_action,
          product_interaction, camera_angle, camera_movement, lighting,
          duration_seconds, recommended_aspect_ratio, prompt_vi, prompt_en,
          negative_prompt, first_frame_suggestion, last_frame_suggestion,
          voiceover_script, cta, storyboard_json, stitching_guide, is_saved, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        params: [
          idea.id,
          idea.userId,
          idea.sourceJobId,
          idea.sourceAssetId,
          idea.characterId,
          idea.productId,
          idea.category,
          idea.title,
          idea.goal,
          idea.targetAudience,
          idea.sceneSetting,
          idea.modelAction,
          idea.productInteraction,
          idea.cameraAngle,
          idea.cameraMovement,
          idea.lighting,
          idea.durationSeconds,
          idea.recommendedAspectRatio,
          idea.promptVi,
          idea.promptEn,
          idea.negativePrompt,
          idea.firstFrameSuggestion,
          idea.lastFrameSuggestion,
          idea.voiceoverScript,
          idea.cta,
          JSON.stringify(idea.storyboard),
          idea.stitchingGuide,
          idea.isSaved ? 1 : 0,
          now,
        ],
      }))
    );
    return ideas.map((i) => ({ ...i, createdAt: now }));
  }

  async listVideoIdeas(userId: string, savedOnly = false): Promise<VideoIdeaRecord[]> {
    const rows = savedOnly
      ? await this.sql.queryAll(
          "SELECT * FROM video_ideas WHERE user_id = ? AND is_saved = 1 ORDER BY created_at DESC LIMIT 100",
          [userId]
        )
      : await this.sql.queryAll(
          "SELECT * FROM video_ideas WHERE user_id = ? ORDER BY created_at DESC LIMIT 100",
          [userId]
        );
    return rows.map(mapIdea);
  }

  async getVideoIdeaById(id: string, userId: string): Promise<VideoIdeaRecord | null> {
    const row = await this.sql.queryOne(
      "SELECT * FROM video_ideas WHERE id = ? AND user_id = ?",
      [id, userId]
    );
    return row ? mapIdea(row) : null;
  }

  async updateVideoIdea(
    id: string,
    userId: string,
    patch: Partial<Omit<VideoIdeaRecord, "id" | "userId" | "createdAt">>
  ): Promise<VideoIdeaRecord | null> {
    const existing = await this.getVideoIdeaById(id, userId);
    if (!existing) return null;
    const merged: VideoIdeaRecord = { ...existing, ...patch };
    await this.sql.execute(
      `UPDATE video_ideas SET
        category = ?, title = ?, goal = ?, target_audience = ?, scene_setting = ?,
        model_action = ?, product_interaction = ?, camera_angle = ?, camera_movement = ?,
        lighting = ?, duration_seconds = ?, recommended_aspect_ratio = ?,
        prompt_vi = ?, prompt_en = ?, negative_prompt = ?,
        first_frame_suggestion = ?, last_frame_suggestion = ?,
        voiceover_script = ?, cta = ?, storyboard_json = ?, stitching_guide = ?,
        is_saved = ?
      WHERE id = ? AND user_id = ?`,
      [
        merged.category,
        merged.title,
        merged.goal,
        merged.targetAudience,
        merged.sceneSetting,
        merged.modelAction,
        merged.productInteraction,
        merged.cameraAngle,
        merged.cameraMovement,
        merged.lighting,
        merged.durationSeconds,
        merged.recommendedAspectRatio,
        merged.promptVi,
        merged.promptEn,
        merged.negativePrompt,
        merged.firstFrameSuggestion,
        merged.lastFrameSuggestion,
        merged.voiceoverScript,
        merged.cta,
        JSON.stringify(merged.storyboard),
        merged.stitchingGuide,
        merged.isSaved ? 1 : 0,
        id,
        userId,
      ]
    );
    return merged;
  }

  async deleteVideoIdea(id: string, userId: string): Promise<boolean> {
    const res = await this.sql.execute(
      "DELETE FROM video_ideas WHERE id = ? AND user_id = ?",
      [id, userId]
    );
    return res.changes > 0;
  }

  async createCollection(
    col: Omit<CollectionRecord, "createdAt">
  ): Promise<CollectionRecord> {
    const now = new Date().toISOString();
    await this.sql.execute(
      "INSERT INTO collections (id, user_id, name, description, created_at) VALUES (?, ?, ?, ?, ?)",
      [col.id, col.userId, col.name, col.description, now]
    );
    return { ...col, createdAt: now };
  }

  async listCollections(userId: string): Promise<CollectionRecord[]> {
    const rows = await this.sql.queryAll(
      "SELECT * FROM collections WHERE user_id = ? ORDER BY created_at DESC",
      [userId]
    );
    return rows.map((r) => ({
      id: String(r.id),
      userId: String(r.user_id),
      name: String(r.name),
      description: String(r.description ?? ""),
      createdAt: toIso(r.created_at),
    }));
  }

  async addCollectionItem(
    item: Omit<CollectionItemRecord, "createdAt">
  ): Promise<CollectionItemRecord> {
    const now = new Date().toISOString();
    await this.sql.execute(
      `INSERT INTO collection_items (id, collection_id, user_id, item_type, item_id, created_at)
       VALUES (?, ?, ?, ?, ?, ?)`,
      [item.id, item.collectionId, item.userId, item.itemType, item.itemId, now]
    );
    return { ...item, createdAt: now };
  }

  async listCollectionItems(
    collectionId: string,
    userId: string
  ): Promise<CollectionItemRecord[]> {
    const rows = await this.sql.queryAll(
      "SELECT * FROM collection_items WHERE collection_id = ? AND user_id = ? ORDER BY created_at DESC",
      [collectionId, userId]
    );
    return rows.map((r) => ({
      id: String(r.id),
      collectionId: String(r.collection_id),
      userId: String(r.user_id),
      itemType: String(r.item_type) as "asset" | "idea" | "job",
      itemId: String(r.item_id),
      createdAt: toIso(r.created_at),
    }));
  }

  async createJob(
    job: Omit<GenerationJobRecord, "createdAt" | "updatedAt" | "completedAt">,
    items: Array<Omit<GenerationJobItemRecord, "createdAt" | "updatedAt">>
  ): Promise<{ job: GenerationJobRecord; items: GenerationJobItemRecord[] }> {
    const now = new Date().toISOString();
    const stmts = [
      {
        sql: `INSERT INTO generation_jobs (
          id, user_id, job_type, provider, model, idempotency_key,
          structured_prompt_json, prompt_text, negative_prompt, reference_assets_json,
          options_json, aspect_ratio, requested_resolution, actual_resolution,
          output_count, status, progress_pct, provider_task_ids_json,
          estimated_cost_usd, actual_cost_usd, error_code, error_message, error_detail_json,
          retry_count, next_poll_at, created_at, updated_at, completed_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        params: [
          job.id,
          job.userId,
          job.jobType,
          job.provider,
          job.model,
          job.idempotencyKey,
          JSON.stringify(job.structuredPrompt),
          job.promptText,
          job.negativePrompt,
          JSON.stringify(job.referenceAssets),
          JSON.stringify(job.options),
          job.aspectRatio,
          job.requestedResolution,
          job.actualResolution,
          job.outputCount,
          job.status,
          job.progressPct,
          JSON.stringify(job.providerTaskIds),
          job.estimatedCostUsd,
          job.actualCostUsd,
          job.errorCode,
          job.errorMessage,
          job.errorDetail ? JSON.stringify(job.errorDetail) : null,
          job.retryCount,
          job.nextPollAt,
          now,
          now,
          null,
        ],
      },
      ...items.map((item) => ({
        sql: `INSERT INTO generation_job_items (
          id, job_id, user_id, item_index, provider_task_id, status,
          output_asset_id, mime_type, actual_width, actual_height, duration_seconds,
          provider_result_url, error_message, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        params: [
          item.id,
          item.jobId,
          item.userId,
          item.itemIndex,
          item.providerTaskId,
          item.status,
          item.outputAssetId,
          item.mimeType,
          item.actualWidth,
          item.actualHeight,
          item.durationSeconds,
          item.providerResultUrl,
          item.errorMessage,
          now,
          now,
        ],
      })),
    ];

    await this.sql.executeBatch(stmts);
    return {
      job: { ...job, createdAt: now, updatedAt: now, completedAt: null },
      items: items.map((i) => ({ ...i, createdAt: now, updatedAt: now })),
    };
  }

  async getJobById(
    id: string,
    userId?: string
  ): Promise<{ job: GenerationJobRecord; items: GenerationJobItemRecord[] } | null> {
    const jobRow = userId
      ? await this.sql.queryOne(
          "SELECT * FROM generation_jobs WHERE id = ? AND user_id = ?",
          [id, userId]
        )
      : await this.sql.queryOne("SELECT * FROM generation_jobs WHERE id = ?", [id]);
    if (!jobRow) return null;
    const itemRows = await this.sql.queryAll(
      "SELECT * FROM generation_job_items WHERE job_id = ? ORDER BY item_index ASC",
      [id]
    );
    return { job: mapJob(jobRow), items: itemRows.map(mapJobItem) };
  }

  async getJobByIdempotencyKey(
    userId: string,
    idempotencyKey: string
  ): Promise<{ job: GenerationJobRecord; items: GenerationJobItemRecord[] } | null> {
    const jobRow = await this.sql.queryOne(
      "SELECT * FROM generation_jobs WHERE user_id = ? AND idempotency_key = ?",
      [userId, idempotencyKey]
    );
    if (!jobRow) return null;
    const itemRows = await this.sql.queryAll(
      "SELECT * FROM generation_job_items WHERE job_id = ? ORDER BY item_index ASC",
      [String(jobRow.id)]
    );
    return { job: mapJob(jobRow), items: itemRows.map(mapJobItem) };
  }

  async getJobByProviderTaskId(
    providerTaskId: string
  ): Promise<{ job: GenerationJobRecord; items: GenerationJobItemRecord[] } | null> {
    const itemRow = await this.sql.queryOne(
      "SELECT job_id FROM generation_job_items WHERE provider_task_id = ?",
      [providerTaskId]
    );
    if (!itemRow) return null;
    return this.getJobById(String(itemRow.job_id));
  }

  async listJobs(filter: JobsQueryFilter): Promise<PaginatedResult<GenerationJobRecord>> {
    const page = Math.max(1, filter.page ?? 1);
    const pageSize = Math.min(100, Math.max(1, filter.pageSize ?? 20));
    const offset = (page - 1) * pageSize;

    const clauses: string[] = [];
    const params: unknown[] = [];
    if (filter.userId) {
      clauses.push("user_id = ?");
      params.push(filter.userId);
    }
    if (filter.jobType) {
      clauses.push("job_type = ?");
      params.push(filter.jobType);
    }
    if (filter.model) {
      clauses.push("model = ?");
      params.push(filter.model);
    }
    if (filter.status) {
      clauses.push("status = ?");
      params.push(filter.status);
    }
    if (filter.dateFrom) {
      clauses.push("created_at >= ?");
      params.push(filter.dateFrom);
    }
    if (filter.dateTo) {
      clauses.push("created_at <= ?");
      params.push(filter.dateTo);
    }

    const whereSql = clauses.length > 0 ? `WHERE ${clauses.join(" AND ")}` : "";
    const countRow = await this.sql.queryOne<{ total: number | string }>(
      `SELECT COUNT(*) AS total FROM generation_jobs ${whereSql}`,
      params
    );
    const rows = await this.sql.queryAll(
      `SELECT * FROM generation_jobs ${whereSql} ORDER BY created_at DESC LIMIT ? OFFSET ?`,
      [...params, pageSize, offset]
    );

    return {
      items: rows.map(mapJob),
      total: Number(countRow?.total ?? 0),
      page,
      pageSize,
    };
  }

  async listDuePollingJobs(nowIso: string, limit = 10): Promise<GenerationJobRecord[]> {
    const rows = await this.sql.queryAll(
      `SELECT * FROM generation_jobs
       WHERE status IN ('queued', 'validating', 'submitting', 'processing', 'downloading')
         AND (next_poll_at IS NULL OR next_poll_at <= ?)
       ORDER BY updated_at ASC LIMIT ?`,
      [nowIso, limit]
    );
    return rows.map(mapJob);
  }

  async countActiveJobs(userId: string, types: JobType[]): Promise<number> {
    if (types.length === 0) return 0;
    const placeholders = types.map(() => "?").join(",");
    const staleCutoff = new Date(Date.now() - 10 * 60 * 1000).toISOString();
    const row = await this.sql.queryOne<{ cnt: number | string }>(
      `SELECT COUNT(*) AS cnt FROM generation_jobs
       WHERE user_id = ?
         AND job_type IN (${placeholders})
         AND status IN ('queued', 'validating', 'submitting', 'processing', 'downloading')
         AND updated_at >= ?`,
      [userId, ...types, staleCutoff]
    );
    return Number(row?.cnt ?? 0);
  }

  async updateJob(
    id: string,
    patch: Partial<Omit<GenerationJobRecord, "id" | "userId" | "createdAt">>
  ): Promise<void> {
    const sets: string[] = [];
    const params: unknown[] = [];

    if (patch.status !== undefined) {
      sets.push("status = ?");
      params.push(patch.status);
    }
    if (patch.progressPct !== undefined) {
      sets.push("progress_pct = ?");
      params.push(patch.progressPct);
    }
    if (patch.actualResolution !== undefined) {
      sets.push("actual_resolution = ?");
      params.push(patch.actualResolution);
    }
    if (patch.providerTaskIds !== undefined) {
      sets.push("provider_task_ids_json = ?");
      params.push(JSON.stringify(patch.providerTaskIds));
    }
    if (patch.referenceAssets !== undefined) {
      sets.push("reference_assets_json = ?");
      params.push(JSON.stringify(patch.referenceAssets));
    }
    if (patch.options !== undefined) {
      sets.push("options_json = ?");
      params.push(JSON.stringify(patch.options));
    }
    if (patch.estimatedCostUsd !== undefined) {
      sets.push("estimated_cost_usd = ?");
      params.push(patch.estimatedCostUsd);
    }
    if (patch.actualCostUsd !== undefined) {
      sets.push("actual_cost_usd = ?");
      params.push(patch.actualCostUsd);
    }
    if (patch.errorCode !== undefined) {
      sets.push("error_code = ?");
      params.push(patch.errorCode);
    }
    if (patch.errorMessage !== undefined) {
      sets.push("error_message = ?");
      params.push(patch.errorMessage);
    }
    if (patch.errorDetail !== undefined) {
      sets.push("error_detail_json = ?");
      params.push(patch.errorDetail ? JSON.stringify(patch.errorDetail) : null);
    }
    if (patch.retryCount !== undefined) {
      sets.push("retry_count = ?");
      params.push(patch.retryCount);
    }
    if (patch.nextPollAt !== undefined) {
      sets.push("next_poll_at = ?");
      params.push(patch.nextPollAt);
    }
    if (patch.completedAt !== undefined) {
      sets.push("completed_at = ?");
      params.push(patch.completedAt);
    }

    sets.push("updated_at = ?");
    params.push(new Date().toISOString());
    params.push(id);

    await this.sql.execute(
      `UPDATE generation_jobs SET ${sets.join(", ")} WHERE id = ?`,
      params
    );
  }

  async claimJobForProcessing(
    id: string,
    fromStatuses: JobStatus[],
    toStatus: JobStatus
  ): Promise<boolean> {
    if (fromStatuses.length === 0) return false;
    const placeholders = fromStatuses.map(() => "?").join(",");
    const now = new Date().toISOString();
    const res = await this.sql.execute(
      `UPDATE generation_jobs SET status = ?, updated_at = ? WHERE id = ? AND status IN (${placeholders})`,
      [toStatus, now, id, ...fromStatuses]
    );
    return res.changes > 0;
  }

  async reclaimStaleJobForProcessing(
    id: string,
    staleBeforeIso: string,
    toStatus: JobStatus
  ): Promise<boolean> {
    const now = new Date().toISOString();
    const res = await this.sql.execute(
      `UPDATE generation_jobs
       SET status = ?, updated_at = ?
       WHERE id = ?
         AND (
           (status = 'queued' AND updated_at < ?)
           OR (status IN ('validating', 'submitting', 'processing', 'downloading') AND updated_at < ?)
         )`,
      [toStatus, now, id, staleBeforeIso, staleBeforeIso]
    );
    return res.changes > 0;
  }

  async claimJobItemForProcessing(
    id: string,
    fromStatuses: JobStatus[],
    toStatus: JobStatus
  ): Promise<boolean> {
    if (fromStatuses.length === 0) return false;
    const placeholders = fromStatuses.map(() => "?").join(",");
    const now = new Date().toISOString();
    const res = await this.sql.execute(
      `UPDATE generation_job_items
       SET status = ?, updated_at = ?
       WHERE id = ?
         AND status IN (${placeholders})
         AND output_asset_id IS NULL`,
      [toStatus, now, id, ...fromStatuses]
    );
    return res.changes > 0;
  }

  async updateJobItem(
    id: string,
    patch: Partial<Omit<GenerationJobItemRecord, "id" | "jobId" | "userId" | "itemIndex" | "createdAt">>
  ): Promise<void> {
    const sets: string[] = [];
    const params: unknown[] = [];
    if (patch.providerTaskId !== undefined) {
      sets.push("provider_task_id = ?");
      params.push(patch.providerTaskId);
    }
    if (patch.status !== undefined) {
      sets.push("status = ?");
      params.push(patch.status);
    }
    if (patch.outputAssetId !== undefined) {
      sets.push("output_asset_id = ?");
      params.push(patch.outputAssetId);
    }
    if (patch.mimeType !== undefined) {
      sets.push("mime_type = ?");
      params.push(patch.mimeType);
    }
    if (patch.actualWidth !== undefined) {
      sets.push("actual_width = ?");
      params.push(patch.actualWidth);
    }
    if (patch.actualHeight !== undefined) {
      sets.push("actual_height = ?");
      params.push(patch.actualHeight);
    }
    if (patch.durationSeconds !== undefined) {
      sets.push("duration_seconds = ?");
      params.push(patch.durationSeconds);
    }
    if (patch.providerResultUrl !== undefined) {
      sets.push("provider_result_url = ?");
      params.push(patch.providerResultUrl);
    }
    if (patch.errorMessage !== undefined) {
      sets.push("error_message = ?");
      params.push(patch.errorMessage);
    }

    sets.push("updated_at = ?");
    params.push(new Date().toISOString());
    params.push(id);

    await this.sql.execute(
      `UPDATE generation_job_items SET ${sets.join(", ")} WHERE id = ?`,
      params
    );
  }

  async deleteJobs(ids: string[], userId: string): Promise<number> {
    if (ids.length === 0) return 0;
    const placeholders = ids.map(() => "?").join(",");
    const res = await this.sql.execute(
      `DELETE FROM generation_jobs WHERE user_id = ? AND id IN (${placeholders})`,
      [userId, ...ids]
    );
    return res.changes;
  }

  async incrementRateLimit(bucketKey: string, windowMs: number): Promise<number> {
    const now = Date.now();
    const cutoff = now - windowMs;
    await this.sql.execute(
      `INSERT INTO rate_limit_buckets (bucket_key, window_start_ms, count)
       VALUES (?, ?, 1)
       ON CONFLICT(bucket_key) DO UPDATE SET
         count = CASE WHEN rate_limit_buckets.window_start_ms < ? THEN 1 ELSE rate_limit_buckets.count + 1 END,
         window_start_ms = CASE WHEN rate_limit_buckets.window_start_ms < ? THEN ? ELSE rate_limit_buckets.window_start_ms END`,
      [bucketKey, now, cutoff, cutoff, now]
    );
    const row = await this.sql.queryOne<{ count: number | string }>(
      "SELECT count FROM rate_limit_buckets WHERE bucket_key = ?",
      [bucketKey]
    );
    return Number(row?.count ?? 1);
  }
}
