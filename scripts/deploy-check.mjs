#!/usr/bin/env node
/**
 * Multi-platform deployment preflight & production readiness validator for:
 *   1. Cloudflare Workers (vinext + wrangler.jsonc + D1 + R2 + migrations + crons + Node API isolation)
 *   2. Vercel (Next.js App Router + vercel.json + crons + PostgreSQL + Blob/S3/R2)
 *   3. Netlify (Next.js SSR + netlify.toml + scheduled functions + PostgreSQL + Blobs/S3/R2)
 *   4. VPS Node.js (Persistent storage/DB + production ENV readiness)
 *
 * Modes:
 *   - Default (`npm run deploy:check`): CI & build readiness check (does NOT require live secrets in Git,
 *     reports placeholder IDs/missing runtime secrets as preflight warnings, and verifies both builds).
 *   - Deploy / Strict (`--deploy`, `--strict`, or `APP_ENV=production` with `--target=...`):
 *     Hard-blocks deployment if D1 `database_id` is still a placeholder, if `local-fs`/`sqlite-local`
 *     would be used in production without explicit VPS opt-in, or if required production ENVs are unset.
 */
import { execSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const PLACEHOLDER_UUID_REGEX = /^0{8}-0{4}-0{4}-0{4}-0{12}$/;
const VALID_UUID_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const ISO_DATE_REGEX = /^\d{4}-\d{2}-\d{2}$/;

function stripJsonComments(raw) {
  return raw
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .replace(/^\s*\/\/.*$/gm, "");
}

function walkFiles(dir, out = []) {
  if (!fs.existsSync(dir)) return out;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) walkFiles(full, out);
    else if (/\.(ts|tsx|js|mjs)$/.test(entry.name)) out.push(full);
  }
  return out;
}

/**
 * Pure, testable preflight evaluator (also called by CLI entrypoint).
 */
