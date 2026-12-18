import {
  POSTGRES_INITIAL_SCHEMA_STATEMENTS,
  POSTGRES_SOCIAL_VIDEOS_SCHEMA_STATEMENTS,
} from "./postgres-schema";
import { convertPlaceholdersToPostgres, type SqlExecutor, type SqlRunResult } from "./sql-dialect";
import { SqlDatabaseRepository } from "./repository";
import type { DatabaseProvider } from "./types";

interface PgClientLike {
  query(text: string, values?: unknown[]): Promise<{ rows?: unknown[]; rowCount?: number | null }>;
  release(): void;
}

interface PgPoolLike {
  query(text: string, values?: unknown[]): Promise<{ rows?: unknown[]; rowCount?: number | null }>;
  connect(): Promise<PgClientLike>;
}

// Module-scope Netlify Database client singleton (reused across serverless invocations)
let cachedNetlifyPool: PgPoolLike | null = null;
const schemaBootstrapPromises = new Map<string, Promise<void>>();
const atlasSeedPromises = new Map<string, Promise<void>>();

const CLOUD_TLS_HOST_REGEX =
  /\.(?:supabase\.co|supabase\.com|aivencloud\.com|rds\.amazonaws\.com|vercel-storage\.com|neon\.tech|render\.com|railway\.app|cockroachlabs\.cloud)$/i;

export function normalizePostgresPoolConfig(
  databaseUrl: string,
  driver: "neon" | "pg"
): {
  connectionString: string;
  max: number;
  idleTimeoutMillis: number;
  connectionTimeoutMillis: number;
  ssl?: { rejectUnauthorized: boolean };
} {
  let normalizedUrl = databaseUrl.trim();
  let autoCloudSsl = false;

  try {
    const parsed = new URL(normalizedUrl);
    const sslmode = parsed.searchParams.get("sslmode")?.toLowerCase();

    if (driver === "pg") {
      // pg 8.x defaults sslmode=require to strict CA chain checks unless uselibpqcompat=true is set,
      // which causes SELF_SIGNED_CERT_IN_CHAIN on Supabase, Aiven, RDS, and managed Postgres proxies.
      if (
        (sslmode === "require" || sslmode === "prefer") &&
        !parsed.searchParams.has("uselibpqcompat") &&
        !parsed.searchParams.has("sslrootcert")
      ) {
        parsed.searchParams.set("uselibpqcompat", "true");
        normalizedUrl = parsed.toString();
      } else if (
        !sslmode &&
        !parsed.searchParams.has("ssl") &&
        CLOUD_TLS_HOST_REGEX.test(parsed.hostname)
      ) {
        autoCloudSsl = true;
      }
    }
  } catch {
    // Keep original connectionString if non-standard URI / socket syntax
  }

  return {
    connectionString: normalizedUrl,
    max: 4,
    idleTimeoutMillis: 15_000,
    connectionTimeoutMillis: 8_000,
    ...(autoCloudSsl ? { ssl: { rejectUnauthorized: false } } : {}),
  };
}

function normalizePgParams(params: unknown[] = []): unknown[] {
  return params.map((p) => (p === undefined ? null : p));
}

function ensurePostgresAtlasSeeded(
  pool: PgPoolLike,
  cacheKey: string
): Promise<void> {
  const existing = atlasSeedPromises.get(cacheKey);
  if (existing) return existing;

  const task = (async () => {
    const countRes = await pool.query("SELECT COUNT(*)::int AS cnt FROM atlas_assets");
    const count = Number((countRes.rows?.[0] as { cnt?: number } | undefined)?.cnt ?? 0);
    if (count > 0) return;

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
    if (!fs.existsSync(seedPath)) return;

    await pool.query(fs.readFileSync(seedPath, "utf8"));

    const cdnFixPath = path.resolve(
      process.cwd(),
      "netlify",
      "database",
      "migrations",
      "20261215000300_use_official_pose_atlas_cdn_urls.sql"
    );
    if (fs.existsSync(cdnFixPath)) {
      await pool.query(fs.readFileSync(cdnFixPath, "utf8"));
    }
  })().catch((err) => {
    atlasSeedPromises.delete(cacheKey);
    console.warn(
      "[postgres] Optional PoseAtlas auto-seed warning:",
      err instanceof Error ? err.message : String(err)
    );
  });

  atlasSeedPromises.set(cacheKey, task);
  return task;
}

