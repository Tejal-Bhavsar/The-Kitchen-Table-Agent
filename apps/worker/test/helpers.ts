import { readFileSync, readdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { PGlite } from "@electric-sql/pglite";
import { pgcrypto } from "@electric-sql/pglite/contrib/pgcrypto";
import type { Db } from "../src/db.ts";
import type { ContactReader } from "../src/ingest/contacts.ts";
import { signHubSpotV3 } from "../src/ingest/hubspot-signature.ts";
import type { EventQueue, QueuedEvent, WebhookRequest } from "../src/ingest/receive-webhook.ts";

const migrations = fileURLToPath(new URL("../../../db/migrations/", import.meta.url));

/** A fresh in-memory Postgres with every migration applied. */
export async function migratedDb(): Promise<Db> {
  const db = new PGlite({ extensions: { pgcrypto } });
  for (const f of readdirSync(migrations).filter((f) => f.endsWith(".sql")).sort()) {
    await db.exec(readFileSync(migrations + f, "utf8"));
  }
  return db;
}

export const SECRET = "test-client-secret";
export const URL_ = "https://kta.example.test/api/webhooks/hubspot";
export const NOW = Date.parse("2026-12-20T10:00:00Z");

let nextEventId = 1000;
/** A HubSpot "contact created" event. */
export function contactCreated(objectId: number, over: Record<string, unknown> = {}) {
  nextEventId += 1;
  return {
    eventId: nextEventId,
    subscriptionId: 77,
    portalId: 4242,
    appId: 9,
    occurredAt: NOW - 1000,
    subscriptionType: "contact.creation",
    attemptNumber: 0,
    objectId,
    changeSource: "FORM",
    ...over,
  };
}

/** A correctly signed webhook request carrying these events. */
export function signedRequest(events: unknown, opts: { nowMs?: number; secret?: string } = {}): WebhookRequest {
  const rawBody = typeof events === "string" ? events : JSON.stringify(events);
  const timestamp = String(opts.nowMs ?? NOW);
  const signature = signHubSpotV3({ method: "POST", uri: URL_, rawBody, timestamp, clientSecret: opts.secret ?? SECRET });
  return { method: "POST", url: URL_, rawBody, signature, timestamp };
}

/** A queue that records what was sent, and can be told to fail. */
export function fakeQueue() {
  const sent: QueuedEvent[] = [];
  let failing = false;
  const queue: EventQueue = {
    async send(events) {
      if (failing) throw new Error("queue down");
      sent.push(...events);
    },
  };
  return { queue, sent, fail: (v = true) => (failing = v) };
}

/** A valid form submission for a contact, as the step 5 reader will return it. */
export function submission(hubspotContactId: string, over: Record<string, unknown> = {}) {
  return {
    hubspotContactId,
    submittedAt: "2026-12-20T02:14:00Z",
    firstName: "Mike",
    email: "mike@example-fence.test",
    companyName: "Example Fence Co",
    companyWebsite: "https://example-fence.test",
    consentToContact: true,
    source: "profit_calculator",
    ...over,
  };
}

/** A contact reader backed by a map. Unknown ids throw, like a network failure. */
export function fakeContacts(byId: Record<string, unknown>): ContactReader & { calls: string[] } {
  const calls: string[] = [];
  return {
    calls,
    async getLeadSubmission(id) {
      calls.push(id);
      if (!(id in byId)) throw new Error(`HubSpot unavailable for ${id}`);
      return byId[id];
    },
  };
}

export async function count(db: Db, table: "leads" | "webhook_events"): Promise<number> {
  const { rows } = await db.query<{ n: number }>(`select count(*)::int as n from ${table}`);
  return rows[0]!.n;
}
