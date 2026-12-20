import { Pool } from "@neondatabase/serverless";
import type { Db } from "./db.ts";

/**
 * Production database: Neon Postgres over its serverless driver (D-012).
 * Node 22+ has a built-in WebSocket, so no extra package is needed.
 */
export function createPostgresDb(connectionString: string): Db & { exec(sql: string): Promise<void>; end(): Promise<void> } {
  if (!/^postgres(ql)?:\/\//.test(connectionString)) throw new Error("DATABASE_URL must be a postgres:// connection string");
  const pool = new Pool({ connectionString, max: 5 });
  return {
    async query<T>(text: string, params?: unknown[]) {
      const res = await pool.query(text, params as unknown[] | undefined);
      return { rows: res.rows as T[] };
    },
    async exec(sql: string) {
      await pool.query(sql); // no parameters: Postgres runs every statement in the file
    },
    end: () => pool.end(),
  };
}
