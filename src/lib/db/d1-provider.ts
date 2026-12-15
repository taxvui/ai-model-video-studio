import type { SqlExecutor, SqlRunResult } from "./sql-dialect";
import { SqlDatabaseRepository } from "./repository";
import type { DatabaseProvider } from "./types";

interface D1PreparedStatementLike {
  bind(...values: unknown[]): D1PreparedStatementLike;
  all<T = Record<string, unknown>>(): Promise<{ results?: T[] }>;
  first<T = Record<string, unknown>>(): Promise<T | null>;
  run(): Promise<{ meta?: { changes?: number } }>;
}

export interface D1DatabaseLike {
  prepare(query: string): D1PreparedStatementLike;
  batch(statements: D1PreparedStatementLike[]): Promise<unknown[]>;
}

function normalizeParams(params: unknown[] = []): unknown[] {
  return params.map((p) => (p === undefined ? null : p));
}

class D1SqlExecutor implements SqlExecutor {
  readonly dialect = "sqlite" as const;
  private readonly db: D1DatabaseLike;

  constructor(db: D1DatabaseLike) {
    this.db = db;
  }

  async queryAll<T = Record<string, unknown>>(
    sql: string,
    params: unknown[] = []
  ): Promise<T[]> {
    const stmt = this.db.prepare(sql).bind(...normalizeParams(params));
    const res = await stmt.all<T>();
    return res.results ?? [];
  }

  async queryOne<T = Record<string, unknown>>(
    sql: string,
    params: unknown[] = []
  ): Promise<T | null> {
    const stmt = this.db.prepare(sql).bind(...normalizeParams(params));
    return await stmt.first<T>();
  }

  async execute(sql: string, params: unknown[] = []): Promise<SqlRunResult> {
    const stmt = this.db.prepare(sql).bind(...normalizeParams(params));
    const res = await stmt.run();
    return { changes: Number(res.meta?.changes ?? 0) };
  }

  async executeBatch(
    statements: Array<{ sql: string; params?: unknown[] }>
  ): Promise<void> {
    if (statements.length === 0) return;
    const prepared = statements.map((s) =>
      this.db.prepare(s.sql).bind(...normalizeParams(s.params))
    );
    await this.db.batch(prepared);
  }
}

export function createD1DatabaseProvider(db: D1DatabaseLike): DatabaseProvider {
  return new SqlDatabaseRepository("d1", new D1SqlExecutor(db));
}
