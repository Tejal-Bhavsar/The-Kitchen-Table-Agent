import type { WebhookRequest } from "./receive-webhook.ts";
import { MAX_BODY_BYTES } from "./receive-webhook.ts";

/**
 * Build a WebhookRequest from a standard fetch Request (what Next.js route
 * handlers receive).
 *
 * HubSpot signs the public URL it called. Behind a proxy or on a preview
 * deployment, request.url can differ from that, so PUBLIC_BASE_URL (for
 * example https://kta.example.com) replaces the origin when it is set.
 *
 * The body is read as raw text, never parsed and re-serialised, because the
 * signature covers the exact bytes HubSpot sent.
 */
export async function fromFetchRequest(request: Request, publicBaseUrl?: string): Promise<WebhookRequest> {
  const url = new URL(request.url);
  const publicUrl = publicBaseUrl ? `${publicBaseUrl.replace(/\/+$/, "")}${url.pathname}${url.search}` : url.toString();

  // Do not even read a body the sender says is oversized.
  const declared = Number(request.headers.get("content-length") ?? "0");
  const tooLarge = Number.isFinite(declared) && declared > MAX_BODY_BYTES;

  return {
    method: request.method,
    url: publicUrl,
    rawBody: tooLarge ? "" : await request.text(),
    ...(tooLarge ? { declaredBytes: declared } : {}),
    signature: request.headers.get("x-hubspot-signature-v3"),
    timestamp: request.headers.get("x-hubspot-request-timestamp"),
  };
}
