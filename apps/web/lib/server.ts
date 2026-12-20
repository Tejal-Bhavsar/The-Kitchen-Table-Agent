import "server-only";
import { mkdirSync, readFileSync, readdirSync } from "node:fs";
import path from "node:path";
import { createFunctions, notConnectedContactReader, type Db } from "@kta/worker";

/**
 * Server wiring for the web app: database, secrets and worker dependencies.
 *
 * Local first (D-027): with no DATABASE_URL, a PGlite database is kept on
 * disk in apps/web/.data and migrated on first use. Production must set
 * DATABASE_URL; the Neon connection arrives when accounts are connected.
 */

let dbPromise: Promise<Db> | undefined;

export function getDb(): Promise<Db> {
  // Forget a failed attempt, so one bad start does not break every later request.
  dbPromise ??= openDb().catch((err: unknown) => {
    dbPromise = undefined;
    throw err;
  });
  return dbPromise;
}

async function openDb(): Promise<Db> {
  if (process.env.DATABASE_URL) {
    throw new Error("DATABASE_URL is set, but the Postgres connection is added when accounts are connected (step 5)");
  }
  if (process.env.NODE_ENV === "production") {
    throw new Error("DATABASE_URL is required in production; the local database is for development only");
  }
  const { PGlite } = await import("@electric-sql/pglite");
  const { pgcrypto } = await import("@electric-sql/pglite/contrib/pgcrypto");
  const dataDir = path.join(process.cwd(), ".data", "pglite");
  mkdirSync(dataDir, { recursive: true }); // PGlite does not create parent folders
  const db = new PGlite(dataDir, { extensions: { pgcrypto } });

  const migrated = await db.query<{ ok: boolean }>("select to_regclass('public.webhook_events') is not null as ok");
  if (!migrated.rows[0]?.ok) {
    const dir = path.join(process.cwd(), "..", "..", "db", "migrations");
    for (const f of readdirSync(dir).filter((f) => f.endsWith(".sql")).sort()) {
      await db.exec(readFileSync(path.join(dir, f), "utf8"));
    }
  }
  return db;
}

/** The HubSpot client secret. Missing means every webhook is refused: fail closed. */
export function hubspotClientSecret(): string | undefined {
  const secret = process.env.HUBSPOT_CLIENT_SECRET;
  return secret && secret.length > 0 ? secret : undefined;
}

/** Connects on the first query, so nothing touches the database while the app is being built. */
export const lazyDb: Db = {
  async query(text, params) {
    return (await getDb()).query(text, params);
  },
};

export function workerFunctions() {
  // The real HubSpot contact reader replaces this in step 5 (D-027).
  return createFunctions({ db: lazyDb, contacts: notConnectedContactReader });
}
