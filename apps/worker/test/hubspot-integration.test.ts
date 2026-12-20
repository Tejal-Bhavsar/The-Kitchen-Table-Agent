import { fileURLToPath } from "node:url";
import { PGlite } from "@electric-sql/pglite";
import { pgcrypto } from "@electric-sql/pglite/contrib/pgcrypto";
import { HubSpotClient, createHubSpotMcpServer } from "@kta/mcp-hubspot";
import { describe, expect, it } from "vitest";
import { dbCallLog } from "../src/call-log.ts";
import type { Db } from "../src/db.ts";
import { contactToSubmission, createMcpContactReader } from "../src/ingest/mcp-contact-reader.ts";
import { processLeadEvent } from "../src/ingest/process-lead.ts";
import { receiveHubSpotWebhook } from "../src/ingest/receive-webhook.ts";
import { migrate } from "../src/migrate.ts";
import { fakeHubSpot, fields, mikeContact, scoringConfig } from "../../../packages/mcp-hubspot/test/helpers.ts";
import { NOW, SECRET, contactCreated, count, fakeQueue, migratedDb, signedRequest } from "./helpers.ts";

const migrationsDir = fileURLToPath(new URL("../../../db/migrations/", import.meta.url));

async function reader(db: Db, contacts: Record<string, Record<string, string | null>>, killSwitch = false) {
  const hs = fakeHubSpot(contacts);
  const server = createHubSpotMcpServer({
    hubspot: new HubSpotClient({ token: "pat-na1-test", fields: fields(), fetch: hs.fetch }),
    scoringConfig: scoringConfig(),
    log: dbCallLog(db),
    killSwitchOn: () => killSwitch,
  });
  return { contacts: await createMcpContactReader(server), hs };
}

describe("contactToSubmission", () => {
  it("maps HubSpot fields to a lead submission", () => {
    expect(contactToSubmission("101", mikeContact())).toEqual({
      hubspotContactId: "101",
      submittedAt: "2026-12-20T02:14:00.000Z",
      firstName: "Mike",
      lastName: "Example",
      email: "mike@example-fence.test",
      companyName: "Example Fence Co",
      companyWebsite: "https://example-fence.test",
      consentToContact: true,
      source: "profit_calculator",
    });
  });

  it("treats anything but the string \"true\" as no consent", () => {
    for (const v of ["false", "", null, "TRUE", "yes"]) {
      expect(contactToSubmission("1", { ...mikeContact(), kta_consent_to_contact: v }).consentToContact).toBe(false);
    }
  });

  it("parses calculator answers, and marks broken JSON so validation rejects it", () => {
    expect(contactToSubmission("1", { ...mikeContact(), kta_calculator_json: '{"trade":"fencing"}' }).calculator).toEqual({ trade: "fencing" });
    expect(contactToSubmission("1", { ...mikeContact(), kta_calculator_json: "{oops" }).calculator).toBe("invalid JSON");
  });
});

describe("step 4 + step 5 together", () => {
  it("turns a signed HubSpot webhook into one lead, reading the contact through the MCP server", async () => {
    const db = await migratedDb();
    const q = fakeQueue();
    await receiveHubSpotWebhook(signedRequest([contactCreated(101)]), { db, queue: q.queue, clientSecret: SECRET, nowMs: NOW });
    const { contacts, hs } = await reader(db, { "101": mikeContact() });

    expect(await processLeadEvent(q.sent[0]!.data, { db, contacts })).toMatchObject({ outcome: "created" });
    expect(await count(db, "leads")).toBe(1);
    expect(hs.calls.every((c) => c.method === "GET")).toBe(true);

    const log = await db.query<{ tool: string; outcome: string; contact_id: string }>("select tool, outcome, contact_id from mcp_tool_calls");
    expect(log.rows).toEqual([{ tool: "hubspot_get_contact", outcome: "ok", contact_id: "101" }]);
  });

  it("fails retryably when HubSpot cannot find the contact, and logs the error", async () => {
    const db = await migratedDb();
    const q = fakeQueue();
    await receiveHubSpotWebhook(signedRequest([contactCreated(404)]), { db, queue: q.queue, clientSecret: SECRET, nowMs: NOW });
    const { contacts } = await reader(db, {});
    await expect(processLeadEvent(q.sent[0]!.data, { db, contacts })).rejects.toThrow(/HubSpot 404/);
    const log = await db.query<{ outcome: string }>("select outcome from mcp_tool_calls");
    expect(log.rows[0]!.outcome).toBe("error");
  });

  it("creates no lead while the kill switch is on", async () => {
    const db = await migratedDb();
    const q = fakeQueue();
    await receiveHubSpotWebhook(signedRequest([contactCreated(101)]), { db, queue: q.queue, clientSecret: SECRET, nowMs: NOW });
    const { contacts, hs } = await reader(db, { "101": mikeContact() }, true);
    await expect(processLeadEvent(q.sent[0]!.data, { db, contacts })).rejects.toThrow(/AGENT_KILL_SWITCH/);
    expect(hs.calls).toHaveLength(0);
    expect(await count(db, "leads")).toBe(0);
  });
});

describe("migrate", () => {
  it("applies every migration once and records it, so a re-run does nothing", async () => {
    const db = new PGlite({ extensions: { pgcrypto } });
    expect(await migrate(db, migrationsDir)).toEqual(["001_init.sql", "002_mcp_tool_calls.sql"]);
    expect(await migrate(db, migrationsDir)).toEqual([]);
    const { rows } = await db.query<{ name: string }>("select name from schema_migrations order by name");
    expect(rows.map((r) => r.name)).toEqual(["001_init.sql", "002_mcp_tool_calls.sql"]);
  });
});
