import type { SqlExecutor, SqlRunResult } from "./sql-dialect";
import { SqlDatabaseRepository } from "./repository";
import type { DatabaseProvider } from "./types";

function normalizeParams(params: unknown[] = []): Array<string | number | Uint8Array | null> {
  return params.map((p) => {
    if (p === undefined || p === null) return null;
    if (typeof p === "boolean") return p ? 1 : 0;
    if (typeof p === "number" || typeof p === "string" || p instanceof Uint8Array) {
      return p;
    }
    return JSON.stringify(p);
  });
}

const initializedPaths = new Set<string>();

export async function createSqliteLocalProvider(
  dbPath?: string
): Promise<DatabaseProvider> {
  const [{ DatabaseSync }, fs, path] = await Promise.all([
    import(/* webpackIgnore: true */ "node:sqlite"),
    import(/* webpackIgnore: true */ "node:fs"),
    import(/* webpackIgnore: true */ "node:path"),
  ]);

  const resolvedPath =
    dbPath ??
    path.resolve(process.cwd(), ".local-data", "studio.sqlite");

  if (resolvedPath !== ":memory:") {
    fs.mkdirSync(path.dirname(resolvedPath), { recursive: true });
  }

  const db = new DatabaseSync(resolvedPath);
  db.exec("PRAGMA foreign_keys = ON; PRAGMA journal_mode = WAL;");

  if (resolvedPath === ":memory:" || !initializedPaths.has(resolvedPath)) {
    const migrationPath = path.resolve(
      process.cwd(),
      "migrations",
      "d1",
      "0001_initial.sql"
    );
    if (fs.existsSync(migrationPath)) {
      const schemaSql = fs.readFileSync(migrationPath, "utf8");
      db.exec(schemaSql);
    }
    if (resolvedPath !== ":memory:") {
      initializedPaths.add(resolvedPath);
    }
  }

  const executor: SqlExecutor = {
    dialect: "sqlite",
    async queryAll<T = Record<string, unknown>>(sql: string, params: unknown[] = []): Promise<T[]> {
      const stmt = db.prepare(sql);
      return stmt.all(...normalizeParams(params)) as unknown as T[];
    },
    async queryOne<T = Record<string, unknown>>(sql: string, params: unknown[] = []): Promise<T | null> {
      const stmt = db.prepare(sql);
      const row = stmt.get(...normalizeParams(params));
      return (row as unknown as T) ?? null;
    },
    async execute(sql: string, params: unknown[] = []): Promise<SqlRunResult> {
      const stmt = db.prepare(sql);
      const res = stmt.run(...normalizeParams(params));
      return { changes: Number(res.changes ?? 0) };
    },
    async executeBatch(statements: Array<{ sql: string; params?: unknown[] }>): Promise<void> {
      if (statements.length === 0) return;
      db.exec("BEGIN");
      try {
        for (const s of statements) {
          const stmt = db.prepare(s.sql);
          stmt.run(...normalizeParams(s.params));
        }
        db.exec("COMMIT");
      } catch (err) {
        db.exec("ROLLBACK");
        throw err;
      }
    },
  };

  return new SqlDatabaseRepository("sqlite-local", executor);
}
