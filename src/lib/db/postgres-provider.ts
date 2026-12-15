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

function normalizePgParams(params: unknown[] = []): unknown[] {
  return params.map((p) => (p === undefined ? null : p));
}

function buildPgExecutor(pool: PgPoolLike): SqlExecutor {
  return {
    dialect: "postgres",
    async queryAll<T = Record<string, unknown>>(sql: string, params: unknown[] = []): Promise<T[]> {
      const res = await pool.query(
        convertPlaceholdersToPostgres(sql),
        normalizePgParams(params)
      );
      return (res.rows ?? []) as T[];
    },
    async queryOne<T = Record<string, unknown>>(sql: string, params: unknown[] = []): Promise<T | null> {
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
  if (options?.useNetlifyDatabase && runtime === "node") {
    if (!cachedNetlifyPool) {
      const { getDatabase } = await import("@netlify/database");
      const conn = getDatabase(
        databaseUrl ? { connectionString: databaseUrl } : undefined
      );
      cachedNetlifyPool = conn.pool as unknown as PgPoolLike;
    }
    return new SqlDatabaseRepository("postgres", buildPgExecutor(cachedNetlifyPool));
  }

  if (runtime === "cloudflare-workers" || databaseUrl.includes("neon.tech")) {
    const { Pool } = await import("@neondatabase/serverless");
    const pool = new Pool({ connectionString: databaseUrl }) as unknown as PgPoolLike;
    return new SqlDatabaseRepository("postgres", buildPgExecutor(pool));
  }

  const pgMod = await import("pg");
  const PgPool = pgMod.Pool ?? pgMod.default?.Pool;
  const pool = new PgPool({ connectionString: databaseUrl }) as unknown as PgPoolLike;
  return new SqlDatabaseRepository("postgres", buildPgExecutor(pool));
}
