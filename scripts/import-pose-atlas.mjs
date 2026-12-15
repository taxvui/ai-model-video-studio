#!/usr/bin/env node
/**
 * Import RuiC-PoseAtlas metadata (poses.json, costumes.json, faces.json)
 * into the configured database while preserving 100% original metadata and licenses.
 *
 * Usage:
 *   node scripts/import-pose-atlas.mjs
 *   node scripts/import-pose-atlas.mjs --dry-run
 *   node scripts/import-pose-atlas.mjs --source-dir ./path/to/RuiC-PoseAtlas
 */
import fs from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";

const RAW_DATA_BASE = "https://raw.githubusercontent.com/viberesource/RuiC-PoseAtlas/main";
const ASSET_CDN_BASE = "https://hruiccc.github.io/RuiC-PoseAtlas";
const root = process.cwd();
const args = process.argv.slice(2);
const dryRun = args.includes("--dry-run");
const sourceDirArg = args.find((a) => a.startsWith("--source-dir="))?.split("=")[1];
const cacheDir = path.resolve(root, "data/pose-atlas-cache");

async function loadJsonFile(filename) {
  if (sourceDirArg) {
    const localPath = path.resolve(sourceDirArg, "data", filename);
    if (!fs.existsSync(localPath)) {
      throw new Error(`Missing local file: ${localPath}`);
    }
    return JSON.parse(fs.readFileSync(localPath, "utf8"));
  }

  const cachedPath = path.resolve(cacheDir, filename);
  if (fs.existsSync(cachedPath)) {
    return JSON.parse(fs.readFileSync(cachedPath, "utf8"));
  }

  const url = `${RAW_DATA_BASE}/data/${filename}`;
  console.log(`[atlas:import] Downloading ${url} ...`);
  const res = await fetch(url, { signal: AbortSignal.timeout(60_000) });
  if (!res.ok) {
    throw new Error(`Failed to fetch ${url}: HTTP ${res.status}`);
  }
  const text = await res.text();
  if (!dryRun) {
    fs.mkdirSync(cacheDir, { recursive: true });
    fs.writeFileSync(cachedPath, text, "utf8");
  }
  return JSON.parse(text);
}

function classifyPoseAction(pose) {
  const haystack = `${pose.category ?? ""} ${pose.names?.en ?? ""} ${pose.names?.zh ?? ""}`.toLowerCase();
  if (/(sit|seat|chair|kneel|crouch|squat|坐|蹲|跪)/i.test(haystack)) return "sitting";
  if (/(walk|stride|step|run|stroll|走|步|跑)/i.test(haystack)) return "walking";
  if (/(hold|bag|phone|cup|bottle|hat|prop|carry|拿|持|拎|抱)/i.test(haystack)) {
    return "holding_product";
  }
  if (/(lean|wall|touch|rail|door|table|interact|靠|扶|倚|互动)/i.test(haystack)) {
    return "interacting";
  }
  if (/(stand|stance|站)/i.test(haystack)) return "standing";
  return "posing";
}

