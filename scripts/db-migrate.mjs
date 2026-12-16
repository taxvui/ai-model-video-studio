#!/usr/bin/env node
import fs from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";

const root = process.cwd();
const databaseUrl = (
  process.env.DATABASE_URL ||
  process.env.NETLIFY_DB_URL ||
  process.env.NETLIFY_DATABASE_URL ||
  process.env.POSTGRES_URL ||
  process.env.POSTGRES_PRISMA_URL ||
  process.env.POSTGRES_URL_NON_POOLING ||
  process.env.NEON_DATABASE_URL ||
  process.env.SUPABASE_DB_URL ||
  ""
).trim();

function normalizeMigrationPgUrl(raw) {
  try {
    const u = new URL(raw);
    const sslmode = u.searchParams.get("sslmode")?.toLowerCase();
    if (
      (sslmode === "require" || sslmode === "prefer") &&
      !u.searchParams.has("uselibpqcompat") &&
      !u.searchParams.has("sslrootcert")
    ) {
      u.searchParams.set("uselibpqcompat", "true");
      return u.toString();
    }
  } catch {
    // ignore URL parse errors
  }
  return raw;
}

async function run() {
  if (databaseUrl) {
    const { default: pg } = await import("pg");
    const migrationPath = path.resolve(root, "migrations/postgres/0001_initial.sql");
    const sql = fs.readFileSync(migrationPath, "utf8");
    const pool = new pg.Pool({
      connectionString: normalizeMigrationPgUrl(databaseUrl),
      connectionTimeoutMillis: 10_000,
    });
    try {
      await pool.query(sql);
      console.log("[db:migrate] Applied PostgreSQL migration 0001_initial.sql");

      const countRes = await pool.query("SELECT COUNT(*)::int AS cnt FROM atlas_assets");
      if (Number(countRes.rows?.[0]?.cnt ?? 0) === 0) {
        const seedPath = path.resolve(
          root,
          "netlify/database/migrations/20261215000200_seed_pose_atlas.sql"
        );
        const cdnFixPath = path.resolve(
          root,
          "netlify/database/migrations/20261215000300_use_official_pose_atlas_cdn_urls.sql"
        );
        if (fs.existsSync(seedPath)) {
          await pool.query(fs.readFileSync(seedPath, "utf8"));
          if (fs.existsSync(cdnFixPath)) {
            await pool.query(fs.readFileSync(cdnFixPath, "utf8"));
          }
          console.log("[db:migrate] Seeded RuiC-PoseAtlas catalog into PostgreSQL");
        }
      }
    } finally {
      await pool.end();
    }
    return;
  }

  const dbPath = path.resolve(root, ".local-data/studio.sqlite");
  fs.mkdirSync(path.dirname(dbPath), { recursive: true });
  const migrationPath = path.resolve(root, "migrations/d1/0001_initial.sql");
  const sql = fs.readFileSync(migrationPath, "utf8");
  const db = new DatabaseSync(dbPath);
  try {
    db.exec("PRAGMA foreign_keys = ON;");
    db.exec(sql);
    console.log(`[db:migrate] Applied SQLite/D1 migration to ${dbPath}`);
  } finally {
    db.close();
  }
}

run().catch((err) => {
  console.error("[db:migrate] Failed:", err);
  process.exit(1);
});
