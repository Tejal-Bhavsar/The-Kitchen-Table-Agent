import { InngestTestEngine } from "@inngest/test";
import { describe, expect, it } from "vitest";
import { createFunctions, handleLeadFailure, LEAD_RETRIES } from "../src/inngest/functions.ts";
import { InvalidLeadError, processLeadEvent } from "../src/ingest/process-lead.ts";
import { LEAD_RECEIVED, receiveHubSpotWebhook } from "../src/ingest/receive-webhook.ts";
import type { Db } from "../src/db.ts";
import {
  NOW,
  SECRET,
  contactCreated,
  count,
  fakeContacts,
  fakeQueue,
  migratedDb,
  signedRequest,
  submission,
} from "./helpers.ts";

/** Receive one signed event through the real webhook code and return what it queued. */
async function receiveOne(db: Db, objectId = 101) {
  const q = fakeQueue();
  await receiveHubSpotWebhook(signedRequest([contactCreated(objectId)]), { db, queue: q.queue, clientSecret: SECRET, nowMs: NOW });
  return q.sent[0]!.data;
}

const statusOf = async (db: Db, id: string) =>
  (await db.query<{ status: string; attempts: number; last_error: string | null }>(
    "select status, attempts, last_error from webhook_events where id = $1",
    [id],
  )).rows[0]!;

describe("processLeadEvent", () => {
  it("creates one lead from a fake HubSpot event and marks the event processed", async () => {
    const db = await migratedDb();
    const data = await receiveOne(db);
    const result = await processLeadEvent(data, { db, contacts: fakeContacts({ "101": submission("101") }) });

    expect(result.outcome).toBe("created");
    expect(await count(db, "leads")).toBe(1);
    const { rows } = await db.query<{ hubspot_contact_id: string; source: string }>("select hubspot_contact_id, source from leads");
    expect(rows[0]).toEqual({ hubspot_contact_id: "101", source: "profit_calculator" });
    expect(await statusOf(db, data.webhookEventId)).toMatchObject({ status: "processed", attempts: 1, last_error: null });
  });

  it("does nothing the second time the same event runs", async () => {
    const db = await migratedDb();
    const data = await receiveOne(db);
    const contacts = fakeContacts({ "101": submission("101") });
    await processLeadEvent(data, { db, contacts });

    expect(await processLeadEvent(data, { db, contacts })).toEqual({ outcome: "already_processed" });
    expect(contacts.calls).toHaveLength(1);
    expect(await count(db, "leads")).toBe(1);
  });

  it("creates one lead when the same event runs twice at the same moment", async () => {
    const db = await migratedDb();
    const data = await receiveOne(db);
    const contacts = fakeContacts({ "101": submission("101") });
    const results = await Promise.all([processLeadEvent(data, { db, contacts }), processLeadEvent(data, { db, contacts })]);
    expect(results.map((r) => r.outcome).sort()).toEqual(expect.arrayContaining(["created"]));
    expect(await count(db, "leads")).toBe(1);
  });

  it("creates one lead when two different events name the same contact", async () => {
    const db = await migratedDb();
    const first = await receiveOne(db, 101);
    const second = await receiveOne(db, 101);
    expect(second.webhookEventId).not.toBe(first.webhookEventId);
    const contacts = fakeContacts({ "101": submission("101") });

    const a = await processLeadEvent(first, { db, contacts });
    const b = await processLeadEvent(second, { db, contacts });
    expect(a.outcome).toBe("created");
    expect(b).toEqual({ outcome: "already_exists", leadId: (a as { leadId: string }).leadId });
    expect(await count(db, "leads")).toBe(1);
  });

  it("stores no lead without consent, and marks the event skipped (D-030)", async () => {
    const db = await migratedDb();
    const data = await receiveOne(db);
    const result = await processLeadEvent(data, {
      db,
      contacts: fakeContacts({ "101": submission("101", { consentToContact: false }) }),
    });
    expect(result).toEqual({ outcome: "skipped_no_consent" });
    expect(await count(db, "leads")).toBe(0);
    expect(await statusOf(db, data.webhookEventId)).toMatchObject({ status: "skipped", last_error: "No consent to contact" });
  });

  it("rejects an invalid submission, naming fields but never their values", async () => {
    const db = await migratedDb();
    const data = await receiveOne(db);
    const bad = submission("101", { email: "mike-at-example", firstName: "" });
    const run = processLeadEvent(data, { db, contacts: fakeContacts({ "101": bad }) });
    await expect(run).rejects.toThrow(InvalidLeadError);
    await expect(run).rejects.toThrow(/email, firstName|firstName, email/);
    await expect(run).rejects.not.toThrow(/mike-at-example/);
    expect(await count(db, "leads")).toBe(0);
  });

  it("rejects a submission for a different contact than the event", async () => {
    const db = await migratedDb();
    const data = await receiveOne(db);
    const run = processLeadEvent(data, { db, contacts: fakeContacts({ "101": submission("999") }) });
    await expect(run).rejects.toThrow(/does not match/);
  });

  it("lets a HubSpot outage throw so the queue retries it", async () => {
    const db = await migratedDb();
    const data = await receiveOne(db);
    await expect(processLeadEvent(data, { db, contacts: fakeContacts({}) })).rejects.toThrow(/HubSpot unavailable/);
    expect(await statusOf(db, data.webhookEventId)).toMatchObject({ status: "queued", attempts: 1 });
  });
});

describe("queue function", () => {
  const engine = (db: Db, contacts: ReturnType<typeof fakeContacts>, data: unknown) =>
    new InngestTestEngine({
      function: createFunctions({ db, contacts })[0]!,
      events: [{ name: LEAD_RECEIVED, data: data as Record<string, unknown> }],
    });

  it("creates the lead when run by the queue", async () => {
    const db = await migratedDb();
    const data = await receiveOne(db);
    const { result } = await engine(db, fakeContacts({ "101": submission("101") }), data).execute();
    expect(result).toMatchObject({ outcome: "created" });
    expect(await count(db, "leads")).toBe(1);
  });

  it("stops retrying invalid data (it will never become valid)", async () => {
    const db = await migratedDb();
    const data = await receiveOne(db);
    const { error } = await engine(db, fakeContacts({ "101": { nonsense: true, consentToContact: true } }), data).execute();
    expect(error).toMatchObject({ name: "NonRetriableError", message: expect.stringMatching(/failed validation/) });
    expect(await count(db, "leads")).toBe(0);
  });

  it("keeps retrying a HubSpot outage (it may recover)", async () => {
    const db = await migratedDb();
    const data = await receiveOne(db);
    const { error } = await engine(db, fakeContacts({}), data).execute();
    expect(error).toMatchObject({ name: "Error", message: expect.stringMatching(/HubSpot unavailable/) });
  });

  it("retries a few times before giving up", () => {
    expect(LEAD_RETRIES).toBeGreaterThanOrEqual(3);
  });

  it("marks an event dead_letter when the queue gives up, so nothing is silently lost", async () => {
    const db = await migratedDb();
    const data = await receiveOne(db);
    await handleLeadFailure(db, data, { message: "HubSpot unavailable after 5 attempts" });
    expect(await statusOf(db, data.webhookEventId)).toMatchObject({
      status: "dead_letter",
      last_error: "HubSpot unavailable after 5 attempts",
    });
  });

  it("ignores a failure with no event id instead of crashing", async () => {
    const db = await migratedDb();
    await expect(handleLeadFailure(db, undefined, { message: "x" })).resolves.toBeUndefined();
  });
});
