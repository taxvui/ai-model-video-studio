export interface SqlRunResult {
  changes: number;
}

export interface SqlExecutor {
  readonly dialect: "sqlite" | "postgres";
  queryAll<T = Record<string, unknown>>(sql: string, params?: unknown[]): Promise<T[]>;
  queryOne<T = Record<string, unknown>>(sql: string, params?: unknown[]): Promise<T | null>;
  execute(sql: string, params?: unknown[]): Promise<SqlRunResult>;
  executeBatch(statements: Array<{ sql: string; params?: unknown[] }>): Promise<void>;
}

export function convertPlaceholdersToPostgres(sql: string): string {
  let index = 0;
  let inSingleQuote = false;
  let out = "";
  for (let i = 0; i < sql.length; i += 1) {
    const ch = sql[i];
    if (ch === "'") {
      if (inSingleQuote && sql[i + 1] === "'") {
        out += "''";
        i += 1;
        continue;
      }
      inSingleQuote = !inSingleQuote;
      out += ch;
      continue;
    }
    if (ch === "?" && !inSingleQuote) {
      index += 1;
      out += `$${index}`;
    } else {
      out += ch;
    }
  }
  return out;
}
