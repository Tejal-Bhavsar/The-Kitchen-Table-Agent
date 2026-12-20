/** Apply database migrations to DATABASE_URL (Neon). Run: node --env-file=.env apps/worker/src/bin/migrate.ts */
import { fileURLToPath } from "node:url";
import { migrate } from "../migrate.ts";
import { createPostgresDb } from "../postgres.ts";

const url = process.env.DATABASE_URL;
if (!url) {
  console.error("DATABASE_URL is not set. Add it to .env first.");
  process.exit(1);
}
const db = createPostgresDb(url);
try {
  const applied = await migrate(db, fileURLToPath(new URL("../../../../db/migrations/", import.meta.url)));
  console.log(applied.length ? `Applied: ${applied.join(", ")}` : "Database is up to date.");
} finally {
  await db.end();
}
