import { isEphemeralServerlessEnvironment, type RuntimeContext } from "@/lib/platform/env";
import { createD1DatabaseProvider, type D1DatabaseLike } from "./d1-provider";
import { createJsonLocalDatabaseProvider } from "./json-local-provider";
import { createPostgresProvider } from "./postgres-provider";
import type { DatabaseProvider } from "./types";

let cachedNodeSqliteProvider: DatabaseProvider | null = null;
let cachedWorkerMemoryProvider: DatabaseProvider | null = null;
let cachedPgUrl: string | null = null;
let cachedPgProvider: DatabaseProvider | null = null;

export async function getDatabaseProvider(ctx: RuntimeContext): Promise<DatabaseProvider> {
  if (ctx.bindings.DB) {
    return createD1DatabaseProvider(ctx.bindings.DB as D1DatabaseLike);
  }

  if (ctx.env.databaseUrl) {
    if (cachedPgProvider && cachedPgUrl === ctx.env.databaseUrl) {
      return cachedPgProvider;
    }
    const provider = await createPostgresProvider(ctx.env.databaseUrl, ctx.runtime, {
      useNetlifyDatabase: Boolean(ctx.env.netlifyDbUrl),
    });
    if (ctx.runtime === "node") {
      cachedPgUrl = ctx.env.databaseUrl;
      cachedPgProvider = provider;
    }
    return provider;
  }

  if (ctx.env.requireExternalPersistence) {
    if (ctx.runtime === "cloudflare-workers") {
      throw new Error(
        "No D1 binding (DB) or DATABASE_URL configured in Cloudflare Workers runtime."
      );
    }
    if (ctx.env.appEnv === "production" && isEphemeralServerlessEnvironment()) {
      throw new Error(
        "sqlite-local database cannot be used when REQUIRE_EXTERNAL_PERSISTENCE=true in production serverless environments (Vercel/Netlify/Cloudflare). Configure DATABASE_URL (PostgreSQL) or Cloudflare D1 binding (DB)."
      );
    }
  }

  if (ctx.runtime === "cloudflare-workers") {
    if (!cachedWorkerMemoryProvider) {
      cachedWorkerMemoryProvider = await createJsonLocalDatabaseProvider(":memory:");
    }
    return cachedWorkerMemoryProvider;
  }

  if (!cachedNodeSqliteProvider) {
    const { createSqliteLocalProvider } = await import("./sqlite-local-provider");
    cachedNodeSqliteProvider = await createSqliteLocalProvider();
  }
  return cachedNodeSqliteProvider;
}
