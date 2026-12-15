#!/usr/bin/env node
/**
 * Multi-platform deployment readiness check for:
 *   1. Vercel (Next.js App Router + vercel.json)
 *   2. Netlify (Next.js SSR + netlify.toml)
 *   3. Cloudflare Workers (vinext + wrangler.jsonc + D1/R2 bindings + Workers compatibility)
 */
import { execSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";

const root = process.cwd();
const errors = [];

function walkFiles(dir, out = []) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) walkFiles(full, out);
    else if (/\.(ts|tsx|js|mjs)$/.test(entry.name)) out.push(full);
  }
  return out;
}

console.log("[deploy:check] 1/4 Checking security & Workers runtime isolation...");
const srcFiles = walkFiles(path.join(root, "src"));
const allowedNodeImportFiles = new Set([
  path.normalize("src/lib/db/sqlite-local-provider.ts"),
  path.normalize("src/lib/storage/local-fs-provider.ts"),
  path.normalize("src/lib/db/postgres-provider.ts"),
]);

for (const file of srcFiles) {
  const rel = path.relative(root, file);
  const content = fs.readFileSync(file, "utf8");

  if (/NEXT_PUBLIC_.*(KEY|SECRET|TOKEN|PASSWORD)/i.test(content)) {
    errors.push(`Forbidden NEXT_PUBLIC_ secret reference in ${rel}`);
  }

  if (/\bMath\.random\s*\(/.test(content)) {
    errors.push(`Forbidden Math.random() usage in ${rel} (use crypto.randomUUID/getRandomValues)`);
  }

  if (!allowedNodeImportFiles.has(path.normalize(rel))) {
    if (/from\s+["']node:(fs|sqlite|child_process)["']/.test(content)) {
      errors.push(`Static Node-only import found in Worker-shared file ${rel}`);
    }
  }
}

console.log("[deploy:check] 2/4 Validating Vercel configuration & Next.js build...");
const vercelPath = path.join(root, "vercel.json");
if (!fs.existsSync(vercelPath)) {
  errors.push("Missing vercel.json");
} else {
  const vercelCfg = JSON.parse(fs.readFileSync(vercelPath, "utf8"));
  if (!vercelCfg.crons || !Array.isArray(vercelCfg.crons)) {
    errors.push("vercel.json is missing crons configuration for /api/jobs/tick");
  }
}

console.log("[deploy:check] 3/4 Validating Netlify configuration...");
const netlifyPath = path.join(root, "netlify.toml");
if (!fs.existsSync(netlifyPath)) {
  errors.push("Missing netlify.toml");
} else {
  const netlifyToml = fs
    .readFileSync(netlifyPath, "utf8")
    .split(/\r?\n/)
    .filter((line) => !line.trim().startsWith("#"))
    .join("\n");
  if (/\/\*\s+\/index\.html\s+200/.test(netlifyToml)) {
    errors.push("netlify.toml must NOT contain an SPA catch-all redirect (/* /index.html 200)");
  }
  if (!/publish\s*=\s*".next"/.test(netlifyToml)) {
    errors.push("netlify.toml must configure publish = \".next\" for Next.js SSR");
  }
}

console.log("[deploy:check] 4/4 Validating Cloudflare Workers configuration & bundle...");
const wranglerPath = path.join(root, "wrangler.jsonc");
if (!fs.existsSync(wranglerPath)) {
  errors.push("Missing wrangler.jsonc");
} else {
  const w = JSON.parse(fs.readFileSync(wranglerPath, "utf8"));
  if (!w.compatibility_date) errors.push("wrangler.jsonc missing compatibility_date");
  if (!w.observability?.enabled || !w.observability?.traces?.enabled) {
    errors.push("wrangler.jsonc must enable observability.enabled and observability.traces.enabled");
  }
  if (!w.d1_databases?.some((d) => d.binding === "DB")) {
    errors.push("wrangler.jsonc missing D1 binding DB");
  }
  if (!w.r2_buckets?.some((b) => b.binding === "STORAGE_BUCKET")) {
    errors.push("wrangler.jsonc missing R2 binding STORAGE_BUCKET");
  }
}

if (!fs.existsSync(path.join(root, ".next/BUILD_ID"))) {
  console.log("[deploy:check] Running Next.js production build (Vercel/Netlify)...");
  execSync("npm run build", { stdio: "inherit" });
}

if (process.argv.includes("--skip-cloudflare-build") === false) {
  console.log("[deploy:check] Running Cloudflare Workers vinext build check...");
  execSync("npm run build:cloudflare", { stdio: "inherit" });
}

if (errors.length > 0) {
  console.error("[deploy:check] FAILED with errors:");
  for (const e of errors) console.error("  -", e);
  process.exit(1);
}

console.log("[deploy:check] PASSED: Vercel, Netlify, and Cloudflare Workers checks succeeded.");
