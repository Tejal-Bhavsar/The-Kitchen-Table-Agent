import { fromFetchRequest, inngestQueue, receiveHubSpotWebhook } from "@kta/worker";
import { hubspotClientSecret, lazyDb } from "../../../../lib/server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * HubSpot webhook endpoint (D-007): verify, store once, queue, answer fast.
 * All the logic lives in @kta/worker, where it is tested; this only wires it up.
 */
export async function POST(request: Request): Promise<Response> {
  const clientSecret = hubspotClientSecret();
  if (!clientSecret) return Response.json({ ok: false, error: "not_configured" }, { status: 503 });

  try {
    const req = await fromFetchRequest(request, process.env.PUBLIC_BASE_URL);
    const res = await receiveHubSpotWebhook(req, {
      db: lazyDb,
      queue: inngestQueue,
      clientSecret,
      nowMs: Date.now(),
    });
    return Response.json(res.body, { status: res.status });
  } catch (err) {
    // HubSpot retries on 5xx, and stored events are re-queued on retry.
    console.error("hubspot webhook failed", err instanceof Error ? err.message : "unknown error");
    return Response.json({ ok: false, error: "internal_error" }, { status: 500 });
  }
}
