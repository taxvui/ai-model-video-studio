#!/usr/bin/env node
/**
 * Mirror RuiC-PoseAtlas assets from upstream into local storage (or configured R2/S3)
 * so production deployments never hotlink external origins.
 *
 * Usage:
 *   node scripts/mirror-atlas-to-storage.mjs --kind=face --thumbs-only --limit=50
 *   node scripts/mirror-atlas-to-storage.mjs --kind=all --limit=100 --concurrency=4
 */
import fs from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";

const root = process.cwd();
const args = process.argv.slice(2);
const kindArg = args.find((a) => a.startsWith("--kind="))?.split("=")[1] ?? "all";
const thumbsOnly = args.includes("--thumbs-only");
const limit = Number.parseInt(
  args.find((a) => a.startsWith("--limit="))?.split("=")[1] ?? "50",
  10
);
const concurrency = Number.parseInt(
  args.find((a) => a.startsWith("--concurrency="))?.split("=")[1] ?? "4",
  10
);

const dbPath = path.resolve(root, ".local-data/studio.sqlite");
const storageRoot = path.resolve(root, ".local-storage");

if (!fs.existsSync(dbPath)) {
  console.error("[atlas:mirror] Database not found. Run `npm run atlas:import` first.");
  process.exit(1);
}

const db = new DatabaseSync(dbPath);
const rows =
  kindArg === "all"
    ? db
        .prepare("SELECT * FROM atlas_assets WHERE mirror_status != 'mirrored' LIMIT ?")
        .all(limit)
    : db
        .prepare(
          "SELECT * FROM atlas_assets WHERE atlas_kind = ? AND mirror_status != 'mirrored' LIMIT ?"
        )
        .all(kindArg, limit);

function guessExt(url) {
  const clean = url.split("?")[0].toLowerCase();
  if (clean.endsWith(".png")) return "png";
  if (clean.endsWith(".webp")) return "webp";
  if (clean.endsWith(".jpg") || clean.endsWith(".jpeg")) return "jpg";
  return "bin";
}

function guessContentType(ext) {
  if (ext === "png") return "image/png";
  if (ext === "webp") return "image/webp";
  if (ext === "jpg") return "image/jpeg";
  return "application/octet-stream";
}

async function downloadToLocalStorage(url, storageKey, expectedBytes) {
  const target = path.resolve(storageRoot, storageKey);
  fs.mkdirSync(path.dirname(target), { recursive: true });
  const res = await fetch(url, { signal: AbortSignal.timeout(60_000) });
  if (!res.ok) {
    throw new Error(`HTTP ${res.status} for ${url}`);
  }
  const bytes = new Uint8Array(await res.arrayBuffer());
  if (expectedBytes && bytes.byteLength < expectedBytes) {
    throw new Error(`Truncated download (${bytes.byteLength} < ${expectedBytes})`);
  }
  fs.writeFileSync(target, bytes);
  const ext = guessExt(url);
  fs.writeFileSync(
    `${target}.meta.json`,
    JSON.stringify({ contentType: guessContentType(ext), size: bytes.byteLength })
  );
}

let idx = 0;
let mirrored = 0;
let failed = 0;
const updateStmt = db.prepare(
  "UPDATE atlas_assets SET mirror_status = ?, storage_thumb_key = ?, storage_full_key = ? WHERE id = ?"
);

async function worker() {
  while (idx < rows.length) {
    const row = rows[idx];
    idx += 1;
    try {
      let thumbKey = row.storage_thumb_key;
      let fullKey = row.storage_full_key;

      if (row.remote_thumb_url) {
        const ext = guessExt(row.remote_thumb_url);
        thumbKey = `atlas/${row.atlas_kind}/thumbs/${row.external_code}.${ext}`;
        await downloadToLocalStorage(row.remote_thumb_url, thumbKey);
      }

      if (!thumbsOnly && row.remote_full_url) {
        const ext = guessExt(row.remote_full_url);
        fullKey = `atlas/${row.atlas_kind}/full/${row.external_code}.${ext}`;
        await downloadToLocalStorage(
          row.remote_full_url,
          fullKey,
          row.expected_bytes ? Number(row.expected_bytes) : undefined
        );
      }

      updateStmt.run(
        thumbsOnly ? "remote_only" : "mirrored",
        thumbKey ?? null,
        fullKey ?? null,
        row.id
      );
      mirrored += 1;
    } catch (err) {
      failed += 1;
      console.warn(`[atlas:mirror] Failed ${row.id}:`, err instanceof Error ? err.message : err);
    }
  }
}

console.log(`[atlas:mirror] Processing ${rows.length} record(s) (thumbsOnly=${thumbsOnly})...`);
await Promise.all(Array.from({ length: Math.max(1, concurrency) }, () => worker()));
db.close();
console.log(`[atlas:mirror] Done. Mirrored=${mirrored}, Failed=${failed}`);
