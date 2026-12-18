import type {
  AtlasAngleVariant,
  AtlasAssetRecord,
  AtlasKind,
  AtlasMirrorStatus,
  AtlasQueryFilter,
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
  SocialVideoQueryFilter,
  SocialVideoRecord,
  UserAssetKind,
  UserAssetRecord,
  UserRecord,
  UserRole,
  VideoIdeaRecord,
} from "./types";

interface JsonStoreState {
  users: UserRecord[];
  sessions: SessionRecord[];
  userAssets: UserAssetRecord[];
  socialAtlasAssets: AtlasAssetRecord[];
  socialVideos: SocialVideoRecord[];
  products: ProductRecord[];
  characterProfiles: CharacterProfileRecord[];
  videoIdeas: VideoIdeaRecord[];
  collections: CollectionRecord[];
  collectionItems: CollectionItemRecord[];
  jobs: GenerationJobRecord[];
  jobItems: GenerationJobItemRecord[];
}

function emptyState(): JsonStoreState {
  return {
    users: [],
    sessions: [],
    userAssets: [],
    socialAtlasAssets: [],
    socialVideos: [],
    products: [],
    characterProfiles: [],
    videoIdeas: [],
    collections: [],
    collectionItems: [],
    jobs: [],
    jobItems: [],
  };
}

function parseSqlValuesLine(line: string): Array<string | number | null> | null {
  const trimmed = line.trim();
  if (!trimmed.startsWith("(")) return null;
  const values: Array<string | number | null> = [];
  let i = 1;
  const len = trimmed.length;

  while (i < len) {
    while (i < len && trimmed[i] === " ") i += 1;
    if (i >= len || trimmed[i] === ")") break;

    if (trimmed[i] === "'") {
      i += 1;
      let buf = "";
      while (i < len) {
        if (trimmed[i] === "'") {
          if (trimmed[i + 1] === "'") {
            buf += "'";
            i += 2;
            continue;
          }
          i += 1;
          break;
        }
        buf += trimmed[i];
        i += 1;
      }
      values.push(buf);
    } else {
      let token = "";
      while (i < len && trimmed[i] !== "," && trimmed[i] !== ")") {
        token += trimmed[i];
        i += 1;
      }
      const t = token.trim();
      if (t.toUpperCase() === "NULL" || t === "") {
        values.push(null);
      } else {
        const num = Number(t);
        values.push(Number.isFinite(num) ? num : t);
      }
    }

    while (i < len && trimmed[i] === " ") i += 1;
    if (trimmed[i] === ",") i += 1;
  }

  return values.length >= 29 ? values : null;
}

const RAW_GITHUB_PREFIX =
  "https://raw.githubusercontent.com/viberesource/RuiC-PoseAtlas/main/";
const OFFICIAL_CDN_PREFIX = "https://hruiccc.github.io/RuiC-PoseAtlas/";

function normalizeCdn(raw: string | null): string | null {
  if (!raw) return null;
  return raw.split(RAW_GITHUB_PREFIX).join(OFFICIAL_CDN_PREFIX);
}

let cachedParsedAtlasCatalog: AtlasAssetRecord[] | null = null;

