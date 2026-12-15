#!/usr/bin/env node
import fs from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";

const root = process.cwd();
const databaseUrl = process.env.DATABASE_URL?.trim();

async function run() {
  if (databaseUrl) {
    const { default: pg } = await import("pg");
    const migrationPath = path.resolve(root, "migrations/postgres/0001_initial.sql");
    const sql = fs.readFileSync(migrationPath, "utf8");
    const pool = new pg.Pool({ connectionString: databaseUrl });
    try {
      await pool.query(sql);
      console.log("[db:migrate] Applied PostgreSQL migration 0001_initial.sql");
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
