import { convertPlaceholdersToPostgres, type SqlExecutor, type SqlRunResult } from "./sql-dialect";
import { SqlDatabaseRepository } from "./repository";
import type { DatabaseProvider } from "./types";

function normalizePgParams(params: unknown[] = []): unknown[] {
  return params.map((p) => (p === undefined ? null : p));
}

export async function createPostgresProvider(
  databaseUrl: string,
  runtime: "cloudflare-workers" | "node"
): Promise<DatabaseProvider> {
  if (runtime === "cloudflare-workers" || databaseUrl.includes("neon.tech")) {
    const { Pool } = await import("@neondatabase/serverless");
    const pool = new Pool({ connectionString: databaseUrl });

    const executor: SqlExecutor = {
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

    return new SqlDatabaseRepository("postgres", executor);
  }

  const pgMod = await import(/* webpackIgnore: true */ "pg");
  const PgPool = pgMod.Pool ?? pgMod.default?.Pool;
  const pool = new PgPool({ connectionString: databaseUrl });

  const executor: SqlExecutor = {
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

  return new SqlDatabaseRepository("postgres", executor);
}
