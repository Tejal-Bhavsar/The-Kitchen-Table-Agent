import type { Db } from "../db.ts";
import { HubSpotBatchSchema, LEAD_EVENT_TYPES, dedupeKey, eventType } from "./hubspot-events.ts";
import { verifyHubSpotV3 } from "./hubspot-signature.ts";

/** The name of the queued event that starts the lead workflow. */
export const LEAD_RECEIVED = "kta/hubspot.contact.created";

export interface LeadReceivedData {
  webhookEventId: string;
  hubspotContactId: string;
  /** The HubSpot account the event came from, so a wrong-account key is easy to spot (what-broke 2026-12-20). */
  portalId: string;
}

export interface QueuedEvent {
  /** Idempotency key: the queue runs an event with a given id only once (D-029). */
  id: string;
  name: typeof LEAD_RECEIVED;
  data: LeadReceivedData;
}

/** The queue as the webhook sees it. Inngest in production, a fake in tests. */
export interface EventQueue {
  send(events: QueuedEvent[]): Promise<void>;
}

export interface WebhookRequest {
  method: string;
  /** The full public URL HubSpot called, including https://host and query string. */
  url: string;
  rawBody: string;
  /** Set when the body was not read because the sender declared it too large. */
  declaredBytes?: number;
  signature: string | null;
  timestamp: string | null;
}

export interface WebhookDeps {
  db: Db;
  queue: EventQueue;
  clientSecret: string;
  nowMs: number;
}

export interface WebhookResponse {
  status: number;
  body: { ok: boolean; error?: string; received?: number; queued?: number; duplicates?: number; skipped?: number };
}

/** HubSpot batches are under 100 small events; anything far bigger is not HubSpot. */
export const MAX_BODY_BYTES = 256 * 1024;

/**
 * Handle one HubSpot webhook request (D-007).
 *
 * Verify the signature, validate the batch, store each event once, queue the
 * lead events, and answer. No slow work happens here: HubSpot gives up after
 * five seconds and retries, so the heavy lifting waits in the queue.
 *
 * Error responses never echo the request body or say which check failed in
 * detail beyond a short code, so a probe learns nothing useful.
 */
export async function receiveHubSpotWebhook(req: WebhookRequest, deps: WebhookDeps): Promise<WebhookResponse> {
  if (req.method.toUpperCase() !== "POST") return fail(405, "method_not_allowed");
  const bytes = req.declaredBytes ?? Buffer.byteLength(req.rawBody, "utf8");
  if (bytes > MAX_BODY_BYTES) return fail(413, "too_large");

  const sig = verifyHubSpotV3({
    method: req.method,
    uri: req.url,
    rawBody: req.rawBody,
    signature: req.signature,
    timestamp: req.timestamp,
    clientSecret: deps.clientSecret,
    nowMs: deps.nowMs,
  });
  if (!sig.ok) return fail(401, "invalid_signature");

  let json: unknown;
  try {
    json = JSON.parse(req.rawBody);
  } catch {
    return fail(400, "invalid_json");
  }
  const batch = HubSpotBatchSchema.safeParse(json);
  if (!batch.success) return fail(400, "invalid_events");

  const toQueue: QueuedEvent[] = [];
  let duplicates = 0;
  let skipped = 0;

  for (const event of batch.data) {
    const key = dedupeKey(event);
    const wanted = LEAD_EVENT_TYPES.has(eventType(event));

    // The unique (source, event_id) constraint decides, so two copies arriving
    // at the same moment cannot both get in.
    const inserted = await deps.db.query<{ id: string }>(
      `insert into webhook_events (source, event_id, payload, status)
       values ('hubspot', $1, $2, $3)
       on conflict (source, event_id) do nothing
       returning id`,
      [key, JSON.stringify(event), wanted ? "queued" : "skipped"],
    );

    let row = inserted.rows[0] ? { id: inserted.rows[0].id, status: wanted ? "queued" : "skipped" } : undefined;
    if (!row) {
      duplicates += 1;
      const existing = await deps.db.query<{ id: string; status: string }>(
        "select id, status from webhook_events where source = 'hubspot' and event_id = $1",
        [key],
      );
      row = existing.rows[0];
    } else if (!wanted) {
      skipped += 1;
    }

    // A duplicate still marked "queued" may never have reached the queue (the
    // first attempt failed after storing it), so send it again. The queue's
    // idempotency key and the worker's own checks make a repeat harmless (D-029).
    if (row && row.status === "queued") {
      toQueue.push({
        id: `hubspot-${key}`,
        name: LEAD_RECEIVED,
        data: { webhookEventId: row.id, hubspotContactId: String(event.objectId), portalId: String(event.portalId) },
      });
    }
  }

  if (toQueue.length > 0) {
    try {
      await deps.queue.send(toQueue);
    } catch {
      // Events are stored as "queued". Answer with an error so HubSpot retries;
      // the retry finds them queued and sends them again.
      return fail(503, "queue_unavailable");
    }
  }

  return {
    status: 200,
    body: { ok: true, received: batch.data.length, queued: toQueue.length, duplicates, skipped },
  };
}

const fail = (status: number, error: string): WebhookResponse => ({ status, body: { ok: false, error } });
