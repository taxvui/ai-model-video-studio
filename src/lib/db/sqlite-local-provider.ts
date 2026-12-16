import { createJsonLocalDatabaseProvider } from "./json-local-provider";
import type { SqlExecutor, SqlRunResult } from "./sql-dialect";
import { SQLITE_INITIAL_SCHEMA_SQL } from "./sqlite-schema";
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
  let sqliteMod: { DatabaseSync: new (p: string) => {
    exec(sql: string): void;
    prepare(sql: string): {
      all(...args: unknown[]): unknown[];
      get(...args: unknown[]): unknown;
      run(...args: unknown[]): { changes?: number | bigint };
    };
  } };

  try {
    sqliteMod = (await import(
      /* webpackIgnore: true */ "node:sqlite"
    )) as unknown as typeof sqliteMod;
    if (!sqliteMod?.DatabaseSync) {
      return createJsonLocalDatabaseProvider(dbPath);
    }
  } catch {
    // Node.js < 22.5 (e.g., Vercel project pinned to Node 20.x) — fall back to pure-JS JSON provider
    return createJsonLocalDatabaseProvider(dbPath);
  }

  const [fs, path, os] = await Promise.all([
    import(/* webpackIgnore: true */ "node:fs"),
    import(/* webpackIgnore: true */ "node:path"),
    import(/* webpackIgnore: true */ "node:os"),
  ]);
  const { DatabaseSync } = sqliteMod;

  const isServerlessReadOnlyRoot = Boolean(
    process.env.LAMBDA_TASK_ROOT ||
      process.env.AWS_LAMBDA_FUNCTION_NAME ||
      process.env.NETLIFY ||
      process.env.VERCEL
  );

  let resolvedPath: string;
  if (dbPath) {
    resolvedPath = dbPath;
    if (resolvedPath !== ":memory:") {
      fs.mkdirSync(path.dirname(resolvedPath), { recursive: true });
    }
  } else if (isServerlessReadOnlyRoot) {
    const tmpDir = path.join(os.tmpdir(), "ai-model-video-studio");
    fs.mkdirSync(tmpDir, { recursive: true });
    resolvedPath = path.join(tmpDir, "studio.sqlite");
  } else {
    const preferredDir = path.resolve(process.cwd(), ".local-data");
    try {
      fs.mkdirSync(preferredDir, { recursive: true });
      fs.accessSync(preferredDir, fs.constants.W_OK);
      resolvedPath = path.join(preferredDir, "studio.sqlite");
    } catch {
      const tmpDir = path.join(os.tmpdir(), "ai-model-video-studio");
      fs.mkdirSync(tmpDir, { recursive: true });
      resolvedPath = path.join(tmpDir, "studio.sqlite");
    }
  }

  const db = new DatabaseSync(resolvedPath);
  db.exec("PRAGMA foreign_keys = ON; PRAGMA journal_mode = WAL;");

  if (resolvedPath === ":memory:" || !initializedPaths.has(resolvedPath)) {
    db.exec(SQLITE_INITIAL_SCHEMA_SQL);

    if (resolvedPath !== ":memory:") {
      const countRow = db
        .prepare("SELECT COUNT(*) AS cnt FROM atlas_assets")
        .get() as { cnt?: number } | undefined;
      if (!countRow?.cnt) {
        const seedPath = path.resolve(
          process.cwd(),
          "netlify",
          "database",
          "migrations",
          "20261215000200_seed_pose_atlas.sql"
        );
        if (fs.existsSync(seedPath)) {
          db.exec(fs.readFileSync(seedPath, "utf8"));
          const cdnFixPath = path.resolve(
            process.cwd(),
            "netlify",
            "database",
            "migrations",
            "20261215000300_use_official_pose_atlas_cdn_urls.sql"
          );
          if (fs.existsSync(cdnFixPath)) {
            db.exec(fs.readFileSync(cdnFixPath, "utf8"));
          }
        }
      }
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