export function evaluateDeployPreflight(options = {}) {
  const root = options.rootDir || process.cwd();
  const env = options.env || process.env;
  const target = options.target || "all"; // "all" | "cloudflare" | "vercel" | "netlify" | "vps"
  const strictDeploy = Boolean(
    options.strict ||
      options.deploy ||
      env.APP_ENV === "production"
  );

  const errors = [];
  const warnings = [];

  // ---------------------------------------------------------------------------
  // 1. Security & Cloudflare Workers Runtime Isolation
  // ---------------------------------------------------------------------------
  const srcFiles = walkFiles(path.join(root, "src"));
  const allowedNodeImportFiles = new Set([
    path.normalize("src/lib/db/sqlite-local-provider.ts"),
    path.normalize("src/lib/db/json-local-provider.ts"),
    path.normalize("src/lib/storage/local-fs-provider.ts"),
    path.normalize("src/lib/db/postgres-provider.ts"),
  ]);

  const forbiddenWorkerNodeModules =
    /from\s+["'](?:node:)?(fs|fs\/promises|sqlite|child_process|cluster|dgram|net|tls|readline|repl|v8|vm|worker_threads)["']/;

  for (const file of srcFiles) {
    const rel = path.relative(root, file);
    const content = fs.readFileSync(file, "utf8");

    if (/NEXT_PUBLIC_.*(KEY|SECRET|TOKEN|PASSWORD)/i.test(content)) {
      errors.push(`Forbidden NEXT_PUBLIC_ secret reference in ${rel}`);
    }

    if (/\bMath\.random\s*\(/.test(content)) {
      errors.push(
        `Forbidden Math.random() usage in ${rel} (use crypto.randomUUID / crypto.getRandomValues)`
      );
    }

    if (!allowedNodeImportFiles.has(path.normalize(rel))) {
      const match = content.match(forbiddenWorkerNodeModules);
      if (match) {
        errors.push(
          `Worker-incompatible static Node import '${match[1]}' found in shared file ${rel}`
        );
      }
    }
  }

  // ---------------------------------------------------------------------------
  // 2. Cloudflare Workers + D1 + R2 + Migrations + Crons + Compatibility Date
  // ---------------------------------------------------------------------------
  if (target === "all" || target === "cloudflare") {
    const wranglerPath = path.join(root, "wrangler.jsonc");
    if (!fs.existsSync(wranglerPath)) {
      errors.push("Missing wrangler.jsonc");
    } else {
      let w;
      try {
        w = JSON.parse(
          options.wranglerOverrideJson ??
            stripJsonComments(fs.readFileSync(wranglerPath, "utf8"))
        );
      } catch (err) {
        errors.push(`Invalid JSON in wrangler.jsonc: ${err.message}`);
      }

      if (w) {
        // Runtime entrypoint & nodejs_compat check
        if (!w.main || typeof w.main !== "string") {
          errors.push("wrangler.jsonc missing 'main' Worker entrypoint");
        }
        if (
          !Array.isArray(w.compatibility_flags) ||
          !w.compatibility_flags.includes("nodejs_compat")
        ) {
          errors.push(
            "wrangler.jsonc must include 'nodejs_compat' in compatibility_flags"
          );
        }

        // Compatibility date check
        if (!w.compatibility_date || !ISO_DATE_REGEX.test(w.compatibility_date)) {
          errors.push(
            "wrangler.jsonc missing valid compatibility_date (YYYY-MM-DD)"
          );
        }

        // Observability check
        if (!w.observability?.enabled || !w.observability?.traces?.enabled) {
          errors.push(
            "wrangler.jsonc must enable observability.enabled and observability.traces.enabled"
          );
        }

        // Reject plaintext secrets committed inside wrangler.jsonc vars
        if (w.vars && typeof w.vars === "object") {
          for (const key of Object.keys(w.vars)) {
            if (/(API_KEY|AUTH_SECRET|PASSWORD|SECRET_ACCESS_KEY|TOKEN)/i.test(key) && w.vars[key]) {
              errors.push(
                `Secret '${key}' must NOT be stored in wrangler.jsonc vars; use 'wrangler secret put ${key}' instead`
              );
            }
          }
        }

        // D1 binding `DB` & placeholder database_id check
        const d1Db = Array.isArray(w.d1_databases)
          ? w.d1_databases.find((d) => d.binding === "DB")
          : null;
        if (!d1Db) {
          errors.push("wrangler.jsonc missing D1 binding 'DB'");
        } else {
          const effectiveDbId = String(
            env.CF_D1_DATABASE_ID || d1Db.database_id || ""
          ).trim();
          const isPlaceholder =
            !effectiveDbId ||
            PLACEHOLDER_UUID_REGEX.test(effectiveDbId) ||
            !VALID_UUID_REGEX.test(effectiveDbId);

          if (isPlaceholder) {
            const msg =
              `Cloudflare D1 binding 'DB' still uses placeholder/invalid database_id '${d1Db.database_id}'. ` +
              `Create a real D1 database ('npx wrangler d1 create ai-model-video-studio-db') and replace database_id (or set CF_D1_DATABASE_ID) before deploying.`;
            if (strictDeploy || target === "cloudflare") {
              errors.push(msg);
            } else {
              warnings.push(msg);
            }
          }

          const migDir = path.join(root, d1Db.migrations_dir || "migrations/d1");
          if (!fs.existsSync(migDir)) {
            errors.push(`Missing D1 migrations directory: ${d1Db.migrations_dir || "migrations/d1"}`);
          } else {
            const sqlFiles = fs
              .readdirSync(migDir)
              .filter((f) => f.endsWith(".sql"));
            if (sqlFiles.length === 0) {
              errors.push("No .sql migration files found in D1 migrations directory");
            }
          }
        }

        // R2 binding `STORAGE_BUCKET` check
        const r2Bucket = Array.isArray(w.r2_buckets)
          ? w.r2_buckets.find((b) => b.binding === "STORAGE_BUCKET")
          : null;
        if (!r2Bucket || !r2Bucket.bucket_name) {
          errors.push(
            "wrangler.jsonc missing R2 binding 'STORAGE_BUCKET' with valid bucket_name"
          );
        }

        // Cron Trigger check
        if (
          !w.triggers ||
          !Array.isArray(w.triggers.crons) ||
          w.triggers.crons.length === 0
        ) {
          errors.push(
            "wrangler.jsonc missing triggers.crons background job poller schedule"
          );
        }
      }
    }
  }

  // ---------------------------------------------------------------------------
  // 3. Vercel Configuration & Hobby Cron Frequency Limit Guard
  // ---------------------------------------------------------------------------
  if (target === "all" || target === "vercel") {
    const vercelPath = path.join(root, "vercel.json");
    if (!fs.existsSync(vercelPath)) {
      errors.push("Missing vercel.json");
    } else {
      const vercelCfg = JSON.parse(
        options.vercelOverrideJson ?? fs.readFileSync(vercelPath, "utf8")
      );
      if (Array.isArray(vercelCfg.crons) && vercelCfg.crons.length > 0) {
        const isProPlan =
          String(env.VERCEL_PLAN || "").trim().toLowerCase() === "pro";
        for (const cron of vercelCfg.crons) {
          const sched = String(cron?.schedule || "").trim();
          const fields = sched.split(/\s+/);
          const singleMinute = /^(?:[0-9]|[1-5][0-9])$/.test(fields[0] || "");
          const singleHour = /^(?:[0-9]|1[0-9]|2[0-3])$/.test(fields[1] || "");
          const isAtMostDaily = fields.length === 5 && singleMinute && singleHour;

          if (!isAtMostDaily && !isProPlan) {
            errors.push(
              `vercel.json cron '${cron?.path || ""}' uses sub-daily schedule '${sched}', which fails deployment on Vercel Hobby (limited to once-per-day cron jobs). Use a daily schedule such as '0 3 * * *' (or set VERCEL_PLAN=pro if deploying to Vercel Pro).`
            );
          }
        }
      } else {
        warnings.push(
          "vercel.json has no crons configured; relying on Kling HTTPS webhooks, adaptive client heartbeat, and external cron."
        );
      }
    }
  }

  // ---------------------------------------------------------------------------
  // 4. Netlify Configuration & Scheduled Functions
  // ---------------------------------------------------------------------------
  if (target === "all" || target === "netlify") {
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
        errors.push(
          "netlify.toml must NOT contain an SPA catch-all redirect (/* /index.html 200)"
        );
      }
      if (!/publish\s*=\s*".next"/.test(netlifyToml)) {
        errors.push(
          'netlify.toml must configure publish = ".next" for Next.js SSR'
        );
      }
    }
  }

  // Postgres migrations check (used by Vercel, Netlify, and VPS)
  const pgMigDir = path.join(root, "migrations/postgres");
  if (!fs.existsSync(pgMigDir)) {
    errors.push("Missing PostgreSQL migrations directory: migrations/postgres");
  } else {
    const pgSql = fs.readdirSync(pgMigDir).filter((f) => f.endsWith(".sql"));
    if (pgSql.length === 0) {
      errors.push("No .sql migration files found in migrations/postgres");
    }
  }

  // ---------------------------------------------------------------------------
  // 5. Production Environment Variable & Local Persistence Detection
  // ---------------------------------------------------------------------------
  if (env.APP_ENV === "production" || options.requireProductionEnv) {
    // Detect accidental local-fs / sqlite-local in production
    const explicitStorage = (env.STORAGE_PROVIDER || "").trim();
    const hasPrefixedBlobToken = Object.entries(env).some(
      ([k, v]) =>
        /(?:^|_)BLOB_READ_WRITE_TOKEN$/i.test(k) &&
        typeof v === "string" &&
        v.trim().length > 0
    );

    const hasCloudStorage =
      explicitStorage === "r2-binding" ||
      (explicitStorage === "s3" &&
        Boolean(
          env.STORAGE_BUCKET &&
            env.STORAGE_ENDPOINT &&
            env.STORAGE_ACCESS_KEY_ID &&
            env.STORAGE_SECRET_ACCESS_KEY
        )) ||
      Boolean(env.BLOB_READ_WRITE_TOKEN) ||
      hasPrefixedBlobToken ||
      Boolean(env.NETLIFY_BLOBS_CONTEXT) ||
      Boolean(env.NETLIFY_SITE_ID && env.NETLIFY_AUTH_TOKEN) ||
      target === "cloudflare";

    if (explicitStorage === "local-fs" || !hasCloudStorage) {
      if (target === "vps" && env.ALLOW_LOCAL_PERSISTENCE === "true") {
        warnings.push(
          "VPS production mode using local-fs storage (ALLOW_LOCAL_PERSISTENCE=true). Ensure persistent disk volume & daily backups are mounted."
        );
      } else {
        errors.push(
          "APP_ENV=production detected local-fs storage (no cloud object storage configured). Configure Cloudflare R2, S3, Vercel Blob, or Netlify Blobs (or set ALLOW_LOCAL_PERSISTENCE=true on a persistent VPS volume)."
        );
      }
    }

    const hasPrefixedPostgresUrl = Object.entries(env).some(
      ([k, v]) =>
        /(?:^|_)(?:DATABASE_URL|POSTGRES_URL|POSTGRES_PRISMA_URL|POSTGRES_URL_NON_POOLING|DB_URL)$/i.test(
          k
        ) &&
        typeof v === "string" &&
        /^postgres(?:ql)?:\/\//i.test(v.trim())
    );

    const hasCloudDb =
      Boolean(
        env.DATABASE_URL ||
          env.NETLIFY_DB_URL ||
          env.NETLIFY_DATABASE_URL ||
          env.POSTGRES_URL ||
          env.POSTGRES_PRISMA_URL ||
          env.POSTGRES_URL_NON_POOLING ||
          env.NEON_DATABASE_URL ||
          env.SUPABASE_DB_URL
      ) ||
      hasPrefixedPostgresUrl ||
      target === "cloudflare";

    if (!hasCloudDb) {
      if (target === "vps" && env.ALLOW_LOCAL_PERSISTENCE === "true") {
        warnings.push(
          "VPS production mode using sqlite-local database (ALLOW_LOCAL_PERSISTENCE=true). Ensure SQLite WAL file resides on a persistent volume."
        );
      } else {
        errors.push(
          "APP_ENV=production detected sqlite-local database (DATABASE_URL / D1 missing). Configure PostgreSQL (DATABASE_URL) or Cloudflare D1."
        );
      }
    }

    // Required secrets check (for Cloudflare Workers, secrets live in Cloudflare Secret Store via `wrangler secret put` rather than local process.env unless --require-env is passed)
    const verifyProcessSecrets =
      Boolean(options.requireProductionEnv) ||
      (target !== "cloudflare" && env.SKIP_SECRET_ENV_CHECK !== "true");

    if (verifyProcessSecrets) {
      const requiredKeys = [
        "AUTH_SECRET",
        "APP_URL",
        "GEMINI_API_KEY",
        "KLING_API_KEY",
      ];
      for (const key of requiredKeys) {
        const val = (env[key] || "").trim();
        if (!val) {
          errors.push(
            `Required production environment variable '${key}' is not set.`
          );
        }
      }
      if (env.AUTH_SECRET && String(env.AUTH_SECRET).trim().length < 16) {
        errors.push("AUTH_SECRET must be at least 16 characters in production.");
      }
      if (env.APP_URL && !String(env.APP_URL).trim().startsWith("https://")) {
        warnings.push(
          `APP_URL ('${env.APP_URL}') does not start with https:// — Kling webhooks and Secure cookies require HTTPS in production.`
        );
      }
    } else if (target === "cloudflare") {
      warnings.push(
        "Cloudflare Workers secrets (AUTH_SECRET, GEMINI_API_KEY, KLING_API_KEY, ADMIN_INITIAL_PASSWORD) are stored securely in Cloudflare via 'npx wrangler secret put <NAME>' (not in wrangler.jsonc or Git)."
      );
    }
  }

  return {
    ok: errors.length === 0,
    errors,
    warnings,
  };
}

