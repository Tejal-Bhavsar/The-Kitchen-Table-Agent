import { describe, expect, it } from "vitest";
import { MAX_BODY_BYTES, receiveHubSpotWebhook } from "../src/ingest/receive-webhook.ts";
import { NOW, SECRET, contactCreated, count, fakeQueue, migratedDb, signedRequest } from "./helpers.ts";

async function setup() {
  const db = await migratedDb();
  const q = fakeQueue();
  const receive = (req: Parameters<typeof receiveHubSpotWebhook>[0]) =>
    receiveHubSpotWebhook(req, { db, queue: q.queue, clientSecret: SECRET, nowMs: NOW });
  return { db, q, receive };
}

describe("receiveHubSpotWebhook", () => {
  it("stores a signed contact event once and queues it", async () => {
    const { db, q, receive } = await setup();
    const res = await receive(signedRequest([contactCreated(101)]));
    expect(res).toEqual({ status: 200, body: { ok: true, received: 1, queued: 1, duplicates: 0, skipped: 0 } });
    expect(await count(db, "webhook_events")).toBe(1);
    expect(q.sent).toHaveLength(1);
    expect(q.sent[0]).toMatchObject({ id: "hubspot-4242:77:1001", data: { hubspotContactId: "101" } });
  });

  it("skips a retried event it has already handled (idempotency, D-007)", async () => {
    const { db, q, receive } = await setup();
    const event = contactCreated(101);
    await receive(signedRequest([event]));
    await db.query("update webhook_events set status = 'processed'");

    const retry = await receive(signedRequest([{ ...event, attemptNumber: 1 }]));
    expect(retry.body).toMatchObject({ ok: true, duplicates: 1, queued: 0 });
    expect(await count(db, "webhook_events")).toBe(1);
    expect(q.sent).toHaveLength(1);
  });

  it("stores only one copy when the same event arrives twice at the same moment", async () => {
    const { db, receive } = await setup();
    const req = signedRequest([contactCreated(101)]);
    const results = await Promise.all([receive(req), receive(req), receive(req)]);
    expect(results.every((r) => r.status === 200)).toBe(true);
    expect(await count(db, "webhook_events")).toBe(1);
  });

  it("treats the same eventId from another subscription as a different event (D-028)", async () => {
    const { db, receive } = await setup();
    const a = contactCreated(101);
    await receive(signedRequest([a, { ...a, subscriptionId: 78, objectId: 102 }]));
    expect(await count(db, "webhook_events")).toBe(2);
  });

  it("stores events it does not handle as skipped, without queueing them", async () => {
    const { db, q, receive } = await setup();
    const res = await receive(signedRequest([contactCreated(101, { subscriptionType: "contact.propertyChange" })]));
    expect(res.body).toMatchObject({ ok: true, skipped: 1, queued: 0 });
    expect(q.sent).toHaveLength(0);
    const { rows } = await db.query<{ status: string }>("select status from webhook_events");
    expect(rows[0]!.status).toBe("skipped");
  });

  it("accepts HubSpot's other field name, eventType", async () => {
    const { q, receive } = await setup();
    const { subscriptionType: _, ...e } = contactCreated(101);
    await receive(signedRequest([{ ...e, eventType: "contact.creation" }]));
    expect(q.sent).toHaveLength(1);
  });

  it("answers 503 when the queue is down, and a retry queues the stored event", async () => {
    const { db, q, receive } = await setup();
    const event = contactCreated(101);
    q.fail();
    expect((await receive(signedRequest([event]))).status).toBe(503);
    expect(await count(db, "webhook_events")).toBe(1);

    q.fail(false);
    const retry = await receive(signedRequest([{ ...event, attemptNumber: 1 }]));
    expect(retry.body).toMatchObject({ ok: true, duplicates: 1, queued: 1 });
    expect(q.sent).toHaveLength(1);
    expect(await count(db, "webhook_events")).toBe(1);
  });

  describe("rejects bad requests before storing anything", () => {
    const cases: Array<[string, (r: ReturnType<typeof signedRequest>) => ReturnType<typeof signedRequest>, number, string]> = [
      ["a bad signature", (r) => ({ ...r, signature: "x".repeat(44) }), 401, "invalid_signature"],
      ["a missing signature", (r) => ({ ...r, signature: null }), 401, "invalid_signature"],
      ["a tampered body", (r) => ({ ...r, rawBody: r.rawBody.replace("101", "999") }), 401, "invalid_signature"],
      ["a GET request", (r) => ({ ...r, method: "GET" }), 405, "method_not_allowed"],
    ];
    for (const [name, change, status, error] of cases) {
      it(name, async () => {
        const { db, q, receive } = await setup();
        const res = await receive(change(signedRequest([contactCreated(101)])));
        expect(res).toEqual({ status, body: { ok: false, error } });
        expect(await count(db, "webhook_events")).toBe(0);
        expect(q.sent).toHaveLength(0);
      });
    }

    it("an old, replayed request", async () => {
      const { db, receive } = await setup();
      const res = await receive(signedRequest([contactCreated(101)], { nowMs: NOW - 6 * 60 * 1000 }));
      expect(res.status).toBe(401);
      expect(await count(db, "webhook_events")).toBe(0);
    });

    it("a body that is not JSON", async () => {
      const { receive } = await setup();
      expect((await receive(signedRequest("not json"))).body).toEqual({ ok: false, error: "invalid_json" });
    });

    it("events with missing or wrong fields", async () => {
      const { db, receive } = await setup();
      for (const bad of [[], [{ eventId: 1 }], [{ ...contactCreated(101), objectId: "101; drop table leads" }], {}]) {
        expect((await receive(signedRequest(bad))).body).toEqual({ ok: false, error: "invalid_events" });
      }
      expect(await count(db, "webhook_events")).toBe(0);
    });

    it("more than 100 events in one request", async () => {
      const { receive } = await setup();
      const many = Array.from({ length: 101 }, (_, i) => contactCreated(200 + i));
      expect((await receive(signedRequest(many))).body).toEqual({ ok: false, error: "invalid_events" });
    });

    it("a body that is far too large", async () => {
      const { receive } = await setup();
      const huge = JSON.stringify([{ ...contactCreated(101), pad: "x".repeat(MAX_BODY_BYTES) }]);
      expect((await receive(signedRequest(huge))).status).toBe(413);
    });
  });
});