async function loadBundledPoseAtlasCatalog(): Promise<AtlasAssetRecord[]> {
  if (cachedParsedAtlasCatalog) return cachedParsedAtlasCatalog;
  if (typeof process === "undefined" || !process.versions?.node) {
    cachedParsedAtlasCatalog = [];
    return cachedParsedAtlasCatalog;
  }

  try {
    const [fs, path] = await Promise.all([
      import(/* webpackIgnore: true */ "node:fs"),
      import(/* webpackIgnore: true */ "node:path"),
    ]);
    const seedPath = path.resolve(
      process.cwd(),
      "netlify",
      "database",
      "migrations",
      "20261215000200_seed_pose_atlas.sql"
    );
    if (!fs.existsSync(seedPath)) {
      cachedParsedAtlasCatalog = [];
      return cachedParsedAtlasCatalog;
    }

    const rawSql = fs.readFileSync(seedPath, "utf8");
    const lines = rawSql.split(/\r?\n/);
    const now = new Date().toISOString();
    const out: AtlasAssetRecord[] = [];

    for (const line of lines) {
      const tuple = parseSqlValuesLine(line);
      if (!tuple) continue;

      const anglesRaw = normalizeCdn(tuple[15] !== null ? String(tuple[15]) : "[]") ?? "[]";
      let angles: AtlasAngleVariant[] = [];
      try {
        angles = JSON.parse(anglesRaw) as AtlasAngleVariant[];
      } catch {
        angles = [];
      }
      let styleTags: string[] = [];
      try {
        styleTags = JSON.parse(String(tuple[13] ?? "[]")) as string[];
      } catch {
        styleTags = [];
      }
      let names: Record<string, string> = {};
      try {
        names = JSON.parse(String(tuple[16] ?? "{}")) as Record<string, string>;
      } catch {
        names = {};
      }
      let rawMetadata: Record<string, unknown> = {};
      try {
        rawMetadata = JSON.parse(String(tuple[28] ?? "{}")) as Record<string, unknown>;
      } catch {
        rawMetadata = {};
      }

      out.push({
        id: String(tuple[0]),
        atlasKind: String(tuple[1]) as AtlasKind,
        externalCode: String(tuple[2] ?? ""),
        title: String(tuple[3] ?? ""),
        subtitle: String(tuple[4] ?? ""),
        category: String(tuple[5] ?? ""),
        subCategory: String(tuple[6] ?? ""),
        genderPresentation: String(tuple[7] ?? "unspecified"),
        hairKey: String(tuple[8] ?? ""),
        hairStyle: String(tuple[9] ?? ""),
        colorKey: String(tuple[10] ?? ""),
        materialKey: String(tuple[11] ?? ""),
        seasonKey: String(tuple[12] ?? ""),
        styleTags,
        poseAction: String(tuple[14] ?? ""),
        angles,
        names,
        width: typeof tuple[17] === "number" ? tuple[17] : null,
        height: typeof tuple[18] === "number" ? tuple[18] : null,
        expectedBytes: typeof tuple[19] === "number" ? tuple[19] : null,
        remoteThumbUrl: normalizeCdn(tuple[20] !== null ? String(tuple[20]) : null),
        remoteFullUrl: normalizeCdn(tuple[21] !== null ? String(tuple[21]) : null),
        storageThumbKey: tuple[22] !== null ? String(tuple[22]) : null,
        storageFullKey: tuple[23] !== null ? String(tuple[23]) : null,
        mirrorStatus: String(tuple[24] ?? "remote_only") as AtlasMirrorStatus,
        sourceName: String(tuple[25] ?? ""),
        license: String(tuple[26] ?? ""),
        sourceUrl: String(tuple[27] ?? ""),
        rawMetadata,
        createdAt: now,
      });
    }

    cachedParsedAtlasCatalog = out;
    return out;
  } catch {
    cachedParsedAtlasCatalog = [];
    return [];
  }
}

/**
 * Zero-dependency pure-TypeScript DatabaseProvider fallback used automatically when:
 * - Running on Node.js < 22.5 (e.g., Vercel projects set to Node 20.x without `node:sqlite`), or
 * - Running in Cloudflare Workers preview before D1 binding `DB` is attached.
 */