function parseCliArg(prefix) {
  const found = process.argv.find((a) => a.startsWith(`${prefix}=`));
  return found ? found.slice(prefix.length + 1) : undefined;
}

function runCli() {
  const root = process.cwd();
  const target = parseCliArg("--target") || "all";
  const deploy = process.argv.includes("--deploy");
  const strict = process.argv.includes("--strict");
  const requireProductionEnv = process.argv.includes("--require-env");
  const skipNextBuild = process.argv.includes("--skip-next-build");
  const skipCloudflareBuild = process.argv.includes("--skip-cloudflare-build");

  console.log(
    `[deploy:check] Running preflight (target=${target}, mode=${
      deploy || strict || process.env.APP_ENV === "production"
        ? "strict-production"
        : "ci-readiness"
    })...`
  );

  const result = evaluateDeployPreflight({
    rootDir: root,
    env: process.env,
    target,
    deploy,
    strict,
    requireProductionEnv,
  });

  for (const w of result.warnings) {
    console.warn(`[deploy:check] NOTICE: ${w}`);
  }

  if (!result.ok) {
    console.error("[deploy:check] FAILED preflight checks:");
    for (const e of result.errors) console.error("  -", e);
    process.exit(1);
  }

  if (
    !skipNextBuild &&
    (target === "all" || target === "vercel" || target === "netlify" || target === "vps") &&
    !fs.existsSync(path.join(root, ".next/BUILD_ID"))
  ) {
    console.log("[deploy:check] Running Next.js production build (Vercel/Netlify/VPS)...");
    execSync("npm run build", { stdio: "inherit" });
  }

  if (!skipCloudflareBuild && (target === "all" || target === "cloudflare")) {
    const nextEnvPath = path.join(root, "next-env.d.ts");
    const savedNextEnv = fs.existsSync(nextEnvPath)
      ? fs.readFileSync(nextEnvPath, "utf8")
      : null;
    try {
      console.log("[deploy:check] Running Cloudflare Workers vinext build check...");
      execSync("npm run build:cloudflare", { stdio: "inherit" });
    } finally {
      // Restore canonical Next.js 16 next-env.d.ts if vinext injected augmentations
      if (savedNextEnv !== null) {
        fs.writeFileSync(nextEnvPath, savedNextEnv, "utf8");
      }
    }
  }

  console.log(
    `[deploy:check] PASSED: ${target.toUpperCase()} preflight and build verification succeeded.`
  );
}

const isDirectRun =
  process.argv[1] &&
  path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url));

if (isDirectRun) {
  runCli();
}
