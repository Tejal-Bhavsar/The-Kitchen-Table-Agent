import { LeadSubmissionSchema } from "@kta/core";
import type { Db } from "../db.ts";
import type { ContactReader } from "./contacts.ts";
import type { LeadReceivedData } from "./receive-webhook.ts";

export type ProcessOutcome =
  | { outcome: "created"; leadId: string }
  | { outcome: "already_exists"; leadId: string }
  | { outcome: "already_processed" }
  | { outcome: "skipped_no_consent" };

/**
 * A lead that can never be valid, however often we retry: bad or missing
 * fields. The queue stops retrying it and sends it to the dead-letter list.
 */
export class InvalidLeadError extends Error {
  override readonly name = "InvalidLeadError";
}

/**
 * Turn a queued HubSpot event into exactly one lead row (D-007).
 *
 * Safe to run any number of times for the same event: a processed event is
 * left alone, and the unique hubspot_contact_id means a second insert changes
 * nothing, even if two runs race.
 */
export async function processLeadEvent(
  data: LeadReceivedData,
  deps: { db: Db; contacts: ContactReader },
): Promise<ProcessOutcome> {
  const { db } = deps;

  const event = await db.query<{ status: string }>(
    "update webhook_events set attempts = attempts + 1 where id = $1 returning status",
    [data.webhookEventId],
  );
  const status = event.rows[0]?.status;
  if (status === undefined) throw new InvalidLeadError(`Webhook event ${data.webhookEventId} not found`);
  if (status === "processed") return { outcome: "already_processed" };
  if (status === "skipped") return { outcome: "skipped_no_consent" };

  // Network errors from the reader bubble up and are retried by the queue.
  const raw = await deps.contacts.getLeadSubmission(data.hubspotContactId);

  // No consent, no lead: we never store or contact someone who did not agree (D-030).
  if (typeof raw === "object" && raw !== null && (raw as Record<string, unknown>).consentToContact !== true) {
    await setStatus(db, data.webhookEventId, "skipped", "No consent to contact");
    return { outcome: "skipped_no_consent" };
  }

  const parsed = LeadSubmissionSchema.safeParse(raw);
  if (!parsed.success) {
    // Field paths only: the values may be personal data and must not reach logs.
    const fields = [...new Set(parsed.error.issues.map((i) => i.path.join(".") || "(root)"))].join(", ");
    throw new InvalidLeadError(`Lead submission failed validation: ${fields}`);
  }
  const lead = parsed.data;
  if (lead.hubspotContactId !== data.hubspotContactId) {
    throw new InvalidLeadError("Contact id in the submission does not match the event");
  }

  const inserted = await db.query<{ id: string }>(
    `insert into leads (hubspot_contact_id, source, submitted_at, submission)
     values ($1, $2, $3, $4)
     on conflict (hubspot_contact_id) do nothing
     returning id`,
    [lead.hubspotContactId, lead.source, lead.submittedAt, JSON.stringify(lead)],
  );

  let result: ProcessOutcome;
  if (inserted.rows[0]) {
    result = { outcome: "created", leadId: inserted.rows[0].id };
  } else {
    const existing = await db.query<{ id: string }>("select id from leads where hubspot_contact_id = $1", [
      lead.hubspotContactId,
    ]);
    result = { outcome: "already_exists", leadId: existing.rows[0]!.id };
  }

  await setStatus(db, data.webhookEventId, "processed", null);
  return result;
}

/** Called when the queue gives up on an event: a person must look at it (D-029). A clearer "failed" reason is kept. */
export async function markDeadLetter(db: Db, webhookEventId: string, error: string): Promise<void> {
  await db.query("update webhook_events set status = 'dead_letter', last_error = $2 where id = $1 and status <> 'failed'", [
    webhookEventId,
    error.slice(0, 500),
  ]);
}

/** A known, permanent problem with a clear reason: no retries, a person reads the reason. */
export async function markFailed(db: Db, webhookEventId: string, reason: string): Promise<void> {
  await setStatus(db, webhookEventId, "failed", reason.slice(0, 500));
}

async function setStatus(db: Db, id: string, status: string, error: string | null) {
  await db.query("update webhook_events set status = $2, last_error = $3 where id = $1", [id, status, error]);
}