function buildAtlasRecords(posesData, costumesData, facesData) {
  const records = [];

  // 1. Poses
  const poseList = Array.isArray(posesData.poses) ? posesData.poses : [];
  for (const pose of poseList) {
    const variants = Array.isArray(pose.variants) ? pose.variants : [];
    const primary = variants.find((v) => v.angle === "front") ?? variants[0];
    const thumbRel = primary?.thumb ?? null;
    const fullRel = primary?.full ?? null;
    const angles = variants.map((v) => ({
      angle: v.angle,
      thumb: `${ASSET_CDN_BASE}/${v.thumb}`,
      full: `${ASSET_CDN_BASE}/${v.full}`,
    }));

    records.push({
      id: `pose:${pose.id}`,
      atlasKind: "pose",
      externalCode: pose.id,
      title: pose.names?.en || pose.names?.zh || pose.id,
      subtitle: `${pose.series ?? ""} · ${pose.category ?? ""}`,
      category: pose.series ?? "",
      subCategory: pose.category ?? "",
      genderPresentation: "unspecified",
      hairKey: "",
      hairStyle: "",
      colorKey: "",
      materialKey: "",
      seasonKey: "",
      styleTags: [pose.series, pose.category, ...variants.map((v) => v.angle)].filter(Boolean),
      poseAction: classifyPoseAction(pose),
      angles,
      names: pose.names ?? {},
      width: null,
      height: null,
      expectedBytes: null,
      remoteThumbUrl: thumbRel ? `${ASSET_CDN_BASE}/${thumbRel}` : null,
      remoteFullUrl: fullRel ? `${ASSET_CDN_BASE}/${fullRel}` : null,
      storageThumbKey: null,
      storageFullKey: null,
      mirrorStatus: "remote_only",
      sourceName: String(posesData.source ?? "RuiC-PoseAtlas / POSE-DB-01"),
      license: "POSE-DB-01 reference/creative use only; code MIT (RuiC-PoseAtlas)",
      sourceUrl: "https://hruiccc.github.io/RuiC-PoseAtlas/",
      rawMetadata: pose,
    });
  }

  // 2. Costumes
  const costumeList = Array.isArray(costumesData.costumes) ? costumesData.costumes : [];
  for (const c of costumeList) {
    const tags = Array.isArray(c.tags) ? c.tags : [];
    records.push({
      id: `outfit:${c.id}`,
      atlasKind: "outfit",
      externalCode: c.id,
      title: `${c.id} · ${[c.color, c.main, c.group].filter(Boolean).join(" ")}`,
      subtitle: tags.slice(0, 5).join(", "),
      category: c.group ?? "",
      subCategory: c.main ?? "",
      genderPresentation: "unspecified",
      hairKey: "",
      hairStyle: "",
      colorKey: c.color ?? "",
      materialKey: c.main ?? "",
      seasonKey: c.cat ?? "",
      styleTags: tags,
      poseAction: "",
      angles: [],
      names: { en: `${c.color ?? ""} ${c.main ?? ""} ${c.group ?? ""}`.trim() },
      width: null,
      height: null,
      expectedBytes: null,
      remoteThumbUrl: c.thumb ? `${ASSET_CDN_BASE}/${c.thumb}` : null,
      remoteFullUrl: c.image ? `${ASSET_CDN_BASE}/${c.image}` : null,
      storageThumbKey: null,
      storageFullKey: null,
      mirrorStatus: "remote_only",
      sourceName: "RuiC-PoseAtlas Costume Atlas",
      license: "Reference/creative use only (RuiC-PoseAtlas); code MIT",
      sourceUrl: "https://hruiccc.github.io/RuiC-PoseAtlas/costume.html",
      rawMetadata: c,
    });
  }

  // 3. Faces & Styling Models (CC0 1.0)
  const faceList = Array.isArray(facesData.images) ? facesData.images : [];
  const faceSource = facesData.source ?? {};
  for (const f of faceList) {
    const atlasKind = f.sec === "styling" ? "model" : "face";
    records.push({
      id: `${atlasKind}:${f.id}`,
      atlasKind,
      externalCode: f.id,
      title: `${f.id} (${f.hair ?? "hair"})`,
      subtitle: f.style || (atlasKind === "face" ? "Front-facing face reference" : "Styling model reference"),
      category: f.sec ?? "face",
      subCategory: f.hair ?? "",
      genderPresentation: "unspecified",
      hairKey: f.hair ?? "",
      hairStyle: f.style ?? "",
      colorKey: "",
      materialKey: "",
      seasonKey: "",
      styleTags: [f.sec, f.hair, f.style].filter(Boolean),
      poseAction: "",
      angles: [],
      names: { original: f.style || f.id },
      width: f.w ?? null,
      height: f.h ?? null,
      expectedBytes: f.bytes ?? null,
      remoteThumbUrl: f.thumb_remote ?? null,
      remoteFullUrl: f.full_remote ?? null,
      storageThumbKey: null,
      storageFullKey: null,
      mirrorStatus: "remote_only",
      sourceName: `${faceSource.name_en ?? "AI Model Face Database"} (${faceSource.author ?? "agi"})`,
      license: String(faceSource.license ?? "CC0 1.0"),
      sourceUrl: String(faceSource.url ?? "https://ai-portrait-gallery.pages.dev/"),
      rawMetadata: f,
    });
  }

  return records;
}