export async function ensurePostgresSchemaInitialized(
  pool: PgPoolLike,
  cacheKey: string,
  runtime: "cloudflare-workers" | "node"
): Promise<void> {
  const existing = schemaBootstrapPromises.get(cacheKey);
  if (existing) return existing;

  const task = (async () => {
    const probe = await pool.query(
      `SELECT
         to_regclass('public.users') AS users_tbl,
         to_regclass('public.atlas_assets') AS atlas_tbl,
         to_regclass('public.generation_job_items') AS items_tbl,
         to_regclass('public.rate_limit_buckets') AS rl_tbl,
         to_regclass('public.social_videos') AS social_tbl`
    );
    const row = (probe.rows?.[0] ?? {}) as Record<string, unknown>;
    const hasCoreSchema = Boolean(
      row.users_tbl && row.atlas_tbl && row.items_tbl && row.rl_tbl
    );

    if (!hasCoreSchema) {
      for (const ddl of POSTGRES_INITIAL_SCHEMA_STATEMENTS) {
        await pool.query(ddl);
      }
    } else if (!row.social_tbl) {
      for (const ddl of POSTGRES_SOCIAL_VIDEOS_SCHEMA_STATEMENTS) {
        await pool.query(ddl);
      }
    }

    if (runtime === "node") {
      // Kick off catalog seed asynchronously so /api/auth/login & /api/auth/me respond immediately
      void ensurePostgresAtlasSeeded(pool, cacheKey);
    }
  })();

  schemaBootstrapPromises.set(cacheKey, task);
  try {
    await task;
  } catch (err) {
    schemaBootstrapPromises.delete(cacheKey);
    throw err;
  }
}

function buildPgExecutor(
  pool: PgPoolLike,
  getPendingAtlasSeed?: () => Promise<void> | undefined
): SqlExecutor {
  const waitForAtlasSeedIfNeeded = async (sql: string) => {
    if (getPendingAtlasSeed && /\batlas_assets\b/i.test(sql)) {
      const pending = getPendingAtlasSeed();
      if (pending) await pending;
    }
  };

  return {
    dialect: "postgres",
    async queryAll<T = Record<string, unknown>>(sql: string, params: unknown[] = []): Promise<T[]> {
      await waitForAtlasSeedIfNeeded(sql);
      const res = await pool.query(
        convertPlaceholdersToPostgres(sql),
        normalizePgParams(params)
      );
      return (res.rows ?? []) as T[];
    },
    async queryOne<T = Record<string, unknown>>(sql: string, params: unknown[] = []): Promise<T | null> {
      await waitForAtlasSeedIfNeeded(sql);
      const res = await pool.query(
        convertPlaceholdersToPostgres(sql),
        normalizePgParams(params)
      );
      return (res.rows?.[0] as T) ?? null;
    },
    async execute(sql: string, params: unknown[] = []): Promise<SqlRunResult> {
      const res = await pool.query(
        convertPlaceholdersToPostgres(sql),
        normalizePgParams(params)
      );
      return { changes: Number(res.rowCount ?? 0) };
    },
    async executeBatch(statements: Array<{ sql: string; params?: unknown[] }>): Promise<void> {
      if (statements.length === 0) return;
      const client = await pool.connect();
      try {
        await client.query("BEGIN");
        for (const s of statements) {
          await client.query(
            convertPlaceholdersToPostgres(s.sql),
            normalizePgParams(s.params)
          );
        }
        await client.query("COMMIT");
      } catch (err) {
        await client.query("ROLLBACK");
        throw err;
      } finally {
        client.release();
      }
    },
  };
}

export async function createPostgresProvider(
  databaseUrl: string,
  runtime: "cloudflare-workers" | "node",
  options?: { useNetlifyDatabase?: boolean }
): Promise<DatabaseProvider> {
  const cacheKey = `${runtime}:${options?.useNetlifyDatabase ? "netlify" : "std"}:${databaseUrl}`;

  if (options?.useNetlifyDatabase && runtime === "node") {
    if (!cachedNetlifyPool) {
      const { getDatabase } = await import("@netlify/database");
      const conn = getDatabase(
        databaseUrl ? { connectionString: databaseUrl } : undefined
      );
      cachedNetlifyPool = conn.pool as unknown as PgPoolLike;
    }
    await ensurePostgresSchemaInitialized(cachedNetlifyPool, cacheKey, runtime);
    return new SqlDatabaseRepository(
      "postgres",
      buildPgExecutor(cachedNetlifyPool, () => atlasSeedPromises.get(cacheKey))
    );
  }

  if (runtime === "cloudflare-workers" || databaseUrl.includes("neon.tech")) {
    const { Pool } = await import("@neondatabase/serverless");
    const pool = new Pool(
      normalizePostgresPoolConfig(databaseUrl, "neon")
    ) as unknown as PgPoolLike;
    await ensurePostgresSchemaInitialized(pool, cacheKey, runtime);
    return new SqlDatabaseRepository(
      "postgres",
      buildPgExecutor(pool, () => atlasSeedPromises.get(cacheKey))
    );
  }

  const pgMod = await import("pg");
  const PgPool = pgMod.Pool ?? pgMod.default?.Pool;
  const pool = new PgPool(
    normalizePostgresPoolConfig(databaseUrl, "pg")
  ) as unknown as PgPoolLike;
  await ensurePostgresSchemaInitialized(pool, cacheKey, runtime);
  return new SqlDatabaseRepository(
    "postgres",
    buildPgExecutor(pool, () => atlasSeedPromises.get(cacheKey))
  );
}
