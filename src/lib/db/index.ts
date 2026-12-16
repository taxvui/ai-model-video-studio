import type { RuntimeContext } from "@/lib/platform/env";
import { createD1DatabaseProvider, type D1DatabaseLike } from "./d1-provider";
import { createPostgresProvider } from "./postgres-provider";
import type { DatabaseProvider } from "./types";

let cachedNodeSqliteProvider: DatabaseProvider | null = null;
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

  if (ctx.runtime === "cloudflare-workers") {
    throw new Error(
      "No D1 binding (DB) or DATABASE_URL configured in Cloudflare Workers runtime."
    );
  }

  const isEphemeralServerless = Boolean(
    typeof process !== "undefined" &&
      process.env &&
      (process.env.VERCEL ||
        process.env.NETLIFY ||
        process.env.CF_PAGES ||
        process.env.AWS_LAMBDA_FUNCTION_NAME)
  );
  if (ctx.env.appEnv === "production" && isEphemeralServerless) {
    throw new Error(
      "sqlite-local database cannot be used in production serverless environments (Vercel/Netlify/Cloudflare). Configure DATABASE_URL (PostgreSQL) or Cloudflare D1 binding (DB)."
    );
  }

  if (!cachedNodeSqliteProvider) {
    const { createSqliteLocalProvider } = await import("./sqlite-local-provider");
    cachedNodeSqliteProvider = await createSqliteLocalProvider();
  }
  return cachedNodeSqliteProvider;
}
