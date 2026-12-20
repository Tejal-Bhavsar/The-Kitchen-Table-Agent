import { createHmac, timingSafeEqual } from "node:crypto";

/**
 * HubSpot webhook signature check, version 3 (D-007).
 *
 * From HubSpot's "Validating requests" docs (checked 2026-12-20):
 * - headers X-HubSpot-Signature-v3 and X-HubSpot-Request-Timestamp (milliseconds);
 * - signed text = method + full request URI + raw body + timestamp;
 * - HMAC SHA-256 with the app's client secret, base64 encoded;
 * - certain URL-encoded characters in the URI are decoded first;
 * - reject requests whose timestamp is older than 5 minutes.
 */

export const MAX_SIGNATURE_AGE_MS = 5 * 60 * 1000;

/** The URL-encoded characters HubSpot decodes before signing, per its docs. */
const DECODE: Record<string, string> = {
  "%3A": ":",
  "%2F": "/",
  "%3F": "?",
  "%40": "@",
  "%21": "!",
  "%24": "$",
  "%27": "'",
  "%28": "(",
  "%29": ")",
  "%2A": "*",
  "%2C": ",",
  "%3B": ";",
};

export function normaliseUri(uri: string): string {
  return uri.replace(/%(3A|2F|3F|40|21|24|27|28|29|2A|2C|3B)/gi, (m) => DECODE[m.toUpperCase()] ?? m);
}

export function signHubSpotV3(input: { method: string; uri: string; rawBody: string; timestamp: string; clientSecret: string }): string {
  const text = `${input.method.toUpperCase()}${normaliseUri(input.uri)}${input.rawBody}${input.timestamp}`;
  return createHmac("sha256", input.clientSecret).update(text, "utf8").digest("base64");
}

export type SignatureResult =
  | { ok: true }
  | { ok: false; reason: "missing_headers" | "bad_timestamp" | "too_old" | "bad_signature" };

export function verifyHubSpotV3(input: {
  method: string;
  uri: string;
  rawBody: string;
  signature: string | null | undefined;
  timestamp: string | null | undefined;
  clientSecret: string;
  nowMs: number;
}): SignatureResult {
  const { signature, timestamp } = input;
  if (!signature || !timestamp) return { ok: false, reason: "missing_headers" };
  if (!/^\d{1,16}$/.test(timestamp)) return { ok: false, reason: "bad_timestamp" };

  // Reject both stale and far-future timestamps: a replayed request must not pass.
  if (Math.abs(input.nowMs - Number(timestamp)) > MAX_SIGNATURE_AGE_MS) return { ok: false, reason: "too_old" };

  const expected = Buffer.from(signHubSpotV3({ ...input, timestamp }), "utf8");
  const given = Buffer.from(signature, "utf8");
  // Constant-time compare, so the check does not leak how many characters matched.
  if (expected.length !== given.length || !timingSafeEqual(expected, given)) return { ok: false, reason: "bad_signature" };
  return { ok: true };
}