export async function createJsonLocalDatabaseProvider(
  dbPath?: string
): Promise<DatabaseProvider> {
  const isMemory = dbPath === ":memory:" || typeof process === "undefined" || !process.versions?.node;
  let state: JsonStoreState = emptyState();
  let saveFn: () => void = () => {};

  if (!isMemory) {
    try {
      const [fs, path, os] = await Promise.all([
        import(/* webpackIgnore: true */ "node:fs"),
        import(/* webpackIgnore: true */ "node:path"),
        import(/* webpackIgnore: true */ "node:os"),
      ]);
      const isServerless = Boolean(
        process.env.VERCEL ||
          process.env.NETLIFY ||
          process.env.LAMBDA_TASK_ROOT ||
          process.env.AWS_LAMBDA_FUNCTION_NAME
      );
      let filePath: string;
      if (dbPath) {
        filePath = dbPath.endsWith(".json") ? dbPath : `${dbPath}.json`;
      } else if (isServerless) {
        const dir = path.join(os.tmpdir(), "ai-model-video-studio");
        fs.mkdirSync(dir, { recursive: true });
        filePath = path.join(dir, "studio-db.json");
      } else {
        const dir = path.resolve(process.cwd(), ".local-data");
        fs.mkdirSync(dir, { recursive: true });
        filePath = path.join(dir, "studio-db.json");
      }

      if (fs.existsSync(filePath)) {
        try {
          const loaded = JSON.parse(fs.readFileSync(filePath, "utf8")) as Partial<JsonStoreState>;
          state = { ...emptyState(), ...loaded };
        } catch {
          state = emptyState();
        }
      }

      saveFn = () => {
        try {
          fs.mkdirSync(path.dirname(filePath), { recursive: true });
          fs.writeFileSync(filePath, JSON.stringify(state), "utf8");
        } catch {
          // Best-effort persistence on ephemeral serverless filesystem
        }
      };
    } catch {
      // Pure in-memory mode
    }
  }

  const atlasMap = new Map<string, AtlasAssetRecord>();
  if (dbPath !== ":memory:") {
    const initialAtlas = await loadBundledPoseAtlasCatalog();
    for (const item of initialAtlas) atlasMap.set(item.id, item);
  }
  for (const socialItem of state.socialAtlasAssets ?? []) {
    atlasMap.set(socialItem.id, socialItem);
  }
  const rateLimits = new Map<string, { windowStartMs: number; count: number }>();

  return {
    adapterName: "sqlite-local",
    async healthCheck() {
      return { ok: true, latencyMs: 1, message: "Zero-config local store active." };
    },

    async getUserById(id) {
      return state.users.find((u) => u.id === id) ?? null;
    },
    async getUserByEmail(email) {
      const norm = email.trim().toLowerCase();
      return state.users.find((u) => u.email.toLowerCase() === norm) ?? null;
    },
    async listUsers() {
      return [...state.users].sort((a, b) => b.createdAt.localeCompare(a.createdAt));
    },
    async createUser(user) {
      const now = new Date().toISOString();
      const rec: UserRecord = {
        ...user,
        email: user.email.trim().toLowerCase(),
        createdAt: now,
        updatedAt: now,
      };
      state.users = state.users.filter(
        (u) => u.id !== rec.id && u.email.toLowerCase() !== rec.email
      );
      state.users.push(rec);
      saveFn();
      return rec;
    },
    async updateUserRole(id, role: UserRole) {
      const found = state.users.find((u) => u.id === id);
      if (found) {
        found.role = role;
        found.updatedAt = new Date().toISOString();
        saveFn();
      }
    },
    async updateUserPassword(id, passwordHash, role) {
      const found = state.users.find((u) => u.id === id);
      if (found) {
        found.passwordHash = passwordHash;
        if (role) found.role = role;
        found.updatedAt = new Date().toISOString();
        saveFn();
      }
    },
    async createSession(session) {
      const rec: SessionRecord = { ...session, createdAt: new Date().toISOString() };
      state.sessions = state.sessions.filter((s) => s.id !== rec.id);
      state.sessions.push(rec);
      saveFn();
      return rec;
    },
    async getSessionById(id) {
      return state.sessions.find((s) => s.id === id) ?? null;
    },
    async deleteSession(id) {
      state.sessions = state.sessions.filter((s) => s.id !== id);
      saveFn();
    },

    async upsertAtlasAssets(assets) {
      const now = new Date().toISOString();
      let persistedSocial = false;
      for (const a of assets) {
        const existing = atlasMap.get(a.id);
        const rec: AtlasAssetRecord = { ...a, createdAt: existing?.createdAt ?? now };
        atlasMap.set(a.id, rec);
        if (
          ["tiktok", "facebook", "instagram"].includes(
            (a.sourceName || "").trim().toLowerCase()
          )
        ) {
          state.socialAtlasAssets = (state.socialAtlasAssets ?? []).filter(
            (x) => x.id !== a.id
          );
          state.socialAtlasAssets.unshift(rec);
          persistedSocial = true;
        }
      }
      if (persistedSocial) saveFn();
      return assets.length;
    },
    async queryAtlasAssets(filter: AtlasQueryFilter): Promise<PaginatedResult<AtlasAssetRecord>> {
      const page = Math.max(1, filter.page ?? 1);
      const pageSize = Math.min(100, Math.max(1, filter.pageSize ?? 24));
      const q = filter.search?.trim().toLowerCase();
      const srcFilter = filter.sourceName?.trim().toLowerCase();

      const filtered = Array.from(atlasMap.values()).filter((a) => {
        if (filter.kind && a.atlasKind !== filter.kind) return false;
        if (srcFilter && (a.sourceName || "").trim().toLowerCase() !== srcFilter) {
          return false;
        }
        if (filter.category && a.category !== filter.category) return false;
        if (filter.hairKey && a.hairKey !== filter.hairKey) return false;
        if (filter.colorKey && a.colorKey !== filter.colorKey) return false;
        if (filter.materialKey && a.materialKey !== filter.materialKey) return false;
        if (filter.seasonKey && a.seasonKey !== filter.seasonKey) return false;
        if (filter.poseAction && a.poseAction !== filter.poseAction) return false;
        if (
          filter.genderPresentation &&
          a.genderPresentation !== filter.genderPresentation
        ) {
          return false;
        }
        if (filter.mirrorStatus && a.mirrorStatus !== filter.mirrorStatus) return false;
        if (q) {
          const hay = `${a.externalCode} ${a.title} ${a.subtitle} ${a.hairStyle} ${a.styleTags.join(" ")}`.toLowerCase();
          if (!hay.includes(q)) return false;
        }
        return true;
      });

      filtered.sort((a, b) => {
        const aSocial = ["tiktok", "facebook", "instagram"].includes(
          (a.sourceName || "").toLowerCase()
        );
        const bSocial = ["tiktok", "facebook", "instagram"].includes(
          (b.sourceName || "").toLowerCase()
        );
        if (aSocial !== bSocial) return aSocial ? -1 : 1;
        if (aSocial && bSocial) return b.createdAt.localeCompare(a.createdAt);
        return a.externalCode.localeCompare(b.externalCode);
      });

      const start = (page - 1) * pageSize;
      return {
        items: filtered.slice(start, start + pageSize),
        total: filtered.length,
        page,
        pageSize,
      };
    },
    async getAtlasAssetById(id) {
      return atlasMap.get(id) ?? null;
    },
    async getAtlasSummary() {
      const totalByKind: Record<string, number> = {};
      const mirrorByStatus: Record<string, number> = {};
      const modelBySource: Record<string, number> = {};
      const categories = new Set<string>();
      const hairs = new Set<string>();
      const colors = new Set<string>();
      const materials = new Set<string>();
      const seasons = new Set<string>();
      const poseActions = new Set<string>();

      for (const a of atlasMap.values()) {
        totalByKind[a.atlasKind] = (totalByKind[a.atlasKind] ?? 0) + 1;
        mirrorByStatus[a.mirrorStatus] = (mirrorByStatus[a.mirrorStatus] ?? 0) + 1;
        if (a.atlasKind === "model") {
          const src = (a.sourceName || "RuiC-PoseAtlas").trim() || "RuiC-PoseAtlas";
          modelBySource[src] = (modelBySource[src] ?? 0) + 1;
        }
        if (a.category) categories.add(a.category);
        if (a.hairKey) hairs.add(a.hairKey);
        if (a.colorKey) colors.add(a.colorKey);
        if (a.materialKey) materials.add(a.materialKey);
        if (a.seasonKey) seasons.add(a.seasonKey);
        if (a.poseAction) poseActions.add(a.poseAction);
      }

      return {
        totalByKind,
        mirrorByStatus,
        modelBySource,
        facets: {
          categories: [...categories].sort(),
          hairs: [...hairs].sort(),
          colors: [...colors].sort(),
          materials: [...materials].sort(),
          seasons: [...seasons].sort(),
          poseActions: [...poseActions].sort(),
        },
      };
    },
    async updateAtlasMirrorStatus(id, status, thumbKey, fullKey) {
      const item = atlasMap.get(id);
      if (item) {
        item.mirrorStatus = status;
        if (thumbKey !== undefined) item.storageThumbKey = thumbKey;
        if (fullKey !== undefined) item.storageFullKey = fullKey;
      }
    },
    async deleteSocialAtlasAssets(ids) {
      const idSet = new Set(ids.map((s) => s.trim()).filter(Boolean));
      let deleted = 0;
      for (const id of idSet) {
        const existing = atlasMap.get(id);
        if (
          existing &&
          ["tiktok", "facebook", "instagram"].includes(
            (existing.sourceName || "").trim().toLowerCase()
          )
        ) {
          atlasMap.delete(id);
          deleted += 1;
        }
      }
      if (deleted > 0) {
        state.socialAtlasAssets = (state.socialAtlasAssets ?? []).filter(
          (x) => !idSet.has(x.id)
        );
        saveFn();
      }
      return deleted;
    },

    async upsertSocialVideos(videos) {
      const now = new Date().toISOString();
      state.socialVideos = state.socialVideos ?? [];
      for (const v of videos) {
        const idx = state.socialVideos.findIndex((x) => x.id === v.id);
        const rec: SocialVideoRecord = {
          ...v,
          createdAt: idx >= 0 ? state.socialVideos[idx].createdAt : now,
        };
        if (idx >= 0) {
          state.socialVideos[idx] = rec;
        } else {
          state.socialVideos.unshift(rec);
        }
      }
      saveFn();
      return videos.length;
    },
    async querySocialVideos(filter: SocialVideoQueryFilter) {
      const page = Math.max(1, filter.page ?? 1);
      const pageSize = Math.min(100, Math.max(1, filter.pageSize ?? 24));
      const q = filter.search?.trim().toLowerCase();
      const all = state.socialVideos ?? [];
      const filtered = all.filter((v) => {
        if (filter.userId && v.userId !== filter.userId) return false;
        if (filter.platform && v.platform !== filter.platform) return false;
        if (q) {
          const hay = `${v.title} ${v.authorHandle} ${v.externalCode} ${v.sourcePostUrl} ${(v.tags ?? []).join(" ")}`.toLowerCase();
          if (!hay.includes(q)) return false;
        }
        return true;
      });
      filtered.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
      const start = (page - 1) * pageSize;
      return {
        items: filtered.slice(start, start + pageSize),
        total: filtered.length,
        page,
        pageSize,
      };
    },
    async getSocialVideoById(id, userId) {
      const all = state.socialVideos ?? [];
      return (
        all.find((v) => v.id === id && (!userId || v.userId === userId)) ?? null
      );
    },
    async getSocialVideoSummary(userId) {
      const all = (state.socialVideos ?? []).filter(
        (v) => !userId || v.userId === userId
      );
      const byPlatform: Record<string, number> = {
        tiktok: 0,
        facebook: 0,
        instagram: 0,
      };
      for (const v of all) {
        byPlatform[v.platform] = (byPlatform[v.platform] ?? 0) + 1;
      }
      return { total: all.length, byPlatform };
    },
    async deleteSocialVideos(ids, userId) {
      const idSet = new Set(ids.map((s) => s.trim()).filter(Boolean));
      const before = (state.socialVideos ?? []).length;
      state.socialVideos = (state.socialVideos ?? []).filter(
        (v) => !(v.userId === userId && idSet.has(v.id))
      );
      const removed = before - state.socialVideos.length;
      if (removed > 0) saveFn();
      return removed;
    },

    async createUserAsset(asset) {
      const rec: UserAssetRecord = { ...asset, createdAt: new Date().toISOString() };
      state.userAssets = state.userAssets.filter((a) => a.id !== rec.id);
      state.userAssets.unshift(rec);
      saveFn();
      return rec;
    },
    async getUserAssetById(id, userId) {
      return state.userAssets.find((a) => a.id === id && a.userId === userId) ?? null;
    },
    async getUserAssetByStorageKey(storageKey) {
      return state.userAssets.find((a) => a.storageKey === storageKey) ?? null;
    },
    async listUserAssets(userId, kind?: UserAssetKind, limit = 80) {
      return state.userAssets
        .filter((a) => a.userId === userId && (!kind || a.assetKind === kind))
        .slice(0, limit);
    },
    async deleteUserAsset(id, userId) {
      const prev = state.userAssets.length;
      state.userAssets = state.userAssets.filter(
        (a) => !(a.id === id && a.userId === userId)
      );
      if (state.userAssets.length !== prev) saveFn();
      return state.userAssets.length !== prev;
    },

    async createProduct(product) {
      const now = new Date().toISOString();
      const rec: ProductRecord = { ...product, createdAt: now, updatedAt: now };
      state.products.unshift(rec);
      saveFn();
      return rec;
    },
    async listProducts(userId) {
      return state.products.filter((p) => p.userId === userId);
    },
    async getProductById(id, userId) {
      return state.products.find((p) => p.id === id && p.userId === userId) ?? null;
    },
    async updateProduct(id, userId, patch) {
      const found = state.products.find((p) => p.id === id && p.userId === userId);
      if (!found) return null;
      Object.assign(found, patch, { updatedAt: new Date().toISOString() });
      saveFn();
      return found;
    },
    async deleteProduct(id, userId) {
      const prev = state.products.length;
      state.products = state.products.filter((p) => !(p.id === id && p.userId === userId));
      if (state.products.length !== prev) saveFn();
      return state.products.length !== prev;
    },

    async createCharacterProfile(profile) {
      const now = new Date().toISOString();
      const rec: CharacterProfileRecord = { ...profile, createdAt: now, updatedAt: now };
      state.characterProfiles.unshift(rec);
      saveFn();
      return rec;
    },
    async listCharacterProfiles(userId) {
      return state.characterProfiles.filter((c) => c.userId === userId);
    },
    async getCharacterProfileById(id, userId) {
      return (
        state.characterProfiles.find((c) => c.id === id && c.userId === userId) ?? null
      );
    },
    async updateCharacterProfile(id, userId, patch) {
      const found = state.characterProfiles.find(
        (c) => c.id === id && c.userId === userId
      );
      if (!found) return null;
      Object.assign(found, patch, { updatedAt: new Date().toISOString() });
      saveFn();
      return found;
    },
    async deleteCharacterProfile(id, userId) {
      const prev = state.characterProfiles.length;
      state.characterProfiles = state.characterProfiles.filter(
        (c) => !(c.id === id && c.userId === userId)
      );
      if (state.characterProfiles.length !== prev) saveFn();
      return state.characterProfiles.length !== prev;
    },

    async createVideoIdeas(ideas) {
      const now = new Date().toISOString();
      const created: VideoIdeaRecord[] = ideas.map((i) => ({ ...i, createdAt: now }));
      state.videoIdeas.unshift(...created);
      saveFn();
      return created;
    },
    async listVideoIdeas(userId, savedOnly) {
      return state.videoIdeas.filter(
        (i) => i.userId === userId && (!savedOnly || i.isSaved)
      );
    },
    async getVideoIdeaById(id, userId) {
      return state.videoIdeas.find((i) => i.id === id && i.userId === userId) ?? null;
    },
    async updateVideoIdea(id, userId, patch) {
      const found = state.videoIdeas.find((i) => i.id === id && i.userId === userId);
      if (!found) return null;
      Object.assign(found, patch);
      saveFn();
      return found;
    },
    async deleteVideoIdea(id, userId) {
      const prev = state.videoIdeas.length;
      state.videoIdeas = state.videoIdeas.filter(
        (i) => !(i.id === id && i.userId === userId)
      );
      if (state.videoIdeas.length !== prev) saveFn();
      return state.videoIdeas.length !== prev;
    },

    async createCollection(col) {
      const rec: CollectionRecord = { ...col, createdAt: new Date().toISOString() };
      state.collections.unshift(rec);
      saveFn();
      return rec;
    },
    async listCollections(userId) {
      return state.collections.filter((c) => c.userId === userId);
    },
    async addCollectionItem(item) {
      const rec: CollectionItemRecord = { ...item, createdAt: new Date().toISOString() };
      state.collectionItems.push(rec);
      saveFn();
      return rec;
    },
    async listCollectionItems(collectionId, userId) {
      return state.collectionItems.filter(
        (ci) => ci.collectionId === collectionId && ci.userId === userId
      );
    },

    async createJob(job, items) {
      const now = new Date().toISOString();
      const jobRec: GenerationJobRecord = {
        ...job,
        createdAt: now,
        updatedAt: now,
        completedAt: null,
      };
      const itemRecs: GenerationJobItemRecord[] = items.map((it) => ({
        ...it,
        createdAt: now,
        updatedAt: now,
      }));
      state.jobs.unshift(jobRec);
      state.jobItems.push(...itemRecs);
      saveFn();
      return { job: jobRec, items: itemRecs };
    },
    async getJobById(id, userId) {
      const job = state.jobs.find(
        (j) => j.id === id && (!userId || j.userId === userId)
      );
      if (!job) return null;
      const items = state.jobItems
        .filter((it) => it.jobId === id)
        .sort((a, b) => a.itemIndex - b.itemIndex);
      return { job, items };
    },
    async getJobByIdempotencyKey(userId, idempotencyKey) {
      const job = state.jobs.find(
        (j) => j.userId === userId && j.idempotencyKey === idempotencyKey
      );
      if (!job) return null;
      const items = state.jobItems
        .filter((it) => it.jobId === job.id)
        .sort((a, b) => a.itemIndex - b.itemIndex);
      return { job, items };
    },
    async getJobByProviderTaskId(providerTaskId) {
      const hitItem = state.jobItems.find((it) => it.providerTaskId === providerTaskId);
      const job = hitItem
        ? state.jobs.find((j) => j.id === hitItem.jobId)
        : state.jobs.find((j) => j.providerTaskIds.includes(providerTaskId));
      if (!job) return null;
      const items = state.jobItems
        .filter((it) => it.jobId === job.id)
        .sort((a, b) => a.itemIndex - b.itemIndex);
      return { job, items };
    },
    async listJobs(filter: JobsQueryFilter) {
      const page = Math.max(1, filter.page ?? 1);
      const pageSize = Math.min(100, Math.max(1, filter.pageSize ?? 20));
      const filtered = state.jobs.filter((j) => {
        if (filter.userId && j.userId !== filter.userId) return false;
        if (filter.jobType && j.jobType !== filter.jobType) return false;
        if (filter.model && j.model !== filter.model) return false;
        if (filter.status && j.status !== filter.status) return false;
        if (filter.dateFrom && j.createdAt < filter.dateFrom) return false;
        if (filter.dateTo && j.createdAt > filter.dateTo) return false;
        return true;
      });
      const start = (page - 1) * pageSize;
      return {
        items: filtered.slice(start, start + pageSize),
        total: filtered.length,
        page,
        pageSize,
      };
    },
    async listDuePollingJobs(nowIso, limit = 10) {
      const active = new Set<JobStatus>([
        "queued",
        "validating",
        "submitting",
        "processing",
        "downloading",
      ]);
      return state.jobs
        .filter(
          (j) =>
            active.has(j.status) &&
            (!j.nextPollAt || j.nextPollAt <= nowIso)
        )
        .slice(0, limit);
    },
    async countActiveJobs(userId, types: JobType[]) {
      const active = new Set<JobStatus>([
        "queued",
        "validating",
        "submitting",
        "processing",
        "downloading",
      ]);
      return state.jobs.filter(
        (j) =>
          j.userId === userId &&
          types.includes(j.jobType) &&
          active.has(j.status)
      ).length;
    },
    async updateJob(id, patch) {
      const job = state.jobs.find((j) => j.id === id);
      if (job) {
        Object.assign(job, patch, {
          updatedAt: patch.updatedAt ?? new Date().toISOString(),
        });
        saveFn();
      }
    },
    async claimJobForProcessing(id, fromStatuses, toStatus) {
      const job = state.jobs.find((j) => j.id === id);
      if (!job || !fromStatuses.includes(job.status)) return false;
      job.status = toStatus;
      job.updatedAt = new Date().toISOString();
      saveFn();
      return true;
    },
    async reclaimStaleJobForProcessing(id, staleBeforeIso, toStatus) {
      const job = state.jobs.find((j) => j.id === id);
      if (!job || ["completed", "failed", "cancelled"].includes(job.status)) {
        return false;
      }
      if (job.updatedAt > staleBeforeIso) return false;
      job.status = toStatus;
      job.updatedAt = new Date().toISOString();
      saveFn();
      return true;
    },
    async claimJobItemForProcessing(id, fromStatuses, toStatus) {
      const item = state.jobItems.find((it) => it.id === id);
      if (!item || !fromStatuses.includes(item.status)) return false;
      item.status = toStatus;
      item.updatedAt = new Date().toISOString();
      saveFn();
      return true;
    },
    async updateJobItem(id, patch) {
      const item = state.jobItems.find((it) => it.id === id);
      if (item) {
        Object.assign(item, patch, {
          updatedAt: patch.updatedAt ?? new Date().toISOString(),
        });
        saveFn();
      }
    },
    async deleteJobs(ids, userId) {
      const idSet = new Set(ids);
      const toRemove = new Set(
        state.jobs
          .filter((j) => idSet.has(j.id) && j.userId === userId)
          .map((j) => j.id)
      );
      if (toRemove.size === 0) return 0;
      state.jobs = state.jobs.filter((j) => !toRemove.has(j.id));
      state.jobItems = state.jobItems.filter((it) => !toRemove.has(it.jobId));
      saveFn();
      return toRemove.size;
    },

    async incrementRateLimit(bucketKey, windowMs) {
      const now = Date.now();
      const cur = rateLimits.get(bucketKey);
      if (!cur || now - cur.windowStartMs >= windowMs) {
        rateLimits.set(bucketKey, { windowStartMs: now, count: 1 });
        return 1;
      }
      cur.count += 1;
      return cur.count;
    },
  };
}
