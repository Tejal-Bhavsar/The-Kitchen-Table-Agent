import { readdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { PGlite } from "@electric-sql/pglite";
import { pgcrypto } from "@electric-sql/pglite/contrib/pgcrypto";
import { InngestTestEngine, mockCtx } from "@inngest/test";
import { HubSpotClient, createHubSpotMcpServer } from "@kta/mcp-hubspot";
import { describe, expect, it } from "vitest";
import { dbCallLog } from "../src/call-log.ts";
import type { Db } from "../src/db.ts";
import { ContactNotFoundError } from "../src/ingest/contacts.ts";
import { contactToSubmission, createMcpContactReader } from "../src/ingest/mcp-contact-reader.ts";
import { LEAD_NOT_FOUND_TRIES, createFunctions, handleLeadFailure, notFoundReason } from "../src/inngest/functions.ts";
import { processLeadEvent } from "../src/ingest/process-lead.ts";
import { LEAD_RECEIVED, receiveHubSpotWebhook } from "../src/ingest/receive-webhook.ts";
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
    expect(contactToSubmission("1", { ...mikeContact(), kta_wants_walkthrough: "true" }).wantsWalkthrough).toBe(true);
    expect(contactToSubmission("1", { ...mikeContact(), kta_wants_walkthrough: "false" })).not.toHaveProperty("wantsWalkthrough");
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
    const all = readdirSync(migrationsDir).filter((f) => f.endsWith(".sql")).sort();
    expect(all.length).toBeGreaterThanOrEqual(3);
    expect(await migrate(db, migrationsDir)).toEqual(all);
    expect(await migrate(db, migrationsDir)).toEqual([]);
    const { rows } = await db.query<{ name: string }>("select name from schema_migrations order by name");
    expect(rows.map((r) => r.name)).toEqual(all);
  });
});

describe("contact not found (what-broke 2026-12-20: wrong-account key)", () => {
  it("carries the portal id from the webhook into the queued event", async () => {
    const db = await migratedDb();
    const q = fakeQueue();
    await receiveHubSpotWebhook(signedRequest([contactCreated(101)]), { db, queue: q.queue, clientSecret: SECRET, nowMs: NOW });
    expect(q.sent[0]!.data).toMatchObject({ hubspotContactId: "101", portalId: "4242" });
  });

  it("reports a 404 as ContactNotFoundError with the request path, never the token", async () => {
    const db = await migratedDb();
    const { contacts } = await reader(db, {});
    const err = await contacts.getLeadSubmission("626939409118").catch((e: unknown) => e);
    expect(err).toBeInstanceOf(ContactNotFoundError);
    expect(err).toMatchObject({ request: "GET /crm/v3/objects/contacts/626939409118" });
    expect(String((err as Error).message)).not.toMatch(/pat-na1|Bearer/);
  });

  const runAt = async (attempt: number) => {
    const db = await migratedDb();
    const q = fakeQueue();
    await receiveHubSpotWebhook(signedRequest([contactCreated(404)]), { db, queue: q.queue, clientSecret: SECRET, nowMs: NOW });
    const { contacts } = await reader(db, {});
    const engine = new InngestTestEngine({
      function: createFunctions({ db, contacts })[0]!,
      events: [{ name: LEAD_RECEIVED, data: q.sent[0]!.data as unknown as Record<string, unknown> }],
      transformCtx: (ctx) => ({ ...mockCtx(ctx), attempt }),
    });
    const { error } = await engine.execute();
    const row = (await db.query<{ status: string; last_error: string | null }>("select status, last_error from webhook_events")).rows[0]!;
    return { db, error, row, webhookEventId: q.sent[0]!.data.webhookEventId };
  };

  it("retries a 404 on the first tries (a new contact may not be readable yet)", async () => {
    const { error, row } = await runAt(0);
    expect(error).toMatchObject({ name: "ContactNotFoundError" });
    expect(row.status).toBe("queued");
  });

  it(`stops on try ${LEAD_NOT_FOUND_TRIES}: marks the event failed with a reason naming the portal`, async () => {
    const { error, row } = await runAt(LEAD_NOT_FOUND_TRIES - 1);
    expect(error).toMatchObject({ name: "NonRetriableError" });
    expect(row.status).toBe("failed");
    expect(row.last_error).toBe(
      `Contact 404 not found after ${LEAD_NOT_FOUND_TRIES} tries. The webhook came from portal 4242; check that HUBSPOT_SERVICE_KEY belongs to that same HubSpot account.`,
    );
  });

  it("keeps the clear 'failed' reason when the queue's failure handler runs afterwards", async () => {
    const { db, row, webhookEventId } = await runAt(LEAD_NOT_FOUND_TRIES - 1);
    await handleLeadFailure(db, { webhookEventId }, { message: "generic failure" });
    const after = (await db.query<{ status: string; last_error: string }>("select status, last_error from webhook_events")).rows[0]!;
    expect(after).toEqual({ status: "failed", last_error: row.last_error });
  });

  it("names an unknown portal for events queued before portalId existed", () => {
    expect(notFoundReason({ webhookEventId: "x", hubspotContactId: "1" } as never, 3)).toMatch(/came from an unknown portal/);
  });
});
