import { readFileSync, readdirSync } from "node:fs";
import path from "node:path";
import type { Db } from "./db.ts";

/**
 * Apply db/migrations/*.sql in name order, each once (D-015).
 * Each migration and its record are one transaction: a failed migration
 * leaves nothing half-applied, and a re-run skips what already ran.
 */
export async function migrate(db: Db & { exec(sql: string): Promise<unknown> }, dir: string): Promise<string[]> {
  await db.exec(`create table if not exists schema_migrations (
    name text primary key,
    applied_at timestamptz not null default now()
  )`);
  const done = new Set((await db.query<{ name: string }>("select name from schema_migrations")).rows.map((r) => r.name));
  const applied: string[] = [];
  for (const file of readdirSync(dir).filter((f) => f.endsWith(".sql")).sort()) {
    if (done.has(file)) continue;
    if (!/^[0-9]{3}_[a-z0-9_]+\.sql$/.test(file)) throw new Error(`Migration file name "${file}" must look like 003_short_name.sql`);
    const sql = readFileSync(path.join(dir, file), "utf8");
    await db.exec(`begin;\n${sql}\ninsert into schema_migrations (name) values ('${file}');\ncommit;`);
    applied.push(file);
  }
  return applied;
}
