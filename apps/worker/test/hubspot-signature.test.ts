import { createHmac } from "node:crypto";
import { describe, expect, it } from "vitest";
import { MAX_SIGNATURE_AGE_MS, normaliseUri, verifyHubSpotV3 } from "../src/ingest/hubspot-signature.ts";

const secret = "s3cret";
const uri = "https://kta.example.test/api/webhooks/hubspot";
const body = '[{"eventId":1}]';
const now = 1_766_224_800_000;
const ts = String(now);

/** Written out by hand from HubSpot's docs, independent of the code under test. */
const reference = (text: string) => createHmac("sha256", secret).update(text, "utf8").digest("base64");

const check = (over: Partial<Parameters<typeof verifyHubSpotV3>[0]> = {}) =>
  verifyHubSpotV3({
    method: "POST",
    uri,
    rawBody: body,
    signature: reference(`POST${uri}${body}${ts}`),
    timestamp: ts,
    clientSecret: secret,
    nowMs: now,
    ...over,
  });

describe("HubSpot v3 signature", () => {
  it("accepts a correctly signed request", () => {
    expect(check()).toEqual({ ok: true });
  });

  it("rejects a tampered body", () => {
    expect(check({ rawBody: '[{"eventId":2}]' })).toEqual({ ok: false, reason: "bad_signature" });
  });

  it("rejects a signature made with another secret", () => {
    expect(check({ clientSecret: "other" })).toEqual({ ok: false, reason: "bad_signature" });
  });

  it("rejects a different URL (a request signed for somewhere else)", () => {
    expect(check({ uri: "https://evil.example.test/api/webhooks/hubspot" })).toEqual({ ok: false, reason: "bad_signature" });
  });

  it("rejects missing headers", () => {
    expect(check({ signature: null })).toEqual({ ok: false, reason: "missing_headers" });
    expect(check({ timestamp: undefined })).toEqual({ ok: false, reason: "missing_headers" });
  });

  it("rejects a timestamp that is not a number", () => {
    expect(check({ timestamp: "yesterday" })).toEqual({ ok: false, reason: "bad_timestamp" });
  });

  it("rejects a request older than 5 minutes, and one from the future (replays)", () => {
    expect(check({ nowMs: now + MAX_SIGNATURE_AGE_MS })).toEqual({ ok: true });
    expect(check({ nowMs: now + MAX_SIGNATURE_AGE_MS + 1 })).toEqual({ ok: false, reason: "too_old" });
    expect(check({ nowMs: now - MAX_SIGNATURE_AGE_MS - 1 })).toEqual({ ok: false, reason: "too_old" });
  });

  it("rejects a signature of the wrong length without throwing", () => {
    expect(check({ signature: "short" })).toEqual({ ok: false, reason: "bad_signature" });
  });

  it("decodes the characters HubSpot decodes before signing", () => {
    expect(normaliseUri("https://h.test/a%3Ab%2Fc?x=%40%21%24%27%28%29%2A%2C%3B%3f")).toBe("https://h.test/a:b/c?x=@!$'()*,;?");
    // Characters outside HubSpot's list stay encoded.
    expect(normaliseUri("https://h.test/a%20b?q=%26")).toBe("https://h.test/a%20b?q=%26");

    const encoded = "https://kta.example.test/api/webhooks/hubspot?portal=a%3Ab";
    const signature = reference(`POST${"https://kta.example.test/api/webhooks/hubspot?portal=a:b"}${body}${ts}`);
    expect(check({ uri: encoded, signature })).toEqual({ ok: true });
  });
});
