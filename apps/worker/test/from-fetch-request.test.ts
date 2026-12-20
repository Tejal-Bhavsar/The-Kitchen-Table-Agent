import { describe, expect, it } from "vitest";
import { fromFetchRequest } from "../src/ingest/from-fetch-request.ts";
import { MAX_BODY_BYTES, receiveHubSpotWebhook } from "../src/ingest/receive-webhook.ts";
import { NOW, SECRET, URL_, contactCreated, count, fakeQueue, migratedDb, signedRequest } from "./helpers.ts";

/** Turn our signed test request into a real fetch Request, as Next.js would receive it. */
function asFetch(req: ReturnType<typeof signedRequest>, url = req.url, headers: Record<string, string> = {}) {
  return new Request(url, {
    method: req.method,
    body: req.rawBody,
    headers: {
      "content-type": "application/json",
      "x-hubspot-signature-v3": req.signature!,
      "x-hubspot-request-timestamp": req.timestamp!,
      ...headers,
    },
  });
}

describe("fromFetchRequest", () => {
  it("passes a real signed request through to a stored event", async () => {
    const db = await migratedDb();
    const q = fakeQueue();
    const req = await fromFetchRequest(asFetch(signedRequest([contactCreated(101)])));
    const res = await receiveHubSpotWebhook(req, { db, queue: q.queue, clientSecret: SECRET, nowMs: NOW });
    expect(res.status).toBe(200);
    expect(await count(db, "webhook_events")).toBe(1);
  });

  it("keeps the raw body byte for byte, so the signature still matches", async () => {
    const raw = '[ {"eventId": 1,   "note": "spaces kept"} ]';
    const req = await fromFetchRequest(asFetch({ ...signedRequest(raw), rawBody: raw }));
    expect(req.rawBody).toBe(raw);
  });

  it("uses PUBLIC_BASE_URL in place of the internal origin HubSpot never saw", async () => {
    const signed = signedRequest([contactCreated(101)]);
    const internal = asFetch(signed, "http://10.0.0.5:3000/api/webhooks/hubspot");
    const req = await fromFetchRequest(internal, "https://kta.example.test/");
    expect(req.url).toBe(URL_);
  });

  it("does not read a body the sender declares as too large", async () => {
    const signed = signedRequest([contactCreated(101)]);
    const big = asFetch(signed, signed.url, { "content-length": String(MAX_BODY_BYTES + 1) });
    const req = await fromFetchRequest(big);
    expect(req).toMatchObject({ rawBody: "", declaredBytes: MAX_BODY_BYTES + 1 });
    const db = await migratedDb();
    const res = await receiveHubSpotWebhook(req, { db, queue: fakeQueue().queue, clientSecret: SECRET, nowMs: NOW });
    expect(res.status).toBe(413);
  });
});
