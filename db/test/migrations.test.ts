import { readFileSync, readdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { PGlite } from "@electric-sql/pglite";
import { pgcrypto } from "@electric-sql/pglite/contrib/pgcrypto";
import { describe, expect, it } from "vitest";

const dir = fileURLToPath(new URL("../migrations/", import.meta.url));

async function migrated() {
  const db = new PGlite({ extensions: { pgcrypto } });
  for (const f of readdirSync(dir).filter((f) => f.endsWith(".sql")).sort()) {
    await db.exec(readFileSync(dir + f, "utf8"));
  }
  return db;
}

describe("database migrations", () => {
  it("apply cleanly to an empty Postgres", async () => {
    const db = await migrated();
    const { rows } = await db.query<{ table_name: string }>(
      "select table_name from information_schema.tables where table_schema = 'public' order by 1",
    );
    expect(rows.map((r) => r.table_name)).toEqual(
      expect.arrayContaining(["agent_actions", "eval_runs", "facts", "leads", "messages", "scores", "webhook_events"]),
    );
  });

  it("refuse the same webhook event twice (idempotency, D-007)", async () => {
    const db = await migrated();
    const insert = "insert into webhook_events (source, event_id, payload) values ('hubspot', 'evt_1', '{}')";
    await db.exec(insert);
    await expect(db.exec(insert)).rejects.toThrow(/duplicate key/);
  });

  it("refuse a known fact without a source (D-003)", async () => {
    const db = await migrated();
    const { rows } = await db.query<{ id: string }>(
      "insert into leads (hubspot_contact_id, source, submitted_at, submission) values ('101', 'profit_calculator', now(), '{}') returning id",
    );
    const leadId = rows[0]!.id;
    await expect(
      db.query(
        "insert into facts (lead_id, run_id, fact_key, status, value, model) values ($1, gen_random_uuid(), 'crewCount', 'known', '6', 'test')",
        [leadId],
      ),
    ).rejects.toThrow(/check constraint/);
  });
});