async function main() {
  const [posesData, costumesData, facesData] = await Promise.all([
    loadJsonFile("poses.json"),
    loadJsonFile("costumes.json"),
    loadJsonFile("faces.json"),
  ]);

  const records = buildAtlasRecords(posesData, costumesData, facesData);
  const counts = records.reduce((acc, r) => {
    acc[r.atlasKind] = (acc[r.atlasKind] ?? 0) + 1;
    return acc;
  }, {});

  console.log("[atlas:import] Parsed records:", counts, "Total:", records.length);

  if (dryRun) {
    console.log("[atlas:import] Dry run complete. No database writes executed.");
    return;
  }

  const databaseUrl = process.env.DATABASE_URL?.trim();
  const now = new Date().toISOString();

  if (databaseUrl) {
    const { default: pg } = await import("pg");
    const pool = new pg.Pool({ connectionString: databaseUrl });
    try {
      const client = await pool.connect();
      try {
        await client.query("BEGIN");
        for (const r of records) {
          await client.query(
            `INSERT INTO atlas_assets (
              id, atlas_kind, external_code, title, subtitle, category, sub_category,
              gender_presentation, hair_key, hair_style, color_key, material_key, season_key,
              style_tags_json, pose_action, angles_json, names_json, width, height, expected_bytes,
              remote_thumb_url, remote_full_url, storage_thumb_key, storage_full_key, mirror_status,
              source_name, license, source_url, raw_metadata_json, created_at
            ) VALUES (
              $1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21,$22,$23,$24,$25,$26,$27,$28,$29,$30
            )
            ON CONFLICT(id) DO UPDATE SET
              title = EXCLUDED.title,
              subtitle = EXCLUDED.subtitle,
              category = EXCLUDED.category,
              sub_category = EXCLUDED.sub_category,
              hair_key = EXCLUDED.hair_key,
              hair_style = EXCLUDED.hair_style,
              color_key = EXCLUDED.color_key,
              material_key = EXCLUDED.material_key,
              season_key = EXCLUDED.season_key,
              style_tags_json = EXCLUDED.style_tags_json,
              pose_action = EXCLUDED.pose_action,
              angles_json = EXCLUDED.angles_json,
              names_json = EXCLUDED.names_json,
              width = EXCLUDED.width,
              height = EXCLUDED.height,
              expected_bytes = EXCLUDED.expected_bytes,
              remote_thumb_url = EXCLUDED.remote_thumb_url,
              remote_full_url = EXCLUDED.remote_full_url,
              source_name = EXCLUDED.source_name,
              license = EXCLUDED.license,
              source_url = EXCLUDED.source_url,
              raw_metadata_json = EXCLUDED.raw_metadata_json`,
            [
              r.id, r.atlasKind, r.externalCode, r.title, r.subtitle, r.category, r.subCategory,
              r.genderPresentation, r.hairKey, r.hairStyle, r.colorKey, r.materialKey, r.seasonKey,
              JSON.stringify(r.styleTags), r.poseAction, JSON.stringify(r.angles), JSON.stringify(r.names),
              r.width, r.height, r.expectedBytes, r.remoteThumbUrl, r.remoteFullUrl,
              r.storageThumbKey, r.storageFullKey, r.mirrorStatus,
              r.sourceName, r.license, r.sourceUrl, JSON.stringify(r.rawMetadata), now,
            ]
          );
        }
        await client.query("COMMIT");
      } catch (err) {
        await client.query("ROLLBACK");
        throw err;
      } finally {
        client.release();
      }
    } finally {
      await pool.end();
    }
    console.log(`[atlas:import] Imported ${records.length} records into PostgreSQL.`);
    return;
  }

  const dbPath = path.resolve(root, ".local-data/studio.sqlite");
  fs.mkdirSync(path.dirname(dbPath), { recursive: true });
  const db = new DatabaseSync(dbPath);
  const migrationSql = fs.readFileSync(
    path.resolve(root, "migrations/d1/0001_initial.sql"),
    "utf8"
  );
  db.exec(migrationSql);

  const stmt = db.prepare(`INSERT INTO atlas_assets (
    id, atlas_kind, external_code, title, subtitle, category, sub_category,
    gender_presentation, hair_key, hair_style, color_key, material_key, season_key,
    style_tags_json, pose_action, angles_json, names_json, width, height, expected_bytes,
    remote_thumb_url, remote_full_url, storage_thumb_key, storage_full_key, mirror_status,
    source_name, license, source_url, raw_metadata_json, created_at
  ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  ON CONFLICT(id) DO UPDATE SET
    title = excluded.title,
    subtitle = excluded.subtitle,
    category = excluded.category,
    sub_category = excluded.sub_category,
    hair_key = excluded.hair_key,
    hair_style = excluded.hair_style,
    color_key = excluded.color_key,
    material_key = excluded.material_key,
    season_key = excluded.season_key,
    style_tags_json = excluded.style_tags_json,
    pose_action = excluded.pose_action,
    angles_json = excluded.angles_json,
    names_json = excluded.names_json,
    width = excluded.width,
    height = excluded.height,
    expected_bytes = excluded.expected_bytes,
    remote_thumb_url = excluded.remote_thumb_url,
    remote_full_url = excluded.remote_full_url,
    source_name = excluded.source_name,
    license = excluded.license,
    source_url = excluded.source_url,
    raw_metadata_json = excluded.raw_metadata_json`);

  db.exec("BEGIN");
  try {
    for (const r of records) {
      stmt.run(
        r.id, r.atlasKind, r.externalCode, r.title, r.subtitle, r.category, r.subCategory,
        r.genderPresentation, r.hairKey, r.hairStyle, r.colorKey, r.materialKey, r.seasonKey,
        JSON.stringify(r.styleTags), r.poseAction, JSON.stringify(r.angles), JSON.stringify(r.names),
        r.width, r.height, r.expectedBytes, r.remoteThumbUrl, r.remoteFullUrl,
        r.storageThumbKey, r.storageFullKey, r.mirrorStatus,
        r.sourceName, r.license, r.sourceUrl, JSON.stringify(r.rawMetadata), now
      );
    }
    db.exec("COMMIT");
  } catch (err) {
    db.exec("ROLLBACK");
    throw err;
  } finally {
    db.close();
  }
  console.log(`[atlas:import] Imported ${records.length} records into ${dbPath}.`);
}

main().catch((err) => {
  console.error("[atlas:import] Failed:", err);
  process.exit(1);
});
