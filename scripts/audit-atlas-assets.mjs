#!/usr/bin/env node
/**
 * Audit imported RuiC-PoseAtlas assets for missing files, mirror status,
 * byte-count mismatches, and license attribution completeness.
 */
import fs from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";

const root = process.cwd();
const dbPath = path.resolve(root, ".local-data/studio.sqlite");
const storageRoot = path.resolve(root, ".local-storage");
const reportPath = path.resolve(root, ".local-data/atlas-audit-report.json");

if (!fs.existsSync(dbPath)) {
  console.error("[atlas:audit] Database not found. Run `npm run db:migrate && npm run atlas:import` first.");
  process.exit(1);
}

const db = new DatabaseSync(dbPath);
const rows = db.prepare("SELECT * FROM atlas_assets").all();
db.close();

const summary = {
  auditedAt: new Date().toISOString(),
  totalRecords: rows.length,
  byKind: {},
  byMirrorStatus: {},
  missingMirroredThumbs: 0,
  missingMirroredFull: 0,
  byteMismatches: [],
  portraitRemoteOnlyNote:
    "Upstream RuiC-PoseAtlas Git repo does not commit portrait/img/*.png; portrait full files must be fetched from remote_full_url (CC0 1.0) via `npm run atlas:mirror`.",
  licenses: {},
};

for (const row of rows) {
  summary.byKind[row.atlas_kind] = (summary.byKind[row.atlas_kind] ?? 0) + 1;
  summary.byMirrorStatus[row.mirror_status] = (summary.byMirrorStatus[row.mirror_status] ?? 0) + 1;
  summary.licenses[row.license] = (summary.licenses[row.license] ?? 0) + 1;

  if (row.storage_thumb_key) {
    const thumbFile = path.resolve(storageRoot, row.storage_thumb_key);
    if (!fs.existsSync(thumbFile)) summary.missingMirroredThumbs += 1;
  } else {
    summary.missingMirroredThumbs += 1;
  }

  if (row.storage_full_key) {
    const fullFile = path.resolve(storageRoot, row.storage_full_key);
    if (!fs.existsSync(fullFile)) {
      summary.missingMirroredFull += 1;
    } else if (row.expected_bytes) {
      const actualSize = fs.statSync(fullFile).size;
      if (actualSize !== Number(row.expected_bytes)) {
        summary.byteMismatches.push({
          id: row.id,
          expected: Number(row.expected_bytes),
          actual: actualSize,
        });
      }
    }
  } else {
    summary.missingMirroredFull += 1;
  }
}

fs.mkdirSync(path.dirname(reportPath), { recursive: true });
fs.writeFileSync(reportPath, JSON.stringify(summary, null, 2), "utf8");

console.log("[atlas:audit] Audit complete:");
console.log(JSON.stringify(summary, null, 2));
